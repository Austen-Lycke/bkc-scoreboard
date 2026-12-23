import { describe, expect, it } from "vitest";
import {
  buildDemoSnapshot,
  buildState,
  competitionProgress,
  competitionSchedule,
  entriesOfGroup,
  heatKey,
  knockoutPlan,
  partName,
  passColumns,
  passLabel,
  pendingShootoffs,
  platePoints,
  publicView,
  seriesName,
  setupFor,
  shootoffHeat,
  shootoffSetup,
  standingsFor,
  undoActions,
  type CompetitionEvent,
  type CompetitionSnapshot,
  type CompetitionState,
  type EventPayload,
  type EventType,
} from ".";

/** Event log with a strictly increasing clock. */
function makeLog(snapshot: CompetitionSnapshot) {
  let t = Date.parse("2026-11-07T10:00:00Z");
  const events: CompetitionEvent[] = [];
  const emit = <T extends EventType>(type: T, payload: EventPayload<T>) => {
    t += 1000;
    events.push({ id: crypto.randomUUID(), competitionId: snapshot.competition.id, deviceId: "test", at: new Date(t).toISOString(), type, payload } as CompetitionEvent);
  };
  return { events, emit, state: () => buildState(snapshot, events) };
}

/**
 * Scores the schedule heat by heat until `stop` says so or nothing is left. `score` gives the typed
 * score of a series (it must be possible on that series' variant).
 */
function play(log: ReturnType<typeof makeLog>, score: (entryId: string, round: number, series: number) => number, stop: (s: CompetitionState) => boolean = () => false) {
  for (let guard = 0; guard < 200; guard++) {
    const state = log.state();
    if (stop(state)) return state;
    const progress = competitionProgress(state);
    if (progress.heatIndex === null) return state;
    const heat = competitionSchedule(state)[progress.heatIndex];
    for (const s of heat.phases[progress.phaseIndex!]) {
      log.emit("pass.recorded", { entryId: s.entryId, round: heat.round, knockdown: s.knockdown, hits: [], score: score(s.entryId, heat.round, s.knockdown) });
    }
  }
  throw new Error("schedule never ended");
}

const wsa = () => buildDemoSnapshot(new Date("2026-11-07T09:00:00Z"), "wsa");
const adultIds = (state: CompetitionState) => entriesOfGroup(state, "volwassenen").map((e) => e.entryId);

/** Distinct totals within each group: the first series (2·4·6·8·10, max 30) differs per shooter, everything after is equal. */
function distinctScores(state: CompetitionState) {
  const index = new Map(["junior", "volwassenen"].flatMap((g) => entriesOfGroup(state, g).map((e, i) => [e.entryId, i] as const)));
  return (id: string, round: number, series: number) => (round === 1 && series === 1 ? 2 + 2 * index.get(id)! : round === 1 ? 20 : 30);
}

