"use client";

import { useEffect, useRef, useState } from "react";
import {
  competitionProgress,
  entryName,
  entryShortName,
  entryTotal,
  groupName,
  heatKey,
  knockoutRounds,
  pendingShootoffs,
  platePoints,
  shootoffHeat,
  shootoffSetup,
  standingsFor,
  startSeries,
  type CompetitionState,
} from "@/lib/competition";
import type { ShootoffDraft } from "@/lib/offline/db";
import { emit, emitMany, updateLive } from "@/lib/offline/store";
import { achievableScores, iterationScore } from "@/lib/scoring";
import { useComp } from "../context";
import { Plate, plateRows } from "@/components/plates";
import { andList, Panel, Pill, Tag } from "@/components/ui";
import { ShootoffTimer } from "./line-scoring";

/**
 * Afkamping. Spanish: the judge calls the targets one by one; every tied shooter shoots at the called
 * target. WSA: the tied shooters shoot an extra series on the plates they shot last. Most points
 * wins the place; still tied → another round among just them. On a knockout day a tie on a cut line comes first: it decides who goes on to the semi-final or the next final series.
 */
export function ShootoffView() {
  const { state, live } = useComp();
  if (live?.shootoff) return live.shootoff.scores ? <SeriesShootoff draft={live.shootoff} scores={live.shootoff.scores} /> : <ActiveShootoff draft={live.shootoff} />;

  const pending = pendingShootoffs(state).flatMap(({ groupCode, stage, groups }) => groups.map((group) => ({ rankCode: groupCode, stage, group })));
  // A tie on a cut line holds up the knockout: that one is the next step, with the screen's yellow button.
  const first = pending.findIndex((p) => p.stage) >= 0 ? pending.findIndex((p) => p.stage) : 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 pb-8 pt-4 sm:px-8">
      <div className="flex flex-col gap-1 px-1">
        <h2 className="text-[1.75rem] font-semibold tracking-[-0.02em] sm:text-[2rem]">Afkamping</h2>
        <span className="text-[0.9375rem] text-muted">
          {pending.length === 0
            ? "Niemand staat gelijk."
            : `${pending.length} gelijke ${pending.length === 1 ? "stand" : "standen"} · de grens van een finale gaat voor`}
        </span>
      </div>
      {pending.length === 0 && (
        <div className="rounded-[1.5rem] border-[0.09375rem] border-dashed border-plate bg-surface p-8 text-center text-[0.9375rem] text-muted">
          Geen gelijke standen die afgekampt moeten worden. Afkamping kan pas als een klasse alle passages geschoten heeft.
        </div>
      )}
      {pending.map(({ rankCode, stage, group }, i) => (
        <PendingGroup key={group.join()} rankCode={rankCode} stage={stage} group={group} main={i === first} />
      ))}
      <History />
    </div>
  );
}

/** What a tie on a cut line ("cut:N", after round N) decides. */
function cutLabel(state: CompetitionState, stage: string): string {
  const round = Number(stage.slice(4));
  const { semi, finalStart } = knockoutRounds(state);
  if (round + 1 === semi) return "halve finale";
  if (round + 1 === finalStart) return "finale";
  return "volgende finalereeks";
}

/** How an afkamping goes, in three steps: an extra series (WSA), or the plates the judge calls (Spanish). */
const SERIES_STEPS = [
  "Start de extra reeks. De TV telt 3-2-1 af.",
  "Iedereen schiet één reeks. Typ de punten van de kaarten.",
  "Meeste punten wint. Nog gelijk? Dan opnieuw, alleen tussen hen.",
];
const CALLED_STEPS = [
  "De scheidsrechter roept een schijf. Tik die schijf aan.",
  "Iedereen schiet op die schijf. Tik raak of mis per schutter.",
  "Meeste punten wint. Nog gelijk? Dan opnieuw, alleen tussen hen.",
];

