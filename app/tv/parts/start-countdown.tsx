import { useEffect, useRef, useState } from "react";
import { heatKey, seriesNumber, START_COUNTDOWN_SECONDS, startMoments, type CompetitionState, type StartMoment } from "@/lib/competition";
import type { LiveRecord } from "@/lib/offline/db";
import type { Heat } from "@/lib/scoring";
import { playGo, playTick } from "@/components/sound";
import { useNowUntil } from "@/components/use-now";

/** How long "Start!" stays up after the countdown. */
const GO_MS = 1300;
/** From here on the numbers stand on a plate; the recovery before it counts in plain numbers. */
const PLATE_FROM = START_COUNTDOWN_SECONDS;

/** What the TV counts down to: every start of the series timer, or the one start of a beurt without a timer. */
function momentsOf(state: CompetitionState, live: LiveRecord | undefined, heat: Heat | null): (Omit<StartMoment, "series"> & { series: number | null })[] {
  if (!heat) return [];
  const key = heatKey(heat);
  const timing = state.format.timing;
  if (timing && live?.seriesTimer?.heatKey === key) return startMoments(timing, heat.phases.length, live.seriesTimer).map((m) => ({ ...m, series: seriesNumber(heat, m.series) }));
  return live?.lineStart?.heatKey === key ? [{ at: Date.parse(live.lineStart.at), lead: START_COUNTDOWN_SECONDS, series: null }] : [];
}

/**
 * The countdown over the whole TV: 3-2-1 when the operator starts (or resumes) a series or a beurt, and
 * the 10 seconds of recovery before the next series. A pip on 3, 2 and 1 and the start signal on
 * "Start!". 3, 2 and 1 each swing up on a yellow plate; on "Start!" that plate grows until the whole
 * screen is yellow, which nobody at the line can miss, and then slides off the board. Only sounds for a countdown the TV sees coming (not when it opens halfway).
 */
export function StartCountdown({ state, live, heat }: { state: CompetitionState; live: LiveRecord | undefined; heat: Heat | null }) {
  const moments = momentsOf(state, live, heat);
  const last = moments.at(-1);
  const now = useNowUntil(last ? last.at + GO_MS : null, 50);
  const next = moments.find((m) => now < m.at + GO_MS);
  const shown = !next || now < next.at - next.lead * 1000 ? "hidden" : now >= next.at ? "go" : String(Math.ceil((next.at - now) / 1000));
  useCountdownSounds(shown);
  if (shown === "hidden") return null;

  const go = shown === "go";
  const recovering = !go && next!.lead > START_COUNTDOWN_SECONDS;
  // The moment what's on screen began: the animations start from there, also when this renders a little later.
  const since = go ? next!.at : next!.at - Number(shown) * 1000;

  return (
    <div role="timer" aria-label="Aftellen" aria-live="assertive" className={`absolute inset-0 z-10 overflow-hidden ${go ? "" : "bg-ink"}`}>
      {recovering && (
        <span className="absolute inset-x-0 top-10 text-center text-[4.5rem] font-semibold leading-none text-white">Herstel · reeks {next!.series} start over</span>
      )}
      {go ? <Go key={since} since={since} /> : Number(shown) <= PLATE_FROM ? <PlateNumber key={since} since={since} n={shown} /> : <PlainNumber key={since} n={shown} />}
    </div>
  );
}

/** Puts an animation in step with the clock: as far along as the time since `since`. */
function useInStep(since: number) {
  const [style] = useState(() => ({ animationDelay: `${Math.min(0, since - Date.now())}ms` }));
  return style;
}

/** 10 to 4, in the recovery. */
function PlainNumber({ n }: { n: string }) {
  return (
    <span className="absolute inset-0 grid place-items-center pt-16">
      <span className="animate-count-pop text-[30rem] font-bold leading-[0.8] tracking-[-0.05em] text-white tabular-nums motion-reduce:animate-none">{n}</span>
    </span>
  );
}

/** 3, 2, 1: a plate that swings up at its foot, and drops just before the next one. The 1 stays up, for "Start!". */
function PlateNumber({ n, since }: { n: string; since: number }) {
  const inStep = useInStep(since);
  return (
    <>
      <span aria-hidden style={inStep} className={`${PLATE} animate-count-ring border-[0.75rem] border-yellow opacity-0 motion-reduce:hidden`} />
      <span
        style={inStep}
        className={`${PLATE} grid origin-bottom place-items-center bg-yellow text-ink motion-reduce:animate-none ${n === "1" ? "animate-count-plate-last" : "animate-count-plate"}`}
      >
        <span className="text-[33rem] font-bold leading-[0.8] tracking-[-0.05em] tabular-nums">{n}</span>
      </span>
      {/* The foot and the rail it's hinged on. */}
      <span aria-hidden className="absolute left-1/2 top-[57.5rem] h-[2.25rem] w-[16rem] -translate-x-1/2 rounded-t-[1rem] bg-[#3a3a37]" />
      <span aria-hidden className="absolute left-1/2 top-[59.5rem] h-[1.25rem] w-[60rem] -translate-x-1/2 rounded-full bg-[#3a3a37]" />
    </>
  );
}

/** Where the plate stands: 46rem across, a little below the middle so the recovery's line fits above it. */
const PLATE = "absolute left-[37rem] top-[12rem] size-[46rem] rounded-full";

/** The plate of the 1 grows over the whole screen with "Start!" on it, then the yellow slides off to the right. */
function Go({ since }: { since: number }) {
  const inStep = useInStep(since);
  return (
    <span style={inStep} className="absolute inset-0 animate-go-leave motion-reduce:animate-none">
      <span aria-hidden style={inStep} className="absolute inset-0 animate-go-ink bg-ink motion-reduce:animate-none" />
      <span style={inStep} className="absolute inset-0 grid animate-go-grow place-items-center bg-yellow motion-reduce:animate-none">
        <span style={inStep} className="animate-go-word text-[31rem] font-bold leading-[0.8] tracking-[-0.05em] text-ink motion-reduce:animate-none">
          Start!
        </span>
      </span>
    </span>
  );
}

function useCountdownSounds(shown: string) {
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const was = previous.current;
    previous.current = shown;
    if (was === null || was === shown) return;
    // Only after a countdown: "Start!" out of nowhere is a TV that was asleep.
    if (shown === "go") {
      if (was !== "hidden") playGo();
    } else if (shown !== "hidden" && Number(shown) <= START_COUNTDOWN_SECONDS && (was === "hidden" || was === "go" || Number(was) > Number(shown))) playTick();
  }, [shown]);
}
