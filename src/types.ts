export type BattingSide = "top" | "bottom";
export type TeamKey = "own" | "opponent";
export type TabKey = "order" | "score" | "output";
export type PitchType = "strike" | "swinging" | "looking" | "foul" | "ball" | "dead";
export type HitType = "" | "single" | "two-base" | "three-base" | "home-run";
export type BaseKey = "first" | "second" | "third";
export type TieBreakBase = "first" | "second";
export type RunnerDestination = BaseKey | "home";
export type RunnerSource = "batter" | BaseKey;
export type BatterBox = "right" | "left" | "unknown";
export type DroppedStrikeCause = "PB" | "WP" | "2-3E" | "2E-3";
export type AdvanceReason =
  | "walk"
  | "intentional-walk"
  | "dead-ball"
  | "dropped-third-strike"
  | "catcher-interference"
  | "error"
  | "steal"
  | "passed-ball"
  | "wild-pitch"
  | "balk"
  | "runner-interference"
  | "fielder-choice"
  | "hit";

export interface Player {
  rowId: string;
  battingOrder: string;
  positionNumber: string;
  jerseyNumber: string;
  name: string;
  batterBox: BatterBox;
}

export interface Team {
  id?: string;
  name: string;
  shortName?: string;
  color: "red" | "blue" | "black";
  colorHex: string;
  battingSide?: BattingSide;
}

/** Older saves grouped advances by the batting order (number). New plays use a namespaced string. */
export type ScorePlayGroup = number | string;

/** A one-based event number within the half-inning. pitch counts actual
 * pitch symbols so that non-pitch plays never affect the delivery count. */
export interface PitchTiming {
  timing: number;
  pitch: number;
  between?: boolean;
}

export interface RunnerState {
  id: string;
  /** Identifies the exact scorebook cell, even after batting around. */
  scoreLogKey?: string;
  teamKey: TeamKey;
  battingOrder: number;
  jerseyNumber: string;
  name: string;
  scoreCard: {
    tieBreakBase?: TieBreakBase;
    pitches: string[];
    pitchTimings?: PitchTiming[];
    result: string;
    outNumber: number;
    hitType: HitType;
    hitLocation?: string;
    /** Omitted on strikeouts recorded before cause selection was available. */
    droppedStrikeCause?: DroppedStrikeCause;
    /** Keep a confirmed infield grounder when the runner's cell is rebuilt. */
    grounder?: boolean;
    /** A second fielder recovered a missed ball before a throw to first. */
    recoveredAfterError?: boolean;
    bunt?: boolean;
    sacrificeBunt?: boolean;
  };
  scoreAdvances: {
    destination: RunnerDestination;
    reason: AdvanceReason;
    errorLabel?: string;
    /** Restore the initial pitch on another drag. Older saves use true for PB. */
    passedBallError?: boolean | "WP";
    laterPlay?: boolean;
    byBattingOrder?: number;
    playGroup?: ScorePlayGroup;
    /** Confirmed multi-runner steal notation; reason remains "steal". */
    stealLabel?: "DS" | "TS" | "FC";
    timing?: number;
  }[];
  scoreNotes: string[];
}

export type ScoreCellMark = {
  outPitcher?: string;
  /** A runner's out can occur during a later batter's turn. */
  outAtKey?: string;
  kind: "pitch" | "timing" | "result" | "out" | "note" | "advance" | "fielderOut" | "hitLocation" | "score";
  timing?: number;
  /** Number of preceding pitch symbols when kind is timing. */
  pitchIndex?: number;
  text: string;
  area?: "pitch" | "center" | "result" | "first" | "second" | "third" | "home";
  over?: boolean;
  /** Own advance that did not result from a hit (legacy marks lack this detail). */
  nonHit?: boolean;
  /** The batter was put out stretching a hit on the same play. */
  batterAdvance?: boolean;
  recoveredAfterError?: boolean;
  /** Whether a fielder-out label represents an explicitly caught fly. */
  flyOut?: boolean;
  /** Confirmed outfield catch with a run on the same play. */
  sacrificeFly?: boolean;
  /** A sacrifice is boxed. Other bunt outcomes keep their own notation. */
  bunt?: boolean;
  sacrificeBunt?: boolean;
  /** The first fielder number gets the ground-ball arc. */
  grounder?: boolean;
  /** The catch and the ensuing throw share this flag, never a rewritten out label. */
  flyThrow?: boolean;
  /** A tag on a direct throw to an occupied base. Older saves lack this flag. */
  pickoff?: boolean;
  droppedStrikeCause?: DroppedStrikeCause;
  arrow?: boolean;
  playGroup?: ScorePlayGroup;
};

export type BaseRunners = Record<BaseKey, RunnerState | null>;

/** Team earned runs, reconstructed one confirmed play at a time (rule 9.16). */
export interface EarnedRunState {
  outs: number;
  actualOuts: number;
  // Zero means the runner would not have reached base. Four means home.
  runners: { key: string; base: number; actualBase: number }[];
}

