import {
  advanceCount,
  advanceCountWsa,
  buildSchedule,
  cutAt,
  cutWithTies,
  dropCount,
  fullName,
  groupHeats,
  nextFinalStep,
  passKey,
  publicDisplayName,
  rankByTotal,
  rankStandings,
  reverseRankingOrder,
  scheduleProgress,
  sortRanks,
  WSA_FINAL_STEPS,
  type GroupDef,
  type Heat,
  type RankDef,
  type RankStandings,
  type ScheduleProgress,
} from "@/lib/scoring";
import { groupOfRank, groupsOf, knockoutOf, knockoutRounds, seriesIn, setupFor, type CompetitionState, type Entry } from "./state";

/** Read-only views on the competition state, shared by the operator screen and the TV. */

export const ranksInShootingOrder = (state: CompetitionState): RankDef[] => sortRanks(state.snapshot.ranks);

/** The groups that shoot and are ranked apart, Junior first: the ranks, or Junior / Volwassenen on a WSA day. */
export const groupsInShootingOrder = (state: CompetitionState): GroupDef[] => groupsOf(state);

export function rankName(state: CompetitionState, rankCode: string): string {
  return state.snapshot.ranks.find((r) => r.code === rankCode)?.name ?? rankCode;
}

export function groupName(state: CompetitionState, groupCode: string): string {
  return groupsOf(state).find((g) => g.code === groupCode)?.name ?? rankName(state, groupCode);
}

/** Compact rank label for chips: "3de klasse" → "3de", "Ereklasse" → "Ere". */
export const rankShortName = (name: string) => name.replace(/\s*klasse$/i, "") || name;

/** Entries of one club rank (check-in lists them per rank, also on a WSA day). */
export function entriesOfRank(state: CompetitionState, rankCode: string, { includeWithdrawn = false } = {}): Entry[] {
  return [...state.entries.values()].filter((e) => e.rankCode === rankCode && (includeWithdrawn || !e.withdrawn));
}

export function entriesOfGroup(state: CompetitionState, groupCode: string, { includeWithdrawn = false } = {}): Entry[] {
  const ranks = new Set(groupsOf(state).find((g) => g.code === groupCode)?.rankCodes ?? [groupCode]);
  return [...state.entries.values()].filter((e) => ranks.has(e.rankCode) && (includeWithdrawn || !e.withdrawn));
}

export function entryName(state: CompetitionState, entryId: string): string {
  const entry = state.entries.get(entryId);
  const shooter = entry && state.shooters.get(entry.shooterId);
  return shooter ? fullName(shooter) : "Onbekend";
}

/** "Pieter D.": for tight spots on the operator screen. */
export function entryShortName(state: CompetitionState, entryId: string): string {
  const entry = state.entries.get(entryId);
  const shooter = entry && state.shooters.get(entry.shooterId);
  return shooter ? publicDisplayName(shooter, true) : "Onbekend";
}

/** The automatic order: reverse season ranking, random for shooters without season points. */
export function autoOrder(state: CompetitionState, groupCode: string): string[] {
  const entries = entriesOfGroup(state, groupCode);
  const entryByShooter = new Map(entries.map((e) => [e.shooterId, e.entryId]));
  const points = new Map(Object.entries(state.snapshot.seasonPoints));
  const seed = `${state.snapshot.competition.id}:${groupCode}`;
  return reverseRankingOrder([...entryByShooter.keys()], points, seed).map((shooterId) => entryByShooter.get(shooterId)!);
}

/**
 * The order a group shoots in: the stored order (once set or frozen at the start of round 1) without
 * removed/withdrawn shooters. Late arrivals go at the end, so heats that already shot stay intact.
 */
export function effectiveOrder(state: CompetitionState, groupCode: string): string[] {
  const auto = autoOrder(state, groupCode);
  const stored = state.orders.get(groupCode);
  if (!stored) return auto;
  const active = new Set(auto);
  const kept = stored.entryIds.filter((id) => active.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...auto.filter((id) => !keptSet.has(id))];
}

