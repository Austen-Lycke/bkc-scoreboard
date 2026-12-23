"use client";

import { useState, type CSSProperties } from "react";
import {
  cardsDay,
  endSeries,
  entriesOfGroup,
  entryName,
  entryShortName,
  entryTotal,
  heatKey,
  openHeats,
  passOf,
  pauseTimer,
  phaseDone,
  resumeTimer,
  setupFor,
  timerStep,
  type CompetitionState,
  type SeriesTimer,
} from "@/lib/competition";
import { updateLive } from "@/lib/offline/store";
import type { Heat } from "@/lib/scoring";
import { formatClock, useNow } from "@/components/use-now";
import { Panel, Pill } from "@/components/ui";
import { useComp, useNav } from "../context";
import { setPhase, useStartBeurt } from "../phase";
import { rosterClasses } from "./roster";
import { heatTitle, useLineup } from "./scoring";
import { AllShot, FinishedBanner, PhaseDone, StepCard } from "./scoring-banners";

/**
 * Running a WSA line: one "Volgende stap" card with the one yellow button (start the series, go on to
 * the next series, the next beurt), who's on the line, and at the side who's next and the cards still
 * to type. The cards are typed in Kaarten, so the line never waits for them (except where the next
 * stage depends on the standings: the semi-final, a final series).
 */
export function LineView() {
  const { id, state, live } = useComp();
  const { schedule, progress, focusIndex, heatIndex, heat } = useLineup();
  const finished = state.status === "finished";
  const open = openHeats(state, schedule, progress, heatIndex);
  // Beurten that left the line with cards still to type.
  const behind = open.filter((h) => h.heat !== heat);
  // The qualification is shot and the semi-final is next (or round 1 and round 2): first the break or not.
  const waiting = focusIndex < 0 && !!heat && phaseDone(state, heat.round);

  // Nobody left on the line: every card is in (or a tie on a cut line holds up the knockout).
  if (heatIndex === null || !heat) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-7 pt-4 sm:px-8 md:landscape:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {finished && <FinishedBanner />}
          <AllShot />
        </div>
        {behind.length > 0 && (
          <aside className="flex flex-none flex-col gap-4 md:landscape:w-[clamp(16rem,26vw,22rem)]">
            <OpenCards behind={behind} />
          </aside>
        )}
      </div>
    );
  }

  const setup = setupFor(state, heat.groupCode, heat.round);
  const next = schedule[heatIndex + 1] ?? null;
  const prev = heatIndex > (progress.heatIndex ?? heatIndex) ? schedule[heatIndex - 1] : null;
  const putOnLine = (h: Heat, index: number) =>
    updateLive(id, {
      line: { heatKey: heatKey(h), index },
      seriesTimer: null,
      lineStart: null,
    });
  const goNext = next && !finished ? () => putOnLine(next, heatIndex + 1) : null;
  // Not while a series runs: going back would stop it.
  const timer = live?.seriesTimer?.heatKey === heatKey(heat) ? live.seriesTimer : null;
  const goBack = prev && !finished && !timer ? () => putOnLine(prev, heatIndex - 1) : null;
  // No next beurt yet while cards are open: the next stage of a knockout follows from the standings.
  const knockoutWaits = !next && open.length > 0 && !!state.format.knockout;

  const head = (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 px-1">
        {/* A part of the day is done: the next beurt's title waits until the operator goes on. */}
        {!waiting && (
          <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] first-letter:uppercase sm:text-[2rem]">{heatTitle(state, heat)}</h2>
            <span className="text-[0.9375rem] text-muted">
              {setup.name} · {setup.targets.map((t) => t.points).join("·")}
            </span>
          </span>
        )}
        {goBack && (
          <button type="button" onClick={goBack} className="cursor-pointer text-sm font-semibold text-muted underline underline-offset-2 hover:text-ink">
            ← Terug naar de vorige beurt
          </button>
        )}
      </div>
      {finished && <FinishedBanner />}
    </>
  );
  return <LineLayout key={heatKey(heat)} heat={heat} head={head} waiting={waiting} next={next} onNext={goNext} knockoutWaits={knockoutWaits} />;
}

/**
 * The series timer of the beurt on the line, on the TV: a 3-2-1, the series, a short recovery, the
 * next series. Starting it moves the phase to the round (out of the warmup or the break, which stops
 * that countdown). A series can end early, be paused and go on, or be shot again.
 */
