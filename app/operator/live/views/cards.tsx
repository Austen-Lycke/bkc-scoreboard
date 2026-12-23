"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  entryName,
  entryShortName,
  entriesOfGroup,
  entryTotal,
  heatKey,
  openHeats,
  passOf,
  seriesName,
  setupFor,
  undoActions,
  undoScoreDrafts,
  type SavedPass,
} from "@/lib/competition";
import { buzz } from "@/lib/haptics";
import { offlineDb } from "@/lib/offline/db";
import { emitMany, updateLive } from "@/lib/offline/store";
import { achievableScores, passKey, type Heat } from "@/lib/scoring";
import { Empty, Panel, Pill } from "@/components/ui";
import { useComp, useNav } from "../context";
import { useAutoPhase } from "../phase";
import { rosterClasses } from "./roster";
import { heatTitle, useLineup } from "./scoring";
import { FinishedBanner } from "./scoring-banners";

/**
 * Typing the cards of a WSA day: every beurt that was on the line with scores still missing, oldest
 * first. The line itself runs on Scoren and doesn't wait for this. One row per frame, one cell per
 * series. Typed scores are drafts on this laptop only; "Opslaan" records every filled cell, so cards
 * can come in per series. A score the plates can't make stays red.
 */
export function CardsView() {
  const { id, state, live } = useComp();
  const { goTo } = useNav();
  const { schedule, progress, heatIndex } = useLineup();
  const finished = state.status === "finished";
  const open = openHeats(state, schedule, progress, heatIndex);
  const [picked, setPicked] = useState<string | null>(null);
  // The beurt picked, or else the oldest one with open cards (also once the picked one is complete).
  const heat = open.find((h) => heatKey(h.heat) === picked)?.heat ?? open[0]?.heat ?? null;

  const [editing, setEditing] = useState<string | null>(null);
  // What's in a cell while typing: the stored draft follows a few ms later, and a controlled input
  // that waited for it would drop the digits typed in between.
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const advance = useAutoPhase();

  const drafts: Record<string, number> = { ...live?.draftScores };
  for (const [key, text] of Object.entries(typing)) {
    if (text === "") delete drafts[key];
    else drafts[key] = Number(text);
  }
  const setup = heat ? setupFor(state, heat.groupCode, heat.round) : null;
  const allowed = setup ? achievableScores(setup) : new Set<number>();
  /** Row-major: frame by frame, series after series, as on a scorecard. */
  const cells = heat ? heat.phases[0].flatMap((_, row) => heat.phases.map((phase) => phase[row])) : [];
  const keyOf = (h: Heat, s: { entryId: string; knockdown: number }) => passKey(s.entryId, h.round, s.knockdown);
  const valueOf = (s: { entryId: string; knockdown: number }) => drafts[keyOf(heat!, s)] ?? passOf(state, s.entryId, heat!.round, s.knockdown)?.score;
  const invalid = cells.filter((s) => {
    const v = drafts[keyOf(heat!, s)];
    return v !== undefined && !allowed.has(v);
  });
  const pending = cells.filter((s) => {
    const v = drafts[keyOf(heat!, s)];
    return v !== undefined && v !== passOf(state, s.entryId, heat!.round, s.knockdown)?.score;
  });

  const type = (key: string, text: string) => {
    const digits = text.replace(/[^0-9]/g, "").slice(0, 3);
    setTyping((t) => ({ ...t, [key]: digits }));
    void updateLive(id, (current) => {
      const next = { ...(current.draftScores ?? {}) };
      if (digits === "") delete next[key];
      else next[key] = Number(digits);
      return { draftScores: next };
    });
  };

  async function save() {
    if (!heat || !setup || finished) return;
    // Read the drafts from storage, not from render state: the last digit may be milliseconds old.
    const stored = (await offlineDb().live.get(id))?.draftScores ?? {};
    const spots = heat.phases.flat();
    if (spots.some((s) => stored[keyOf(heat, s)] !== undefined && !allowed.has(stored[keyOf(heat, s)]))) return;
    const passes: SavedPass[] = spots.flatMap((s) => {
      const score = stored[keyOf(heat, s)];
      const existing = passOf(state, s.entryId, heat.round, s.knockdown);
      if (score === undefined || existing?.score === score) return [];
      return [{ entryId: s.entryId, round: heat.round, knockdown: s.knockdown, hits: [], previous: existing?.hits ?? null, score, previousScore: existing?.score ?? null }];
    });
    if (passes.length === 0) return;
    await advance(heat.round);
    await emitMany(
      id,
      passes.map(({ entryId, round, knockdown, score }) => ({ type: "pass.recorded" as const, payload: { entryId, round, knockdown, hits: [], score } })),
    );
    const keys = new Set(spots.map((s) => keyOf(heat, s)));
    // Never touches the line (or `focus`): the TV stays on the beurt that's shooting.
    await updateLive(id, (current) => ({
      draftScores: Object.fromEntries(Object.entries(current.draftScores ?? {}).filter(([k]) => !keys.has(k))),
      lastSave: { heatKey: heatKey(heat), phaseIndex: heat.phases.length - 1, focused: false, passes, at: new Date().toISOString() },
    }));
    buzz();
    setTyping({});
    setJustSaved(true);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setJustSaved(false), 1000);
  }

  const lastSave = live?.lastSave ?? null;
  const canUndo = !finished && !!lastSave && lastSave.passes.some((p) => p.score !== undefined) && undoActions(state, lastSave) !== null;

  /** Takes the last save back: its passes return to how they were, its scores return as drafts, and its beurt opens. */
  async function undo() {
    const save = (await offlineDb().live.get(id))?.lastSave;
    if (!save || finished) return;
    const actions = undoActions(state, save);
    if (actions?.length) await emitMany(id, actions);
    await updateLive(id, (current) => (actions ? { lastSave: null, draftScores: { ...(current.draftScores ?? {}), ...undoScoreDrafts(save) } } : { lastSave: null }));
    if (actions) {
      setPicked(save.heatKey);
      buzz([20, 60, 20]);
    }
    setTyping({});
    setJustSaved(false);
  }
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  });

  // Cmd/Ctrl+Z undoes the last save (outside a cell: there it undoes typing).
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input, select, textarea, [contenteditable], [role=dialog]")) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void undoRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const undoButton = canUndo && (
    <button
      type="button"
      onClick={undo}
      title={`${lastSave!.passes.length} scores terug naar vóór opslaan`}
      className="cursor-pointer text-[0.9375rem] font-semibold underline underline-offset-4 hover:text-muted"
    >
      Ongedaan maken<span className="font-normal text-muted"> · vorige opslag</span>
    </button>
  );

  if (!heat || !setup) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-7 pt-4 sm:px-8">
        {finished && <FinishedBanner />}
        <Empty>{state.entries.size === 0 ? "Schrijf eerst schutters in." : "Alle kaarten zijn ingetypt. Een score aanpassen kan in Stand."}</Empty>
        <div className="flex flex-wrap items-center gap-5">
          {state.entries.size > 0 && <Pill onClick={() => goTo("standings")}>Naar de stand</Pill>}
          {undoButton}
        </div>
      </div>
    );
  }
  const series = heat.phases.length;

  /** Enter goes to the next cell (and saves on the last); arrows move up and down a column. */
  const onCellKey = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    const go = (i: number) => {
      const target = cells[i];
      if (!target) return false;
      inputs.current.get(keyOf(heat, target))?.focus();
      return true;
    };
    if (e.key === "Enter") {
      e.preventDefault();
      if (!go(index + 1)) void save();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      go(index + series);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      go(index - series);
    }
  };

  // Totals and places in the group, with what's typed for this beurt.
  const lineScore = (entryId: string) =>
    heat.phases.reduce((n, phase) => {
      const s = phase.find((x) => x.entryId === entryId)!;
      const v = valueOf(s);
      return n + (v !== undefined && allowed.has(v) ? v : 0);
    }, 0);
  const savedLine = (entryId: string) => heat.phases.reduce((n, phase) => n + (passOf(state, entryId, heat.round, phase.find((x) => x.entryId === entryId)!.knockdown)?.score ?? 0), 0);
  const total = (entryId: string) => entryTotal(state, entryId) - savedLine(entryId) + lineScore(entryId);
  const groupTotals = entriesOfGroup(state, heat.groupCode).map((e) => (heat.shooters.includes(e.entryId) ? total(e.entryId) : entryTotal(state, e.entryId)));
  const placeOf = (entryId: string) => 1 + groupTotals.filter((t) => t > total(entryId)).length;

  const lineHeat = heatIndex !== null ? schedule[heatIndex] : null;
  const scores = [...allowed].sort((x, y) => x - y);
  const { grid, name, first } = rosterClasses(series, "cards");
  const saveLabel = finished
    ? "Op slot"
    : justSaved
      ? "Opgeslagen ✓"
      : invalid.length
        ? "Eerst de rode vakjes nakijken"
        : pending.length === 0
          ? "Typ de punten van de kaarten"
          : "Opslaan";
  const firstBad = invalid[0];
  const badText = firstBad
    ? `KD ${heat.phases.find((ph) => ph.includes(firstBad))?.find((x) => x === firstBad)?.lane ?? ""}${series > 1 ? `, ${seriesName(heat, heat.phases.findIndex((ph) => ph.includes(firstBad)) + 1).toLowerCase()}` : ""}: ${[
        ...new Set(invalid.map((x) => drafts[keyOf(heat, x)])),
      ].join(", ")} kan niet op deze platen (${setup.targets.map((t) => t.points).join("·")}).`
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 px-4 pb-7 pt-4 sm:px-8 md:landscape:flex-row">
      {/* The beurten with cards to type, oldest first; the one on the line is still shooting. */}
      <aside className="flex flex-none flex-col gap-3 md:landscape:w-[clamp(15rem,22vw,19rem)] md:landscape:overflow-y-auto">
        <span className="px-1 text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">Open kaarten</span>
        <div className="flex gap-2 max-md:overflow-x-auto md:portrait:overflow-x-auto md:landscape:flex-col" role="tablist" aria-label="Beurten met open kaarten">
          {open.map(({ heat: h, open: n }) => {
            const on = h === heat;
            const shooting = h === lineHeat;
            return (
              <button
                key={heatKey(h)}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => (setPicked(heatKey(h)), setTyping({}))}
                className={`flex flex-none cursor-pointer flex-col items-start gap-0.5 rounded-[1.125rem] border-2 px-4 py-3 text-left transition ${
                  on ? "border-ink bg-surface" : "border-transparent bg-fill hover:border-border"
                }`}
              >
                <span className="text-base font-semibold first-letter:uppercase">{heatTitle(state, h)}</span>
                <span className="text-[0.8125rem] text-muted">
                  {shooting ? "Nu op de lijn · " : ""}
                  {n} van {h.phases.flat().length} nog niet bewaard
                </span>
              </button>
            );
          })}
        </div>
        <p className="px-1 text-[0.8125rem] leading-relaxed text-muted max-md:hidden md:portrait:hidden">
          Grijs = bewaard. Omlijnd = getypt, nog niet bewaard. Rood = kan niet met deze platen.
          <br />
          <br />
          Een beurt verdwijnt hier zodra al zijn kaarten bewaard zijn. De lijn wacht nooit op de kaarten.
        </p>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-col gap-1 px-1">
          <h2 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] first-letter:uppercase sm:text-[2rem]">{heatTitle(state, heat)}</h2>
          <span className="text-[0.9375rem] text-muted">
            Neem de kaarten over zoals ze binnenkomen. Enter springt naar het volgende vak.{" "}
            {scores.length <= 12 ? `Mogelijke scores: ${scores.join(", ")}.` : `Platen: ${setup.targets.map((t) => t.points).join("·")}.`}
          </span>
        </div>
        {finished && <FinishedBanner />}
        <Panel className="overflow-hidden md:flex md:min-h-0 md:flex-col">
          <div className={`${grid} border-b border-divider bg-background px-4 py-3 text-[0.8125rem] font-semibold text-muted sm:px-6`} style={{ "--series": series } as CSSProperties}>
            <span>KD</span>
            <span className={name}>Schutter</span>
            {heat.phases.map((_, p) => (
              <span key={p} className={`text-center ${p === 0 ? first : ""}`}>
                {series === 1 ? "Punten" : seriesName(heat, p + 1)}
              </span>
            ))}
            <span className="text-right">{heat.part ? "Samen" : "Ronde"}</span>
          </div>
          <div className="md:min-h-0 md:flex-1 md:overflow-y-auto">
            {heat.phases[0].map((spot, row) => {
              const rowBad = heat.phases.some((phase) => invalid.includes(phase[row]));
              return (
                <div key={spot.entryId} className={`${grid} border-b border-divider px-4 py-2 last:border-b-0 sm:px-6`} style={{ "--series": series } as CSSProperties}>
                  <span className="text-base font-semibold tabular-nums text-muted">{spot.lane}</span>
                  <span className={`min-w-0 ${name}`}>
                    <span className="block truncate text-lg font-semibold max-sm:hidden">{entryName(state, spot.entryId)}</span>
                    <span className="block truncate text-base font-semibold sm:hidden">{entryShortName(state, spot.entryId)}</span>
                    <span className="block text-xs text-muted">plaats {placeOf(spot.entryId)} · totaal {total(spot.entryId)}</span>
                  </span>
                  {heat.phases.map((phase, p) => {
                    const s = phase[row];
                    const key = keyOf(heat, s);
                    const draft = drafts[key];
                    const saved = passOf(state, s.entryId, heat.round, s.knockdown)?.score;
                    const value = draft ?? saved;
                    const bad = draft !== undefined && !allowed.has(draft) && editing !== key;
                    const unsaved = draft !== undefined && draft !== saved;
                    return (
                      <input
                        key={p}
                        ref={(el) => {
                          if (el) inputs.current.set(key, el);
                          else inputs.current.delete(key);
                        }}
                        inputMode="numeric"
                        enterKeyHint={row === heat.phases[0].length - 1 && p === series - 1 ? "done" : "next"}
                        aria-label={`${entryName(state, s.entryId)}, ${series === 1 ? "punten" : seriesName(heat, p + 1).toLowerCase()}`}
                        aria-invalid={bad}
                        disabled={finished}
                        value={typing[key] ?? (value === undefined ? "" : String(value))}
                        onChange={(e) => type(key, e.target.value)}
                        onFocus={(e) => (setEditing(key), e.target.select())}
                        onBlur={() => {
                          setEditing((k) => (k === key ? null : k));
                          setTyping((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== key)));
                        }}
                        onKeyDown={(e) => onCellKey(e, row * series + p)}
                        className={`h-12 w-full min-w-0 rounded-xl border-2 text-center text-[1.375rem] font-semibold tabular-nums outline-none transition-colors focus:border-ink focus:bg-yellow-light focus:ring-4 focus:ring-yellow disabled:opacity-45 sm:h-14 sm:text-[1.625rem] ${p === 0 ? first : ""} ${
                          bad
                            ? "border-error bg-error-light text-error"
                            : unsaved
                              ? "border-ink bg-surface"
                              : saved !== undefined
                                ? "border-transparent bg-fill text-muted"
                                : "border-border bg-background"
                        }`}
                      />
                    );
                  })}
                  <span className="text-right text-[1.375rem] font-bold tabular-nums">{rowBad ? "–" : lineScore(spot.entryId)}</span>
                </div>
              );
            })}
          </div>
        </Panel>
        {/* One bar: what's wrong, undo, and the save. Phone: stuck to the bottom of the screen. */}
        <div className="flex flex-none flex-wrap items-center gap-x-6 gap-y-3 rounded-[1.5rem] border border-border bg-surface px-5 py-4 max-md:sticky max-md:bottom-3 max-md:z-10 sm:px-6">
          <div className="min-w-[min(100%,14rem)] flex-1">
            {badText ? (
              <span role="alert" className="flex items-center gap-2.5 text-[0.9375rem] font-semibold text-error">
                <span aria-hidden className="size-2.5 flex-none rounded-full bg-alert" />
                {badText}
              </span>
            ) : (
              <span className="text-[0.8125rem] text-muted touch:hidden">Enter volgende vakje · ↑↓ andere schutter · Enter op het laatste vakje slaat op · ⌘/Ctrl Z ongedaan</span>
            )}
          </div>
          {undoButton}
          <button
            type="button"
            onClick={() => save()}
            disabled={finished || invalid.length > 0 || pending.length === 0}
            className="flex cursor-pointer items-center gap-3 rounded-full bg-yellow px-7 py-4 text-lg font-bold transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>{saveLabel}</span>
            <span aria-hidden className="text-xl leading-none touch:hidden">
              ↵
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