function PendingGroup({ rankCode, stage, group, main }: { rankCode: string; stage?: string; group: string[]; main: boolean }) {
  const { id, state } = useComp();
  const earlier = state.shootoffs.filter((s) => s.rankCode === rankCode && s.stage === stage && group.every((p) => s.participants.includes(p)));
  const position = standingsFor(state, rankCode).rows.find((r) => r.entryId === group[0])?.position;
  // Not on a cut line: there someone has to go on. Two taps, so it never happens by accident.
  const [waiving, setWaiving] = useState(false);
  const waive = () => emit(id, "shootoff.waived", { rankCode, participants: group, waived: true });

  async function start() {
    const returnStatus = state.status === "shootoff" ? null : state.status;
    const draft: ShootoffDraft = {
      rankCode,
      stage,
      participants: group,
      calls: [],
      results: Object.fromEntries(group.map((p) => [p, []])),
      ...(state.format.shootoff === "series" && { scores: {} }),
      returnStatus,
    };
    // A timer that still runs is that of a beurt before this.
    await updateLive(id, { shootoff: draft, seriesTimer: null, lineStart: null });
    if (state.status !== "shootoff") await emit(id, "status.set", { status: "shootoff" });
  }

  const names = group.map((e) => entryName(state, e));
  const startLabel = earlier.length > 0 ? "Opnieuw afkampen" : "Afkamping starten";
  const people = (
    <div className="flex flex-wrap gap-2 pt-1">
      {group.map((e) => (
        <span key={e} className="flex items-baseline gap-2 rounded-full bg-fill px-4 py-2">
          <span className="text-base font-semibold">{entryName(state, e)}</span>
          <span className="text-[0.8125rem] tabular-nums text-muted">{entryTotal(state, e)}</span>
        </span>
      ))}
    </div>
  );

  if (stage) {
    return (
      <section data-keep-enter className="flex flex-col gap-5 rounded-[1.5rem] border-2 border-ink bg-surface px-6 py-6 sm:px-8 sm:py-7">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
          <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-1.5">
            <span className="flex flex-wrap items-center gap-2.5">
              <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">{main ? "Volgende stap" : "Ook gelijk op een grens"}</span>
              <Tag tone="yellow" size="lg">
                {groupName(state, rankCode)}
              </Tag>
            </span>
            <span className="text-[1.5rem] font-semibold leading-snug tracking-[-0.01em] sm:text-[1.75rem]">
              {andList(names)} staan gelijk{position ? ` op plaats ${position}` : ""}.
            </span>
            <span className="text-[0.9375rem] text-muted">
              Dit beslist wie naar de {cutLabel(state, stage)} gaat. De {cutLabel(state, stage)} wacht tot dit beslist is.
              {earlier.length > 0 ? ` Al ${earlier.length}× afgekampt, nog steeds gelijk.` : ""}
            </span>
            {people}
          </div>
          <Pill tone={main ? "yellow" : "outline-ink"} size="xl" onClick={start}>
            <span aria-hidden>▶</span> {startLabel}
          </Pill>
        </div>
        <ol className="grid gap-3 border-t border-divider pt-5 text-[0.9375rem] sm:grid-cols-3">
          {(state.format.shootoff === "series" ? SERIES_STEPS : CALLED_STEPS).map((t, i) => (
            <li key={i} className="flex gap-3">
              <span className="grid size-7 flex-none place-items-center rounded-full bg-ink text-[0.8125rem] font-bold text-white">{i + 1}</span>
              <span className="pt-0.5 text-muted">{t}</span>
            </li>
          ))}
        </ol>
      </section>
    );
  }

  return (
    <Panel className="flex flex-wrap items-center gap-x-6 gap-y-4 px-6 py-5">
      <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2.5">
          <Tag size="lg">{groupName(state, rankCode)}</Tag>
          <span className="text-[0.9375rem] text-muted">gedeelde plaats{position ? ` ${position}` : ""} · kan wachten</span>
        </span>
        <span className="pt-1 text-xl font-semibold">{andList(names)}</span>
        <span className="text-[0.9375rem] text-muted">
          {entryTotal(state, group[0])} punten. Afkampen beslist wie hoger eindigt; niet afkampen laat de plaats gedeeld.
          {earlier.length > 0 ? ` Al ${earlier.length}× afgekampt, nog steeds gelijk.` : ""}
        </span>
      </div>
      {waiving ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-yellow-light py-2 pl-4 pr-2">
          <span className="text-sm font-semibold">Niet afkampen: gedeelde plaats{position ? ` ${position}` : ""}?</span>
          <Pill tone="ink" size="sm" onClick={waive}>
            Ja, gedeelde plaats
          </Pill>
          <Pill tone="ghost" size="sm" onClick={() => setWaiving(false)}>
            Nee
          </Pill>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Pill tone="outline" size="lg" onClick={() => setWaiving(true)}>
            Niet afkampen
          </Pill>
          <Pill tone={main ? "yellow" : "outline-ink"} size="lg" className="text-base" onClick={start}>
            {startLabel}
          </Pill>
        </div>
      )}
    </Panel>
  );
}