function useLineTimer(heat: Heat, onStart?: (series: number) => void) {
  const { id, state, live } = useComp();
  const timing = state.format.timing;
  const timer = live?.seriesTimer?.heatKey === heatKey(heat) ? live.seriesTimer : null;
  const now = useNow(250, !!timer && !timer.pausedAt);
  const series = heat.phases.length;
  const step = timer && timing ? timerStep(timing, series, timer, now) : null;
  // It starts at the first series whose cards aren't all in yet; the others stay within reach.
  const from = Math.max(1, heat.phases.findIndex((phase) => phase.some((s) => !passOf(state, s.entryId, heat.round, s.knockdown))) + 1);
  const startBeurt = useStartBeurt();
  const start = (s: number) => (onStart ? onStart(s) : void startBeurt(heat, { series: s }));
  /** Changes the timer as it is now in the database, so a double tap can't work on an old one. */
  const change = (next: (t: SeriesTimer, at: number) => SeriesTimer) =>
    updateLive(id, (current) => (current.seriesTimer?.heatKey === heatKey(heat) ? { seriesTimer: next(current.seriesTimer, Date.now()) } : {}));
  const done = step?.kind === "done";
  const paused = step?.kind === "paused";
  const running = !!step && !done && !paused;
  return { timing, step, series, from, start, change, done, paused, running };
}

type LineTimer = ReturnType<typeof useLineTimer>;

const seriesName = (series: number, s: number) => (series === 1 ? "Reeks" : `Reeks ${s}`);