/** One group's semi-final and final as far as they're known, and how far each shooter got. */
export interface KnockoutPlan {
  heats: Heat[];
  /** A tie on a cut line: nobody goes on until an afkamping with this `stage` settles it. */
  blocked: { stage: string; group: string[] } | null;
  /** How far each shooter got (0 qualification, 1 semi-final, 2 final, +1 per final series survived). */
  bands: Map<string, number>;
  /** Every stage of the group is shot: the standings are final (up to afkamping). */
  done: boolean;
}

// The state is rebuilt on every change and never mutated after buildState, so plans can be cached on it.
const planCache = new WeakMap<CompetitionState, Map<string, KnockoutPlan>>();

/**
 * Who shoots the semi-final and every final step of a group. Each stage appears once the one before is
 * fully shot; see `KnockoutFormat` for who goes on. Frames go by running total, the leader on KD 1.
 */
export function knockoutPlan(state: CompetitionState, groupCode: string): KnockoutPlan {
  const cached = planCache.get(state)?.get(groupCode);
  if (cached) return cached;
  const plan = buildKnockoutPlan(state, groupCode);
  if (!planCache.has(state)) planCache.set(state, new Map());
  planCache.get(state)!.set(groupCode, plan);
  return plan;
}

function buildKnockoutPlan(state: CompetitionState, groupCode: string): KnockoutPlan {
  const ko = knockoutOf(state, groupCode);
  const { rounds } = state.snapshot.competition;
  const active = entriesOfGroup(state, groupCode).map((e) => e.entryId);
  const bands = new Map(active.map((id) => [id, 0]));
  const plan: KnockoutPlan = { heats: [], blocked: null, bands, done: false };

  const passesOf = new Map<string, { round: number; score: number }[]>();
  for (const p of state.passes.values()) passesOf.set(p.entryId, [...(passesOf.get(p.entryId) ?? []), p]);
  const shotIn = (id: string, round: number) => (passesOf.get(id) ?? []).filter((p) => p.round === round).length;
  const totalUpTo = (round: number) => (id: string) => (passesOf.get(id) ?? []).reduce((n, p) => (p.round <= round ? n + p.score : n), 0);
  const settled = (round: number) => state.shootoffs.filter((s) => s.rankCode === groupCode && s.stage === `cut:${round}`);
  const ranked = (ids: string[], round: number) => rankByTotal(ids, totalUpTo(round), settled(round));

  const qualified = active.length > 0 && active.every((id) => {
    for (let r = 1; r <= rounds; r++) if (shotIn(id, r) < seriesIn(state, r, groupCode)) return false;
    return true;
  });
  if (!ko) return { ...plan, done: qualified };
  if (!qualified) return plan;

  const { semi, finalStart } = knockoutRounds(state);
  const heats = (round: number, ids: string[], series: number) =>
    groupHeats({ round, groupCode, order: ids, lanes: state.format.lanes, series, rotate: false });
  const wsa = ko.rules === "wsa";
  let field = active;
  let lastRound = rounds;

  /** The best `keep` of `field` after `round`, or null when a tie on the line blocks the cut. */
  const best = (keep: number, round: number): string[] | null => {
    const cut = cutAt(ranked(field, round), keep);
    if ("tie" in cut) {
      plan.blocked = { stage: `cut:${round}`, group: cut.tie };
      return null;
    }
    return cut.through;
  };
  /** The best half after `lastRound`. WSA: whoever is level with the last one goes on too, so it never blocks. */
  const bestHalf = () =>
    wsa
      ? cutWithTies(rankByTotal(field, totalUpTo(lastRound), []), advanceCountWsa(field.length, ko.podium))
      : best(advanceCount(field.length, ko.podium), lastRound);
  /** How many shoot the final series after this one, or null when it was the last. */
  const nextSeries = (n: number) => (wsa ? nextFinalStep(n) : n <= ko.podium ? null : n - dropCount(n, ko.dropPerStep, ko.podium));

  if (semi !== null) {
    const through = bestHalf();
    if (!through) return plan;
    for (const id of through) bands.set(id, 1);
    plan.heats.push(...heats(semi, through, ko.semiSeries));
    if (!through.every((id) => shotIn(id, semi) >= ko.semiSeries)) return plan;
    field = through;
    lastRound = semi;
  }

  if (finalStart !== null) {
    // WSA: everyone who shot the semi-final is in the final. The half is only cut once, also without a semi-final.
    if (!wsa || semi === null) {
      const through = bestHalf();
      if (!through) return plan;
      field = through;
    }
    if (wsa && field.length > WSA_FINAL_STEPS[0]) {
      const through = best(WSA_FINAL_STEPS[0], lastRound);
      if (!through) return plan;
      field = through;
    }
    for (let round = finalStart, band = 2; ; round++, band++) {
      for (const id of field) bands.set(id, band);
      plan.heats.push(...heats(round, ranked(field, round - 1).flat(), 1));
      if (!field.every((id) => shotIn(id, round) >= 1)) return plan;
      const keep = nextSeries(field.length);
      if (keep === null) break;
      const through = best(keep, round);
      if (!through) return plan;
      field = through;
    }
  }
  return { ...plan, done: true };
}

