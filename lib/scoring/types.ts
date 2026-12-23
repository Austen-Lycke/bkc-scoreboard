/** Shared domain types for the scoring engine. Pure data, no I/O. */

export type DisciplineType = "spanish_knockdown" | "wsa_v1" | "wsa_v2";

export interface Target {
  id: string;
  /** As the judge calls it, e.g. "Links 2". */
  label: string;
  points: number;
  /** 1 = top row. Used to draw the knockdown. */
  row: number;
  /** Diameter of the plate, for drawing to scale. */
  sizeMm: number;
}

export interface Setup {
  id: string;
  name: string;
  disciplineType: DisciplineType;
  targets: Target[];
  /**
   * How a pass is entered. "plates" (default): the operator taps the plates that fell.
   * "points": the operator types the score of the series from the scorecard (WSA).
   */
  entry?: "plates" | "points";
}

export interface RankDef {
  code: string;
  name: string;
  /** 0 = lowest (Junior), higher = better. */
  order: number;
  isJunior?: boolean;
}

/** One shooter's 7 shots on one knockdown in one round, already scored. */
export interface ScoredPass {
  entryId: string;
  round: number;
  knockdown: number;
  score: number;
}

/**
 * One "afkamping" iteration. Called targets: the judge calls them one by one and every tied shooter
 * shoots at each. An extra series (WSA): everyone shoots one more series, and only `scores` is filled in.
 */
export interface ShootoffIteration {
  participants: string[];
  calls: { targetId: string; points: number }[];
  /** Per participant: hit (true) / miss (false), aligned with `calls`. */
  results: Record<string, boolean[]>;
  /** Per participant: the points of the extra series. */
  scores?: Record<string, number>;
}

/** Shooters who shoot and are ranked together. Without groups, every rank is its own group. */
export interface GroupDef {
  code: string;
  name: string;
  rankCodes: string[];
}

/** The countdowns the TV shows on a timed day. */
export interface FormatTiming {
  seriesSeconds: number;
  /** Rest between two series of the same heat. */
  recoverSeconds: number;
  /** Warmup before a round. */
  warmupSeconds: number;
}

/**
 * After the qualification rounds: a semi-final and/or an elimination final, each optional.
 *
 * `rules: "wsa"` (the WSA rulebook, 4th edition and the 2025 supplement): the best half, rounded up and never
 * fewer than `podium`, goes to the semi-final along with everyone level with the last of them. All of
 * them shoot the final (at most 30), which narrows down in the steps of `WSA_FINAL_STEPS` to a duel.
 *
 * Without `rules` (days made until 2026-12-23): the best half, rounded down and never fewer than
 * `podium`, goes on to each next stage; every final series drops the last `dropPerStep`, until `podium`
 * shooters shoot one series for the podium places.
 */
export interface KnockoutFormat {
  rules?: "wsa";
  /** The groups that shoot these stages; the others are done after qualification. Without it: every group. */
  groups?: string[];
  semifinal: boolean;
  final: boolean;
  semiSetup: Setup;
  finalSetup: Setup;
  /** Series in the one semi-final round. */
  semiSeries: number;
  dropPerStep: number;
  podium: number;
}

/** One qualification round of a WSA day: how many series, on which plates, and who shoots it. */
export interface QualificationRound {
  series: number;
  setup: Setup;
  /** The groups that shoot this round. Without it: every group. */
  groups?: string[];
}

/**
 * How a competition is shot. The Spanish day: pairs on 2 knockdowns that swap after each pass.
 * A WSA day: up to 15 shooters on their own frame, in series, nobody swaps.
 */
export interface CompetitionFormat {
  /** Shooters on the line at the same time, one per knockdown (frame). */
  lanes: number;
  /**
   * Scored series (passes) per shooter per qualification round. With `qualification`: how many series a
   * group shoots in a row; a round with more is shot in turns, so the next group shoots in between.
   */
  seriesPerRound: number;
  /** After each series every shooter moves on to the next knockdown. Needs `seriesPerRound === lanes`. */
  rotate: boolean;
  groups?: GroupDef[];
  /** The qualification rounds in order, as many as the competition has. Goes before `seriesPerRound` and `setupByRound`. */
  qualification?: QualificationRound[];
  /** Setup per qualification round ("1", "2"): how WSA days were made until 2026-12-23. */
  setupByRound?: Record<string, Setup>;
  /** How a tie is settled: "series" is an extra series, most points wins (WSA). Without it: called targets. */
  shootoff?: "series";
  timing?: FormatTiming;
  knockout?: KnockoutFormat;
}

export type SeasonRule =
  | { type: "sum" }
  | { type: "best_n"; n: number }
  | { type: "average"; minParticipations: number };