/** A series running or paused: the card turns ink with the clock the TV shows. `last` says what follows the last series. */
function TimerCard({ heat, timer, last }: { heat: Heat; timer: LineTimer; last: string }) {
  const { state } = useComp();
  const { timing, step, series, start, change, paused } = timer;
  if (!timing || !step) return null;
  const finished = state.status === "finished";
  const nameOf = (s: number) => seriesName(series, s);
  const s = step.kind === "recover" ? step.next : step.kind === "done" ? series : step.series;
  const label =
    step.kind === "ready"
      ? step.recover
        ? `Herstel · ${nameOf(step.series).toLowerCase()} start zo`
        : "Aftellen op TV"
      : step.kind === "recover"
        ? `Herstel · ${nameOf(step.next).toLowerCase()} start zo`
        : step.kind === "paused"
          ? `Gepauzeerd · ${nameOf(step.series).toLowerCase()}`
          : `${nameOf(s)}${series > 1 ? ` van ${series}` : ""} · loopt op TV`;
  const clock = step.kind === "ready" ? String(step.left) : step.kind === "done" ? "" : formatClock(step.left);
  const share = step.kind === "series" || step.kind === "paused" || step.kind === "recover" ? 1 - step.left / step.total : 0;
  const after =
    step.kind === "paused"
      ? "Hervatten telt eerst 3-2-1 af op de TV."
      : s < series
        ? `Daarna ${timing.recoverSeconds} s herstel, dan start reeks ${s + 1} vanzelf.`
        : last;
  return (
    <section
      aria-label="Reekstimer"
      className={`flex flex-wrap items-center gap-x-8 gap-y-5 rounded-[1.5rem] px-6 py-6 text-white sm:px-8 ${paused ? "bg-[#4a4a46]" : "bg-ink"}`}
    >
      <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-2">
        <span className={`text-[0.8125rem] font-bold uppercase tracking-[0.12em] ${paused ? "text-white/80" : "text-yellow"}`}>{label}</span>
        <span className="text-[4.5rem] font-bold leading-[0.95] tracking-[-0.03em] tabular-nums sm:text-[5.5rem]">{clock}</span>
        <span aria-hidden className="mt-1 h-2 max-w-[26rem] overflow-hidden rounded-full bg-white/15">
          <span className="block h-full rounded-full bg-yellow" style={{ width: `${Math.round(share * 100)}%` }} />
        </span>
        <span className="text-sm text-white/70">{after}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {paused ? (
          <>
            <Pill tone="yellow" size="xl" onClick={() => change((tm, at) => resumeTimer(timing, series, tm, at))}>
              <span aria-hidden>▶</span> Hervatten
            </Pill>
            {heat.phases.map((_, p) => (
              <Pill key={p} tone="on-ink" size="lg" disabled={finished} onClick={() => start(p + 1)}>
                {nameOf(p + 1)} opnieuw
              </Pill>
            ))}
          </>
        ) : (
          <>
            <Pill tone="on-ink" size="xl" onClick={() => change((tm, at) => (tm.pausedAt ? tm : pauseTimer(tm, at)))}>
              <PauseIcon /> Pauzeren
            </Pill>
            {step.kind === "series" && (
              <Pill
                tone="yellow"
                size="xl"
                // The series shown on the button: a second tap must not end the next one too.
                onClick={() => {
                  const shown = s;
                  return change((tm, at) => {
                    const current = timerStep(timing, series, tm, at);
                    return current.kind === "series" && current.series === shown ? endSeries(timing, series, tm, at) : tm;
                  });
                }}
              >
                {step.series < series ? `Naar reeks ${step.series + 1} →` : "Reeks beëindigen"}
              </Pill>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** The extra series of an afkamping (WSA): the same card and clock as a beurt, with a start of its own, as the phase stays put. */
export function ShootoffTimer({ heat, onStart }: { heat: Heat; onStart: (series: number) => void }) {
  const t = useLineTimer(heat, onStart);
  const { timing, step, start, done } = t;
  if (!timing) return null;
  if (!step)
    return (
      <StepCard
        title="Iedereen aan zijn kader? Start de extra reeks."
        sub={`De TV telt 3-2-1 af · 1 reeks van ${formatClock(timing.seriesSeconds)}`}
        actions={
          <Pill tone="yellow" size="xl" onClick={() => start(1)}>
            <span aria-hidden>▶</span> Start reeks
          </Pill>
        }
      />
    );
  if (done)
    return (
      <StepCard
        title="Reeks gedaan · typ de punten van de kaarten"
        sub="De meeste punten wint. De TV toont ze zodra je ze typt."
        actions={
          <button type="button" onClick={() => start(1)} className="cursor-pointer text-sm font-semibold underline underline-offset-4">
            Reeks opnieuw
          </button>
        }
      />
    );
  return <TimerCard heat={heat} timer={t} last="Daarna typ je de punten van de kaarten." />;
}

/**
 * The next step and who's next. "Volgende beurt" is the next group of shooters: it asks first while
 * series of this beurt are still to come.
 */
function LineLayout({
  heat,
  head,
  waiting,
  next,
  onNext,
  knockoutWaits,
}: {
  heat: Heat;
  head: React.ReactNode;
  waiting: boolean;
  next: Heat | null;
  onNext: (() => void) | null;
  knockoutWaits: boolean;
}) {
  const { id, state } = useComp();
  const t = useLineTimer(heat);
  const { timing, step, series, from, start, done, paused, running } = t;
  const [asking, setAsking] = useState(false);
  const finished = state.status === "finished";
  // The series can end by themselves while it asks: then there's nothing left to confirm.
  const confirming = asking && (running || paused);
  const nameOf = (s: number) => seriesName(series, s);
  const tryNext = onNext && (() => (running || paused ? setAsking(true) : onNext()));
  // Where "Volgende beurt" is the next step, it's the yellow button of the card, not a second one at the side.
  const nextIsStep = !!onNext && state.status !== "prepared" && (!timing || done);
  const others = (except: number | null) =>
    heat.phases.map((_, p) =>
      p + 1 === except ? null : (
        <button
          key={p}
          type="button"
          disabled={finished}
          onClick={() => start(p + 1)}
          className="cursor-pointer text-sm font-semibold underline underline-offset-4 disabled:opacity-35"
        >
          {except === null ? `${nameOf(p + 1)} opnieuw` : `of start reeks ${p + 1}`}
        </button>
      ),
    );

  let card: React.ReactNode;
  if (state.status === "prepared") {
    const minutes = timing ? timing.warmupSeconds / 60 : 5;
    card = (
      <StepCard
        title="Iedereen binnen? Start de opwarming."
        sub={`De TV telt ${minutes} minuten opwarming af.`}
        actions={
          <>
            <Pill tone="yellow" size="xl" onClick={() => void setPhase(id, state, "warmup")}>
              <span aria-hidden>▶</span> Opwarming starten
            </Pill>
            {timing && (
              <button type="button" onClick={() => start(from)} className="cursor-pointer text-sm font-semibold underline underline-offset-4">
                of start meteen reeks {from}
              </button>
            )}
          </>
        }
      />
    );
  } else if (!timing || done) {
    card = (
      <StepCard
        title={done ? "Reeksen gedaan. Zet de volgende beurt klaar." : next ? "Iedereen geschoten? Zet de volgende beurt klaar." : "Dit is de laatste beurt."}
        sub={done ? "De kaarten typ je in Kaarten, wanneer ze binnenkomen." : "Volgende beurt zet de volgende schutters op de TV."}
        actions={
          <>
            {onNext && (
              <Pill tone="yellow" size="xl" title={next ? heatTitle(state, next) : undefined} onClick={onNext}>
                Volgende beurt →
              </Pill>
            )}
            {done && <span className="flex flex-wrap gap-x-4 gap-y-1">{others(null)}</span>}
          </>
        }
      />
    );
  } else if (!step) {
    card = (
      <StepCard
        title="Iedereen aan zijn kader? Start de reeks."
        sub={`De TV telt 3-2-1 af · ${series === 1 ? "1 reeks" : `${series} reeksen`} van ${formatClock(timing.seriesSeconds)}${series > 1 ? ` · ${timing.recoverSeconds} s herstel` : ""}`}
        actions={
          <>
            <Pill tone="yellow" size="xl" disabled={finished} onClick={() => start(from)}>
              <span aria-hidden>▶</span> {series === 1 ? "Start reeks" : `Start reeks ${from}`}
            </Pill>
            {series > 1 && <span className="flex flex-wrap gap-x-4 gap-y-1">{others(from)}</span>}
          </>
        }
      />
    );
  } else {
    card = <TimerCard heat={heat} timer={t} last="Daarna is deze beurt gedaan." />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 pb-7 pt-4 sm:px-8 md:landscape:flex-row md:landscape:overflow-hidden">
      <div className="flex min-w-0 flex-col gap-4 md:landscape:min-h-0 md:landscape:flex-1">
        {head}
        {waiting ? <PhaseDone round={heat.round} /> : card}
        {!waiting && <LineRoster state={state} heat={heat} />}
      </div>
      {/* The side column: from a tablet in landscape it sits right of the line. */}
      <NextUpCard
        waiting={waiting}
        next={next}
        knockoutWaits={knockoutWaits}
        button={
          !nextIsStep && tryNext && !confirming ? (
            <button
              type="button"
              title={next ? heatTitle(state, next) : undefined}
              onClick={tryNext}
              className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-ink px-5 py-3.5 text-lg font-semibold hover:bg-hover"
            >
              Volgende beurt →
            </button>
          ) : null
        }
        confirm={
          confirming && onNext ? (
            <div role="alert" className="flex flex-col gap-2.5 rounded-2xl bg-yellow-light px-4 py-3 text-sm">
              <span>
                <span className="font-semibold">Deze beurt is nog niet gedaan.</span>{" "}
                <span className="text-muted">
                  Volgende beurt stopt de timer en gaat naar <span className="lowercase">{next ? heatTitle(state, next) : ""}</span>.
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Pill tone="ink" size="sm" onClick={onNext}>
                  Toch naar volgende beurt
                </Pill>
                <Pill tone="ghost" size="sm" onClick={() => setAsking(false)}>
                  Annuleren
                </Pill>
              </span>
            </div>
          ) : null
        }
      />
    </div>
  );
}


/** "Hierna": who goes to the frames next, and the way there. */
function NextUpCard({
  waiting,
  next,
  knockoutWaits,
  button,
  confirm,
}: {
  waiting: boolean;
  next: Heat | null;
  knockoutWaits: boolean;
  button: React.ReactNode;
  confirm: React.ReactNode;
}) {
  const { state } = useComp();
  const { schedule, progress, heatIndex, heat } = useLineup();
  const behind = openHeats(state, schedule, progress, heatIndex).filter((h) => h.heat !== heat);
  return (
    <aside className="flex flex-none flex-col gap-4 md:landscape:w-[clamp(16rem,26vw,22rem)] md:landscape:overflow-y-auto">
      {!waiting && (
        <Panel className="flex flex-col gap-4 px-6 py-6">
          <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">
            {next
              ? `Hierna · ${next.groupCode !== heat?.groupCode || next.round !== heat?.round ? heatTitle(state, next) : `beurt ${next.index + 1}`}`
              : "Hierna"}
          </span>
          {next ? (
            <span className="text-[0.9375rem] leading-relaxed">{next.shooters.map((e) => entryName(state, e)).join(", ")}</span>
          ) : knockoutWaits ? (
            <span className="text-[0.9375rem]">
              <span className="font-semibold">Typ eerst alle open kaarten in.</span> <span className="text-muted">Wie daarna schiet, volgt uit de stand.</span>
            </span>
          ) : (
            <span className="text-[0.9375rem] font-semibold">Dit is de laatste beurt.</span>
          )}
          {button}
          {confirm}
          {button && cardsDay(state) && (
            <span className="text-[0.8125rem] text-muted">Mag altijd, ook als de kaarten van deze beurt nog niet getypt zijn.</span>
          )}
        </Panel>
      )}
      {behind.length > 0 && <OpenCards behind={behind} />}
    </aside>
  );
}

/** "Nog kaarten in te typen": the beurten that left the line with open cards, and the way to Kaarten. */
function OpenCards({ behind }: { behind: { heat: Heat; open: number }[] }) {
  const { state } = useComp();
  const { goTo } = useNav();
  const total = behind.reduce((n, h) => n + h.open, 0);
  const mixed = behind.some((b) => b.heat.round !== behind[0].heat.round || b.heat.groupCode !== behind[0].heat.groupCode);
  return (
    <section className="flex flex-col items-start gap-2 rounded-[1.5rem] border-2 border-yellow bg-yellow-light px-6 py-6">
      <span className="text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-muted">Kaarten</span>
      <span className="text-[1.25rem] font-semibold">
        {total} {total === 1 ? "kaart" : "kaarten"} nog in te typen
      </span>
      <span className="text-[0.9375rem] text-muted">van {behind.map((h) => (mixed ? heatTitle(state, h.heat) : `beurt ${h.heat.index + 1}`)).join(", ")}</span>
      <Pill tone="outline-ink" size="lg" className="mt-2 text-[0.9375rem]" onClick={() => goTo("cards")}>
        Kaarten typen →
      </Pill>
    </section>
  );
}

/** Who's on the line, frame by frame: their series as far as the cards are in, total and place. */
function LineRoster({ state, heat }: { state: CompetitionState; heat: Heat }) {
  const series = heat.phases.length;
  const groupTotals = entriesOfGroup(state, heat.groupCode).map((e) => entryTotal(state, e.entryId));
  const placeOf = (entryId: string) => 1 + groupTotals.filter((t) => t > entryTotal(state, entryId)).length;
  const { grid, name, first } = rosterClasses(series, "line");
  return (
    <Panel className="overflow-hidden md:landscape:flex md:landscape:min-h-0 md:landscape:flex-col">
      <div
        className={`${grid} border-b border-divider bg-background px-4 py-3 text-[0.8125rem] font-semibold text-muted sm:px-6`}
        style={{ "--series": series } as CSSProperties}
      >
        <span>KD</span>
        <span className={name}>Op de lijn</span>
        {heat.phases.map((_, p) => (
          <span key={p} className={`text-center ${p === 0 ? first : ""}`}>
            {series === 1 ? "Punten" : `Reeks ${p + 1}`}
          </span>
        ))}
        <span className="text-right">Totaal</span>
        <span className="text-right">Plaats</span>
      </div>
      <div className="md:landscape:min-h-0 md:landscape:flex-1 md:landscape:overflow-y-auto">
        {heat.phases[0].map((spot, row) => (
          <div
            key={spot.entryId}
            className={`${grid} min-h-[3.75rem] border-b border-divider px-4 py-2 last:border-b-0 sm:px-6`}
            style={{ "--series": series } as CSSProperties}
          >
            <span className="text-base font-semibold tabular-nums text-muted">{spot.lane}</span>
            <span className={`min-w-0 ${name}`}>
              <span className="block truncate text-lg font-semibold max-sm:hidden">{entryName(state, spot.entryId)}</span>
              <span className="block truncate text-base font-semibold sm:hidden">{entryShortName(state, spot.entryId)}</span>
            </span>
            {heat.phases.map((phase, p) => {
              const score = passOf(state, phase[row].entryId, heat.round, phase[row].knockdown)?.score;
              return (
                <span key={p} className={`text-center text-xl font-semibold tabular-nums ${score === undefined ? "text-plate" : ""} ${p === 0 ? first : ""}`}>
                  {score ?? "–"}
                </span>
              );
            })}
            <span className="text-right text-[1.375rem] font-bold tabular-nums">{entryTotal(state, spot.entryId)}</span>
            <span className="text-right text-base tabular-nums text-muted">{placeOf(spot.entryId)}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="currentColor">
      <rect x="3" y="2.5" width="3.5" height="11" rx="0.75" />
      <rect x="9.5" y="2.5" width="3.5" height="11" rx="0.75" />
    </svg>
  );
}