export function competitionSchedule(state: CompetitionState): Heat[] {
  const groups = groupsOf(state);
  const qualification = buildSchedule({
    groupOrder: groups.map((g) => g.code),
    ordersByGroup: Object.fromEntries(groups.map((g) => [g.code, effectiveOrder(state, g.code)])),
    rounds: state.snapshot.competition.rounds,
    format: state.format,
    seriesOf: (round, groupCode) => seriesIn(state, round, groupCode),
  });
  if (!state.format.knockout) return qualification;
  // The semi-finals of every group, then the finals group by group.
  const { semi } = knockoutRounds(state);
  const plans = groups.map((g) => knockoutPlan(state, g.code));
  return [
    ...qualification,
    ...plans.flatMap((p) => p.heats.filter((h) => h.round === semi)),
    ...plans.flatMap((p) => p.heats.filter((h) => h.round !== semi)),
  ];
}

export const donePassKeys = (state: CompetitionState) => new Set(state.passes.keys());

export function competitionProgress(state: CompetitionState, schedule = competitionSchedule(state)): ScheduleProgress {
  return scheduleProgress(schedule, donePassKeys(state));
}

/**
 * A day scored from cards (WSA): the operator types the scores after the beurt, so the line can run
 * ahead of the typing. A day scored on the plates (Spanish) follows the scores.
 */
export function cardsDay(state: Pick<CompetitionState, "snapshot" | "format">): boolean {
  const group = groupsOf(state)[0]?.code;
  return !!group && setupFor(state, group, 1).entry === "points";
}

/** The beurt the operator put on the line (a cards day). `index` finds it back when a withdrawal changed its key. */
export interface LinePointer {
  heatKey: string;
  index?: number;
}

/**
 * Where the line is on a cards day: the beurt the operator put there, but never behind the first
 * beurt with open cards (once those are all in, the line follows the scores again). Null once
 * everything is in.
 */
export function lineHeatIndex(schedule: readonly Heat[], progress: ScheduleProgress, line: LinePointer | null | undefined): number | null {
  if (progress.heatIndex === null) return null;
  if (!line || schedule.length === 0) return progress.heatIndex;
  let at = schedule.findIndex((h) => heatKey(h) === line.heatKey);
  if (at < 0) at = line.index ?? -1;
  return Math.max(progress.heatIndex, Math.min(at, schedule.length - 1));
}

/**
 * The heat on the line, as the operator screen, the TV and the website show it. A cards day: the line
 * pointer. Otherwise the next heat to score, or the one the operator jumped to (`focus`).
 */
export function onTheLine(
  state: CompetitionState,
  schedule: readonly Heat[],
  progress: ScheduleProgress,
  live: { focus?: { heatKey: string; phaseIndex: number } | null; line?: LinePointer | null } | undefined,
): { focusIndex: number; heatIndex: number | null; phaseIndex: number | null } {
  if (cardsDay(state)) {
    const heatIndex = lineHeatIndex(schedule, progress, live?.line);
    return { focusIndex: -1, heatIndex, phaseIndex: heatIndex === null ? null : heatIndex === progress.heatIndex ? progress.phaseIndex : 0 };
  }
  const focus = live?.focus;
  const focusIndex = focus ? schedule.findIndex((h) => heatKey(h) === focus.heatKey) : -1;
  return focusIndex >= 0 ? { focusIndex, heatIndex: focusIndex, phaseIndex: focus!.phaseIndex } : { focusIndex, heatIndex: progress.heatIndex, phaseIndex: progress.phaseIndex };
}

