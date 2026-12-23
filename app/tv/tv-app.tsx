"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, type ReactNode } from "react";
import {
  competitionProgress,
  competitionSchedule,
  groupName,
  groupsInShootingOrder,
  isShootingStatus,
  knockoutPlan,
  onTheLine,
  pendingShootoffs,
  phaseDone,
  roundTitle,
  setupFor,
  shootoffHeat,
  tvName,
  type CompetitionState,
} from "@/lib/competition";
import { ACTIVE_COMPETITION_KEY, getMeta, type LiveRecord } from "@/lib/offline/db";
import { useLocalCompetition } from "@/lib/offline/store";
import { useQueryParam } from "@/lib/offline/url";
import { HeatProgress } from "@/components/heat-progress";
import { CLUB_TIME_ZONE } from "@/components/public/format";
import { Centered, CornerClock, Stage, TopBar } from "./parts/frame";
import { firstUpOf, LiveHeat, LiveLine } from "./parts/heat";
import { usePreloadMotion } from "./parts/motion";
import { Pause, Warmup } from "./parts/pause";
import { Podium } from "./parts/podium";
import { ShootoffLive, ShootoffSeriesLive, ShootoffWaiting } from "./parts/shootoff";
import { StartCountdown } from "./parts/start-countdown";
import { SeriesPaused, SeriesSounds } from "./parts/timer";

export function TvApp() {
  const fromUrl = useQueryParam("c");
  const active = useLiveQuery(() => getMeta(ACTIVE_COMPETITION_KEY), []);
  const competitionId = fromUrl ?? active ?? null;
  const local = useLocalCompetition(competitionId);
  usePreloadMotion();

  return (
    <Stage>
      {local ? (
        <Screen state={local.state} live={local.live} />
      ) : (
        <>
          <CornerClock />
          <Centered
            mark
            title="BKC Wedstrijden"
            sub={local === null || (fromUrl === null && active === undefined) ? "Open het TV-scherm vanuit de wedstrijdleiding op dit toestel." : ""}
          />
        </>
      )}
    </Stage>
  );
}

const PHASE_LABEL: Record<CompetitionState["status"], string> = {
  prepared: "",
  warmup: "Opwarming",
  round1: "Ronde 1",
  break: "Pauze",
  round2: "Ronde 2",
  semifinal: "Halve finale",
  final: "Finale",
  shootoff: "Afkamping",
  finished: "Einde wedstrijd",
};

const longDay = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", timeZone: CLUB_TIME_ZONE });
const welcomeDate = (date: string) => {
  const s = longDay.format(new Date(`${date}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function Screen({ state, live }: { state: CompetitionState; live: LiveRecord | undefined }) {
  const schedule = useMemo(() => competitionSchedule(state), [state]);
  const progress = useMemo(() => competitionProgress(state, schedule), [state, schedule]);
  // The heat on the line: a cards day (WSA) follows the operator's line, ahead of the typed cards.
  const line = onTheLine(state, schedule, progress, live);
  const { focusIndex, heatIndex } = line;
  const phaseIndex = line.phaseIndex ?? 0;
  const heat = heatIndex === null ? null : schedule[heatIndex];
  const comp = state.snapshot.competition;
  const firstUp = heat ? firstUpOf(state, heat) : null;
  const shooting = isShootingStatus(state.status) && heat;
  const lastRound = schedule.at(-1)?.round ?? comp.rounds;
  // The extra series of a WSA afkamping runs on the series timer like a beurt.
  const extra = state.status === "shootoff" && live?.shootoff?.scores ? shootoffHeat(live.shootoff.rankCode, live.shootoff.participants) : null;
  const timed = extra ?? heat;

  let body: ReactNode;
  // The WSA board brings its own header (BKC, the beurt and the series clock): no top bar above it.
  let board = false;
  switch (state.status) {
    case "prepared": {
      const n = [...state.entries.values()].filter((e) => !e.withdrawn).length;
      const sub = [welcomeDate(comp.date), comp.location, n > 0 ? `${n} schutters ingeschreven` : null].filter(Boolean).join(" · ");
      body = <Centered mark kicker="Welkom" title={comp.name} sub={sub} first={n > 0 ? firstUp : null} />;
      break;
    }
    case "warmup":
      body = live?.pauseEndsAt ? <Warmup end={live.pauseEndsAt} first={firstUp} /> : <Centered title="Opwarming" first={firstUp} />;
      break;
    case "break":
      body = <Pause state={state} live={live} schedule={schedule} heat={heat} />;
      break;
    case "shootoff":
      body = !live?.shootoff ? (
        <ShootoffWaiting state={state} />
      ) : live.shootoff.scores ? (
        <ShootoffSeriesLive state={state} live={live} draft={live.shootoff} scores={live.shootoff.scores} />
      ) : (
        <ShootoffLive state={state} draft={live.shootoff} />
      );
      break;
    case "finished":
      // For the prize-giving: the top three of every group (after a knockout final: its podium).
      body = <Podium state={state} kicker="Einde wedstrijd" title={state.format.knockout?.final ? "Podium" : "Eindstand"} />;
      break;
    default: {
      const cut = pendingShootoffs(state).find((p) => p.stage);
      // Round 1 is shot and the operator hasn't chosen between a break and going on yet.
      const between = heat && focusIndex < 0 && phaseDone(state, heat.round);
      board = !between && !!heat && setupFor(state, heat.groupCode, heat.round).entry === "points";
      body = between ? (
        <Centered kicker={comp.name} title={`${PHASE_LABEL[state.status]} is klaar`} sub="Zo meteen gaan we verder." first={firstUp} />
      ) : heat ? (
        board ? (
          <LiveLine state={state} live={live} schedule={schedule} heatIndex={heatIndex!} />
        ) : (
          <LiveHeat state={state} live={live} schedule={schedule} heatIndex={heatIndex!} phaseIndex={Math.min(phaseIndex, heat.phases.length - 1)} />
        )
      ) : cut ? (
        <Centered
          kicker="Afkamping"
          title="Gelijke stand op de grens"
          label={groupName(state, cut.groupCode)}
          first={{ names: cut.groups[0].map((e) => tvName(state, e)).join(" & "), list: null, meta: "De afkamping beslist wie verder mag" }}
        />
      ) : state.format.knockout?.final && groupsInShootingOrder(state).every((g) => knockoutPlan(state, g.code).done) ? (
        <Podium state={state} kicker={comp.name} />
      ) : (
        <Centered kicker={comp.name} title="Alle beurten geschoten" sub="De uitslag volgt." />
      );
    }
  }

  return (
    <>
      {state.status === "prepared" && <CornerClock />}
      {!board && state.status !== "prepared" && (
        <TopBar
          name={comp.name}
          phase={shooting ? null : PHASE_LABEL[state.status]}
          progress={
            shooting ? (
              <HeatProgress
                variant="tv"
                rounds={schedule.map((h) => h.round)}
                current={heatIndex}
                endLabel={roundTitle(state, lastRound)}
                className="w-[47.5rem]"
              />
            ) : null
          }
        />
      )}
      {body}
      <StartCountdown state={state} live={live} heat={timed} />
      {(board || extra) && <SeriesPaused state={state} live={live} heat={timed} />}
      <SeriesSounds state={state} live={live} heat={timed} />
    </>
  );
}
