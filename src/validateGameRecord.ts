import type { GameRecord, StateSnapshot } from "./persistence";
import type {
  AppState, BatterRecord, GameState, LineupChange, OrderCorrection, PlateAppearance, PlateStep, Player,
  RunnerState, ScoreCellMark, ScoreLogEntry, Team
} from "./types";

// Check imported JSON before it can reach either the score sheet or a correction.
// Keep validators for optional fields too: older saves can omit them.
type Check = (value: unknown) => boolean;
type Fields<T> = { [K in keyof T]-?: Check };
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
function shape<T>(fields: Fields<T>): Check {
  const checks: [string, Check][] = Object.entries(fields);
  return v => object(v) && Object.keys(v).every(k => Object.prototype.hasOwnProperty.call(fields, k)) &&
    checks.every(([key, check]) => check(v[key]));
}
const optional = (check: Check): Check => v => v === undefined || check(v);
const list = (check: Check): Check => v => Array.isArray(v) && v.every(check);
const text = (v: unknown): v is string => typeof v === "string";
const bool: Check = v => typeof v === "boolean";
const oneOf = (...options: string[]): Check => v => text(v) && options.includes(v);
const integer = (min: number, max = Number.MAX_SAFE_INTEGER): Check =>
  v => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const count = integer(0);
// These values drive array allocations when building the score sheet.
const inning = integer(1, 999);
const inningPlateIndex = optional(integer(0, 9999));
const battingOrder = integer(1, 9);
const teamKey = oneOf("own", "opponent");
const side = oneOf("top", "bottom");
const batterBox = oneOf("left", "right", "unknown");
const hitType = oneOf("", "single", "two-base", "three-base", "home-run");
const destination = oneOf("first", "second", "third", "home");
const tieBreakBase = optional(oneOf("first", "second"));
const flag = optional(bool);
const timing = optional(count);
const playGroup = optional(v => text(v) || count(v));
const droppedStrikeCause = optional(oneOf("PB", "WP", "2-3E", "2E-3"));

const team: Fields<Team> = {
  name: text, shortName: optional(text), id: optional(text), color: oneOf("red", "blue", "black"),
  colorHex: text, battingSide: optional(side)
};
const player = shape<Player>({
  rowId: v => text(v) && v.length > 0, name: text, jerseyNumber: text, positionNumber: text, battingOrder: text, batterBox
});
const lineup: Check = v => Array.isArray(v) && v.length >= 9 && v.every(player) &&
  new Set(v.map(p => p.rowId)).size === v.length;
const batter: Fields<BatterRecord> = {
  jerseyNumber: text, playerName: text, positionNumber: text, playerRowId: optional(text), unregisteredId: optional(text), batterBox
};
const changeFields = shape<LineupChange>({
  team: teamKey, pendingId: optional(text), slot: integer(0, 9), at: count, before: shape(batter), after: shape(batter),
  pinchRun: optional(shape({ scoreLogKey: text, base: oneOf("first", "second", "third") })),
  defense: optional(shape({ inning, outs: count, pitch: count }))
});
const change: Check = v => object(v) && changeFields(v) && (v.slot === 0
  ? !!v.pendingId && !!v.defense && !v.pinchRun : v.pendingId === undefined);