/**
 * After saving: back to the phase before it when the day goes on (a tie on a cut line, or a group that
 * was done early), so the TV shows the line again.
 */
async function closeShootoff(id: string, state: CompetitionState, draft: ShootoffDraft) {
  await updateLive(id, { shootoff: null, seriesTimer: null });
  const goesOn = !!draft.stage || competitionProgress(state).heatIndex !== null;
  if (goesOn && draft.returnStatus && state.status === "shootoff") await emit(id, "status.set", { status: draft.returnStatus });
}

/** An extra series (WSA): the timer on the TV, then the points of every tied shooter from their cards. */
function SeriesShootoff({ draft, scores }: { draft: ShootoffDraft; scores: Record<string, number> }) {
  const { id, state } = useComp();
  const setup = shootoffSetup(state, draft.rankCode);
  const allowed = achievableScores(setup);
  const heat = shootoffHeat(draft.rankCode, draft.participants);
  // What's typed; it goes to the draft (and the TV) when the cell is left, so the TV never shows half a number.
  // It stays here too: the draft is written a moment later, and a gap would disable the button that has the focus.
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const saveButton = useRef<HTMLButtonElement>(null);

  const valueOf = (p: string): number | undefined => (typing[p] === undefined ? scores[p] : typing[p] === "" ? undefined : Number(typing[p]));
  const wrong = draft.participants.filter((p) => valueOf(p) !== undefined && !allowed.has(valueOf(p)!));
  const complete = draft.participants.every((p) => valueOf(p) !== undefined) && wrong.length === 0;
  const tiedAfter = complete ? draft.participants.filter((p) => draft.participants.some((q) => q !== p && valueOf(q) === valueOf(p))) : [];

  const commit = (p: string) => {
    const text = typing[p];
    if (text === undefined) return;
    const score = text === "" ? null : Number(text);
    // A score the plates can't make stays in the cell, in red.
    if (score !== null && !allowed.has(score)) return;
    void updateLive(id, (current) => {
      if (!current.shootoff?.scores) return {};
      const next = Object.fromEntries(Object.entries(current.shootoff.scores).filter(([k]) => k !== p));
      return { shootoff: { ...current.shootoff, scores: score === null ? next : { ...next, [p]: score } } };
    });
  };

  async function save() {
    if (!complete || saving) return;
    setSaving(true);
    await emit(id, "shootoff.recorded", {
      iterationId: crypto.randomUUID(),
      rankCode: draft.rankCode,
      ...(draft.stage && { stage: draft.stage }),
      participants: draft.participants,
      calls: [],
      results: {},
      scores: Object.fromEntries(draft.participants.map((p) => [p, valueOf(p)!])),
    });
    await closeShootoff(id, state, draft);
  }

  async function cancel() {
    await updateLive(id, { shootoff: null, seriesTimer: null });
    if (draft.returnStatus && state.status === "shootoff") await emit(id, "status.set", { status: draft.returnStatus });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 pb-8 pt-4 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-1">
        <div className="flex flex-col gap-1">
          <h2 className="text-[1.75rem] font-semibold tracking-[-0.02em] sm:text-[2rem]">Afkamping · {groupName(state, draft.rankCode)}</h2>
          <span className="text-[0.9375rem] text-muted">
            {draft.stage ? `Grens ${cutLabel(state, draft.stage)}` : "Gedeelde plaats"} · {draft.participants.map((p) => entryShortName(state, p)).join(", ")}
          </span>
        </div>
        <span className="text-[0.9375rem] font-semibold text-muted">
          Extra reeks · {setup.name} · {platePoints(setup)}
        </span>
      </div>
      {state.format.timing && (
        <ShootoffTimer heat={heat} onStart={(series) => void updateLive(id, { seriesTimer: startSeries(heatKey(heat), series, Date.now()) })} />
      )}
      <Panel className="flex w-full max-w-[48rem] flex-col gap-5 px-5 py-6 sm:px-7">
        <div className="flex flex-col gap-1">
          <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">Punten</span>
          <span className="text-[1.25rem] font-semibold">Iedereen schiet één extra reeks. De meeste punten wint.</span>
        </div>
        <div className="border-b border-divider">
          {draft.participants.map((p, i) => {
            const bad = wrong.includes(p);
            return (
              <label key={p} className="flex min-h-[4.5rem] items-center gap-4 border-t border-divider py-2">
                <span className="min-w-0 flex-1 truncate text-lg font-semibold">{entryName(state, p)}</span>
                <input
                  ref={(el) => {
                    if (el) inputs.current.set(p, el);
                    else inputs.current.delete(p);
                  }}
                  inputMode="numeric"
                  enterKeyHint={i === draft.participants.length - 1 ? "done" : "next"}
                  aria-label={`${entryName(state, p)}, punten`}
                  aria-invalid={bad}
                  value={typing[p] ?? (scores[p] === undefined ? "" : String(scores[p]))}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, "").slice(0, 3);
                    setTyping((t) => ({ ...t, [p]: digits }));
                  }}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => commit(p)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    // On the last one to the button, so both scores are on the TV before a second Enter saves.
                    const next = inputs.current.get(draft.participants[i + 1]);
                    if (next) next.focus();
                    else if (complete) saveButton.current?.focus();
                    else e.currentTarget.blur();
                  }}
                  className={`h-14 w-28 rounded-xl border-2 text-center text-[1.625rem] font-semibold tabular-nums outline-none focus:border-ink focus:bg-yellow-light focus:ring-4 focus:ring-yellow ${
                    bad ? "border-error bg-error-light text-error" : "border-border bg-background"
                  }`}
                />
              </label>
            );
          })}
        </div>
        {wrong.length > 0 && (
          <span role="alert" className="flex items-center gap-2.5 text-[0.9375rem] font-semibold text-error">
            <span aria-hidden className="size-2.5 flex-none rounded-full bg-alert" />
            {[...new Set(wrong.map((p) => valueOf(p)))].join(", ")} kan niet op deze platen ({platePoints(setup)}).
          </span>
        )}
        {tiedAfter.length > 0 && (
          <span role="status" className="rounded-xl bg-yellow-light px-4 py-3 text-[0.9375rem] font-semibold">
            Nog gelijk tussen {tiedAfter.map((p) => entryName(state, p)).join(" & ")}. Na opslaan schieten zij opnieuw een extra reeks.
          </span>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <button
            ref={saveButton}
            type="button"
            onClick={save}
            disabled={!complete || saving}
            className="flex cursor-pointer items-center gap-3 rounded-full bg-yellow px-7 py-4 text-lg font-bold hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {tiedAfter.length ? "Opslaan · nog gelijk" : "Afkamping opslaan"}
            <span aria-hidden className="text-xl leading-none touch:hidden">
              ↵
            </span>
          </button>
          <button type="button" onClick={cancel} className="ml-auto cursor-pointer px-2 text-[0.9375rem] font-semibold underline underline-offset-4">
            Annuleren
          </button>
        </div>
      </Panel>
    </div>
  );
}

