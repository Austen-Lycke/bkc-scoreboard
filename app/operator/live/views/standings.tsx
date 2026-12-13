"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  competitionProgress,
  competitionSchedule,
  entryName,
  entryShortName,
  groupOfRank,
  knockoutPlan,
  knockoutRounds,
  groupsInShootingOrder,
  cardsDay,
  onTheLine,
  passColumns,
  passLabel,
  passOf,
  setupFor,
  shootsPass,
  roundName,
  standingsFor,
  type CompetitionState,
} from "@/lib/competition";
import { emit } from "@/lib/offline/store";
import { achievableScores, advanceCount, passKey, scorePass, type Setup, type TieState } from "@/lib/scoring";
import { useComp, useNav } from "../context";
import { OPERATOR_HIT, OPERATOR_OPEN, Plate, plateRows } from "@/components/plates";
import { andList, Empty, Pill, Tag } from "@/components/ui";

const TIE_TAG: Record<TieState, { label: string; tone: "fill" | "error" | "good" } | null> = {
  none: null,
  shared: { label: "gelijk", tone: "fill" },
  pending: { label: "afkamping nodig", tone: "error" },
  resolved: { label: "na afkamping", tone: "good" },
  waived: { label: "gedeelde plaats", tone: "fill" },
};

/** Standings per group (rank) with every pass; click a pass to correct it. */
export function StandingsView() {
  const { state, live } = useComp();
  const { goTo } = useNav();
  const ranks = groupsInShootingOrder(state).filter((r) => standingsFor(state, r.code).rows.length > 0);
  const schedule = useMemo(() => competitionSchedule(state), [state]);
  const progress = useMemo(() => competitionProgress(state, schedule), [state, schedule]);

  // The phase on the line now (or the heat the operator jumped to): those cells are live. A cards day:
  // every series of the beurt on the line, scored once its cards are typed in Kaarten.
  const cards = cardsDay(state);
  const { heatIndex, phaseIndex } = onTheLine(state, schedule, progress, live);
  const heat = heatIndex === null ? null : schedule[heatIndex];
  const onLine = !heat || phaseIndex === null ? [] : cards ? heat.phases.flat() : (heat.phases[Math.min(phaseIndex, heat.phases.length - 1)] ?? []);

  const [rankCode, setRankCode] = useState(() => (heat && ranks.some((r) => r.code === heat.groupCode) ? heat.groupCode : ranks[0]?.code));
  const [editing, setEditing] = useState<{ entryId: string; round: number; knockdown: number } | null>(null);

  if (ranks.length === 0 || !rankCode) {
    return (
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-8 pt-2 sm:px-8">
        <Empty>Nog geen schutters.</Empty>
      </div>
    );
  }
  const standings = standingsFor(state, rankCode);
  const cols = passColumns(state, rankCode);
  const blocked = state.format.knockout ? knockoutPlan(state, rankCode).blocked : null;
  const cutTie = new Set(blocked?.group ?? []);
  const lastCutRow = standings.rows.reduce((last, r, i) => (cutTie.has(r.entryId) ? i : last), -1);
  const cutPlace = standings.rows.find((r) => cutTie.has(r.entryId))?.position;

  // The columns grouped under one heading: Ronde 1, Ronde 2, Halve finale, Finale.
  const heads: { label: string; span: number }[] = [];
  for (const c of cols) {
    const label = c.head === "HF" ? "Halve finale" : c.head.startsWith("F") ? "Finale" : `Ronde ${c.head.slice(1)}`;
    if (heads.at(-1)?.label === label) heads.at(-1)!.span++;
    else heads.push({ label, span: 1 });
  }
  const firstOfHead = new Set(heads.reduce<number[]>((starts, h, i) => [...starts, i === 0 ? 0 : starts[i - 1] + heads[i - 1].span], []));
  const subOf = (c: (typeof cols)[number]) => c.sub || `reeks ${c.head.slice(1)}`;
  const grid = { gridTemplateColumns: `3.5rem minmax(var(--name-col), 1fr) repeat(${cols.length}, 4.75rem) 6rem 10.5rem` };
  // Place and name stay put while the passes scroll sideways (phone, upright tablet).
  const pinned = "sticky z-[1] self-stretch flex items-center";
  const active = (code: string) => standingsFor(state, code).rows.filter((r) => !r.withdrawn).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-8 pt-4 sm:px-8">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div role="tablist" aria-label="Groep" className="flex gap-0.5 rounded-full border-[0.09375rem] border-border bg-surface p-1">
          {ranks.map((r) => {
            const on = r.code === rankCode;
            return (
              <button
                key={r.code}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setRankCode(r.code)}
                className={`flex cursor-pointer items-baseline gap-2 rounded-full px-5 py-2 text-base font-semibold ${on ? "bg-ink text-white" : "text-ink hover:bg-hover"}`}
              >
                {r.name}
                <span className={`text-[0.8125rem] font-medium ${on ? "text-white/70" : "text-muted"}`}>{active(r.code)}</span>
              </button>
            );
          })}
        </div>
        <span className="min-w-0 flex-1 text-[0.9375rem] text-muted">{groupLine(state, rankCode)}</span>
        <span className="text-[0.8125rem] text-faint">
          <span className="touch:hidden">Klik</span>
          <span className="hidden touch:inline">Tik</span> op een score om ze aan te passen
        </span>
      </div>
      <div className="overflow-x-auto rounded-[1.5rem] border border-border bg-surface">
        {/* A narrower name column on a phone leaves room for a pass or two beside it. */}
        <div className="[--name-col:7.5rem] sm:[--name-col:11rem]" style={{ minWidth: `${48 + (cols.length - 4) * 4.75}rem` }}>
          <div className="grid items-end border-b border-divider bg-background pb-2.5 pt-3 text-[0.8125rem] font-semibold text-muted" style={grid}>
            <span className={`${pinned} left-0 row-span-2 bg-background pl-5`}>Pl.</span>
            <span className={`${pinned} left-[3.5rem] row-span-2 bg-background`}>Schutter</span>
            {heads.map((h, i) => (
              <span key={h.label} className={`pb-0.5 text-center text-ink ${i > 0 ? "border-l border-divider" : ""}`} style={{ gridColumn: `span ${h.span}` }}>
                {h.label}
              </span>
            ))}
            <span className="row-span-2 text-right">Totaal</span>
            <span className="row-span-2" />
            {cols.map((c, i) => (
              <span key={`${c.round}${c.knockdown}`} className={`text-center font-normal ${firstOfHead.has(i) && i > 0 ? "border-l border-divider" : ""}`}>
                {subOf(c)}
              </span>
            ))}
          </div>
          {standings.rows.map((row, i) => {
            const tie = cutTie.has(row.entryId) ? "pending" : row.tie;
            const tag = row.withdrawn ? ({ label: "afgehaakt", tone: "muted" } as const) : TIE_TAG[tie];
            const bg = tie === "pending" ? "bg-[#fdf3ef]" : "bg-surface";
            return (
              <div key={row.entryId}>
                <div className={`grid min-h-[3.5rem] items-center border-t border-divider ${bg} ${row.withdrawn ? "text-faint" : ""}`} style={grid}>
                  <span className={`${pinned} left-0 ${bg} pl-5 text-xl font-semibold tabular-nums`}>{row.position ?? "–"}</span>
                  <span className={`${pinned} left-[3.5rem] ${bg} min-w-0 pr-2 text-[1.0625rem] font-semibold`}>
                    <span className="truncate">{entryName(state, row.entryId)}</span>
                  </span>
                  {cols.map(({ round: r, knockdown: k, ...c }, ci) => {
                    const key = `${r}${k}`;
                    const edge = firstOfHead.has(ci) && ci > 0 ? "border-l border-divider" : "";
                    // Knockout rounds are only for those who went on.
                    if (!shootsPass(state, row.entryId, r)) {
                      return (
                        <span key={key} className={`self-stretch content-center text-center text-plate ${edge}`}>
                          –
                        </span>
                      );
                    }
                    const pass = passOf(state, row.entryId, r, k);
                    const setup = setupFor(state, rankCode, r);
                    const isLive = !!heat && heat.round === r && onLine.some((s) => s.entryId === row.entryId && s.knockdown === k);
                    const liveScore =
                      setup.entry === "points" ? (pass?.score ?? "–") : scorePass(setup, live?.drafts[passKey(row.entryId, r, k)] ?? pass?.hits ?? []);
                    const tone = isLive ? "bg-yellow text-ink" : pass?.edited ? "bg-ink text-white" : pass ? "text-ink" : "text-plate";
                    const name = passLabel({ round: r, knockdown: k, ...c });
                    return (
                      <span key={key} className={`flex self-stretch items-center ${edge}`}>
                        <button
                          type="button"
                          onClick={() =>
                            isLive && !(cards && pass) ? goTo(cards ? "cards" : "scoring", k) : setEditing({ entryId: row.entryId, round: r, knockdown: k })
                          }
                          aria-label={isLive ? `${name}: wordt nu geschoten` : `${name} aanpassen`}
                          title={pass?.note ? `Aangepast: ${pass.note}` : undefined}
                          className={`mx-1 flex h-11 w-full cursor-pointer items-center justify-center gap-[0.3125rem] rounded-xl text-lg font-semibold tabular-nums hover:outline-[0.09375rem] hover:outline-ink ${tone}`}
                        >
                          {isLive ? liveScore : pass ? pass.score : "–"}
                          {isLive && <span className="text-[0.625rem] font-bold tracking-[0.04em]">NU</span>}
                        </button>
                      </span>
                    );
                  })}
                  <span className="text-right text-[1.75rem] font-bold tracking-[-0.02em] tabular-nums">{row.total}</span>
                  <span className="flex justify-end pr-4">
                    {tag && (
                      <Tag tone={tag.tone} size="lg">
                        {tag.label}
                      </Tag>
                    )}
                  </span>
                </div>
                {i === lastCutRow && blocked && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t-2 border-ink bg-yellow-light px-5 py-3.5">
                    <span className="min-w-0 flex-1 text-[0.9375rem] font-semibold">
                      ↑ Grens {cutName(state, blocked.stage)}: {andList(blocked.group.map((e) => entryShortName(state, e)))} staan gelijk
                      {cutPlace ? ` op plaats ${cutPlace}` : ""} → afkamping.
                    </span>
                    <Pill tone="outline-ink" size="lg" onClick={() => goTo("shootoff")}>
                      Naar afkamping →
                    </Pill>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 px-1 text-[0.875rem] text-muted">
        <span className="flex items-center gap-2">
          <span className="size-3.5 rounded bg-yellow" />
          wordt nu geschoten
        </span>
        <span className="flex items-center gap-2">
          <span className="size-3.5 rounded bg-ink" />
          met de hand aangepast
        </span>
        <span>– nog niet geschoten</span>
      </div>
      {editing && <PassEditor key={`${editing.entryId}${editing.round}${editing.knockdown}`} {...editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** "0, 10, 20, 30, 40, 50", or the plates when there are many possible scores. */
function scoresText(setup: Setup): string {
  const scores = [...achievableScores(setup)].sort((a, b) => a - b);
  return scores.length <= 12 ? scores.join(", ") : `${setup.targets.map((t) => t.points).join("·")}`;
}

/** Which next stage a tie on a cut line ("cut:N", after round N) holds up. */
function cutName(state: CompetitionState, stage: string): string {
  const round = Number(stage.slice(4));
  const { semi, finalStart } = knockoutRounds(state);
  if (round + 1 === semi) return "halve finale";
  if (round + 1 === finalStart) return "finale";
  return "volgende finalereeks";
}

/** One line on where a group stands: what's shot, and who goes on. */
function groupLine(state: CompetitionState, groupCode: string): string {
  const ko = state.format.knockout;
  const standings = standingsFor(state, groupCode);
  const active = standings.rows.filter((r) => !r.withdrawn).length;
  if (!ko || (!ko.semifinal && !ko.final)) return standings.complete ? "Alle passages geschoten" : `${active} schutters`;
  const plan = knockoutPlan(state, groupCode);
  if (plan.blocked) return `Gelijk op de grens van de ${cutName(state, plan.blocked.stage)}: eerst afkampen`;
  if (plan.done) return "Alles geschoten";
  if (plan.heats.length === 0) return `Na de kwalificatie gaan de beste ${advanceCount(active, ko.podium)} door naar de ${ko.semifinal ? "halve finale" : "finale"}`;
  const { semi } = knockoutRounds(state);
  return plan.heats.every((h) => h.round === semi) ? "Halve finale" : "Finale";
}

function PassEditor({ entryId, round, knockdown, onClose }: { entryId: string; round: number; knockdown: number; onClose: () => void }) {
  const { id, state } = useComp();
  const entry = state.entries.get(entryId)!;
  const setup = setupFor(state, groupOfRank(state, entry.rankCode), round);
  const points = setup.entry === "points";
  const existing = passOf(state, entryId, round, knockdown);
  const [hits, setHits] = useState<string[]>(existing?.hits ?? []);
  // A setup scored in points (WSA): the score as typed from the scorecard.
  const [typed, setTyped] = useState(existing ? String(existing.score) : "");
  const typedScore = typed.trim() === "" ? null : Number(typed);
  const typedOk = typedScore !== null && achievableScores(setup).has(typedScore);
  // Why it was corrected: optional, kept with the pass for questions afterwards.
  const [note, setNote] = useState(existing?.note ?? "");

  async function save() {
    if (points && !typedOk) return;
    const reason = note.trim() ? { note: note.trim() } : {};
    await emit(id, "pass.recorded", points ? { entryId, round, knockdown, hits: [], score: typedScore!, ...reason } : { entryId, round, knockdown, hits, ...reason });
    onClose();
  }

  // Esc closes. Enter saves, also right after clicking a plate (the click leaves the focus on it, and
  // Enter would toggle that plate back); on Annuleren or Passage wissen it presses that button.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "Enter" && !(e.target instanceof Element && e.target.closest("[data-keep-enter], textarea"))) {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function clear() {
    await emit(id, "pass.cleared", { entryId, round, knockdown });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-30 grid overflow-y-auto bg-ink/35 p-3 [place-items:safe_center] sm:p-5" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Passage aanpassen"
        onClick={(e) => e.stopPropagation()}
        className="box-border flex w-[min(37.5rem,100%)] flex-col gap-1 rounded-[2rem] bg-surface px-6 py-6 shadow-[0_1.5rem_4rem_rgba(20,20,20,0.25)] sm:px-8 sm:py-8"
      >
        <span className="text-[0.9375rem] text-muted first-letter:uppercase">
          {roundName(state, round)} · {state.format.rotate ? `knockdown ${knockdown}` : `reeks ${knockdown}`}
        </span>
        <span className="text-[2rem] font-semibold tracking-[-0.02em]">{entryName(state, entryId)}</span>
        {points ? (
          <div className="flex flex-col gap-2.5 py-6">
            <label htmlFor="pass-score" className="text-[0.9375rem] font-semibold">
              Punten van de reeks
            </label>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <input
                id="pass-score"
                autoFocus
                inputMode="numeric"
                value={typed}
                onChange={(e) => setTyped(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                aria-invalid={typed !== "" && !typedOk}
                className={`h-[4.5rem] w-36 rounded-2xl border-[0.1875rem] px-5 text-[2.5rem] font-bold tabular-nums outline-none ring-yellow focus:ring-4 ${
                  typed !== "" && !typedOk ? "border-error bg-error-light text-error" : "border-ink bg-yellow-light"
                }`}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-lg font-semibold">{existing ? `was ${existing.score}` : "nog niet geschoten"}</span>
                <span className={`text-[0.9375rem] ${typed !== "" && !typedOk ? "font-semibold text-error" : "text-muted"}`}>
                  {typed !== "" && !typedOk ? `${typed} kan niet op ${setup.name}` : `Kan: ${scoresText(setup)}`}
                </span>
              </span>
            </div>
          </div>
        ) : (
          <>
          {/* Plates at their size, smaller only when the dialog is narrower (phone). */}
          <div className="@container flex flex-col gap-4 py-[1.375rem]">
            {plateRows(setup).map((row, r) => (
              <div key={r} className="flex items-end justify-center gap-[min(0.875rem,3cqw)]">
                {row.map((t) => {
                  const hit = hits.includes(t.id);
                  const d = Math.max(2.75, (t.sizeMm * 0.62) / 16);
                  const c = t.sizeMm * 0.2;
                  return (
                    <Plate
                      key={t.id}
                      size={`max(2.75rem, min(${d.toFixed(3)}rem, ${c.toFixed(2)}cqw))`}
                      fontSize={`max(0.875rem, min(${(d * 0.34).toFixed(3)}rem, ${(c * 0.34).toFixed(2)}cqw))`}
                      look={hit ? OPERATOR_HIT : OPERATOR_OPEN}
                      label={`${t.label} (${t.points} ptn)${hit ? ", geraakt" : ""}`}
                      onClick={() => setHits((h) => (h.includes(t.id) ? h.filter((x) => x !== t.id) : [...h, t.id]))}
                    >
                      {t.points}
                    </Plate>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="flex items-baseline gap-[0.875rem] border-t border-divider pt-[0.875rem]">
            <span className="text-[3.5rem] font-semibold leading-[0.9] tracking-[-0.03em] tabular-nums">{scorePass(setup, hits)}</span>
            <span className="text-[0.9375rem] text-muted">{existing ? `was ${existing.score}` : "nog niet geschoten"}</span>
          </div>
          </>
        )}
        <label className="flex flex-col gap-2 text-[0.9375rem] font-semibold">
          Reden (optioneel)
          <input
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 200))}
            placeholder="bv. scorekaart nagekeken met de jury"
            className="rounded-2xl border-[0.09375rem] border-border bg-background px-4 py-3 text-base font-normal outline-none focus:border-ink"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 pt-6">
          {existing && (
            <Pill tone="danger-outline" data-keep-enter size="lg" className="border-error" onClick={clear}>
              {points ? "Reeks wissen" : "Passage wissen"}
            </Pill>
          )}
          <button type="button" data-keep-enter onClick={onClose} className="ml-auto cursor-pointer px-2 text-[0.9375rem] font-semibold underline underline-offset-4">
            Annuleren
          </button>
          <button
            type="button"
            onClick={save}
            disabled={points && !typedOk}
            className="flex cursor-pointer items-center gap-2.5 rounded-full bg-yellow px-7 py-3.5 text-lg font-bold hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Opslaan
            <span aria-hidden className="touch:hidden">
              ↵
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