describe("a WSA day", () => {
  it("puts Junior and all adults on the line as two groups, everyone on their own frame", () => {
    const state = buildState(wsa());
    expect(state.rejected).toEqual([]);
    const schedule = competitionSchedule(state);
    expect(schedule.map((h) => `${h.round}:${h.groupCode}:${h.shooters.length}`)).toEqual(["1:junior:3", "1:volwassenen:14", "1:junior:3", "1:volwassenen:14", "2:volwassenen:14"]);
    // Everyone on the same frame throughout, 2 series in a row.
    const lanes = Array.from({ length: 14 }, (_, i) => i + 1);
    for (const i of [1, 3, 4]) expect(schedule[i].phases.map((ph) => ph.map((s) => s.lane))).toEqual(Array(2).fill(lanes));
    const round1 = ["R1 reeks 1", "R1 reeks 2", "R1 reeks 3", "R1 reeks 4"];
    expect(passColumns(state, "junior").map((c) => passLabel(c))).toEqual(round1);
    expect(passColumns(state, "volwassenen").slice(0, 6).map((c) => passLabel(c))).toEqual([...round1, "R2 reeks 1", "R2 reeks 2"]);
  });

  it("shoots round 1 in two halves: every group 2 series, then every group its other 2", () => {
    const state = buildState(wsa());
    const schedule = competitionSchedule(state);
    expect(schedule.map((h) => [h.round, h.groupCode, partName(h), h.phases.map((ph) => ph[0].knockdown)])).toEqual([
      [1, "junior", "1ste helft", [1, 2]],
      [1, "volwassenen", "1ste helft", [1, 2]],
      [1, "junior", "2de helft", [3, 4]],
      [1, "volwassenen", "2de helft", [3, 4]],
      [2, "volwassenen", null, [1, 2]],
    ]);
    // The same shooters, but a beurt of its own: the timer and the line pointer must not mix them up.
    expect(new Set(schedule.map(heatKey)).size).toBe(5);
    expect(schedule[2].phases.map((_, i) => seriesName(schedule[2], i + 1))).toEqual(["Reeks 3", "Reeks 4"]);
  });

  it("goes past every beurt of a big group before the second half starts", () => {
    const snapshot = wsa();
    snapshot.competition.format = { ...snapshot.competition.format!, lanes: 5 };
    const round1 = competitionSchedule(buildState(snapshot)).filter((h) => h.round === 1);
    const half = ["junior:0", "volwassenen:0", "volwassenen:1", "volwassenen:2"];
    expect(round1.map((h) => `${h.groupCode}:${h.index}`)).toEqual([...half, ...half]);
    expect(round1.map((h) => h.part!.n)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it("shows the website the half and the series of the round", () => {
    const log = makeLog(wsa());
    const state = play(log, distinctScores(log.state()), (s) => competitionProgress(s).heatIndex === 2);
    const view = publicView(state);
    expect(view.current).toMatchObject({ roundLabel: "Ronde 1 · 2de helft", rankName: "Junior", series: 3, heatNumber: 1, heatsInRank: 1 });
    expect(view.current!.shooters[0].col).toBe(2);
    expect(view.next.map((n) => n.roundLabel)).toEqual(["Ronde 1 · 2de helft", "Ronde 2"]);
  });

  it("takes typed points that the plates of the round can make, and refuses typos", () => {
    const log = makeLog(wsa());
    const [a] = adultIds(log.state());
    const junior = entriesOfGroup(log.state(), "junior")[0].entryId;
    log.emit("pass.recorded", { entryId: a, round: 1, knockdown: 1, hits: [], score: 28 }); // 2·4·6·8·10
    log.emit("pass.recorded", { entryId: a, round: 1, knockdown: 4, hits: [], score: 25 }); // impossible
    log.emit("pass.recorded", { entryId: a, round: 2, knockdown: 1, hits: [], score: 40 }); // 5 × 10
    log.emit("pass.recorded", { entryId: a, round: 2, knockdown: 2, hits: [], score: 35 }); // impossible
    log.emit("pass.recorded", { entryId: a, round: 2, knockdown: 3, hits: [], score: 10 }); // no third series
    log.emit("pass.recorded", { entryId: junior, round: 2, knockdown: 1, hits: [], score: 10 }); // adults only
    log.emit("pass.recorded", { entryId: a, round: 1, knockdown: 2, hits: ["plate-1"] }); // no score typed
    const state = log.state();
    expect([...state.passes.values()].map((p) => p.score)).toEqual([28, 40]);
    expect(state.rejected.map((r) => r.reason)).toEqual([
      "25 punten kan niet op WSA variant 1 · groot naar klein",
      "35 punten kan niet op WSA variant 2 · allemaal klein",
      "Ronde of knockdown bestaat niet",
      "Ronde of knockdown bestaat niet",
      "Score ontbreekt",
    ]);
  });

  it("shoots round 1 on 2·4·6·8·10, round 2 and the knockout on the tens", () => {
    const state = buildState(wsa());
    expect([1, 2, 3, 4].map((round) => platePoints(setupFor(state, "volwassenen", round)))).toEqual(["2·4·6·8·10", ...Array(3).fill("10·10·10·10·10")]);
    // An afkamping is on the plates the group shot last.
    expect(platePoints(shootoffSetup(state, "volwassenen"))).toBe("10·10·10·10·10");
    expect(platePoints(shootoffSetup(state, "junior"))).toBe("2·4·6·8·10");
  });

  it("tells the website which series each group shoots", () => {
    const view = publicView(buildState(wsa()));
    expect(view.passNote).toBe("4 reeksen voor junior, 6 voor volwassenen, dan halve finale en finale (volwassenen)");
    // 4 + 2, and the semi-final, which is known from the start.
    expect(view.passLabels).toHaveLength(8);
    expect(view.ranks.map((r) => [r.code, r.columns])).toEqual([
      ["junior", [0, 1, 2, 3]],
      ["volwassenen", [0, 1, 2, 3, 4, 5, 6, 7]],
    ]);
  });

  it("sets the order of a group, not of a rank inside it", () => {
    const log = makeLog(wsa());
    const ids = adultIds(log.state()).reverse();
    log.emit("order.set", { rankCode: "volwassenen", entryIds: ids, source: "manual" });
    log.emit("order.set", { rankCode: "klasse3", entryIds: ids, source: "manual" });
    const state = log.state();
    expect(competitionSchedule(state)[1].shooters).toEqual(ids);
    expect(state.rejected.map((r) => r.reason)).toEqual(["Onbekende klasse klasse3"]);
  });

  describe("the knockout by the WSA rules", () => {
    const heatsOf = (state: CompetitionState, group: string) => knockoutPlan(state, group).heats.map((h) => `${h.round}:${h.shooters.length}`);
    /** The WSA demo with only the first `n` adults. */
    const withAdults = (n: number) => {
      const log = makeLog(wsa());
      for (const id of adultIds(log.state()).slice(n)) log.emit("entry.updated", { entryId: id, withdrawn: true });
      expect(adultIds(log.state())).toHaveLength(n);
      return log;
    };

    it("runs semi-final and final: best half on, all of them in the final, down to a duel", () => {
      const log = makeLog(wsa());
      const state = play(log, distinctScores(log.state()));
      expect(competitionProgress(state).heatIndex).toBeNull();
      // 14 adults → 7 in the semi-final (round 3) → the same 7 in the final: 7 → 6 → 4 → 3 → 2.
      expect(heatsOf(state, "volwassenen")).toEqual(["3:7", "4:7", "5:6", "6:4", "7:3", "8:2"]);
      const adults = knockoutPlan(state, "volwassenen");
      expect(adults.done).toBe(true);
      const ranking = standingsFor(state, "volwassenen").rows;
      // The leader after qualification stands on KD 1 and wins.
      expect(adults.heats[0].shooters[0]).toBe(ranking[0].entryId);
      expect(ranking.slice(0, 7).map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(ranking.every((r) => r.tie === "none")).toBe(true);
      expect(passColumns(state, "volwassenen").slice(6).map((c) => passLabel(c))).toEqual(["HF reeks 1", "HF reeks 2", "F1", "F2", "F3", "F4", "F5"]);
    });

    it("rounds the half of an odd field up: 11 → 6", () => {
      const log = withAdults(11);
      const state = play(log, distinctScores(log.state()));
      expect(heatsOf(state, "volwassenen")).toEqual(["3:6", "4:6", "5:4", "6:3", "7:2"]);
    });

    it("runs with 3 adults too", () => {
      const log = withAdults(3);
      const state = play(log, distinctScores(log.state()));
      expect(heatsOf(state, "volwassenen")).toEqual(["3:3", "4:3", "5:2"]);
      expect(standingsFor(state, "volwassenen").complete).toBe(true);
    });

    it("ends the day of the juniors after the qualification", () => {
      const log = makeLog(wsa());
      const state = play(log, distinctScores(log.state()));
      expect(heatsOf(state, "junior")).toEqual([]);
      expect(standingsFor(state, "junior").complete).toBe(true);
      expect(passColumns(state, "junior")).toHaveLength(4);
      // 4 series, not the 6 of the adults: done after round 1.
      expect(standingsFor(state, "junior").rows.every((r) => r.passCount === 4)).toBe(true);
    });

    it("takes everyone level with the last one to the semi-final, without an afkamping", () => {
      const log = makeLog(wsa());
      const scores = distinctScores(log.state());
      const byScore = [...adultIds(log.state())].sort((a, b) => scores(b, 1, 1) - scores(a, 1, 1));
      const [seventh, eighth] = [byScore[6], byScore[7]];
      const state = play(log, (id, round, series) => scores(id === eighth ? seventh : id, round, series), (s) => knockoutPlan(s, "volwassenen").heats.length > 0);
      expect(pendingShootoffs(state).filter((p) => p.stage)).toEqual([]);
      expect([...knockoutPlan(state, "volwassenen").heats[0].shooters].sort()).toEqual(byScore.slice(0, 8).sort());
    });

    it("waits for an afkamping when a tie sits on the line in the final", () => {
      const log = makeLog(wsa());
      const scores = distinctScores(log.state());
      const byScore = [...adultIds(log.state())].sort((a, b) => scores(b, 1, 1) - scores(a, 1, 1));
      const [sixth, seventh] = [byScore[5], byScore[6]];
      // 6th and 7th are level all day: both are in the final, but only one goes on to the series with 6.
      let state = play(log, (id, round, series) => scores(id === seventh ? sixth : id, round, series), (s) => knockoutPlan(s, "volwassenen").blocked !== null);
      const pending = pendingShootoffs(state).find((p) => p.groupCode === "volwassenen")!;
      expect(pending.stage).toBe("cut:4");
      expect([...pending.groups[0]].sort()).toEqual([sixth, seventh].sort());
      log.emit("shootoff.recorded", {
        iterationId: crypto.randomUUID(),
        rankCode: "volwassenen",
        stage: "cut:4",
        participants: pending.groups[0],
        calls: [{ targetId: "plate-1", points: 10 }],
        results: { [seventh]: [true], [sixth]: [false] },
      });
      state = log.state();
      const next = knockoutPlan(state, "volwassenen").heats.at(-1)!;
      expect(next.shooters).toHaveLength(6);
      expect(next.shooters).toContain(seventh);
      expect(next.shooters).not.toContain(sixth);
      // The cut's afkamping doesn't settle anything in the final standings.
      expect(standingsFor(state, "volwassenen").rows.find((r) => r.entryId === sixth)!.tie).not.toBe("resolved");
    });

    it("cuts to the best half once without a semi-final", () => {
      const log = makeLog(wsa());
      log.emit("knockout.set", { semifinal: false, final: true });
      const state = play(log, distinctScores(log.state()));
      expect(heatsOf(state, "volwassenen")).toEqual(["3:7", "4:6", "5:4", "6:3", "7:2"]);
    });

    it("ranks a later drop-out below the ones who went on, even on the same total", () => {
      const log = makeLog(wsa());
      const scores = distinctScores(log.state());
      // Final series all 0: totals don't move, but surviving a step still ranks higher.
      const state = play(log, (id, round, series) => (round > 3 ? 0 : scores(id, round, series)));
      expect(standingsFor(state, "volwassenen").rows.slice(0, 7).map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });
  });

  describe("an afkamping: one extra series, most points wins", () => {
    /** The juniors shoot round 1 with everyone on 4 × 20. */
    const tiedJuniors = () => {
      const log = makeLog(wsa());
      const scores = distinctScores(log.state());
      const juniors = entriesOfGroup(log.state(), "junior").map((e) => e.entryId);
      play(log, (id, round, series) => (juniors.includes(id) ? 20 : scores(id, round, series)), (s) => standingsFor(s, "junior").complete);
      return { log, juniors };
    };
    const record = (log: ReturnType<typeof makeLog>, participants: string[], points: number[], stage?: string, rankCode = "junior") =>
      log.emit("shootoff.recorded", {
        iterationId: crypto.randomUUID(),
        rankCode,
        ...(stage && { stage }),
        participants,
        calls: [],
        results: {},
        scores: Object.fromEntries(participants.map((id, i) => [id, points[i]])),
      });

    it("ranks by the points of the extra series, and shoots again among those still level", () => {
      const { log, juniors } = tiedJuniors();
      const [a, b, c] = juniors;
      expect(pendingShootoffs(log.state())).toEqual([{ groupCode: "junior", groups: [expect.arrayContaining(juniors)] }]);
      record(log, juniors, [24, 24, 30]);
      expect(pendingShootoffs(log.state())).toEqual([{ groupCode: "junior", groups: [expect.arrayContaining([a, b])] }]);
      record(log, [a, b], [0, 2]);
      const state = log.state();
      expect(state.rejected).toEqual([]);
      expect(pendingShootoffs(state)).toEqual([]);
      expect(standingsFor(state, "junior").rows.map((r) => [r.entryId, r.position, r.tie, r.total])).toEqual([
        [c, 1, "resolved", 80],
        [b, 2, "resolved", 80],
        [a, 3, "resolved", 80],
      ]);
    });

    it("refuses a score the plates can't make, and a missing one", () => {
      const { log, juniors } = tiedJuniors();
      record(log, juniors, [24, 25, 30]);
      record(log, juniors, [24, 26]);
      expect(log.state().rejected.map((r) => r.reason)).toEqual([
        "25 punten kan niet op WSA variant 1 · groot naar klein",
        "Afkamping onvolledig: niet elke schutter heeft een score",
      ]);
    });

    it("has a heat of its own for the timer, never the same as a beurt of the day", () => {
      const { log, juniors } = tiedJuniors();
      const extra = shootoffHeat("junior", juniors);
      expect(extra.phases.map((ph) => ph.map((s) => s.entryId))).toEqual([juniors]);
      expect(competitionSchedule(log.state()).map(heatKey)).not.toContain(heatKey(extra));
    });
  });

  it("ends after qualification when both are switched off", () => {
    const log = makeLog(wsa());
    log.emit("knockout.set", { semifinal: false, final: false });
    const state = play(log, distinctScores(log.state()));
    expect(competitionSchedule(state)).toHaveLength(5);
    expect(standingsFor(state, "volwassenen").complete).toBe(true);
    expect(passColumns(state)).toHaveLength(6);
  });

  describe("a day made before it followed the WSA rules", () => {
    const old = () => {
      const snapshot = wsa();
      const { rules, groups, ...knockout } = snapshot.competition.format!.knockout!;
      expect([rules, groups]).toEqual(["wsa", ["volwassenen"]]);
      const { qualification, shootoff, ...format } = snapshot.competition.format!;
      expect(shootoff).toBe("series");
      snapshot.competition.format = { ...format, knockout, setupByRound: { "1": qualification![0].setup, "2": qualification![1].setup } };
      return snapshot;
    };

    it("keeps 2 rounds of 2 series for everyone", () => {
      const state = buildState(old());
      expect(competitionSchedule(state).map((h) => `${h.round}:${h.groupCode}:${h.phases.length}`)).toEqual(["1:junior:2", "1:volwassenen:2", "2:junior:2", "2:volwassenen:2"]);
      expect([1, 2].map((round) => platePoints(setupFor(state, "junior", round)))).toEqual(["2·4·6·8·10", "10·10·10·10·10"]);
      expect(platePoints(shootoffSetup(state, "junior"))).toBe("10·10·10·10·10");
    });

    it("runs semi-final and final: best half on, frames by total, podium of 3", () => {
      const log = makeLog(old());
      const state = play(log, distinctScores(log.state()));
      expect(competitionProgress(state).heatIndex).toBeNull();
      const adults = knockoutPlan(state, "volwassenen");
      // 14 adults → 7 in the semi-final (round 3) → 3 in the final, who shoot one podium series (round 4).
      expect(adults.heats.map((h) => `${h.round}:${h.shooters.length}`)).toEqual(["3:7", "4:3"]);
      expect(adults.done).toBe(true);
      const ranking = standingsFor(state, "volwassenen").rows;
      // The leader after qualification stands on KD 1 and wins.
      expect(adults.heats[0].shooters[0]).toBe(ranking[0].entryId);
      expect(ranking.slice(0, 3).map((r) => r.position)).toEqual([1, 2, 3]);
      expect(ranking.map((r) => r.tie).every((t) => t === "none")).toBe(true);
      // Juniors: 3 go through every stage.
      expect(knockoutPlan(state, "junior").heats.map((h) => `${h.round}:${h.shooters.length}`)).toEqual(["3:3", "4:3"]);
      expect(passColumns(state, "volwassenen").map((c) => passLabel(c))).toEqual(["R1 reeks 1", "R1 reeks 2", "R2 reeks 1", "R2 reeks 2", "HF reeks 1", "HF reeks 2", "F1"]);
    });

    it("drops the last 2 after every final series when there's no semi-final", () => {
      const log = makeLog(old());
      log.emit("knockout.set", { semifinal: false, final: true });
      const state = play(log, distinctScores(log.state()));
      // 14 → 7 in the final: 7 → 5 → 3, then the podium series.
      expect(knockoutPlan(state, "volwassenen").heats.map((h) => `${h.round}:${h.shooters.length}`)).toEqual(["3:7", "4:5", "5:3"]);
    });

    it("ranks a later drop-out below the podium, even on the same total", () => {
      const log = makeLog(old());
      log.emit("knockout.set", { semifinal: false, final: true });
      const scores = distinctScores(log.state());
      // Final series all 0: totals don't move, but surviving a step still ranks higher.
      const state = play(log, (id, round, series) => (round > 2 ? 0 : scores(id, round, series)));
      const rows = standingsFor(state, "volwassenen").rows;
      expect(rows.slice(0, 7).map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it("waits for an afkamping when a tie sits on the cut line", () => {
      const log = makeLog(old());
      const scores = distinctScores(log.state());
      const ids = adultIds(log.state());
      // Make 7th and 8th best equal after qualification: the cut to the semi-final (7) runs between them.
      const byScore = [...ids].sort((a, b) => scores(b, 1, 1) - scores(a, 1, 1));
      const [seventh, eighth] = [byScore[6], byScore[7]];
      let state = play(log, (id, round, series) => scores(id === eighth ? seventh : id, round, series), (s) =>
        competitionSchedule(s).some((h) => h.round === 3 && h.groupCode === "junior") && competitionProgress(s).heatIndex === null,
      );
      expect(knockoutPlan(state, "volwassenen").heats).toEqual([]);
      const pending = pendingShootoffs(state).find((p) => p.groupCode === "volwassenen")!;
      expect(pending.stage).toBe("cut:2");
      expect([...pending.groups[0]].sort()).toEqual([seventh, eighth].sort());

      log.emit("shootoff.recorded", {
        iterationId: crypto.randomUUID(),
        rankCode: "volwassenen",
        stage: "cut:2",
        participants: pending.groups[0],
        calls: [{ targetId: "plate-1", points: 10 }],
        results: { [eighth]: [true], [seventh]: [false] },
      });
      state = log.state();
      const semi = knockoutPlan(state, "volwassenen").heats[0];
      expect(semi.shooters).toContain(eighth);
      expect(semi.shooters).not.toContain(seventh);
      // The cut's afkamping doesn't settle anything in the final standings.
      expect(standingsFor(state, "volwassenen").rows.find((r) => r.entryId === seventh)!.tie).not.toBe("resolved");
    });
  });

  it("only switches stages before the knockout has a score", () => {
    const log = makeLog(wsa());
    const state = play(log, distinctScores(log.state()), (s) => s.passes.size > 0 && [...s.passes.values()].some((p) => p.round > 2));
    expect(state.format.knockout?.semifinal).toBe(true);
    log.emit("knockout.set", { semifinal: false, final: true });
    expect(log.state().rejected.at(-1)?.reason).toBe("De halve finale of finale is al begonnen");
    expect(log.state().format.knockout?.semifinal).toBe(true);
  });

  it("undoes a save of typed scores", () => {
    const log = makeLog(wsa());
    const [a] = adultIds(log.state());
    log.emit("pass.recorded", { entryId: a, round: 1, knockdown: 1, hits: [], score: 20 });
    log.emit("pass.recorded", { entryId: a, round: 1, knockdown: 1, hits: [], score: 24 });
    const state = log.state();
    const save = { heatKey: "x", phaseIndex: 0, focused: false, at: "", passes: [{ entryId: a, round: 1, knockdown: 1, hits: [], score: 24, previous: [], previousScore: 20 }] };
    expect(undoActions(state, save)).toEqual([{ type: "pass.recorded", payload: { entryId: a, round: 1, knockdown: 1, hits: [], score: 20 } }]);
    expect(undoActions(state, { ...save, passes: [{ ...save.passes[0], previousScore: null }] })).toEqual([
      { type: "pass.cleared", payload: { entryId: a, round: 1, knockdown: 1 } },
    ]);
    expect(undoActions(state, { ...save, passes: [{ ...save.passes[0], score: 22 }] })).toBeNull();
  });
});
