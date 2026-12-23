"use client";

import { useMemo, useState } from "react";
import {
  autoOrder,
  competitionProgress,
  competitionSchedule,
  onTheLine,
  effectiveOrder,
  entriesOfGroup,
  entryName,
  entryTotal,
  groupsInShootingOrder,
  heatKey,
  partName,
  isShootingStatus,
  knockoutOf,
  knockoutPlan,
  knockoutRounds,
  type CompetitionState,
} from "@/lib/competition";
import { emit } from "@/lib/offline/store";
import { passKey, type GroupDef, type Heat } from "@/lib/scoring";
import { useComp } from "../context";
import { Empty, Pill, Tag } from "@/components/ui";
import { EntrySections } from "./check-in";

/**
 * Shooting order per group (a rank, or Junior / Volwassenen on a WSA day), shown in heats (one
 * shooter per knockdown). Weakest first, leader last. Heats that already shot (or are shooting) are
 * fixed: moving those shooters would re-pair passes. On a knockout day the semi-final and final follow.
 */
export function OrderView() {
  const { id, state, live } = useComp();
  const schedule = useMemo(() => competitionSchedule(state), [state]);
  // The beurt on the line: on a cards day that can be ahead of the cards still to type.
  const next = onTheLine(state, schedule, competitionProgress(state, schedule), live).heatIndex;
  // Only during a round is the next heat in line actually on the line.
  const current = isShootingStatus(state.status) ? next : null;
  const { lanes: perHeat, rotate } = state.format;
  const lastRound = state.snapshot.competition.rounds;
  const ranks = groupsInShootingOrder(state).filter((g) => entriesOfGroup(state, g.code, { includeWithdrawn: true }).length > 0);
  // The order is automatic; moving shooters is the exception, so the arrows only show while editing.
  const [editing, setEditing] = useState(false);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto px-4 pb-8 pt-4 sm:px-8">
      <EntrySections current="order">
        <p className="min-w-0 flex-1 text-pretty text-[0.9375rem] text-muted">Automatisch: de zwakste van het seizoen eerst, de leider als laatste.</p>
        {ranks.length > 0 && (
          <Pill tone={editing ? "ink" : "outline-ink"} size="lg" className="text-base" onClick={() => setEditing((e) => !e)}>
            {editing ? "Klaar met aanpassen" : "Aanpassen"}
          </Pill>
        )}
      </EntrySections>
      {ranks.length === 0 ? (
        <Empty>Schrijf eerst schutters in.</Empty>
      ) : (
        ranks.map((rank) => {
          const order = effectiveOrder(state, rank.code);
          const stored = state.orders.get(rank.code);
          const auto = autoOrder(state, rank.code);
          const manual = stored?.source === "manual";
          const withdrawn = entriesOfGroup(state, rank.code, { includeWithdrawn: true }).filter((e) => e.withdrawn);
          const heats = chunk(order, perHeat);
          const scheduled = (h: number) =>
            schedule.map((s, i) => ({ s, i })).filter(({ s }) => s.groupCode === rank.code && s.index === h && s.round <= lastRound);
          const isNow = (h: number) => scheduled(h).some(({ i }) => i === current);
          const isLocked = (h: number) =>
            isNow(h) ||
            // Shot: before the line (its cards may still be open), or with a score in.
            scheduled(h).some(({ s, i }) => (current !== null && i < current) || s.phases.flat().some((a) => state.passes.has(passKey(a.entryId, s.round, a.knockdown))));
          const lastLocked = heats.reduce((last, _, h) => (isLocked(h) ? h : last), -1);
          const fixed = Math.min(order.length, (lastLocked + 1) * perHeat);

          const move = (from: number, to: number) => {
            if (from < fixed || to < fixed || to >= order.length) return;
            const next = [...order];
            const [item] = next.splice(from, 1);
            next.splice(to, 0, item);
            void emit(id, "order.set", { rankCode: rank.code, entryIds: next, source: "manual" });
          };
          const restore = () => {
            const head = order.slice(0, fixed);
            const tail = auto.filter((e) => !head.includes(e));
            void emit(id, "order.set", { rankCode: rank.code, entryIds: [...head, ...tail], source: "reverse_ranking" });
          };

          return (
            <section key={rank.code} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
                <h3 className="text-[1.5rem] font-semibold tracking-[-0.01em]">{rank.name}</h3>
                <span className="text-base text-muted">{order.length}</span>
                <Tag tone={manual ? "ink" : "fill"} size="lg">
                  {!stored ? "automatisch" : manual ? "handmatig aangepast" : "vastgezet"}
                </Tag>
                {editing && manual && (
                  <Pill tone="outline" size="md" className="ml-auto" onClick={restore}>
                    <span aria-hidden>↺</span> Automatisch herstellen
                  </Pill>
                )}
              </div>
              {withdrawn.length > 0 && <span className="px-1 text-[0.875rem] text-muted">Afgehaakt: {withdrawn.map((e) => entryName(state, e.entryId)).join(", ")}</span>}
              {heats.length === 0 && <span className="px-1 text-sm text-faint">Niemand meer actief.</span>}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] items-start gap-4">
                {heats.map((heat, h) => {
                  const now = isNow(h);
                  const locked = isLocked(h);
                  const rounds = scheduled(h)
                    .map(({ s, i }) => {
                      const done = s.phases.flat().every((a) => state.passes.has(passKey(a.entryId, s.round, a.knockdown)));
                      return `R${s.round}${s.part ? ` ${partName(s)}` : ""} ${i === current ? "nu" : done ? "✓" : "nog"}`;
                    })
                    .join(" · ");
                  return (
                    <div
                      key={h}
                      className={`flex flex-col gap-1 rounded-[1.5rem] border-2 px-4 pb-3 pt-4 ${now ? "border-yellow bg-yellow-light" : "border-border bg-surface"}`}
                    >
                      <div className="flex items-baseline justify-between gap-2 px-1 pb-1">
                        <span className="text-lg font-semibold">Beurt {h + 1}</span>
                        <span className={`text-[0.8125rem] font-semibold ${now ? "text-ink" : locked ? "text-good" : "text-muted"}`} title={rounds}>
                          {now ? "● nu op de lijn · vast" : locked ? "✓ geschoten · vast" : "nog te schieten"}
                        </span>
                      </div>
                      {heat.map((entryId, j) => {
                        const index = h * perHeat + j;
                        const points = state.snapshot.seasonPoints[state.entries.get(entryId)!.shooterId];
                        const kd = rotate && heat.length === 1 && perHeat > 1 ? Array.from({ length: perHeat }, (_, k) => k + 1).join("+") : String(j + 1);
                        const moved = manual && auto.indexOf(entryId) !== index;
                        return (
                          <div key={entryId} className="flex items-center gap-3 py-1.5">
                            <span className="w-6 flex-none text-center text-[0.8125rem] font-semibold tabular-nums text-muted" title={`KD ${kd}`}>
                              {kd}
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-[1.0625rem] font-semibold" title={entryName(state, entryId)}>
                                {entryName(state, entryId)}
                              </span>
                              <span className="flex items-center gap-2 text-[0.8125rem] text-muted">
                                <span className="whitespace-nowrap" title={points === undefined ? "Nog geen seizoenspunten" : undefined}>
                                  {points === undefined ? "geen punten" : `${Math.round(points)} ptn`}
                                </span>
                                {moved && (
                                  <Tag tone="ink" size="sm">
                                    verplaatst
                                  </Tag>
                                )}
                              </span>
                            </span>
                            {editing && !locked && (
                              <>
                                <Arrow label="Naar boven" disabled={index <= fixed} onClick={() => move(index, index - 1)}>
                                  ↑
                                </Arrow>
                                <Arrow label="Naar beneden" disabled={index >= order.length - 1} onClick={() => move(index, index + 1)}>
                                  ↓
                                </Arrow>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                <Knockout group={rank} current={current === null ? null : schedule[current]} />
              </div>
            </section>
          );
        })
      )}
      {ranks.length > 0 && (
        <p className="px-1 text-[0.9375rem] text-muted">Alleen beurten die nog niet geschoten zijn, kun je verschuiven. Laatkomers sluiten achteraan aan.</p>
      )}
    </div>
  );
}

/** The semi-final and the final steps of a group, as far as they're decided, and a tie that holds them up. */
function Knockout({ group, current }: { group: GroupDef; current: Heat | null }) {
  const { state } = useComp();
  const ko = knockoutOf(state, group.code);
  if (!ko) return null;
  const plan = knockoutPlan(state, group.code);
  const { semi, finalStart } = knockoutRounds(state);
  const stageName = (h: Heat) => (h.round === semi ? "Halve finale" : `Finale · reeks ${h.round - finalStart! + 1}`);
  const blockedNames = plan.blocked?.group.map((e) => entryName(state, e)).join(", ");
  return (
    <div className="flex flex-col gap-2 rounded-[1.5rem] border-[0.09375rem] border-dashed border-plate px-4 py-4">
      <span className="px-1 text-base font-semibold">{ko.semifinal && ko.final ? "Halve finale en finale" : ko.semifinal ? "Halve finale" : "Finale"}</span>
      {plan.heats.length === 0 && !plan.blocked && (
        <span className="px-1 text-[0.8125rem] text-muted">De beste helft ({ko.rules === "wsa" ? "naar boven afgerond, " : ""}minstens 3) gaat door zodra alle rondes van {group.name} geschoten zijn.</span>
      )}
      {plan.heats.map((h) => (
        <KnockoutHeat key={heatKey(h)} state={state} heat={h} title={stageName(h)} now={!!current && heatKey(current) === heatKey(h)} />
      ))}
      {plan.blocked && (
        <span className="rounded-xl bg-error-light px-3 py-2 text-[0.8125rem] font-semibold text-error">
          Gelijke stand op de grens: afkamping tussen {blockedNames}
        </span>
      )}
      {plan.done && <span className="px-1 text-[0.8125rem] text-muted">Alles geschoten.</span>}
    </div>
  );
}

function KnockoutHeat({ state, heat, title, now }: { state: CompetitionState; heat: Heat; title: string; now: boolean }) {
  const done = heat.phases.flat().every((a) => state.passes.has(passKey(a.entryId, heat.round, a.knockdown)));
  return (
    <div className={`rounded-2xl border-[0.09375rem] px-[0.875rem] py-2 ${now ? "border-yellow bg-yellow-light" : "border-divider bg-background"}`}>
      <div className="flex justify-between pb-1 text-xs font-semibold text-muted">
        <span>{title}</span>
        <span className={now ? "text-ink" : "text-faint"}>{now ? "nu" : done ? "✓" : "nog"}</span>
      </div>
      {heat.phases[0].map((a) => (
        <div key={a.entryId} className="flex items-center gap-2.5 py-1 text-[0.9375rem]">
          <span className="w-[3.25rem] flex-none text-xs font-semibold text-faint">KD {a.lane}</span>
          <span className="min-w-0 flex-1 truncate font-semibold">{entryName(state, a.entryId)}</span>
          <span className="text-sm tabular-nums text-muted">{entryTotal(state, a.entryId)}</span>
        </div>
      ))}
    </div>
  );
}

function Arrow({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-11 flex-none cursor-pointer place-items-center rounded-full bg-fill text-lg font-semibold hover:bg-plate disabled:cursor-default disabled:opacity-30 disabled:hover:bg-fill"
    >
      {children}
    </button>
  );
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