/** The shooters of a heat with a score still missing. */
export const openShooters = (state: CompetitionState, heat: Heat): string[] =>
  heat.shooters.filter((e) => heat.phases.some((phase) => phase.some((s) => s.entryId === e && !passOf(state, e, heat.round, s.knockdown))));

/** The beurten that were on the line with cards still to type, oldest first (a cards day). */
export function openHeats(state: CompetitionState, schedule: readonly Heat[], progress: ScheduleProgress, lineIndex: number | null): { heat: Heat; open: number }[] {
  if (progress.heatIndex === null || lineIndex === null) return [];
  return schedule
    .slice(progress.heatIndex, lineIndex + 1)
    .map((heat) => ({ heat, open: openShooters(state, heat).length }))
    .filter((h) => h.open > 0);
}

/** Passes per shooter of a group in the qualification rounds (or in the first `rounds` of them). */
export function expectedPasses(state: CompetitionState, groupCode?: string, rounds = state.snapshot.competition.rounds): number {
  let n = 0;
  for (let r = 1; r <= rounds; r++) n += seriesIn(state, r, groupCode);
  return n;
}

export interface PassColumn {
  round: number;
  knockdown: number;
  /** "R1", "HF" (semi-final), "F2" (second final series). */
  head: string;
  /** "KD2" (Spanish), "reeks 2", or empty for a final series. */
  sub: string;
}

export const passLabel = (c: PassColumn, separator = " ") => [c.head, c.sub].filter(Boolean).join(separator);

/**
 * Every pass a standings table shows, in shooting order: the qualification rounds, then the semi-final
 * and the final series that are known (of one group, or of all of them).
 */
export function passColumns(state: CompetitionState, groupCode?: string): PassColumn[] {
  const { rounds } = state.snapshot.competition;
  const { lanes, rotate, knockout } = state.format;
  const cols: PassColumn[] = [];
  for (let r = 1; r <= rounds; r++) {
    for (let k = 1; k <= seriesIn(state, r, groupCode); k++) cols.push({ round: r, knockdown: k, head: `R${r}`, sub: rotate && lanes > 1 ? `KD${k}` : `reeks ${k}` });
  }
  const groups = (groupCode ? [groupCode] : groupsOf(state).map((g) => g.code)).filter((g) => knockoutOf(state, g));
  if (groups.length === 0) return cols;
  const { semi, finalStart } = knockoutRounds(state);
  if (semi !== null && knockout) for (let k = 1; k <= knockout.semiSeries; k++) cols.push({ round: semi, knockdown: k, head: "HF", sub: `reeks ${k}` });
  if (finalStart !== null) {
    const finalRounds = new Set(groups.flatMap((g) => knockoutPlan(state, g).heats.filter((h) => h.round >= finalStart).map((h) => h.round)));
    for (const r of [...finalRounds].sort((a, b) => a - b)) cols.push({ round: r, knockdown: 1, head: `F${r - finalStart + 1}`, sub: "" });
  }
  return cols;
}

/** Whether a shooter has (or had) a place on the line in this round: knockout rounds are for those who went on. */
export function shootsPass(state: CompetitionState, entryId: string, round: number): boolean {
  const entry = state.entries.get(entryId);
  if (!entry) return false;
  const group = groupOfRank(state, entry.rankCode);
  if (round <= state.snapshot.competition.rounds) return seriesIn(state, round, group) > 0;
  return knockoutPlan(state, group).heats.some((h) => h.round === round && h.shooters.includes(entryId));
}