function ActiveShootoff({ draft }: { draft: ShootoffDraft }) {
  const { id, state } = useComp();
  const setup = shootoffSetup(state, draft.rankCode);
  const label = (targetId: string) => setup.targets.find((t) => t.id === targetId)?.label ?? targetId;
  const called = new Set(draft.calls.map((c) => c.targetId));
  const remaining = setup.targets.filter((t) => !called.has(t.id));
  const last = draft.calls.length - 1;
  const blocked = last >= 0 && draft.participants.some((p) => draft.results[p][last] === null);
  const asIteration = {
    participants: draft.participants,
    calls: draft.calls,
    results: Object.fromEntries(draft.participants.map((p) => [p, draft.results[p].map(Boolean)])),
  };
  const filled = draft.calls.length > 0 && draft.participants.every((p) => draft.results[p].every((r) => r !== null));
  // Decided early: nobody can still catch up with what's left on the rack.
  const left = remaining.reduce((n, t) => n + t.points, 0);
  const scores = draft.participants.map((p) => iterationScore(asIteration, p)).sort((a, b) => b - a);
  const decidedEarly = filled && remaining.length > 0 && scores.every((v, i) => i === 0 || scores[i - 1] - v > left);
  const complete = filled && (remaining.length === 0 || decidedEarly);
  // Why "Opslaan" can't be pressed yet, and who would still be tied after it: said in words.
  const scoreOf = (p: string) => iterationScore(asIteration, p);
  const tiedAfter = complete
    ? draft.participants.filter((p) => draft.participants.some((q) => q !== p && scoreOf(q) === scoreOf(p)))
    : [];
  const catching = draft.participants.filter((p) => scoreOf(p) < scores[0] && scores[0] - scoreOf(p) <= left);
  const why =
    draft.calls.length === 0
      ? "Roep eerst een schijf."
      : !filled
        ? "Vul raak of mis in voor iedereen."
        : complete
          ? null
          : catching.length
            ? `Nog ${left} punten op het rek: ${catching.map((p) => entryName(state, p)).join(" & ")} ${catching.length === 1 ? "kan" : "kunnen"} nog inhalen.`
            : `Nog gelijk, met ${left} punten op het rek: roep de volgende schijf.`;

  const change = (fn: (d: ShootoffDraft) => ShootoffDraft) =>
    updateLive(id, (current) => (current.shootoff ? { shootoff: fn(current.shootoff) } : {}));

  const call = (targetId: string) =>
    change((d) => {
      if (d.calls.some((c) => c.targetId === targetId)) return d;
      const target = setup.targets.find((t) => t.id === targetId)!;
      return {
        ...d,
        calls: [...d.calls, { targetId, points: target.points }],
        results: Object.fromEntries(d.participants.map((p) => [p, [...d.results[p], null]])),
      };
    });

  const mark = (entryId: string, index: number, hit: boolean) =>
    change((d) => ({ ...d, results: { ...d.results, [entryId]: d.results[entryId].map((r, i) => (i === index ? hit : r)) } }));

  const undoCall = () =>
    change((d) => ({
      ...d,
      calls: d.calls.slice(0, -1),
      results: Object.fromEntries(d.participants.map((p) => [p, d.results[p].slice(0, -1)])),
    }));

  async function save() {
    if (!complete) return;
    await emitMany(id, [
      {
        type: "shootoff.recorded",
        payload: { iterationId: crypto.randomUUID(), rankCode: draft.rankCode, ...(draft.stage && { stage: draft.stage }), ...asIteration },
      },
    ]);
    await closeShootoff(id, state, draft);
  }

  async function cancel() {
    await updateLive(id, { shootoff: null });
    if (draft.returnStatus && state.status === "shootoff") await emit(id, "status.set", { status: draft.returnStatus });
  }

  // Keyboard: J raak and N mis for the next shooter on the called target, Enter saves. Targets are still
  // clicked: the judge calls them in any order. Enter never presses the button the mouse left focused.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    onKey.current = (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input, select, textarea, [contenteditable], [role=dialog], [data-keep-enter]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "j" || key === "n") {
        e.preventDefault();
        // Picked inside the update, so two quick presses fill two shooters, not the same one twice.
        void change((d) => {
          const i = d.calls.length - 1;
          const next = i >= 0 ? d.participants.find((p) => d.results[p][i] === null) : undefined;
          return next ? { ...d, results: { ...d.results, [next]: d.results[next].map((r, j) => (j === i ? key === "j" : r)) } } : d;
        });
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (complete) void save();
      }
    };
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // The one question on screen: who's next on the called plate.
  const asking = last >= 0 ? draft.participants.find((p) => draft.results[p][last] === null) : undefined;
  const question =
    last < 0
      ? "Welke schijf roept de scheidsrechter?"
      : asking
        ? `${entryName(state, asking)} op ${label(draft.calls[last].targetId)}: raak of mis?`
        : complete
          ? tiedAfter.length
            ? "Nog gelijk. Opslaan, dan opnieuw tussen hen."
            : "Beslist. Sla de afkamping op."
          : "Roep de volgende schijf.";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 pb-8 pt-4 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-1">
        <div className="flex flex-col gap-1">
          <h2 className="text-[1.75rem] font-semibold tracking-[-0.02em] sm:text-[2rem]">Afkamping · {groupName(state, draft.rankCode)}</h2>
          <span className="text-[0.9375rem] text-muted">
            {draft.stage ? `Grens ${cutLabel(state, draft.stage)}` : "Gedeelde plaats"} · {draft.participants.map((p) => entryShortName(state, p)).join(", ")}
          </span>
        </div>
        <span className="text-[0.9375rem] font-semibold text-muted">
          {draft.calls.length} van {setup.targets.length} schijven geroepen
        </span>
      </div>
      {/* Phone: the rack goes under the scoring. */}
      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[minmax(0,1fr)_clamp(18rem,30vw,25rem)]">
        <Panel className="flex min-w-0 flex-col gap-5 px-5 py-6 sm:px-7">
          <div className="flex flex-col gap-1">
            <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">Nu</span>
            <span role="status" className="text-[1.5rem] font-semibold leading-snug tracking-[-0.01em] sm:text-[1.75rem]">
              {question}
            </span>
          </div>
          <div className="overflow-x-auto">
            <div className="flex items-center border-b border-divider pb-2.5 text-[0.8125rem] font-semibold text-muted">
              <span className="min-w-[10rem] flex-1">Schutter</span>
              {draft.calls.map((c, i) => (
                <span key={c.targetId} className={`flex-none text-center ${i === last ? "w-[13.5rem] text-ink" : "w-14"}`}>
                  {label(c.targetId)}
                </span>
              ))}
              <span className="w-20 flex-none text-right">Punten</span>
            </div>
            {draft.participants.map((p) => (
              <div key={p} className={`-mx-3 flex min-h-[4.5rem] items-center rounded-2xl border-b px-3 last:border-b-0 ${p === asking ? "border-transparent bg-yellow-light" : "border-divider"}`}>
                <span className="min-w-[10rem] flex-1 text-lg font-semibold">{entryName(state, p)}</span>
                {draft.calls.map((c, i) => {
                  const v = draft.results[p][i];
                  return (
                    <div key={c.targetId} className={`flex flex-none justify-center ${i === last ? "w-[13.5rem]" : "w-14"}`}>
                      {i === last ? (
                        <div className="flex gap-2">
                          <ResultButton on={v === true} hit onClick={() => mark(p, i, true)}>
                            Raak
                          </ResultButton>
                          <ResultButton on={v === false} onClick={() => mark(p, i, false)}>
                            Mis
                          </ResultButton>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => mark(p, i, !v)}
                          aria-label={`${label(c.targetId)}: ${v ? "raak" : "mis"}, aanpassen`}
                          className={`grid size-11 cursor-pointer place-items-center rounded-full text-base font-bold ${v ? "bg-ink text-yellow" : "bg-fill text-faint"}`}
                        >
                          {v ? "✓" : "✗"}
                        </button>
                      )}
                    </div>
                  );
                })}
                <span className="w-20 flex-none text-right text-[2rem] font-bold tabular-nums">{iterationScore(asIteration, p)}</span>
              </div>
            ))}
          </div>
          {tiedAfter.length > 0 && (
            <span className="rounded-xl bg-yellow-light px-4 py-3 text-[0.9375rem] font-semibold">
              Nog gelijk tussen {tiedAfter.map((p) => entryName(state, p)).join(" & ")}. Na opslaan kamp je opnieuw af tussen hen, of kies daar &ldquo;Niet
              afkampen&rdquo;.
            </span>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-divider pt-5">
            <button
              type="button"
              onClick={save}
              disabled={!complete}
              className="flex cursor-pointer items-center gap-3 rounded-full bg-yellow px-7 py-4 text-lg font-bold hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {decidedEarly ? "Afkamping opslaan · beslist" : tiedAfter.length ? "Opslaan · nog gelijk" : "Afkamping opslaan"}
              <span aria-hidden className="text-xl leading-none touch:hidden">
                ↵
              </span>
            </button>
            <Pill tone="outline" size="lg" onClick={undoCall} disabled={draft.calls.length === 0}>
              Laatste schijf terugnemen
            </Pill>
            <button type="button" onClick={cancel} className="ml-auto cursor-pointer px-2 text-[0.9375rem] font-semibold underline underline-offset-4">
              Annuleren
            </button>
          </div>
          {why && <span className="-mt-2 text-[0.9375rem] text-muted">{why}</span>}
          <span className="-mt-2 text-[0.8125rem] text-faint touch:hidden">J raak · N mis (volgende schutter) · Enter opslaan</span>
        </Panel>
        <Panel className="flex flex-col gap-4 px-5 py-6 sm:px-6">
          <div className="flex flex-col gap-1">
            <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">Schijf roepen</span>
            <span className="text-[0.9375rem] text-muted">
              {blocked ? "Eerst raak of mis voor iedereen." : remaining.length === 0 ? "Alle schijven zijn geroepen." : "Tik de schijf die de scheidsrechter roept."}
            </span>
          </div>
          {/* The rack as it stands: tap a plate to call it. */}
          <div className="flex flex-col gap-4 py-2">
            {plateRows(setup).map((row, r) => (
              <div key={r} className="flex items-end justify-center gap-3">
                {row.map((t) => {
                  const isLast = last >= 0 && draft.calls[last].targetId === t.id;
                  const was = called.has(t.id) && !isLast;
                  const d = Math.max(3.25, (t.sizeMm * 0.55) / 16);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => call(t.id)}
                      disabled={called.has(t.id) || blocked}
                      aria-label={`Schijf ${t.label}, ${t.points} punten${isLast ? ", nu geroepen" : was ? ", geweest" : ""}`}
                      className="group flex cursor-pointer flex-col items-center gap-1.5 disabled:cursor-default"
                    >
                      <Plate
                        size={`${d.toFixed(3)}rem`}
                        fontSize={`${Math.max(0.9375, d * 0.34).toFixed(3)}rem`}
                        look={{
                          background: isLast ? "var(--yellow)" : was ? "var(--fill)" : "var(--surface)",
                          color: was ? "var(--faint)" : "var(--ink)",
                          borderColor: isLast ? "var(--ink)" : was ? "var(--fill)" : blocked ? "var(--border)" : "var(--plate)",
                        }}
                      >
                        {was ? "✓" : t.points}
                      </Plate>
                      <span className={`text-xs font-semibold ${isLast ? "text-ink" : "text-muted"}`}>{isLast ? "nu" : was ? "geweest" : t.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="flex items-baseline justify-between border-t border-divider pt-4">
            <span className="text-[0.9375rem] font-semibold">Nog op het rek</span>
            <span className="text-xl font-bold tabular-nums">{left} punten</span>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function ResultButton({ on, hit, onClick, children }: { on: boolean; hit?: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`h-12 w-[6.25rem] cursor-pointer rounded-full border-2 text-base font-bold transition ${
        on ? (hit ? "border-ink bg-ink text-yellow" : "border-ink bg-ink text-white") : "border-border bg-surface hover:border-ink"
      }`}
    >
      {children}
    </button>
  );
}

function History() {
  const { id, state } = useComp();
  // The afkamping whose "Verwijderen" asks for a second tap: its hits are gone after that.
  const [removing, setRemoving] = useState<string | null>(null);
  if (state.shootoffs.length === 0 && state.waivedTies.length === 0) return null;
  return (
    <Panel size="md" className="flex flex-col gap-1 px-5 py-[1.125rem]">
      <div className="pb-2 text-[0.9375rem] font-semibold">Gespeelde afkampingen</div>
      {state.shootoffs.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-divider py-2.5 text-sm">
          <Tag>{groupName(state, s.rankCode)}</Tag>
          <span className="min-w-[min(12rem,100%)] flex-1 font-medium">{s.participants.map((p) => `${entryName(state, p)} ${iterationScore(s, p)}`).join(" · ")}</span>
          {removing === s.id ? (
            <span className="flex items-center gap-2 text-xs font-semibold">
              Deze afkamping wissen?
              <button
                type="button"
                onClick={() => (setRemoving(null), emit(id, "shootoff.cleared", { iterationId: s.id }))}
                className="cursor-pointer rounded-full bg-error px-2.5 py-1 text-white"
              >
                Ja, wissen
              </button>
              <button type="button" onClick={() => setRemoving(null)} className="cursor-pointer text-muted hover:text-ink">
                Nee
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setRemoving(s.id)} className="cursor-pointer text-xs font-semibold text-muted hover:text-error">
              Verwijderen
            </button>
          )}
        </div>
      ))}
      {state.waivedTies.map((w) => (
        <div key={w.participants.join()} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-divider py-2.5 text-sm">
          <Tag>{groupName(state, w.rankCode)}</Tag>
          <span className="min-w-[min(12rem,100%)] flex-1 font-medium">
            {w.participants.map((p) => entryName(state, p)).join(" & ")} <span className="font-normal text-muted">· niet afgekampt, gedeelde plaats</span>
          </span>
          <button
            type="button"
            onClick={() => emit(id, "shootoff.waived", { rankCode: w.rankCode, participants: w.participants, waived: false })}
            className="cursor-pointer text-xs font-semibold text-muted hover:text-ink"
          >
            Toch afkampen
          </button>
        </div>
      ))}
    </Panel>
  );
}