export interface GameState {
  earnedRunState?: EarnedRunState;
  inning: number;
  /** The top half where the scorer declared a tie-break. Both teams continue until game set. */
  tieBreakInning?: number;
  /** Next scorebook slot in the half-inning. Two TR slots precede the first batter. */
  inningPlateIndex?: number;
  half: "表" | "裏";
  balls: number;
  strikes: number;
  outs: number;
  ownScore: number;
  opponentScore: number;
  ownBattingOrder: number;
  opponentBattingOrder: number;
  battingOrder: number;
  currentBatterJerseyNumber: string;
  currentOpponentBatterJerseyNumber: string;
  currentPitcherJerseyNumber: string;
  currentOpponentPitcherJerseyNumber: string;
  hitType: HitType;
  firstPitchEntered: boolean;
  gameStarted: boolean;
  gameEnded?: boolean;
  runnerFirst: boolean;
  runners: BaseRunners;
}

export type BatterRecord = Pick<ScoreLogEntry, "jerseyNumber" | "playerName" | "positionNumber" | "batterBox" | "playerRowId" | "unregisteredId">;

/** One confirmed play before the plate result. A pickoff may add no pitch.
 * Store just the changes, not a copy of the lineup and score sheet per pitch. */
export interface PlateStep {
  pitch: number;
  timing?: number;
  between?: boolean;
  moves?: { key: string; path: Pick<RunnerState["scoreAdvances"][number],
    "destination" | "reason" | "stealLabel" | "errorLabel" | "timing">[] }[];
  outs?: string[];
}

export interface PlateAppearance {
  memo?: string;
  steps?: PlateStep[];
  /** Pitcher on the mound when the walk was declared, even before pitch one. */
  intentionalWalkPitcher?: string;
  /** Older games used K for every strikeout. Only new, explicit choices are called strikes. */
  calledStrikeout?: boolean;
  /** Defensive jersey per delivery. Empty strings mark unidentified pitchers. */
  pitchOwners?: string[];
  /** Count deliveries, not confirmed plays (a pickoff adds no pitch). */
  pinchHit?: { original: Player; incomingId: string; afterPitch?: number };
  /** Number of confirmed inputs in this still-in-progress plate appearance. */
  confirmedPlayCount?: number;
  pitches: string[];
  result: string;
  outNumber: number;
  batterScored?: boolean;
  // Retain the final advance until the play (including any home outs) is confirmed.
  scoringRunners?: RunnerState[];
  /** Pending outs whose bases have already been taken by other runners. */
  displacedRunners?: RunnerState[];
  /** Cleared after every 確定, even when the batter stays at the plate. */
  runnerOutKeys?: string[];
  /** Explicitly selected outfield direction for the home-run decision. */
  homeRunLocation?: string;
  /** Where the batter was when the scorer tapped the outfielder's error. */
  outfieldError?: { position?: string; location: string; bases: number };
  /** Only until confirmation, to retain the hit when a batter is put out advancing. */
  retiredBatter?: { runner: RunnerState; destination: RunnerDestination };
  /** BT contact and first fielder on an attempted play on a lead runner. */
  bunt?: boolean;
  leadSafeFielder?: string;
  flyOut?: boolean;
  flyThrow?: boolean;
}

export interface ScoreLogEntry {
  /** Placed runners have their own scorebook cells but no plate appearance or pitches. */
  tieBreakBase?: TieBreakBase;
  tieBreakPitcher?: string;
  /** Stable within a team even if numbers change or the player returns to the bench. */
  playerRowId?: string;
  /** A blank batter and a blank bench player can still be different people. */
  unregisteredId?: string;
  memo?: string;
  steps?: PlateStep[];
  intentionalWalkPitcher?: string;
  /** Older games used K for every strikeout. Only new, explicit choices are called strikes. */
  calledStrikeout?: boolean;
  /** Defensive jersey per delivery. Empty strings mark unidentified pitchers. */
  pitchOwners?: string[];
  /** Explicit bench selection only. Older games have no substitution metadata. */
  pinchHitFor?: BatterRecord;
  /** Completed pitches before the substitution. Unknown in older records. */
  pinchHitAfterPitch?: number;
  /** Identity of the runner when this logged plate appearance receives a later advance. */
  runnerId?: string;
  teamKey: TeamKey;
  battingOrder: number;
  inning: number;
  /** Zero-based scorebook slot within this half-inning, including placed runners. */
  inningPlateIndex?: number;
  marks: ScoreCellMark[];
  hitType: HitType;
  showInningEndSlash: boolean;
  jerseyNumber: string;
  playerName: string;
  positionNumber: string;
  batterBox: BatterBox;
}

export interface LineupChange {
  /** Unresolved defensive assignment. Slot zero is reserved for these changes. */
  pendingId?: string;
  team: TeamKey;
  slot: number;
  at: number;
  before: BatterRecord;
  after: BatterRecord;
  /** The plate appearance stays with the batter, even after a runner takes over. */
  pinchRun?: { scoreLogKey: string; base: BaseKey };
  /** Only changes made while this team is fielding have a known defensive time. */
  defense?: { inning: number; outs: number; pitch: number };
}

/** Corrected assignments apply from this point without implying a substitution. */
export interface OrderCorrection {
  team: TeamKey;
  at: number;
  slots: number[];
  pitcher?: boolean;
  pitch: number;
}

export interface AppState {
  lineupChanges?: LineupChange[];
  orderCorrections?: OrderCorrection[];
  ownTeam: Team & { battingSide: BattingSide };
  opponentTeam: Team;
  ownOrder: Player[];
  opponentOrder: Player[];
  game: GameState;
  plate: PlateAppearance;
  promptedBatterKeys: string[];
  scoreLog: ScoreLogEntry[];
}