export function standingsFor(state: CompetitionState, groupCode: string): RankStandings {
  const entries = entriesOfGroup(state, groupCode, { includeWithdrawn: true });
  const ids = new Set(entries.map((e) => e.entryId));
  const plan = knockoutOf(state, groupCode) ? knockoutPlan(state, groupCode) : null;
  return rankStandings({
    entries: entries.map((e) => ({ entryId: e.entryId, withdrawn: e.withdrawn })),
    passes: [...state.passes.values()].filter((p) => ids.has(p.entryId)),
    expectedPasses: expectedPasses(state, groupCode),
    // Ties on a cut line are settled for that cut only; these settle the final standings.
    shootoffs: state.shootoffs.filter((s) => s.rankCode === groupCode && !s.stage),
    waived: state.waivedTies.filter((w) => w.rankCode === groupCode).map((w) => w.participants),
    ...(plan ? { bands: plan.bands, complete: plan.done } : {}),
  });
}

export function entryTotal(state: CompetitionState, entryId: string): number {
  let total = 0;
  for (const p of state.passes.values()) if (p.entryId === entryId) total += p.score;
  return total;
}

export const passOf = (state: CompetitionState, entryId: string, round: number, knockdown: number) =>
  state.passes.get(passKey(entryId, round, knockdown));

/** "ronde 2", "halve finale", "finale · reeks 3": which part of the day a round is. */
export function roundName(state: CompetitionState, round: number): string {
  const { semi, finalStart } = knockoutRounds(state);
  if (round === semi) return "halve finale";
  if (finalStart !== null && round >= finalStart) return `finale · reeks ${round - finalStart + 1}`;
  return `ronde ${round}`;
}

export const roundTitle = (state: CompetitionState, round: number) => {
  const name = roundName(state, round);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/**
 * The extra series of an afkamping as a heat, so the series timer and the TV treat it like any other.
 * Round 0: its key can't be that of a beurt of the day with the same shooters (a final duel).
 */
export const shootoffHeat = (groupCode: string, participants: readonly string[]): Heat =>
  groupHeats({ round: 0, groupCode, order: participants, lanes: participants.length, series: 1, rotate: false })[0];

/** Heat identity that survives re-pairing: round (and which turn of it), group and the shooters in it. */
export const heatKey = (heat: Heat) => `${heat.round}${heat.part && heat.part.n > 1 ? `.${heat.part.n}` : ""}:${heat.groupCode}:${heat.shooters.join("+")}`;

/** Whether two heats belong together: the same round (and turn of it) of the same group. */
export const sameTurn = (a: Heat, b: Heat) => a.round === b.round && a.groupCode === b.groupCode && a.part?.n === b.part?.n;

/** "2de helft" of a round that is shot in two turns, or null when it's shot in one go. */
export function partName({ part }: Heat): string | null {
  if (!part) return null;
  return part.of === 2 ? `${part.n === 1 ? "1ste" : "2de"} helft` : `deel ${part.n}`;
}

/** How many series the round of a heat has, its other turns included. */
export const seriesInRound = (heat: Heat) => heat.part?.seriesInRound ?? heat.phases.length;

/** The number in its round of the `s`-th series (from 1) of a heat: the second half of round 1 starts at 3. */
export const seriesNumber = (heat: Heat, s: number) => (heat.part?.firstSeries ?? 1) + s - 1;

/** "Reeks 3", or just "Reeks" when the round has only one. */
export const seriesName = (heat: Heat, s: number) => (seriesInRound(heat) === 1 ? "Reeks" : `Reeks ${seriesNumber(heat, s)}`);

/**
 * Ties that need (another) afkamping, in shooting order: a tie on a cut line blocks the next stage
 * (`stage` "cut:N"); the others settle the final standings once a group is complete.
 */
export function pendingShootoffs(state: CompetitionState): { groupCode: string; stage?: string; groups: string[][] }[] {
  return groupsOf(state).flatMap((g) => {
    const blocked = state.format.knockout ? knockoutPlan(state, g.code).blocked : null;
    const ties = standingsFor(state, g.code).pendingTies;
    return [
      ...(blocked ? [{ groupCode: g.code, stage: blocked.stage, groups: [blocked.group] }] : []),
      ...(ties.length ? [{ groupCode: g.code, groups: ties }] : []),
    ];
  });
}