const advance = shape<RunnerState["scoreAdvances"][number]>({
  destination, reason: oneOf("walk", "intentional-walk", "dead-ball", "dropped-third-strike",
    "catcher-interference", "error", "steal", "passed-ball", "wild-pitch", "balk", "runner-interference", "fielder-choice", "hit"),
  errorLabel: optional(text), passedBallError: v => flag(v) || v === "WP", laterPlay: flag, byBattingOrder: optional(battingOrder),
  stealLabel: optional(oneOf("DS", "TS", "FC")), playGroup, timing
});
const runner = shape<RunnerState>({
  id: text, scoreLogKey: optional(text), teamKey, battingOrder, jerseyNumber: text, name: text,
  scoreAdvances: list(advance), scoreNotes: list(text),
  scoreCard: shape<RunnerState["scoreCard"]>({
    pitches: list(text), pitchTimings: optional(list(shape({ pitch: count, timing: count, between: flag }))),
    result: text, outNumber: count, hitType, hitLocation: optional(text), droppedStrikeCause,
    grounder: flag, recoveredAfterError: flag, bunt: flag, sacrificeBunt: flag, tieBreakBase
  })
});
const base: Check = v => v === null || runner(v);
const game = shape<GameState>({
  inning, inningPlateIndex, tieBreakInning: optional(inning), half: oneOf("表", "裏"), balls: integer(0, 3), strikes: integer(0, 2), outs: integer(0, 2),
  ownScore: count, opponentScore: count, ownBattingOrder: battingOrder, opponentBattingOrder: battingOrder, battingOrder,
  currentBatterJerseyNumber: text, currentOpponentBatterJerseyNumber: text,
  currentPitcherJerseyNumber: text, currentOpponentPitcherJerseyNumber: text,
  hitType, firstPitchEntered: bool, gameStarted: bool, gameEnded: flag, runnerFirst: bool,
  runners: shape({ first: base, second: base, third: base }),
  earnedRunState: optional(shape({ outs: count, actualOuts: count,
    runners: list(shape({ key: text, base: integer(0, 4), actualBase: integer(0, 4) })) }))
});
const step = shape<PlateStep>({
  pitch: count, timing, between: flag, outs: optional(list(text)),
  moves: optional(list(shape({ key: text, path: list(advance) })))
});
const history = {
  memo: optional(text), pitchOwners: optional(list(text)), steps: optional(list(step)),
  intentionalWalkPitcher: optional(text), calledStrikeout: flag
};
const plate = shape<PlateAppearance>({
  ...history, pitches: list(text), result: text, outNumber: count, confirmedPlayCount: optional(count),
  pinchHit: optional(shape({ original: player, incomingId: text, afterPitch: optional(count) })), batterScored: flag,
  scoringRunners: optional(list(runner)), displacedRunners: optional(list(runner)),
  runnerOutKeys: optional(list(text)), homeRunLocation: optional(text),
  outfieldError: optional(shape({ position: optional(text), location: text, bases: count })), retiredBatter: optional(shape({ runner, destination })),
  bunt: flag, leadSafeFielder: optional(text), flyOut: flag, flyThrow: flag
});
const mark = shape<ScoreCellMark>({
  kind: oneOf("pitch", "timing", "result", "out", "note", "advance", "fielderOut", "hitLocation", "score"),
  text, area: optional(oneOf("pitch", "center", "result", "first", "second", "third", "home")),
  outPitcher: optional(text), outAtKey: optional(text), timing, pitchIndex: optional(count), playGroup, droppedStrikeCause,
  over: flag, nonHit: flag, batterAdvance: flag, recoveredAfterError: flag, flyOut: flag, sacrificeFly: flag,
  bunt: flag, sacrificeBunt: flag, grounder: flag, flyThrow: flag, pickoff: flag, arrow: flag
});
const entry = shape<ScoreLogEntry>({
  tieBreakBase, tieBreakPitcher: optional(text),
  ...batter, ...history, runnerId: optional(text), pinchHitFor: optional(shape(batter)), pinchHitAfterPitch: optional(count),
  teamKey, battingOrder, inning, inningPlateIndex, hitType, marks: list(mark), showInningEndSlash: bool
});
const orderCorrection = shape<OrderCorrection>({
  team: teamKey, at: count, slots: list(battingOrder), pitcher: flag, pitch: count
});
const snapshot: Fields<StateSnapshot> = {
  ownTeam: shape({ ...team, battingSide: side }), opponentTeam: shape(team),
  ownOrder: lineup, opponentOrder: lineup, game, plate, promptedBatterKeys: list(text), lineupChanges: optional(list(change)),
  orderCorrections: optional(list(orderCorrection))
};
const record = shape<GameRecord>({
  deferOpponentRegistration: optional(bool),
  openingOrders: optional(shape({ ownOrder: lineup, opponentOrder: lineup })),
  state: shape<AppState>({ ...snapshot, scoreLog: list(entry) }),
  preAtBatSnapshots: list(shape(snapshot)), currentAtBatStartSnapshot: shape(snapshot),
  notes: optional(v => object(v) && Object.values(v).every(text))
});

export function isGameRecord(value: unknown): value is GameRecord {
  return record(value);
}

export function isLineup(value: unknown): value is Player[] {
  return lineup(value);
}
