import type { HitType, AdvanceReason, DroppedStrikeCause, AppState, BaseKey, PitchType, RunnerDestination, RunnerSource, RunnerState, TeamKey } from "./types";

import type { BatterRecord, EarnedRunState, PitchTiming, PlateStep, Player, ScoreCellMark, ScoreLogEntry, ScorePlayGroup } from "./types";

export const hitMarkAssets = {
  single: "assets/single.svg",
  "two-base": "assets/two-base.svg",
  "three-base": "assets/three-base.svg",
  "home-run": "assets/home-run.svg"
} as const;

export const outSymbols = ["", "I", "II", "III"];

const pitchSymbolMap: Record<PitchType, string> = {
  strike: "✕", // Retain the legacy, unspecified call.
  looking: "✕",
  swinging: "◎",
  ball: "●",
  foul: "△",
  dead: ""
};

export const fieldOutResultLabels: Record<number, string> = {
  1: "1",
  2: "2",
  3: "3",
  4: "4",
  5: "5",
  6: "6",
  7: "7",
  8: "8",
  9: "9"
};

// Before a pitch the pitcher still has the ball, even on a steal.
// If a pickoff started a rundown, keep its original thrower.
export function runnerThrowOrigin(livePitch: boolean, reason?: AdvanceReason, pickoffOrigin?: string): "1" | "2" {
  if (pickoffOrigin === "1" || pickoffOrigin === "2") return pickoffOrigin;
  return livePitch || isPitchMisplay(reason) ? "2" : "1";
}

// The base identifies the play, not the receiver. Selecting the ball
// holder is a run to the bag and must not add an extra touch.
export function coverSequence(
  fielders: string[], receiver: string, origin?: "1" | "2"
) {
  const touches = [...fielders];
  if (origin && touches[0] !== origin) touches.unshift(origin);
  if (touches[touches.length - 1] !== receiver) touches.push(receiver);
  return touches;
}

export function formatBasePlay(
  positions: string[], destination: RunnerDestination, outcome: "force" | "tag" | "advance-out" | "error" | "throw-error"
) {
  if (!positions.length || !positions.every(p => /^[1-9]$/.test(p))) return "";
  const chain = positions.join("-");
  // Mark the fielder responsible for the final throw or catch in a relay.
  if (outcome === "throw-error" && positions.length > 1) {
    return positions.slice(0, -1).join("-") + "E-" + positions[positions.length - 1];
  }
  if (outcome === "error" || outcome === "throw-error") return chain + "E";
  if (outcome === "tag") return chain + " T.O";
  if (outcome === "advance-out") return chain;
  const bases = { first: "A", second: "B", third: "C", home: "H" };
  const usual = { first: "3", second: "46", third: "5", home: "2" };
  const receiver = positions[positions.length - 1];
  return positions.length === 1 || !usual[destination].includes(receiver) ? chain + bases[destination] : chain;
}

export function getForceOutCoveringPosition(destination: RunnerDestination, fieldingPosition?: string | number) {
  const fielding = normalizeNumber(fieldingPosition);
  if (destination === "first") return "3";
  if (destination === "second") return fielding === "6" ? "4" : "6";
  if (destination === "third") return "5";
  return "2";
}

export function formatFlyOutResultLabel(position?: string | number, isFoul = false) {
  const normalizedPosition = normalizeNumber(position);
  if (!fieldOutResultLabels[Number(normalizedPosition)]) return isFoul ? "F" : "";
  return `${isFoul ? "F" : ""}${normalizedPosition}`;
}

/** CS is only used when the input explicitly identified an attempted steal.
 * A throw chain is optional: do not manufacture a catcher or covering fielder. */
export function formatCaughtStealingResultLabel(positions: (string | number)[] = []) {
  const chain = positions.map(normalizeNumber);
  return chain.length >= 2 && chain.every((position) => /^[1-9]$/.test(position))
    ? `CS ${chain.join("-")}`
    : "CS";
}

function isCaughtStealingResult(result?: string) {
  return /^CS(?: [1-9](?:-[1-9])+)?$/.test(normalizeNumber(result));
}

export const advanceReasonLabels: Record<AdvanceReason, string> = {
  error: "失策",
  walk: "四球",
  "intentional-walk": "申告敬遠",
  "dead-ball": "死球",
  "dropped-third-strike": "振り逃げ",
  "catcher-interference": "打撃妨害",
  steal: "盗塁",
  "passed-ball": "捕逸・暴投",
  "wild-pitch": "暴投",
  balk: "ボーク",
  "runner-interference": "走塁妨害",
  "fielder-choice": "",
  hit: "安打"
};

const scoreAdvanceLabels: Record<AdvanceReason, string> = {
  error: "E",
  walk: "B",
  "intentional-walk": "IB",
  "dead-ball": "HP",
  "dropped-third-strike": "",
  "catcher-interference": "IF",
  steal: "S",
  "passed-ball": "P",
  "wild-pitch": "WP",
  balk: "BK",
  "runner-interference": "OB",
  "fielder-choice": "",
  hit: ""
};

export function isPitchMisplay(reason?: AdvanceReason) {
  return reason === "passed-ball" || reason === "wild-pitch";
}

export type ScoreCellPendingOut = {
  playGroup?: ScorePlayGroup;
  pickoff?: boolean;
  source: RunnerSource;
  destination?: RunnerDestination;
  runnerId?: string;
  resultLabel?: string;
  flyOut?: boolean;
  flyThrow?: boolean;
  outNumber?: number;
  leftOnBase?: boolean;
};

// Use only explicit pitch-side links as the history. Runner cells are rewritten
// before confirmation, so counting them would split a simultaneous steal.
export function nextTiming(state: AppState) {
  const { plate } = state;
  if ((plate.steps?.length ?? 0) !== (plate.confirmedPlayCount ?? 0)) return;
  let latest = 0;
  for (const step of plate.steps ?? []) latest = Math.max(latest, step.timing ?? 0);
  for (const { entry } of getLatestScoreLogEntries(state.scoreLog)) {
    if (entry.teamKey !== getBattingTeamKey(state) || entry.inning !== state.game.inning ||
        getScoreLogKey(entry) === getCurrentScoreLogKey(state)) continue;
    for (const mark of entry.marks) {
      if (mark.kind === "pitch" || mark.kind === "timing") latest = Math.max(latest, mark.timing ?? 0);
    }
  }
  return latest + 1;
}

/** Reconstruct only explicit pitch-side links when a correction changes a
 * runner's original plate appearance. Older records without links stay blank. */
export function savedPitchTimings(marks: ScoreCellMark[]) {
  const timings: PitchTiming[] = [];
  let pitch = 0;
  for (const mark of marks) {
    if (mark.kind === "pitch") {
      pitch++;
      if (mark.timing) timings.push({ timing: mark.timing, pitch });
    } else if (mark.kind === "timing" && mark.timing && mark.pitchIndex !== undefined) {
      timings.push({ timing: mark.timing, pitch: mark.pitchIndex, between: true });
    }
  }
  return timings.sort((a,b) => a.timing - b.timing);
}

function timedOut(out: ScoreCellPendingOut) {
  return out.source !== "batter" && (isCaughtStealingResult(out.resultLabel) ||
    (out.pickoff && out.destination === out.source && getPendingOutLabel(out.resultLabel).endsWith("T.O")));
}

function currentTiming(state: AppState, pendingOuts: ScoreCellPendingOut[] = []): PitchTiming | undefined {
  const { plate } = state;
  const group = getCurrentAdvancePlayGroup(state);
  const runners = [...Object.values(state.game.runners), ...(plate.scoringRunners ?? [])];
  const moves = runners.flatMap(r => r?.scoreAdvances.filter(a => a.playGroup === group && a.timing) ?? []);
  const outs = plate.runnerOutKeys?.length ? getLatestScoreLogEntries(state.scoreLog)
    .filter(({ entry }) => plate.runnerOutKeys?.includes(getScoreLogKey(entry)))
    // A tag on the next base retires the runner, but the preceding steal
    // or passed ball still belongs to this pitch.
    .flatMap(({ entry }) => entry.marks.filter(m => m.timing && (m.kind === "fielderOut" ||
      (m.kind === "note" && entry.marks.some(a => a.kind === "advance" && a.area === m.area && a.playGroup === group))))) : [];
  if (!moves.length && !outs.length && !pendingOuts.some(timedOut)) return;
  const timing = nextTiming(state);
  if (!timing) return;
  const pitch = plate.pitches.length;
  const previous = plate.steps?.[plate.steps.length - 1]?.pitch ?? 0;
  // A balk or a pitcher throwing over is not itself a pitch. A catcher
  // throwing behind a runner on a newly entered delivery can link to it.
  const between = pitch === previous || moves.some(a => a.reason === "balk" || /^1E?-/.test(a.errorLabel ?? "")) ||
    outs.some(m => m.pickoff && !m.text.startsWith("2-")) ||
    pendingOuts.some(o => timedOut(o) && o.pickoff && !o.resultLabel?.startsWith("2-"));
  return { timing, pitch, ...(between && { between: true }) };
}

function plateTimings(state: AppState, pendingOuts?: ScoreCellPendingOut[]) {
  const timings: PitchTiming[] = [];
  for (const { timing, pitch, between } of state.plate.steps ?? []) {
    if (timing) timings.push({ timing, pitch, ...(between && { between }) });
  }
  const active = currentTiming(state, pendingOuts);
  if (active) timings.push(active);
  return timings;
}

function buildPitchMarks(pitches: string[], timings: PitchTiming[] = []): ScoreCellMark[] {
  const marks: ScoreCellMark[] = pitches.map(text => ({ kind: "pitch", text, area: "pitch" }));
  for (const { timing, pitch, between } of timings) {
    if (between) marks.push({ kind: "timing", text: "", area: "pitch", timing, pitchIndex: pitch });
    else if (marks[pitch - 1]?.kind === "pitch") marks[pitch - 1].timing = timing;
  }
  return marks;
}

function getRunnerDestinationArea(destination?: RunnerDestination): ScoreCellMark["area"] | undefined {
  return destination;
}

function getPlateResultArea(
  result: string,
  currentBatterBase?: BaseKey,
  pendingBatterOut?: ScoreCellPendingOut
): ScoreCellMark["area"] {
  if (pendingBatterOut?.resultLabel === "走死") return getRunnerDestinationArea(pendingBatterOut.destination) || currentBatterBase || "result";
  if (pendingBatterOut?.resultLabel) return "result";
  if (result === "本") return "home";
  if (isFielderChoiceResult(result)) return "first";
  if (isErrorResult(result)) return "first";
  if (result === "B" || result === "IB" || result === "HP") return "first";
  if (currentBatterBase && !result) return currentBatterBase;
  return "result";
}

function isBatterGroundOutResult(result: string) {
  return /^[1-9](?:-[1-9])*-3$/.test(result);
}

function isBatterCaughtOutResult(result: string) {
  return /^F?[1-9]$/.test(result);
}

function isBatterBaseStepOutResult(result: string) {
  return /^[1-9](?:-[1-9])*[ABCH]$/.test(result);
}

function isBatterFieldOutResult(result: string) {
  return isBatterGroundOutResult(result) || isBatterCaughtOutResult(result) || isBatterBaseStepOutResult(result);
}

// Only a known infield play at first identifies a grounder. A bare fielder
// number at another base, an error or an unspecified tag doesn't establish it.
function isGrounderAtFirst(result: string) {
  return /^[1-6](?:-[1-9])*(?:-3|A)$/.test(result);
}

function isFlyThrow(catchLabel: string | undefined, runnerLabel: string | undefined) {
  const from = catchLabel?.match(/^F?([1-9])$/)?.[1];
  const throwTo = runnerLabel?.match(/^([1-9])-([1-9])(?:-[1-9])*(?: T\.O)?$/);
  return Boolean(from && throwTo && from === throwTo[1] && from !== throwTo[2]);
}

/** A caught fly followed by a throw retiring another runner on this play.
 * A throw to a different fielder must be present in the recorded outcome. */
export function getFlyThrowOut(outs: ScoreCellPendingOut[]) {
  const [batter, runner] = outs;
  if (batter?.source === "batter" && batter.flyOut && runner && runner.source !== "batter" &&
      !runner.pickoff && isFlyThrow(batter.resultLabel, runner.resultLabel)) return runner;
}

function isForceOutResult(result?: string) {
  return /^[1-9](?:-[1-9])+$/.test(normalizeNumber(result)) || isBatterBaseStepOutResult(normalizeNumber(result));
}

function getFielderChoiceResult(result?: string) {
  const normalizedResult = normalizeNumber(result);
  return isForceOutResult(normalizedResult) || /^[1-9](?:-[1-9])+ T\.O$/.test(normalizedResult)
    ? normalizedResult[0] + "-" : "";
}

export function isFielderChoiceResult(result: string) {
  return /^[1-9](?:-|FC)$/.test(result);
}

// A force out cancels even a ball that got through the infield. A tag on
// an extra base keeps the original gap/landing point, not the relay fielder.
function canReachOnChoice(runner?: RunnerState | null, outLabel?: string) {
  if (!runner || runner.scoreAdvances[0]?.reason !== "hit") return false;
  const location = runner.scoreCard.hitLocation;
  return isForceOutResult(outLabel) || !location || /^[1-6]$/.test(location);
}

function isExtraBaseTag(state: AppState, out: ScoreCellPendingOut) {
  const { destination, source, runnerId, resultLabel } = out;
  if (source === "batter" || !destination || !resultLabel?.endsWith(" T.O")) return false;
  const retired = runnerId
    ? [...Object.values(state.game.runners), ...(state.plate.scoringRunners ?? []),
        ...(state.plate.displacedRunners ?? [])].find(r => r?.id === runnerId)
    : state.game.runners[source];
  const group = getCurrentAdvancePlayGroup(state);
  return retired?.scoreAdvances.some(a =>
    a.playGroup === group && runnerProgressRank[a.destination] < runnerProgressRank[destination]);
}

export function isErrorResult(result: string) {
  return /^(?:E|[1-9](?:-[1-9])*[ABCH]?E(?:-[1-9])?)$/.test(result);
}

// Only an explicit earlier fielding error identifies the first contact as
// a misplay. The same sequence of numbers alone could be an ordinary relay.
function recoveredBall(firstResult: string | undefined, chain: string) {
  return firstResult === chain[0] + "E" && /^[1-6]-[789]E?-/.test(chain);
}

function isRedundantErrorAdvanceNote(reason: AdvanceReason, label: string, result: string) {
  return reason === "error" && label === "E" && isErrorResult(result);
}

function isDroppedThirdStrikeResult(result: string) {
  return result === "振逃" || result === advanceReasonLabels["dropped-third-strike"] || result === "K逃" || result === "K 2-3";
}

export function isStrikeout(result: string) {
  return result === "K" || result === "SK";
}

function isBatterTextOutResult(result: string) {
  return isStrikeout(result) || result === "アウト";
}

function isBatterOutResult(result: string) {
  return isBatterFieldOutResult(result) || isBatterTextOutResult(result);
}

function buildHiddenHitMarkSuppressor(): ScoreCellMark {
  // Keep hit assets hidden for an out preview without drawing a base path.
  return {
    kind: "advance",
    text: "",
    area: "pitch"
  };
}

function getScoreAdvanceLabel(advance: RunnerState["scoreAdvances"][number]) {
  if (advance.reason === "error" && advance.errorLabel !== undefined) return advance.errorLabel;
  return advance.reason === "steal" ? (advance.stealLabel ?? "S") : scoreAdvanceLabels[advance.reason];
}

function normalizeBatterOutResult(result: string) {
  if (result === "3-3") return "3A";
  if (result === "3-1") return "3-1A";
  return result;
}

function hasDroppedThirdStrikeAdvance(scoreAdvances: RunnerState["scoreAdvances"] = []) {
  return scoreAdvances.some((advance) => advance.reason === "dropped-third-strike" && advance.destination === "first" && !advance.laterPlay);
}

function hasJapaneseScoreText(text: string) {
  return /[\u3040-\u30ff\u3400-\u9fff]/.test(text);
}

export function isBattingInterference(result: string) {
  // Earlier games store the old Japanese label in the plate and runner snapshots.
  return result === advanceReasonLabels["catcher-interference"] || result === "捕手妨害" || result === "CI";
}

function getScoreResultLabel(result: string) {
  if (isDroppedThirdStrikeResult(result) || result === "アウト" || result === "本") return "";
  if (isBattingInterference(result)) return scoreAdvanceLabels["catcher-interference"];
  if (hasJapaneseScoreText(result)) return "";
  return result;
}

function getPendingOutLabel(resultLabel?: string) {
  if (!resultLabel || resultLabel === "走死") return "T.O";
  if (resultLabel === "アウト") return "";
  return getScoreResultLabel(resultLabel) || (hasJapaneseScoreText(resultLabel) ? "" : resultLabel);
}

const hitLocationNames: Record<string,string> = {
  "5・6":"三遊間を抜ける", "6・4":"二遊間を抜ける", "4・3":"一二塁間を抜ける",
  "7・8":"左中間への", "8・9":"右中間への", "・7":"レフト線への", "9・":"ライト線への"
};

function getHitLocationText(runner: RunnerState, advance: RunnerState["scoreAdvances"][number]) {
  if (advance.reason !== "hit" || advance.destination !== "first") return "";
  const hitLocation = normalizeNumber(runner.scoreCard.hitLocation);
  if (hitLocationNames[hitLocation]) return hitLocation;
  const match = hitLocation.match(/^([1-9])\+?$/);
  return match ? match[1] : "";
}

function isHitLocationOverFielder(runner: RunnerState) {
  return /^[1-9]\+$/.test(normalizeNumber(runner.scoreCard.hitLocation));
}

function shouldDrawAdvancePath(advance: RunnerState["scoreAdvances"][number], blockedDestination?: RunnerDestination) {
  if (blockedDestination && advance.destination === blockedDestination) return false;
  return true;
}

// Only an uninterrupted sequence of bases on the batter's own hit counts.
// A later hit by a teammate, an error or a steal never lengthens the hit.
function hitFromBases(hasHit: (base: BaseKey) => boolean): HitType {
  if (!hasHit("first")) return "";
  if (!hasHit("second")) return "single";
  return hasHit("third") ? "three-base" : "two-base";
}

function runnerHitType(advances: RunnerState["scoreAdvances"]) {
  return hitFromBases(base => advances.some(a => a.destination === base && a.reason === "hit" && !a.laterPlay));
}

export function getScoreHitType(marks: ScoreCellMark[], fallback: HitType = ""): HitType {
  if (fallback === "home-run") return fallback;
  const paths = marks.filter(m => m.kind === "advance" && !m.arrow);
  if (!paths.length) return fallback;
  if (paths.some(m => m.area === "pitch")) return "";
  if (!paths.some(m => m.nonHit !== undefined)) return fallback;
  const hit = hitFromBases(base => paths.some(m => m.area === base && m.nonHit === false));
  return hit === "three-base" && paths.some(m => m.area === "home" && m.nonHit === false) ? "home-run" : hit;
}

// A home drag is provisional until the umpire's verdict. Keep a different
// runner's run if a later throw retires someone else on the same play.
function hasTagUpRun(state: AppState, pendingOuts: ScoreCellPendingOut[]) {
  const group = getCurrentAdvancePlayGroup(state);
  return state.plate.scoringRunners?.some(runner => {
    if (isCurrentBatterRunner(state, runner)) return false;
    const home = runner.scoreAdvances[runner.scoreAdvances.length - 1];
    return home?.destination === "home" && home.playGroup === group && home.reason === "hit" &&
      !pendingOuts.some(out => out.source !== "batter" &&
        (out.runnerId ? out.runnerId === runner.id : out.destination === "home"));
  });
}

function buntSacrifice(state: AppState, outs: ScoreCellPendingOut[], result: string) {
  const { plate } = state;
  if (!plate.bunt || plate.flyOut || plate.retiredBatter || plate.runnerOutKeys?.length ||
      (plate.outNumber || state.game.outs + 1) >= 3 ||
      outs.some(o => o.source !== "batter" || o.flyOut || (o.destination && o.destination !== "first"))) return false;
  if (!isGrounderAtFirst(result) && !isErrorResult(result) && !result.endsWith("FC")) return false;
  const group = getCurrentAdvancePlayGroup(state);
  const runners = [...Object.values(state.game.runners), ...(plate.scoringRunners ?? [])];
  // A fielding error selected before the forced-advance animation ends
  // gives those provisional moves the error reason instead of hit.
  return runners.some(r => r && !isCurrentBatterRunner(state, r) && r.scoreAdvances.some(a =>
    a.playGroup === group && (a.reason === "hit" || (a.reason === "error" && isErrorResult(result))) &&
    (!result.endsWith("FC") || a.destination === "home")));
}

// The field animates a provisional hit before all throws are known. Only
// convert it after every verdict, in both preview and the surviving runner.
function classifyBuntOrChoice(state: AppState, outs: ScoreCellPendingOut[], hasError: boolean): AppState {
  const { plate } = state;
  if ((!plate.leadSafeFielder && !plate.bunt) || outs.length || plate.runnerOutKeys?.length) return state;
  const runner = state.game.runners.first;
  if (!runner || !isCurrentBatterRunner(state, runner)) return state;
  const fc = !hasError && !plate.result && !plate.outfieldError && canReachOnChoice(runner) &&
    /^[1-6]$/.test(plate.leadSafeFielder ?? "") ? plate.leadSafeFielder + "FC" : "";
  const sacrifice = buntSacrifice(state, outs, fc || plate.result);
  if (!fc && !sacrifice) return state;
  const next = { ...state, game: { ...state.game, runners: { ...state.game.runners } } };
  if (fc) markCurrentBatterReachedOnFieldersChoice(next, fc);
  if (sacrifice) {
    const first = next.game.runners.first!;
    next.game.runners.first = { ...first, scoreCard: { ...first.scoreCard, sacrificeBunt: true } };
  }
  return next;
}

export function buildCurrentScoreCellMarks(
  state: AppState, pendingOuts: ScoreCellPendingOut[] = [], hasFieldError = false
): ScoreCellMark[] {
  state = classifyBuntOrChoice(state, pendingOuts, hasFieldError);
  const currentBatterBase = getCurrentBatterBase(state);
  let currentBatterRunner = currentBatterBase ? state.game.runners[currentBatterBase] :
    state.plate.batterScored && state.plate.result !== "本"
      ? state.plate.scoringRunners?.find(r => isCurrentBatterRunner(state, r)) : undefined;
  const pitchTimings = plateTimings(state, pendingOuts);
  const marks = buildPitchMarks(state.plate.pitches.length > 0 ? state.plate.pitches : currentBatterRunner?.scoreCard.pitches ?? [], pitchTimings);
  const pendingBatterOutEntry = pendingOuts
    .map((fieldOut, index) => ({ fieldOut, index }))
    .find(({ fieldOut }) => fieldOut.source === "batter");
  const pendingRunnerOutEntry = pendingOuts.find(out => out.source !== "batter" &&
    getFielderChoiceResult(out.resultLabel) && canReachOnChoice(currentBatterRunner, out.resultLabel) &&
    !isExtraBaseTag(state, out));
  if (currentBatterRunner && pendingRunnerOutEntry) {
    currentBatterRunner = runnerOnChoice(state, currentBatterRunner, pendingRunnerOutEntry.resultLabel);
  }
  const previewOutNumber = pendingBatterOutEntry ? Math.min(3, state.game.outs + pendingBatterOutEntry.index + 1) : 0;
  // The hit ends at the last safe base. An out trying for the next base
  // never converts that hit to a fly or credits an error for a failed leg.
  const retired = state.plate.retiredBatter;
  const attempt = pendingBatterOutEntry?.fieldOut ?? (retired && {
    source: "batter" as const, destination: retired.destination, resultLabel: state.plate.result, flyOut: false
  });
  if (attempt?.destination && attempt.destination !== "first" && !attempt.flyOut) {
    const batter = currentBatterRunner ?? retired?.runner;
    // The original award also survives a tag trying for an extra base on
    // a live fourth ball or an uncaught third strike.
    const reach = batter?.scoreAdvances[0]?.reason;
    if (batter && (reach === "hit" || reach === "fielder-choice" || reach === "walk" ||
        reach === "dropped-third-strike" || reach === "error" || state.plate.outfieldError)) {
      const limit = runnerProgressRank[attempt.destination];
      const safe = batter.scoreAdvances.filter(a => runnerProgressRank[a.destination] < limit);
      if (state.plate.outfieldError && safe.length === 1) safe[0] = { destination: "first", reason: "hit" };
      if (safe.length) {
        const card = { ...batter.scoreCard, pitches: state.plate.pitches, pitchTimings, hitType: runnerHitType(safe) };
        if (state.plate.outfieldError) {
          card.result = "";
          card.hitLocation = state.plate.outfieldError.location;
        }
        return buildRunnerScoreCellMarks({ ...batter, scoreCard: card, scoreAdvances: safe },
          { ...attempt, flyOut: false, outNumber: previewOutNumber || state.plate.outNumber });
      }
    }
  }
  // An initial misplay is provisional. A recovery that retires the batter
  // at first must not leave a reach-on-error in the saved score or preview.
  const recovered = attempt?.destination === "first" && isErrorResult(state.plate.result) &&
    attempt.resultLabel && isBatterFieldOutResult(attempt.resultLabel);
  const result = normalizeBatterOutResult(
    (recovered && attempt.resultLabel) || state.plate.result ||
      pendingBatterOutEntry?.fieldOut.resultLabel ||
      (currentBatterRunner ? getFielderChoiceResult(pendingRunnerOutEntry?.resultLabel) : "") ||
      currentBatterRunner?.scoreCard.result ||
      ""
  );
  const scoreAdvances = currentBatterRunner ? getRunnerScoreAdvances(currentBatterRunner) : [];
  const outNumber = state.plate.outNumber || previewOutNumber || currentBatterRunner?.scoreCard.outNumber || 0;
  const resultArea = getPlateResultArea(result, currentBatterBase, pendingBatterOutEntry?.fieldOut);
  const resultLabel = getScoreResultLabel(result);
  const currentBatterDroppedThirdStrike = isDroppedThirdStrikeResult(result) || hasDroppedThirdStrikeAdvance(scoreAdvances);
  const currentBatterIsOut = Boolean(pendingBatterOutEntry) || Boolean(outNumber > 0 && result && (isBatterOutResult(result) || currentBatterDroppedThirdStrike));
  const shouldSuppressCurrentBatterAdvances = currentBatterIsOut ||
    (isFielderChoiceResult(result) && scoreAdvances.length <= 1);
  const currentBatterNote =
    !shouldSuppressCurrentBatterAdvances && !result && currentBatterRunner?.scoreNotes.length
      ? currentBatterRunner.scoreNotes[currentBatterRunner.scoreNotes.length - 1]
      : "";
  const currentBatterAdvanceNotes = new Set(
    (currentBatterRunner?.scoreAdvances ?? []).map((advance) => advanceReasonLabels[advance.reason]).filter(Boolean)
  );

  const flyOut = pendingBatterOutEntry?.fieldOut.flyOut ?? state.plate.flyOut;
  const buntMarks = state.plate.bunt ? {
    bunt: true, ...(buntSacrifice(state, pendingOuts, result) && { sacrificeBunt: true })
  } : {};
  if (isBatterFieldOutResult(result)) {
    marks.push({
      kind: "fielderOut",
      text: result,
      area: "first",
      ...buntMarks,
      ...(recovered && recoveredBall(state.plate.result, result) && { recoveredAfterError: true }),
      // A single digit can also be the result of a non-fly out at a base.
      // Retain legacy behavior only when the old record has no out-type detail.
      ...(isBatterCaughtOutResult(result) ? {
        flyOut: flyOut ?? true,
        ...(flyOut && /^[789]$/.test(result) && outNumber > 0 && outNumber < 3 &&
          !hasFieldError && hasTagUpRun(state, pendingOuts) && { sacrificeFly: true }),
        ...(flyOut && (pendingBatterOutEntry?.fieldOut.flyThrow || getFlyThrowOut(pendingOuts) ||
          state.plate.flyThrow) && { flyThrow: true })
      } : {}),
      // In a relay such as 6-4, 4-3 the second baseman didn't field the grounder.
      ...(!state.plate.bunt && !flyOut && (!attempt?.destination || attempt.destination === "first") && isGrounderAtFirst(result) &&
        ((!pendingBatterOutEntry?.index && !state.plate.runnerOutKeys?.length) || result.split("-").length > 2) && { grounder: true })
    });
  } else if (currentBatterDroppedThirdStrike) {
    const throwOut = pendingBatterOutEntry?.fieldOut.resultLabel === "2-3" || result === "K 2-3";
    const cause = currentBatterRunner?.scoreCard.droppedStrikeCause;
    marks.push({ kind: currentBatterIsOut || throwOut ? "fielderOut" : "result", text: throwOut ? "K 2-3" : "振逃", area: "first",
      ...(!currentBatterIsOut && !throwOut && cause && { droppedStrikeCause: cause }) });
  } else if (isBatterTextOutResult(result)) {
    if (resultLabel) {
      marks.push({
        kind: "fielderOut",
        text: resultLabel,
        area: "first"
      });
    }
  } else if (resultLabel) {
    marks.push({
      kind: "result",
      text: resultLabel,
      area: resultArea,
      ...buntMarks,
      ...(currentBatterRunner?.scoreCard.recoveredAfterError && { recoveredAfterError: true }),
      ...(!state.plate.bunt && /^[1-6](?:-|FC)$/.test(result) && (currentBatterRunner?.scoreCard.grounder ||
        isForceOutResult(pendingRunnerOutEntry?.resultLabel)) && { grounder: true })
    });
  }

  if (outNumber > 0) {
    marks.push({
      kind: "out",
      text: outSymbols[outNumber] ?? "?",
      area: "center"
    });
  }

  if (result === "本" || state.plate.batterScored) {
    const text = projectEarnedRuns(state).decisions.get(getCurrentScoreLogKey(state)) ?? (result === "本" ? "E" : "");
    marks.push({ kind: "score", text, area: "center" });
  }
  if (result === "本") {
    const homeRunLocation = normalizeNumber(state.plate.homeRunLocation).match(/^([789])\+?$/);
    if (homeRunLocation) {
      marks.push({ kind: "hitLocation", text: homeRunLocation[1], over: true });
    }
  }
  // The batter can also run all four bases without pressing the HR button.
  // No self-RBI if any of those advances came on an error.
  if (result === "本" || (state.plate.batterScored && scoreAdvances.length === 4 &&
      scoreAdvances.every(a => a.reason === "hit" && !a.laterPlay))) {
    marks.push({
      kind: "note",
      text: getScoringBatterNumberText(state.game.battingOrder, true),
      area: "home"
    });
  }

  if (shouldSuppressCurrentBatterAdvances) {
    marks.push(buildHiddenHitMarkSuppressor());
  }

  if (currentBatterNote && currentBatterNote !== result && !currentBatterAdvanceNotes.has(currentBatterNote)) {
    marks.push({
      kind: "note",
      text: currentBatterNote,
      area: currentBatterBase || "result"
    });
  }

  if (currentBatterRunner && !shouldSuppressCurrentBatterAdvances) {
    scoreAdvances.forEach((advance) => {
      if (shouldDrawAdvancePath(advance)) {
        marks.push({
          kind: "advance",
          text: "",
          area: advance.destination,
          ...(advance.laterPlay ? { arrow: true, playGroup: getAdvancePlayGroup(advance) } : { nonHit: advance.reason !== "hit" })
        });
      }

      const label = getScoreAdvanceLabel(advance);
      if (label && label !== result && label !== resultLabel && !isRedundantErrorAdvanceNote(advance.reason, label, result)) {
        marks.push({
          kind: "note",
          text: label,
          area: advance.destination,
          ...(advance.reason === "steal" && advance.playGroup !== undefined ? { playGroup: advance.playGroup } : {})
        });
      }

      const hitLocationText = getHitLocationText(currentBatterRunner, advance);
      if (hitLocationText) {
        marks.push({
          kind: "hitLocation",
          text: hitLocationText,
          ...(state.plate.bunt && { bunt: true }),
          over: isHitLocationOverFielder(currentBatterRunner)
        });
      }
    });
  }

  return marks;
}

export function buildRunnerScoreCellMarks(runner: RunnerState | null, pendingOut?: ScoreCellPendingOut | null, currentBase?: BaseKey | null, state?: AppState): ScoreCellMark[] {
  if (!runner) return [];

  const marks = buildPitchMarks(runner.scoreCard.pitches, runner.scoreCard.pitchTimings);
  const outNumber = pendingOut?.outNumber ?? runner.scoreCard.outNumber;
  const noteArea = getRunnerDestinationArea(pendingOut?.destination) || currentBase || "result";
  const scoreAdvances = getRunnerScoreAdvances(runner);
  const result = normalizeBatterOutResult(runner.scoreCard.result);
  const resultLabel = getScoreResultLabel(result);
  const runnerDroppedThirdStrike = isDroppedThirdStrikeResult(result) || hasDroppedThirdStrikeAdvance(scoreAdvances);
  // A runner put out returning to a base keeps the earlier safe path.
  // Only the failed leg of this particular play loses its line and notes.
  const attempted = scoreAdvances.find(a => a.destination === pendingOut?.destination);
  const blockedAdvanceDestination = attempted && (pendingOut?.playGroup === undefined ||
    attempted.playGroup === pendingOut.playGroup || isCaughtStealingResult(pendingOut.resultLabel))
    ? pendingOut?.destination : undefined;

  if (runner.scoreCard.tieBreakBase) {
    // A placed runner has no plate result or path to the starting base.
    marks.push({ kind: "note", text: "TR", area: runner.scoreCard.tieBreakBase });
  } else if (isBatterFieldOutResult(result)) {
    marks.push({
      kind: "fielderOut",
      text: result,
      area: "first",
      ...(isGrounderAtFirst(result) && { grounder: true })
    });
  } else if (runnerDroppedThirdStrike) {
    const cause = runner.scoreCard.droppedStrikeCause;
    marks.push({ kind: "result", text: "振逃", area: "first", ...(cause && { droppedStrikeCause: cause }) });
  } else if (isBatterTextOutResult(result)) {
    if (resultLabel) {
      marks.push({
        kind: "fielderOut",
        text: resultLabel,
        area: "first"
      });
    }
  } else if (resultLabel) {
    marks.push({
      kind: "result",
      text: resultLabel,
      area: isFielderChoiceResult(result) || result === "B" ? "first" : "result",
      ...(runner.scoreCard.recoveredAfterError && { recoveredAfterError: true }),
      ...(runner.scoreCard.bunt && { bunt: true }),
      ...(runner.scoreCard.sacrificeBunt && { sacrificeBunt: true }),
      ...(runner.scoreCard.grounder && isFielderChoiceResult(result) && { grounder: true })
    });
  }

  if (outNumber > 0) {
    marks.push({
      kind: "out",
      text: outSymbols[outNumber] ?? "?",
      area: "center"
    });
  }

  scoreAdvances.forEach((advance) => {
    if (shouldDrawAdvancePath(advance, blockedAdvanceDestination)) {
      marks.push({
        kind: "advance",
        text: "",
        area: advance.destination,
        ...(advance.laterPlay ? { arrow: true, playGroup: getAdvancePlayGroup(advance) } : { nonHit: advance.reason !== "hit" })
      });
    }

    const label = getScoreAdvanceLabel(advance);
    if (advance.destination !== blockedAdvanceDestination && label &&
        (advance.laterPlay || (label !== result && label !== resultLabel && !isRedundantErrorAdvanceNote(advance.reason, label, result)))) {
      marks.push({
        kind: "note",
        text: label,
        area: advance.destination,
        ...(advance.timing && { timing: advance.timing }),
        ...(advance.reason === "steal" && advance.playGroup !== undefined ? { playGroup: advance.playGroup } : {})
      });
    }

    const hitLocationText = getHitLocationText(runner, advance);
    if (hitLocationText) {
      marks.push({
        kind: "hitLocation",
        text: hitLocationText,
        ...(runner.scoreCard.bunt && { bunt: true }),
        over: isHitLocationOverFielder(runner)
      });
    }
  });

  appendLaterAdvanceOriginNotes(marks, scoreAdvances.filter((advance) => advance.destination !== blockedAdvanceDestination));

  if (pendingOut && !pendingOut.leftOnBase) {
    const pendingOutLabel = getPendingOutLabel(pendingOut.resultLabel);
    if (pendingOutLabel) {
      marks.push({
        kind: "fielderOut",
        text: pendingOutLabel,
        area: noteArea,
        // Leave the error on the batter's card. The runner keeps the entire
        // sequence of touches, including who picked up the missed ball.
        ...(recoveredBall(state?.plate.result, pendingOutLabel) && { recoveredAfterError: true }),
        ...(state && timedOut(pendingOut) && { timing: nextTiming(state) }),
        ...(blockedAdvanceDestination && attempted?.timing && isPitchMisplay(attempted.reason) && { timing: attempted.timing }),
        ...(pendingOut.source === "batter" && pendingOut.destination !== "first" && { batterAdvance: true }),
        ...(pendingOut.flyThrow && { flyThrow: true }),
        ...(pendingOutLabel.endsWith("T.O") && pendingOut.pickoff !== undefined
          ? { pickoff: pendingOut.pickoff && pendingOut.source === pendingOut.destination } : {}),
        ...(isBatterCaughtOutResult(pendingOutLabel) ? { flyOut: pendingOut.source === "batter" && pendingOut.flyOut === true } : {})
      });
    }
  }

  if (pendingOut?.leftOnBase) {
    marks.push({
      kind: "note",
      text: "l",
      area: "center"
    });
  }

  return marks;
}

export function batterRecord(player?: Player): BatterRecord {
  return {
    ...(player?.rowId && { playerRowId: player.rowId }),
    ...(!player?.jerseyNumber && !player?.name && player?.rowId ? { unregisteredId: player.rowId } : {}),
    jerseyNumber: normalizeNumber(player?.jerseyNumber),
    playerName: normalizeNumber(player?.name),
    positionNumber: normalizeNumber(player?.positionNumber),
    batterBox: player?.batterBox ?? "unknown"
  };
}

// A fielding change keeps both batting slots. A substitute inherits the slot.
export function exchangePlayers(rows: Player[], a: number, b: number) {
  const slot = Math.min(a,b), other = Math.max(a,b);
  if (slot < 0 || slot >= 9 || !rows[other] || slot === other) return rows;
  const next = [...rows];
  if (other < 9) {
    next[slot] = { ...rows[slot], positionNumber: rows[other].positionNumber };
    next[other] = { ...rows[other], positionNumber: rows[slot].positionNumber };
  } else {
    next[slot] = { ...rows[other], positionNumber: rows[slot].positionNumber, battingOrder: String(slot+1) };
    next[other] = { ...rows[slot], positionNumber: "", battingOrder: "" };
  }
  return next;
}

export function assignPosition(rows: Player[], slot: number, position: string) {
  if (slot < 0 || slot >= 9 || !rows[slot]) return rows;
  const owner = position ? rows.findIndex((row,i) => i < 9 && row.positionNumber === position) : -1;
  if (owner >= 0) return exchangePlayers(rows, slot, owner);
  return rows.map((row,i) => i === slot ? { ...row, positionNumber: position } : row);
}

export function changePitcher(rows: Player[], incoming: number) {
  const pitcher = rows.findIndex((row,i) => i < 9 && row.positionNumber === "1");
  if (incoming < 9) return assignPosition(rows, incoming, "1");
  const slot = pitcher >= 0 ? pitcher : rows.findIndex((row,i) => i < 9 && !row.positionNumber);
  return assignPosition(exchangePlayers(rows, incoming, slot), slot, "1");
}

/** Only an existing runner in the batting lineup can be replaced on base. */
export function pinchRunnerBase(state: AppState, team: TeamKey, slot: number) {
  if (team !== getBattingTeamKey(state)) return;
  return (["first", "second", "third"] as const).find(base => {
    const runner = state.game.runners[base];
    return runner?.teamKey === team && runner.battingOrder === slot && !isCurrentBatterRunner(state, runner);
  });
}

export function updateLineup(state: AppState, team: TeamKey, rows: Player[], record = true): AppState {
  const own = team === "own";
  const before = own ? state.ownOrder : state.opponentOrder;
  if (before === rows) return state;
  const order = rows.map((p,i) => ({ ...p, battingOrder: i < 9 ? String(i+1) : "",
    positionNumber: i < 9 || (!p.battingOrder && (p.name.trim() || p.jerseyNumber)) ? p.positionNumber : "" }));
  const next = { ...state, [own ? "ownOrder" : "opponentOrder"]: order, game: { ...state.game } };
  const batter = order[getCurrentBattingIndex(state)];
  next.game[own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = batter?.jerseyNumber ?? "";
  const pitcher = order.find(p => p.positionNumber === "1");
  if (pitcher || before.some(p => p.positionNumber === "1")) {
    next.game[own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"] = pitcher?.jerseyNumber ?? "";
  }
  // Automatic placements happen at the change of sides. The defensive team
  // can still choose its opening pitcher before the first play of this half.
  if (team !== getBattingTeamKey(state) && state.game.tieBreakInning && state.game.inningPlateIndex === 2 &&
      noPlayYet(state) && pitcherNumber(next) !== pitcherNumber(state)) {
    const openingPitcher = pitcherNumber(next);
    next.scoreLog = state.scoreLog.map(entry => entry.tieBreakBase && entry.teamKey !== team && entry.inning === state.game.inning
      ? { ...entry, tieBreakPitcher: openingPitcher } : entry);
  }
  if (team === getBattingTeamKey(state) && state.plate.pinchHit && state.plate.pinchHit.incomingId !== batter?.rowId) {
    next.plate = { ...state.plate, pinchHit: undefined };
  }
  // Retain changes even when neither player gets another plate appearance.
  if (record && state.game.gameStarted) {
    const defense = team !== getBattingTeamKey(state) ? {
      inning: state.game.inning, outs: state.game.outs, pitch: state.plate.pitches.length
    } : undefined;
    const changes = order.slice(0,9).flatMap((p,i) => {
      const old = before[i];
      if (p.rowId === old.rowId && p.positionNumber === old.positionNumber) return [];
      const change = { team, slot: i+1, at: state.scoreLog.length, before: batterRecord(old), after: batterRecord(p), defense };
      const base = p.rowId !== old.rowId && pinchRunnerBase(state, team, i+1);
      if (base && before.slice(9).some(row => row.rowId === p.rowId)) {
        const runner = state.game.runners[base]!;
        const entry = state.scoreLog[getRunnerScoreLogIndex(state, runner)];
        if (entry) {
          const scoreLogKey = getScoreLogKey(entry);
          // Keep the run's identity, advances and original batting card for replay.
          next.game.runners = { ...next.game.runners,
            [base]: { ...runner, scoreLogKey, name: p.name, jerseyNumber: p.jerseyNumber } };
          const previous = state.lineupChanges?.filter(c => c.pinchRun?.scoreLogKey === scoreLogKey).pop()?.after ?? entry;
          // Use the recorded identity even if a jersey was registered since that hit.
          const beforeRunner = { playerRowId: old.rowId, positionNumber: change.before.positionNumber, batterBox: change.before.batterBox,
            jerseyNumber: previous.jerseyNumber, playerName: previous.playerName,
            ...(previous.unregisteredId ? { unregisteredId: previous.unregisteredId } : {}) };
          return [{ ...change, before: beforeRunner, pinchRun: { scoreLogKey, base } }];
        }
      }
      return [change];
    });
    if (changes.length) next.lineupChanges = [...(state.lineupChanges ?? []), ...changes];
  }
  return next;
}

function registerBenchJersey(rows: Player[], bench: number, jerseyNumber?: string) {
  return !normalizeNumber(rows[bench].jerseyNumber) && normalizeNumber(jerseyNumber)
    ? rows.map((p, i) => i === bench ? { ...p, jerseyNumber: normalizeNumber(jerseyNumber) } : p)
    : rows;
}

export function selectBenchRunner(state: AppState, base: BaseKey, incomingId: string, jerseyNumber?: string) {
  const runner = state.game.runners[base];
  const team = getBattingTeamKey(state);
  if (!runner || pinchRunnerBase(state, team, runner.battingOrder) !== base ||
      getRunnerScoreLogIndex(state, runner) < 0) return state;
  const rows = team === "own" ? state.ownOrder : state.opponentOrder;
  const bench = rows.findIndex(p => p.rowId === incomingId);
  if (bench < 9 || rows[bench].positionNumber) return state;
  const registered = registerBenchJersey(rows, bench, jerseyNumber);
  return updateLineup(state, team, exchangePlayers(registered, runner.battingOrder - 1, bench));
}

// Re-selecting the original batter before confirmation cancels the change.
// Keep the initial player through repeated selections, including in the first inning.
export function selectBenchBatter(state: AppState, incomingId: string, jerseyNumber?: string, profile?: Pick<Player,"name"|"batterBox">): AppState {
  const team = getBattingTeamKey(state);
  const rows = team === "own" ? state.ownOrder : state.opponentOrder;
  const slot = getCurrentBattingIndex(state);
  const bench = rows.findIndex(player => player.rowId === incomingId);
  if (bench < 9 || rows[bench].positionNumber || !rows[slot]) return state;
  const original = state.plate.pinchHit?.original ?? rows[slot];
  // Register the chosen bench row and swap it into the lineup atomically.
  const incoming = rows[bench];
  if (profile && (incoming.name.trim() || incoming.jerseyNumber ||
      (jerseyNumber && rows.some(p=>p.jerseyNumber===jerseyNumber)))) return state;
  const registered = registerBenchJersey(profile ? rows.map((p,i)=>i===bench ?
    {...p,name:profile.name.trim(),batterBox:profile.batterBox} : p) : rows, bench, jerseyNumber);
  const next = updateLineup(state, team, exchangePlayers(registered, slot, bench), false);
  const pinchHit = original.rowId === incomingId ? undefined
    : { original, incomingId, afterPitch: state.plate.pitches.length };
  return { ...next, plate: { ...next.plate, pinchHit } };
}

function batterKey(player: BatterRecord) {
  const number = normalizeNumber(player.jerseyNumber);
  if (/^\d+$/.test(number)) return "number:" + number;
  if (player.unregisteredId) return "unregistered:" + player.unregisteredId;
  const name = normalizeNumber(player.playerName);
  return name && !/^[?？-]+$/.test(name) ? "name:" + name : "";
}

// A corrected slot might not bat again for several innings. Consume its
// corrections at its next appearance, or at the next delivery for a pitcher.
function correctionCursor(state: AppState | undefined, team: TeamKey, slot?: number) {
  const edits = (state?.orderCorrections ?? [])
    .filter(c => c.team === team && (slot === undefined ? c.pitcher : c.slots.includes(slot)))
    .sort((a,b) => a.at - b.at || a.pitch - b.pitch);
  let next = 0;
  return (at: number, pitch = Infinity) => {
    const first = next;
    while (next < edits.length) {
      const edit = edits[next];
      if (edit.at > at || (edit.at === at && edit.pitch > pitch)) break;
      next++;
    }
    return next !== first;
  };
}

/** Only compare consecutive known batters in one lineup slot. A changed
 * identity alone does not tell us whether this was a pinch hitter. */
export function getBatterHistory(entries: ScoreLogEntry[], team: TeamKey, slot: number, history: AppState["lineupChanges"] = [], live?: AppState) {
  const events = history.filter(e => e.team === team && e.slot === slot);
  const corrected = correctionCursor(live, team, slot);
  const appearances = getLatestScoreLogEntries(entries)
    .filter(({entry}) => entry.teamKey === team && entry.battingOrder === slot)
    .sort(({entry:a}, {entry:b}) => a.inning - b.inning || (a.inningPlateIndex ?? 0) - (b.inningPlateIndex ?? 0));
  const changes = new Set<string>();
  const players: (BatterRecord & { positions: string[]; fieldedAt?: string[] })[] = [];
  let pinchPlayer: { player: BatterRecord; at: number } | undefined;
  const defendedSincePinch = (end: number) => pinchPlayer &&
    entries.slice(pinchPlayer.at, end).some(e => e.teamKey !== team && !e.tieBreakBase);
  function add(player: BatterRecord, pinch?: "H" | "R", fieldedAt?: string, keepUnknown = false) {
    const key = batterKey(player);
    if (!key && !keepUnknown) return;
    let row = players.find(item => batterKey(item) === key);
    if (!row) {
      row = { ...player, positions: [] };
      players.push(row);
    }
    if (pinch && !row.positions.includes(pinch)) row.positions.push(pinch);
    const position = player.positionNumber;
    if (position && row.positions[row.positions.length - 1] !== position) row.positions.push(position);
    if (fieldedAt && !row.fieldedAt?.includes(fieldedAt)) (row.fieldedAt ??= []).push(fieldedAt);
  }
  let previous = "";
  let replacementId: string | undefined;
  let cursor = 0;
  function addChanges(until: number) {
    while (cursor < events.length && events[cursor].at <= until) {
      const change = events[cursor++];
      const time = change.defense;
      // A pinch hitter inherits a roster position immediately, but may be replaced
      // before playing any defense. Do not credit that position prematurely.
      if (!pinchPlayer || defendedSincePinch(change.at) || time?.pitch || time?.outs)
        add(change.before, undefined, undefined, Boolean(change.pinchRun));
      if (change.pinchRun) {
        replacementId = undefined;
        add({ ...change.after, positionNumber: "" }, "R", undefined, true);
        pinchPlayer = { player: change.after, at: change.at };
        previous = batterKey(change.after);
        continue;
      }
      pinchPlayer = undefined;
      if (change.before.playerRowId && change.after.playerRowId !== change.before.playerRowId)
        replacementId = change.after.playerRowId;
      add(change.after, undefined, time ? `${time.inning}回${time.outs ? " " + time.outs + "/3" : ""}` : undefined);
      if (!previous) previous = batterKey(change.before);
    }
  }
  for (const {entry,index} of appearances) {
    addChanges(index);
    const correction = corrected(index);
    const current = batterKey(entry);
    const pinch = Boolean(entry.pinchHitFor);
    if (entry.pinchHitFor) add(entry.pinchHitFor);
    if (pinch || (replacementId && replacementId === entry.playerRowId) ||
        (!correction && current && previous && current.split(":")[0] === previous.split(":")[0] && previous !== current)) {
      changes.add(getScoreLogKey(entry));
    }
    replacementId = undefined;
    if (pinch) pinchPlayer = { player: entry, at: index + 1 };
    add(pinchPlayer && !defendedSincePinch(index) ? { ...entry, positionNumber: "" } : entry, pinch ? "H" : undefined);
    previous = current;
  }
  addChanges(Infinity);
  if (live && pinchPlayer && (defendedSincePinch(entries.length) ||
      (getBattingTeamKey(live) !== team && live.plate.confirmedPlayCount))) {
    const active = batterRecord((team === "own" ? live.ownOrder : live.opponentOrder)[slot - 1]);
    if (sameBatter(active, pinchPlayer.player)) add(active);
  }
  return { players, changes };
}

export type PitcherChange = { afterPitch: number; label: string };

/** A reliever appears on the opponent's sheet. Use the actual delivery owner
 * for saved games too, including a final contact pitch without a pitch symbol. */
export function getPitcherChanges(state: AppState, batting: TeamKey) {
  const order = batting === "own" ? state.opponentOrder : state.ownOrder;
  const corrected = correctionCursor(state, batting === "own" ? "opponent" : "own");
  const changes = new Map<string, PitcherChange[]>();
  let previous = "";
  for (const { entry, index } of getLatestScoreLogEntries(state.scoreLog)) {
    if (entry.teamKey !== batting || entry.tieBreakBase) continue;
    // Re-selecting a pitcher before a delivery replaces the previous selection.
    const recorded = new Map<number, BatterRecord>();
    const start = entry.inningPlateIndex === 2 && state.scoreLog[index - 1]?.tieBreakBase === "first"
      ? index - 2 : index;
    for (const c of state.lineupChanges ?? []) {
      if (c.team !== batting && c.at >= start && c.at <= index && c.defense?.inning === entry.inning && c.after.positionNumber === "1") {
        recorded.set(c.defense.pitch, c.after);
      }
    }
    const owners = entry.pitchOwners ?? [];
    const relievers: PitcherChange[] = [];
    function notePitcher(number: string, i: number) {
      const correction = corrected(index, i);
      const selected = recorded.get(i);
      const pitcher = selected?.jerseyNumber === number ? selected : undefined;
      const changed = number && previous ? number !== previous : Boolean(pitcher);
      if (changed && (pitcher || !correction)) {
        const label = pitcher?.playerName || (number && order.find(p => p.jerseyNumber === number)?.name) ||
          formatJerseyNumber(number);
        if (label) relievers.push({ afterPitch: i, label });
      }
      previous = number;
    }
    owners.forEach(notePitcher);
    // A declared walk or inning-ending pickoff can be the reliever's only play.
    const last = recorded.get(owners.length);
    if (entry.intentionalWalkPitcher !== undefined) {
      notePitcher(entry.intentionalWalkPitcher, owners.length);
    } else if (last && entry.showInningEndSlash &&
        entry.marks.some(m => m.kind === "timing" && m.pitchIndex === owners.length)) {
      notePitcher(last.jerseyNumber, owners.length);
    } else if (!owners.length) previous = "";
    if (relievers.length) changes.set(getScoreLogKey(entry), relievers);
  }
  return changes;
}

/** TR occupies two cells on paper but neither runner has taken a turn at bat. */
export function battingTrip(entry: ScoreLogEntry, tieBreakInning?: number) {
  const offset = tieBreakInning && entry.inning >= tieBreakInning ? 2 : 0;
  return Math.floor(Math.max(0, (entry.inningPlateIndex ?? 0) - offset) / 9) + 1;
}

/** Read the memo from the actual plate, never from the current occupant of the slot. */
export function formatPlateMemo(entry: ScoreLogEntry, tieBreakInning?: number) {
  if (!entry.memo) return "";
  const trip = battingTrip(entry, tieBreakInning);
  return entry.inning + "回" + (trip > 1 ? "（" + trip + "巡目）" : "") + ": " + entry.memo;
}

export function buildScoreLogEntry(
  state: AppState, pendingOuts: ScoreCellPendingOut[] = [], hasFieldError = false
): ScoreLogEntry {
  const batter = getCurrentBatter(state);
  const marks = buildCurrentScoreCellMarks(state, pendingOuts, hasFieldError);
  const endsInning = shouldShowScorebookInningEndSlash(state, pendingOuts);
  if (endsInning && getCurrentBatterBase(state) && !pendingOuts.some(o => o.source === "batter")) {
    marks.push({ kind: "note", text: "l", area: "center" });
  }
  return {
    teamKey: getBattingTeamKey(state),
    battingOrder: state.game.battingOrder,
    inning: state.game.inning,
    inningPlateIndex: state.game.inningPlateIndex ?? 0,
    marks,
    pitchOwners: state.plate.pitchOwners,
    ...(state.plate.intentionalWalkPitcher !== undefined && { intentionalWalkPitcher: state.plate.intentionalWalkPitcher }),
    ...(state.plate.memo && { memo: state.plate.memo }),
    ...(state.plate.steps && { steps: state.plate.steps }),
    ...(state.plate.calledStrikeout && { calledStrikeout: true }),
    hitType: getScoreHitType(marks, state.game.hitType),
    showInningEndSlash: endsInning,
    ...batterRecord(batter),
    ...(state.plate.pinchHit && state.plate.pinchHit.incomingId === batter?.rowId
      ? { positionNumber: "", pinchHitFor: batterRecord(state.plate.pinchHit.original),
          pinchHitAfterPitch: state.plate.pinchHit.afterPitch } : {})
  };
}

function getRunnerScoreAdvances(runner: RunnerState) {
  if (runner.scoreAdvances?.length) return runner.scoreAdvances;

  const hitDestinationsByType: Record<string, RunnerDestination[]> = {
    single: ["first"],
    "two-base": ["first", "second"],
    "three-base": ["first", "second", "third"],
    "home-run": ["first", "second", "third", "home"]
  };

  return (hitDestinationsByType[runner.scoreCard.hitType] ?? []).map(
    (destination): RunnerState["scoreAdvances"][number] => ({
      destination,
      reason: "hit"
    })
  );
}

function getAdvancePlayGroup(advance: RunnerState["scoreAdvances"][number]): ScorePlayGroup | undefined {
  // Saved advances predating event groups only know the batting order.
  return advance.playGroup ?? advance.byBattingOrder;
}

function appendLaterAdvanceOriginNotes(marks: ScoreCellMark[], scoreAdvances: RunnerState["scoreAdvances"]) {
  const furthestByPlay = new Map<ScorePlayGroup, { battingOrder: number; destination: RunnerDestination }>();
  scoreAdvances.forEach((advance) => {
    if (!advance.laterPlay || advance.byBattingOrder === undefined) return;
    const group = getAdvancePlayGroup(advance) ?? advance.byBattingOrder;
    const current = furthestByPlay.get(group);
    if (!current || runnerProgressRank[advance.destination] > runnerProgressRank[current.destination]) {
      furthestByPlay.set(group, { battingOrder: advance.byBattingOrder, destination: advance.destination });
    }
  });
  furthestByPlay.forEach(({ destination, battingOrder }) => {
    if (destination === "home") return;
    marks.push({ kind: "note", text: `(${battingOrder})`, area: destination });
  });
}

const rbiAdvanceReasons = new Set<AdvanceReason>(["hit", "walk", "intentional-walk", "dead-ball", "catcher-interference", "fielder-choice"]);

/** Each nine scorebook slots (including TR) in a half-inning occupy one column. */
export function getScorebookColumn(appearanceIndex = 0) {
  return Math.floor(appearanceIndex / 9);
}

export function getScoreLogKey(entry: Pick<ScoreLogEntry, "teamKey" | "inning" | "battingOrder" | "inningPlateIndex">) {
  return `${entry.teamKey}-${entry.inning}-${getScorebookColumn(entry.inningPlateIndex)}-${entry.battingOrder}`;
}

export function getCurrentScoreLogKey(state: Pick<AppState, "ownTeam" | "game">) {
  return getScoreLogKey({
    teamKey: getBattingTeamKey(state),
    inning: state.game.inning,
    inningPlateIndex: state.game.inningPlateIndex,
    battingOrder: state.game.battingOrder
  });
}

export function isCurrentBatterRunner(state: AppState, runner: RunnerState | null | undefined) {
  if (!runner) return false;
  if (runner.scoreLogKey) return runner.scoreLogKey === getCurrentScoreLogKey(state);
  return runner.teamKey === getBattingTeamKey(state) && runner.battingOrder === state.game.battingOrder;
}

/** A redo replaces its original cell, but a new turn of the lineup is a different cell. */
export function getLatestScoreLogEntries(scoreLog: ScoreLogEntry[]) {
  const latest = new Map<string, { entry: ScoreLogEntry; index: number }>();
  scoreLog.forEach((entry, index) => latest.set(getScoreLogKey(entry), { entry, index }));
  return [...latest.values()];
}

export function getScorebookColumns(scoreLog: ScoreLogEntry[], inningCount: number) {
  const countByInning = new Map<number, number>();
  for (const entry of scoreLog) {
    const count = getScorebookColumn(entry.inningPlateIndex) + 1;
    countByInning.set(entry.inning, Math.max(countByInning.get(entry.inning) ?? 1, count));
  }
  return Array.from({ length: inningCount }, (_, index) => {
    const inning = index + 1;
    return Array.from({ length: countByInning.get(inning) ?? 1 }, (_, column) => ({ inning, column }));
  }).flat();
}

type ScoreLogSnapshot = Omit<AppState, "scoreLog">;
type SavedScoreLogRecord = {
  state: AppState;
  preAtBatSnapshots: ScoreLogSnapshot[];
  currentAtBatStartSnapshot: ScoreLogSnapshot;
};

/**
 * Old saves lacked a turn-of-the-lineup identifier. Preserve the original log and
 * recover consecutive appearances from its chronological order. When the exact
 * same pre-at-bat snapshot appears again, treat it as a redo of that cell; a
 * discontinuous repeat falls back to the most recent matching original cell.
 * Old ambiguous corrections cannot always be distinguished from a genuine at-bat.
 */
export function upgradeLegacyScoreLogRecord(record: SavedScoreLogRecord): SavedScoreLogRecord {
  if (record.state.game.inningPlateIndex !== undefined &&
    record.currentAtBatStartSnapshot.game.inningPlateIndex !== undefined &&
    record.state.scoreLog.every((entry) => entry.inningPlateIndex !== undefined) &&
    record.preAtBatSnapshots.every((snapshot) => snapshot.game.inningPlateIndex !== undefined)) {
    return record;
  }

  type HalfInning = { orders: number[]; snapshots: Map<string, number> };
  const halves = new Map<string, HalfInning>();
  const halfKey = (teamKey: TeamKey, inning: number) => `${teamKey}-${inning}`;
  const getHalf = (key: string) => {
    let half = halves.get(key);
    if (!half) {
      half = { orders: [], snapshots: new Map() };
      halves.set(key, half);
    }
    return half;
  };
  const signature = (snapshot: ScoreLogSnapshot) => JSON.stringify(snapshot);
  const nextOrder = (order: number) => order % 9 + 1;
  let previous: { key: string; index: number; order: number } | undefined;

  const scoreLog = record.state.scoreLog.map((entry, logIndex) => {
    const key = halfKey(entry.teamKey, entry.inning);
    const half = getHalf(key);
    const snapshot = record.preAtBatSnapshots[logIndex];
    const snapshotSignature = snapshot ? signature(snapshot) : undefined;
    const matchingSnapshot = snapshotSignature !== undefined ? half.snapshots.get(snapshotSignature) : undefined;
    let index = entry.inningPlateIndex ?? snapshot?.game.inningPlateIndex ?? matchingSnapshot;
    if (index === undefined) {
      const continuation = previous?.key === key && nextOrder(previous.order) === entry.battingOrder
        ? previous.index + 1 : undefined;
      if (continuation !== undefined &&
        (continuation === half.orders.length || half.orders[continuation] === entry.battingOrder)) {
        index = continuation;
      } else if (!half.orders.length || nextOrder(half.orders[half.orders.length - 1]) === entry.battingOrder) {
        index = half.orders.length;
      } else {
        const existing = half.orders.lastIndexOf(entry.battingOrder);
        index = existing >= 0 ? existing : half.orders.length;
      }
    }
    half.orders[index] = entry.battingOrder;
    if (snapshotSignature !== undefined) half.snapshots.set(snapshotSignature, index);
    previous = { key, index, order: entry.battingOrder };
    return { ...entry, inningPlateIndex: index };
  });

  function inferSnapshotIndex(snapshot: ScoreLogSnapshot) {
    const half = halves.get(halfKey(getBattingTeamKey(snapshot), snapshot.game.inning));
    return snapshot.game.inningPlateIndex ?? half?.snapshots.get(signature(snapshot)) ?? half?.orders.length ?? 0;
  }

  function upgradeSnapshot<T extends ScoreLogSnapshot>(snapshot: T, index: number): T {
    const runners = { ...snapshot.game.runners };
    for (const base of ["first", "second", "third"] as BaseKey[]) {
      const runner = runners[base];
      if (!runner || runner.scoreLogKey) continue;
      const distance = (snapshot.game.battingOrder - runner.battingOrder + 9) % 9;
      runners[base] = {
        ...runner,
        scoreLogKey: getScoreLogKey({
          teamKey: runner.teamKey,
          inning: snapshot.game.inning,
          battingOrder: runner.battingOrder,
          inningPlateIndex: Math.max(0, index - distance)
        })
      };
    }
    return { ...snapshot, game: { ...snapshot.game, inningPlateIndex: index, runners } };
  }

  const preAtBatSnapshots = record.preAtBatSnapshots.map((snapshot, index) =>
    upgradeSnapshot(snapshot, snapshot.game.inningPlateIndex ?? scoreLog[index]?.inningPlateIndex ?? inferSnapshotIndex(snapshot))
  );
  const currentIndex = inferSnapshotIndex(record.currentAtBatStartSnapshot);
  const currentAtBatStartSnapshot = upgradeSnapshot(record.currentAtBatStartSnapshot, currentIndex);
  const stateIndex = record.state.game.inningPlateIndex ??
    (getBattingTeamKey(record.state) === getBattingTeamKey(currentAtBatStartSnapshot) &&
      record.state.game.inning === currentAtBatStartSnapshot.game.inning
      ? currentIndex : inferSnapshotIndex(record.state));
  const state = upgradeSnapshot({ ...record.state, scoreLog }, stateIndex);
  return { state, preAtBatSnapshots, currentAtBatStartSnapshot };
}

export function getRunnerScoreLogIndex(state: AppState, runner: RunnerState) {
  for (let index = state.scoreLog.length - 1; index >= 0; index -= 1) {
    const entry = state.scoreLog[index];
    if (runner.scoreLogKey ? getScoreLogKey(entry) === runner.scoreLogKey :
      entry.teamKey === runner.teamKey && entry.inning === state.game.inning && entry.battingOrder === runner.battingOrder) {
      return index;
    }
  }
  return -1;
}

function getScoringBatterNumberText(battingOrder: number, rbi: boolean) {
  if (rbi && battingOrder >= 1 && battingOrder <= 20) return String.fromCharCode(0x2460 + battingOrder - 1);
  return String(battingOrder);
}

function updateRunnerScoreLogEntryInPlace(
  state: AppState,
  runner: RunnerState,
  pendingOut: ScoreCellPendingOut | null = null,
  currentBase: BaseKey | null = null,
  extraMarks: ScoreCellMark[] = []
) {
  // The current batter's own plate appearance is logged at confirm time, not here.
  if (isCurrentBatterRunner(state, runner)) return;

  const index = getRunnerScoreLogIndex(state, runner);
  if (index < 0) return;
  const entry = state.scoreLog[index];
  state.scoreLog = [
    ...state.scoreLog.slice(0, index),
    {
      ...entry,
      runnerId: runner.id,
      marks: [...buildRunnerScoreCellMarks(runner, pendingOut, currentBase, state), ...extraMarks],
      hitType: runner.scoreCard.hitType
    },
    ...state.scoreLog.slice(index + 1)
  ];
}

function refreshOnBaseRunnersScoreLogInPlace(state: AppState) {
  (["first", "second", "third"] as BaseKey[]).forEach((base) => {
    const runner = state.game.runners[base];
    if (runner) updateRunnerScoreLogEntryInPlace(state, runner, null, base);
  });
}

export function refreshScoreLogWithRunners(state: AppState): AppState {
  const next = { ...state, scoreLog: [...state.scoreLog] };
  const inningEnded = next.game.outs >= 3;
  (["first", "second", "third"] as BaseKey[]).forEach((base) => {
    const runner = next.game.runners[base];
    if (!runner) return;
    updateRunnerScoreLogEntryInPlace(next, runner, inningEnded ? { source: base, leftOnBase: true } : null, base);
  });
  return next;
}

const nextBaseMap: Record<BaseKey, BaseKey | "home"> = {
  first: "second",
  second: "third",
  third: "home"
};

const runnerProgressRank: Record<RunnerSource | RunnerDestination, number> = {
  batter: 0,
  first: 1,
  second: 2,
  third: 3,
  home: 4
};

const runnerDestinationOrder: RunnerDestination[] = ["first", "second", "third", "home"];

/** Only the uninterrupted line of runners from first is forced forward. */
export function forcedRunnerBases(runners: AppState["game"]["runners"], retiredIds: string[] = []): BaseKey[] {
  const forced: BaseKey[] = [];
  for (const base of ["first", "second", "third"] as const) {
    const runner = runners[base];
    if (!runner || retiredIds.includes(runner.id)) break;
    forced.push(base);
  }
  return forced;
}

/** Forced runners are identified at contact. By the time the scorer taps a
 * base, the animation may already have placed someone else on the old base. */
export function getForcedRunnerBase(
  atContact: AppState["game"]["runners"], destination: RunnerDestination,
  runnerId: string | undefined, retiredIds: string[] = []
): BaseKey | null {
  if (!runnerId || destination === "first") return null;
  return forcedRunnerBases(atContact, retiredIds).find(base =>
    nextBaseMap[base] === destination && atContact[base]?.id === runnerId) ?? null;
}

export function normalizeNumber(value: unknown) {
  return String(value ?? "").trim();
}

export function formatJerseyNumber(value: unknown) {
  const jerseyNumber = normalizeNumber(value);
  return jerseyNumber ? `#${jerseyNumber}` : "";
}

export function isOwnBattingNow(state: Pick<AppState, "ownTeam" | "game">) {
  return (
    (state.game.half === "表" && state.ownTeam.battingSide === "top") ||
    (state.game.half === "裏" && state.ownTeam.battingSide === "bottom")
  );
}

export function getBattingTeamKey(state: Pick<AppState, "ownTeam" | "game">): TeamKey {
  return isOwnBattingNow(state) ? "own" : "opponent";
}

function getTeamBattingOrder(state: AppState, teamKey: TeamKey) {
  return teamKey === "own" ? state.game.ownBattingOrder : state.game.opponentBattingOrder;
}

function setTeamBattingOrder(state: AppState, teamKey: TeamKey, order: number) {
  if (teamKey === "own") {
    state.game.ownBattingOrder = order;
    return;
  }

  state.game.opponentBattingOrder = order;
}

function syncActiveBattingOrder(state: AppState) {
  state.game.battingOrder = getTeamBattingOrder(state, getBattingTeamKey(state));
}

export function getCurrentBattingIndex(state: AppState) {
  return Math.max(0, Number(state.game.battingOrder || 1) - 1);
}

export function getCurrentOwnBatter(state: AppState) {
  return state.ownOrder[getCurrentBattingIndex(state)];
}

export function getCurrentOpponentBatter(state: AppState) {
  return state.opponentOrder[getCurrentBattingIndex(state)];
}

export function getCurrentBatter(state: AppState) {
  return isOwnBattingNow(state) ? getCurrentOwnBatter(state) : getCurrentOpponentBatter(state);
}

export function formatPlayerLabel(player?: { jerseyNumber?: string; name?: string }, fallbackJerseyNumber = "") {
  const jerseyNumber = formatJerseyNumber(player?.jerseyNumber || fallbackJerseyNumber);
  const name = normalizeNumber(player?.name);

  if (jerseyNumber && name) return `${jerseyNumber} ${name}`;
  return jerseyNumber || name;
}

function syncRunnerFirst(state: AppState) {
  state.game.runnerFirst = Boolean(state.game.runners.first);
}

function getRunnerId(state: AppState, runner: { jerseyNumber?: string; name?: string }) {
  const teamKey = getBattingTeamKey(state);
  const jerseyNumber = normalizeNumber(runner.jerseyNumber);
  return `${teamKey}-${state.game.battingOrder}-${jerseyNumber || normalizeNumber(runner.name) || "unknown"}`;
}

function getBatterScoreCardResult(state: AppState, reachReason?: AdvanceReason) {
  if (state.plate.result) return state.plate.result;
  if (reachReason === "walk" || reachReason === "intentional-walk") return scoreAdvanceLabels[reachReason];
  if (reachReason === "dead-ball") return "HP";
  if (reachReason === "dropped-third-strike") return advanceReasonLabels["dropped-third-strike"];
  if (reachReason === "catcher-interference") return advanceReasonLabels["catcher-interference"];
  if (reachReason === "error") return "E";
  return "";
}

function getCurrentBatterScoreCard(state: AppState, reachReason?: AdvanceReason, hitLocation?: string) {
  const normalizedHitLocation = reachReason === "hit" ? normalizeNumber(hitLocation) : "";
  const pitchTimings = plateTimings(state);
  return {
    pitches: [...state.plate.pitches],
    ...(pitchTimings.length && { pitchTimings }),
    result: getBatterScoreCardResult(state, reachReason),
    ...(state.plate.bunt && { bunt: true }),
    outNumber: state.plate.outNumber,
    hitType: reachReason === "hit" ? state.game.hitType : "",
    ...(normalizedHitLocation ? { hitLocation: normalizedHitLocation } : {})
  };
}

export function getCurrentBatterRunner(state: AppState, reachReason?: AdvanceReason, hitLocation?: string): RunnerState {
  const batter = getCurrentBatter(state);
  return {
    id: getRunnerId(state, batter ?? {}),
    scoreLogKey: getCurrentScoreLogKey(state),
    teamKey: getBattingTeamKey(state),
    battingOrder: state.game.battingOrder,
    jerseyNumber: normalizeNumber(batter?.jerseyNumber),
    name: normalizeNumber(batter?.name),
    scoreCard: getCurrentBatterScoreCard(state, reachReason, hitLocation),
    scoreAdvances: [],
    scoreNotes: []
  };
}

function getCurrentBatterBase(state: AppState) {
  return (["first", "second", "third"] as BaseKey[]).find((base) =>
    isCurrentBatterRunner(state, state.game.runners[base])
  );
}

function getRunnerCurrentRank(state: AppState, source: RunnerSource) {
  if (source === "batter") {
    const currentBatterBase = getCurrentBatterBase(state);
    return currentBatterBase ? runnerProgressRank[currentBatterBase] : runnerProgressRank.batter;
  }

  if (!state.game.runners[source]) return null;
  return runnerProgressRank[source];
}

function canMoveRunnerForward(state: AppState, source: RunnerSource, destination: RunnerDestination) {
  const currentRank = getRunnerCurrentRank(state, source);
  if (currentRank === null) return false;
  return runnerProgressRank[destination] > currentRank;
}

export function isCurrentBatterPlateAppearanceComplete(state: AppState) {
  return Boolean(state.plate.result || state.plate.batterScored || getCurrentBatterBase(state));
}

export function shouldShowScorebookInningEndSlash(state: AppState, pendingOuts: ScoreCellPendingOut[] = []) {
  // The slash ends the batting sequence. III belongs to the retired player.
  return state.game.outs + pendingOuts.length >= 3;
}

export function shouldResetPlateAfterConfirm(state: AppState) {
  return isCurrentBatterPlateAppearanceComplete(state) || state.game.outs >= 3;
}

/** All changes made before the next 確定 belong to one play, not to the whole at-bat. */
export function getCurrentAdvancePlayGroup(state: AppState): ScorePlayGroup {
  return `play:${getCurrentScoreLogKey(state)}:${state.plate.confirmedPlayCount ?? 0}`;
}

/** Only consider movements since the last confirmation. A different runner
 * can still steal on this pitch, including the second half of a double steal. */
export function runnerAdvanceReasons(
  state: AppState, from: BaseKey, to: RunnerDestination,
  context: { livePitch: boolean; pickoff: boolean; errorAtBase: boolean; throwAtBase?: boolean; otherError?: boolean }
): AdvanceReason[] {
  const runner = state.game.runners[from];
  if (!runner || !canMoveRunnerForward(state, from, to)) return [];
  if (context.pickoff && context.errorAtBase) return ["error"];
  const allowPitchMisplay = context.livePitch && !context.pickoff && !context.throwAtBase;
  const group = getCurrentAdvancePlayGroup(state);
  const previous = runner.scoreAdvances.find(a => a.destination === from && a.playGroup === group);
  const oneBase = nextBaseMap[from] === to;
  if (previous) {
    if (context.errorAtBase || previous.reason === "error") return ["error"];
    if (previous.reason === "steal") return ["error", "runner-interference"];
    if (isPitchMisplay(previous.reason)) return allowPitchMisplay
      ? ["passed-ball", "error", "runner-interference"] : ["error", "runner-interference"];
    if (previous.reason === "balk") return [];
    if (previous.reason === "runner-interference") return ["runner-interference"];
  }
  const runners = [...Object.values(state.game.runners), ...(state.plate.scoringRunners ?? [])];
  const moves = runners.flatMap(r => r?.scoreAdvances.filter(a => a.playGroup === group) ?? []);
  if (moves.some(a => a.reason === "balk")) return [];
  const reasons: AdvanceReason[] = [];
  if (oneBase) reasons.push("steal");
  if (allowPitchMisplay) reasons.push("passed-ball");
  if (context.otherError) reasons.push("error");
  if (oneBase && !context.livePitch && !context.pickoff && !context.otherError && !moves.length) reasons.push("balk");
  reasons.push("runner-interference");
  return reasons;
}

/**
 * Apply collective steal notation only to an unambiguous successful play.
 * The existing UI treats a single 確定 as one play. Calculate before pending
 * outs are resolved so a failed triple steal can never become a double steal.
 * The same pure transform is used for live preview and the confirmed record.
 */
export function classifyCurrentPlaySteals(state: AppState, pendingOuts: ScoreCellPendingOut[] = [], hasErrorVerdict = false): AppState {
  const caught = pendingOuts.filter(out => isCaughtStealingResult(out.resultLabel));
  if ((!caught.length && (hasErrorVerdict || pendingOuts.length)) ||
      (isCurrentBatterPlateAppearanceComplete(state) && !isStrikeout(state.plate.result)) || state.game.outs >= 3) return state;

  const group = getCurrentAdvancePlayGroup(state);
  const advances = getLatestScoreLogEntries(state.scoreLog)
    .filter(({ entry }) => entry.teamKey === getBattingTeamKey(state) && entry.inning === state.game.inning)
    .map(({ entry, index }) => ({
      entry,
      index,
      paths: entry.marks.filter((mark) => mark.kind === "advance" && mark.playGroup === group),
      steals: entry.marks.filter((mark) => mark.kind === "note" && mark.playGroup === group && mark.text === "S")
    }))
    .filter(({ paths }) => paths.length > 0);

  // No guessing across mixed reasons, two-base jumps, or unidentifiable
  // legacy records. A distinct runner must have advanced exactly one base.
  if (advances.length < 2 || advances.length > 3 ||
      advances.some(({ entry, paths, steals }) =>
        !entry.runnerId || paths.length !== 1 || steals.length !== 1 ||
        !paths[0].area || paths[0].area === "first" || paths[0].area !== steals[0].area
      ) ||
      new Set(advances.map(({ entry }) => entry.runnerId)).size !== advances.length) return state;

  // 9.07(d): when one runner is caught on a simultaneous attempt, the
  // others advance on the defense's choice. Keep the CS leg for the out.
  const safe = advances.filter(({entry, steals}) => !caught.some(out =>
    out.runnerId === entry.runnerId && out.destination === steals[0].area));
  if (caught.length && safe.length === advances.length) return state;
  const label = caught.length ? "FC" : advances.length === 2 ? "DS" : "TS";
  const indexes = new Set(safe.map(({ index }) => index));
  const runnerIds = new Set(safe.map(({ entry }) => entry.runnerId));
  function classified(runner: RunnerState): RunnerState {
    if (!runnerIds.has(runner.id)) return runner;
    return {
      ...runner,
      scoreAdvances: runner.scoreAdvances.map((advance) =>
        advance.reason === "steal" && advance.playGroup === group ? { ...advance, stealLabel: label } : advance)
    };
  }
  const runners = { ...state.game.runners };
  for (const base of ["first", "second", "third"] as const) {
    const runner = runners[base];
    if (runner) runners[base] = classified(runner);
  }

  return {
    ...state,
    plate: state.plate.scoringRunners?.length
      ? { ...state.plate, scoringRunners: state.plate.scoringRunners.map(classified) } : state.plate,
    game: { ...state.game, runners },
    scoreLog: state.scoreLog.map((entry, index) =>
      indexes.has(index)
        ? { ...entry, marks: entry.marks.map((mark) =>
            mark.kind === "note" && mark.text === "S" && mark.playGroup === group ? { ...mark, text: label } : mark) }
        : entry)
  };
}

function withAdvanceNote(state: AppState, runner: RunnerState, reason: AdvanceReason, destination: RunnerDestination): RunnerState {
  const label = advanceReasonLabels[reason];
  const laterPlay = !isCurrentBatterRunner(state, runner);
  const timing = laterPlay && (reason === "steal" || isPitchMisplay(reason) || reason === "balk")
    ? nextTiming(state) : undefined;
  const scoreAdvances = runner.scoreAdvances ?? [];
  const group = laterPlay ? getCurrentAdvancePlayGroup(state) : undefined;
  const previous = scoreAdvances[scoreAdvances.length - 1];
  const continuingError = previous?.reason === "error" && !previous.passedBallError && previous.playGroup === group;
  const existingDestinations = new Set(scoreAdvances.map((advance) => advance.destination));
  const startRank = runnerProgressRank[runner.scoreCard.tieBreakBase ?? "batter"];
  const nextAdvances = runnerDestinationOrder
    .filter((nextDestination) => runnerProgressRank[nextDestination] > startRank &&
      runnerProgressRank[nextDestination] <= runnerProgressRank[destination] && !existingDestinations.has(nextDestination))
    .map((nextDestination) => ({
      destination: nextDestination,
      reason,
      // A manual drag or a following runner can push this runner on again.
      // Show each E once, unless a new judgment supplies its own label.
      ...(reason === "error" && (nextDestination !== destination || continuingError) && {errorLabel: ""}),
      ...(laterPlay ? {
        laterPlay: true,
        byBattingOrder: state.game.battingOrder,
        ...(timing && { timing }),
        playGroup: group
      } : {})
    }));
  return {
    ...runner,
    scoreAdvances: [...scoreAdvances, ...nextAdvances],
    scoreNotes: !label || runner.scoreNotes.includes(label) ? runner.scoreNotes : [...runner.scoreNotes, label]
  };
}

// A reverse force double play also suppresses the RBI. Reconstruct the
// original force chain before the first out removed the force. Do not
// include a tag on a return to base or on an attempt to take an extra base.
function isGroundDoublePlay(state: AppState, outs: ScoreCellPendingOut[]) {
  if (outs.length < 2 || outs.some(o => o.flyOut)) return false;
  const group = getCurrentAdvancePlayGroup(state);
  const atContact: AppState["game"]["runners"] = { first: null, second: null, third: null };
  for (const runner of [...Object.values(state.game.runners), ...(state.plate.scoringRunners ?? []),
      ...(state.plate.displacedRunners ?? [])]) {
    if (!runner || isCurrentBatterRunner(state, runner)) continue;
    const firstLeg = runner.scoreAdvances.find(a => a.playGroup === group);
    if (!firstLeg) continue;
    const start = runnerDestinationOrder[runnerProgressRank[firstLeg.destination] - 2];
    if (start && start !== "home") atContact[start] = runner;
  }
  const forcePlays = outs.filter(o => {
    if (o.source === "batter") return o.destination ? o.destination === "first" :
      isBatterGroundOutResult(o.resultLabel ?? "") || /A$/.test(o.resultLabel ?? "");
    return isForceOutResult(o.resultLabel) || (o.destination && o.resultLabel?.endsWith(" T.O") &&
      getForcedRunnerBase(atContact, o.destination, o.runnerId) !== null);
  });
  return forcePlays.length >= 2;
}

// Rule 9.04. The runner may cross home before the scorer selects the
// fielding verdict. Revisit only this play, never a prior score by this batter.
export function classifyCurrentPlay(
  state: AppState,
  outs: ScoreCellPendingOut[] = [],
  errors: { homeRunnerId?: string }[] = []
): AppState {
  const batted = classifyBuntOrChoice(state, outs, errors.length > 0);
  const current = classifyCurrentPlaySteals(batted, outs, errors.length > 0);
  if (!current.plate.scoringRunners?.length) return current;
  // During a batted play the field UI labels force outs "6-4", tags
  // "6-4 T.O" and caught stealing "CS ...". A fly plus a tag isn't a GDP.
  const forceDoublePlay = isGroundDoublePlay(current, outs);
  const batterError = isErrorResult(current.plate.result);
  const next = { ...current, plate: { ...current.plate } };
  next.plate.scoringRunners = current.plate.scoringRunners.map(original => {
    if (isCurrentBatterRunner(current, original)) return original;
    const index = getRunnerScoreLogIndex(current, original);
    const entry = current.scoreLog[index];
    if (!entry?.marks.some(m => m.kind === "score")) return original;
    const last = original.scoreAdvances[original.scoreAdvances.length - 1];
    if (!last || last.destination !== "home" || last.playGroup !== getCurrentAdvancePlayGroup(current)) return original;

    // A verdict at home can follow the provisional animation. It affects
    // this runner only. A separate error elsewhere need not cancel a hit.
    const homeError = errors.some(e => e.homeRunnerId === original.id);
    const runner = homeError && last.reason !== "error" ? {
      ...original, scoreAdvances: [...original.scoreAdvances.slice(0, -1), { ...last, reason: "error" as const }]
    } : original;
    // No input describes whether the runner would have scored without a
    // fielding error. Do not assume an RBI on a provisional hit in that case.
    const rbi = rbiAdvanceReasons.has(last.reason) && !homeError && !batterError && !forceDoublePlay;
    const number = getScoringBatterNumberText(current.game.battingOrder, rbi);
    const marks = entry.marks.map(m => m.kind === "note" && m.area === "home" && /^(?:[1-9]|[①-⑨])$/.test(m.text)
      ? { ...m, text: number } : m);
    if (homeError && !marks.some(m => m.kind === "note" && m.area === "home" && isErrorResult(m.text))) {
      marks.push({ kind: "note", area: "home", text: "E" });
    }
    if (homeError) {
      const scoreIndex = marks.findIndex(m => m.kind === "score");
      marks[scoreIndex] = { ...marks[scoreIndex], text: "" };
    }
    if (next.scoreLog === current.scoreLog) next.scoreLog = [...current.scoreLog];
    next.scoreLog[index] = { ...entry, marks };
    return runner;
  });
  return next;
}

function scoreRunner(state: AppState, runner: RunnerState) {
  (state.plate.scoringRunners ??= []).push(runner);
  if (runner.teamKey === "own") {
    state.game.ownScore += 1;
  } else {
    state.game.opponentScore += 1;
  }

  if (isCurrentBatterRunner(state, runner)) {
    // The batter's own cell is built at confirm; flag the run so it gets a score mark there.
    state.plate.batterScored = true;
    return;
  }

  updateScoringRunnerLog(state, runner);
}

function updateScoringRunnerLog(state: AppState, runner: RunnerState) {
  const lastAdvance = runner.scoreAdvances?.[runner.scoreAdvances.length - 1];
  const rbi = lastAdvance ? rbiAdvanceReasons.has(lastAdvance.reason) : false;
  const key = runnerCellKey(state, runner);
  const scoreText = projectEarnedRuns(state).decisions.get(key) ?? "";
  updateRunnerScoreLogEntryInPlace(state, runner, null, null, [
    { kind: "score", text: scoreText, area: "center" },
    { kind: "note", text: getScoringBatterNumberText(state.game.battingOrder, rbi), area: "home" }
  ]);
}

export function recountScoresFromLog(scoreLog: ScoreLogEntry[]) {
  // Count each distinct cell once, including multiple turns of the lineup in one inning.
  let own = 0;
  let opponent = 0;
  getLatestScoreLogEntries(scoreLog).forEach(({ entry }) => {
    if (!entry.marks.some((mark) => mark.kind === "score")) return;
    if (entry.teamKey === "own") own += 1;
    else opponent += 1;
  });
  return { own, opponent };
}

// An out is provisional until 確定. Keep its runner for the scorecard, but
// stop a following advance at that gap instead of pushing the out runner home.
export function releaseRetiredBase(state: AppState, destination: RunnerDestination, outs: ScoreCellPendingOut[]): AppState {
  if (!outs.length) return state;
  for (let base = destination; base !== "home"; base = nextBaseMap[base]) {
    const runner = state.game.runners[base];
    if (!runner) break;
    if (!outs.some(out => out.source !== "batter" && out.runnerId === runner.id)) continue;
    return {
      ...state,
      game: { ...state.game, runners: { ...state.game.runners, [base]: null } },
      plate: { ...state.plate, displacedRunners: [...(state.plate.displacedRunners ?? []), runner] }
    };
  }
  return state;
}

function placeRunnerOnBase(state: AppState, base: BaseKey, runner: RunnerState, reason: AdvanceReason, appendAdvanceNote = true) {
  const occupyingRunner = state.game.runners[base];
  if (occupyingRunner) advanceExistingRunnerInPlace(state, base, reason);
  const placed = appendAdvanceNote ? withAdvanceNote(state, runner, reason, base) : runner;
  if (isCurrentBatterRunner(state, placed) && reason === "hit") {
    placed.scoreCard = { ...placed.scoreCard, hitType: runnerHitType(placed.scoreAdvances) };
  }
  state.game.runners[base] = placed;
}

function advanceExistingRunnerInPlace(state: AppState, source: BaseKey, reason: AdvanceReason) {
  const runner = state.game.runners[source];
  if (!runner) return;

  state.game.runners[source] = null;
  const destination = nextBaseMap[source];
  if (destination === "home") {
    scoreRunner(state, withAdvanceNote(state, runner, reason, "home"));
  } else {
    placeRunnerOnBase(state, destination, runner, reason);
  }
}

function advanceBatterToFirstInPlace(state: AppState, reason: AdvanceReason, hitLocation?: string) {
  placeRunnerOnBase(state, "first", getCurrentBatterRunner(state, reason, hitLocation), reason);
  syncRunnerFirst(state);
}

export function advanceRunner(state: AppState, source: RunnerSource, reason: AdvanceReason, hitLocation?: string): AppState {
  if (reason === "intentional-walk" && (source !== "batter" || isCurrentBatterPlateAppearanceComplete(state))) return state;
  if (reason === "balk" && (source === "batter" || !state.game.runners[source] ||
      state.game.runners[source].scoreAdvances.some(a => a.reason === "balk" && a.playGroup === getCurrentAdvancePlayGroup(state)))) return state;
  const next: AppState = structuredClone(state);
  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;

  if (reason === "dropped-third-strike") {
    // Two strikes may include fouls. Only append the deciding pitch if
    // the user hasn't already entered the strikeout.
    delete next.plate.calledStrikeout;
    if (!isStrikeout(next.plate.result)) {
      next.plate = addDelivery(next);
      // A direct drag to first with no explicit third strike implies a swing.
      next.plate.pitches.push(pitchSymbolMap.swinging);
    }
    else if (next.game.outs > 0) next.game.outs -= 1;
    next.plate.outNumber = 0;
    next.plate.result = advanceReasonLabels[reason];
    next.game.balls = 0;
    next.game.strikes = 0;
  }

  if (reason === "intentional-walk") {
    // The declaration ends the plate appearance without adding a delivery.
    next.plate.pitchOwners ??= next.plate.pitches.map(() => "");
    next.plate.intentionalWalkPitcher = pitcherNumber(next);
    next.plate.result = scoreAdvanceLabels[reason];
    next.game.hitType = "";
    next.game.balls = 0;
    next.game.strikes = 0;
  }

  if (source === "batter" && reason === "catcher-interference") {
    next.plate = addDelivery(next);
    next.plate.result = advanceReasonLabels[reason];
    next.game.balls = 0;
    next.game.strikes = 0;
  }

  if (reason === "balk") {
    // Award one base to every runner, including those separated by an empty bag.
    // Start with the lead runner so nobody is pushed forward twice.
    for (const base of ["third", "second", "first"] as const) advanceExistingRunnerInPlace(next, base, reason);
  } else if (source === "batter") {
    advanceBatterToFirstInPlace(next, reason, hitLocation);
  } else {
    advanceExistingRunnerInPlace(next, source, reason);
  }

  refreshOnBaseRunnersScoreLogInPlace(next);
  syncRunnerFirst(next);
  return next;
}

function removeCurrentBatterFromBases(state: AppState) {
  for (const base of ["first", "second", "third"] as BaseKey[]) {
    const runner = state.game.runners[base];
    if (runner && isCurrentBatterRunner(state, runner)) {
      state.game.runners[base] = null;
      return runner;
    }
  }

  return null;
}

function removeRunnerFromSource(state: AppState, source: RunnerSource, batterReachReason?: AdvanceReason, hitLocation?: string): RunnerState | null {
  if (source === "batter") return removeCurrentBatterFromBases(state) ?? getCurrentBatterRunner(state, batterReachReason, hitLocation);

  const runner = state.game.runners[source];
  state.game.runners[source] = null;
  return runner;
}

function runnerOnChoice(state: AppState, runner: RunnerState, resultLabel?: string): RunnerState {
  const result = resultLabel?.endsWith("FC") ? resultLabel : getFielderChoiceResult(resultLabel);
  if (!result || !canReachOnChoice(runner, resultLabel)) return runner;
  return {
    ...runner,
    scoreCard: {
      ...runner.scoreCard,
      result,
      ...(!state.plate.bunt && (isForceOutResult(resultLabel) || result.endsWith("FC")) &&
        /^[1-6]/.test(result) && { grounder: true }),
      hitType: "",
      hitLocation: undefined
    },
    // Keep extra bases taken on the throw without turning them into hits.
    scoreAdvances: runner.scoreAdvances.map(a => a.reason === "hit" ? { ...a, reason: "fielder-choice" } : a),
    scoreNotes: runner.scoreNotes.filter((note) => note !== advanceReasonLabels.hit)
  };
}

function markCurrentBatterReachedOnFieldersChoice(state: AppState, resultLabel?: string) {
  const base = getCurrentBatterBase(state);
  if (!base) return;
  const runner = state.game.runners[base]!;
  const choice = runnerOnChoice(state, runner, resultLabel);
  if (choice === runner) return;
  state.game.runners[base] = choice;
  state.game.hitType = "";
}

// 5.08(a): a third out before first or a force invalidates every run on
// this play. A tag after first is a timing play. Never erase earlier runs.
function cancelRunsOnThirdOut(state: AppState, invalidatesRuns: boolean) {
  if (!invalidatesRuns || state.game.outs !== 3 || !state.plate.scoringRunners?.length) return;
  const group = getCurrentAdvancePlayGroup(state);
  for (const runner of state.plate.scoringRunners) {
    const total = runner.teamKey === "own" ? "ownScore" : "opponentScore";
    state.game[total] = Math.max(0, state.game[total] - 1);
    if (isCurrentBatterRunner(state, runner)) {
      delete state.plate.batterScored;
      continue;
    }
    const history = runner.scoreAdvances.filter(a => a.playGroup !== group);
    const last = history[history.length - 1]?.destination;
    const base = last && last !== "home" ? last : "third";
    updateRunnerScoreLogEntryInPlace(state, { ...runner, scoreAdvances: history },
      { source: base, leftOnBase: true }, base);
  }
  delete state.plate.scoringRunners;
}

function recordFlyThrow(plate: AppState["plate"], resultLabel?: string) {
  if (!plate.flyOut || plate.runnerOutKeys?.length || !isFlyThrow(plate.result, resultLabel)) return false;
  plate.flyThrow = true;
  return true;
}

export function applyFieldOut(state: AppState, source: RunnerSource, resultLabel?: string, destination?: RunnerDestination, flyOut?: boolean, pickoff?: boolean, runnerId?: string): AppState {
  const next: AppState = structuredClone(state);
  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;

  if (source === "batter") {
    const runner = removeCurrentBatterFromBases(next);
    if (runner && !flyOut && destination && destination !== "first") {
      next.plate.retiredBatter = {runner, destination};
    }
    next.plate.result = resultLabel === "2-3" && isDroppedThirdStrikeResult(next.plate.result)
      ? "K 2-3"
      : normalizeBatterOutResult(resultLabel || next.plate.result || "アウト");
    next.plate.flyOut = flyOut;
    next.game.hitType = "";
    next.game.balls = 0;
    next.game.strikes = 0;
  } else {
    // A throw belongs to the runner at the time of the call. Never fall
    // back to retiring a different runner now standing on the same bag.
    const occupant = next.game.runners[source];
    const runner = !runnerId || occupant?.id === runnerId ? occupant
      : next.plate.displacedRunners?.find(r => r.id === runnerId);
    if (runnerId && !runner) return state;
    if (runner) {
      const flyThrow = !pickoff && recordFlyThrow(next.plate, resultLabel);
      (next.plate.runnerOutKeys ??= []).push(runnerCellKey(next, runner));
      updateRunnerScoreLogEntryInPlace(
        next,
        runner,
        { source, playGroup: getCurrentAdvancePlayGroup(next), destination: destination ?? nextBaseMap[source],
          resultLabel, pickoff, flyThrow, outNumber: Math.min(3, next.game.outs + 1) },
        source
      );
      if (runner === occupant) next.game.runners[source] = null;
    }
    if (!isExtraBaseTag(state, { source, destination, runnerId, resultLabel })) {
      markCurrentBatterReachedOnFieldersChoice(next, resultLabel);
    }
  }

  next.game.outs = Math.min(3, next.game.outs + 1);
  if (source === "batter") next.plate.outNumber = next.game.outs;
  cancelRunsOnThirdOut(next, source === "batter"
    ? !destination || destination === "first" || Boolean(flyOut)
    : Boolean(getCurrentBatterBase(next)) && isForceOutResult(resultLabel));
  refreshOnBaseRunnersScoreLogInPlace(next);
  syncRunnerFirst(next);
  return next;
}

/** Remove a provisional home run-of-the-bases from the previously logged runner's cell.
 * Preserve completed advances and the original plate appearance. */
export function buildHomeRunnerOutMarks(marks: ScoreCellMark[], resultLabel: string | undefined, outNumber: number, state?: AppState, flyThrow = false): ScoreCellMark[] {
  const misplay = marks.find(m => m.kind === "note" && m.area === "home" && (m.text === "P" || m.text === "WP"));
  const result = marks.filter((mark) =>
    mark.kind !== "score" && mark.kind !== "out" &&
    !(mark.area === "home" && (mark.kind === "advance" || mark.kind === "note" || mark.kind === "fielderOut"))
  );
  const outLabel = getPendingOutLabel(resultLabel);
  if (outLabel) result.push({
    kind: "fielderOut", text: outLabel, area: "home",
    ...(state && isCaughtStealingResult(outLabel) && { timing: nextTiming(state) }),
    ...(misplay?.timing && { timing: misplay.timing }),
    ...(flyThrow && { flyThrow: true }),
    ...(isBatterCaughtOutResult(outLabel) ? { flyOut: false } : {})
  });
  if (outNumber > 0) result.push({ kind: "out", text: outSymbols[outNumber] ?? "?", area: "center" });
  return result;
}

export function applyHomeRunnerOut(state: AppState, source: RunnerSource, resultLabel?: string, runnerId?: string): AppState {
  const next: AppState = structuredClone(state);
  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;

  const battingTeamKey = getBattingTeamKey(next);
  if (battingTeamKey === "own") {
    next.game.ownScore = Math.max(0, next.game.ownScore - 1);
  } else {
    next.game.opponentScore = Math.max(0, next.game.opponentScore - 1);
  }

  // A runner moved home before the verdict already wrote a run into their log.
  // Identify that exact runner and active play; never alter an old score just
  // because the batting order or jersey number is reused later in the game.
  if (source !== "batter" && runnerId) {
    if (!isExtraBaseTag(state, { source, destination: "home", runnerId, resultLabel })) {
      markCurrentBatterReachedOnFieldersChoice(next, resultLabel);
    }
    const group = getCurrentAdvancePlayGroup(next);
    const scored = getLatestScoreLogEntries(next.scoreLog).find(({ entry }) =>
      entry.runnerId === runnerId &&
      entry.teamKey === battingTeamKey && entry.inning === next.game.inning &&
      entry.marks.some((mark) => mark.kind === "score") &&
      entry.marks.some((mark) => mark.kind === "advance" && mark.area === "home" && mark.playGroup === group)
    );
    if (scored) {
      const flyThrow = recordFlyThrow(next.plate, resultLabel);
      (next.plate.runnerOutKeys ??= []).push(getScoreLogKey(scored.entry));
      next.scoreLog[scored.index] = {
        ...scored.entry,
        marks: buildHomeRunnerOutMarks(scored.entry.marks, resultLabel, Math.min(3, next.game.outs + 1), next, flyThrow)
      };
    }
  }

  if (source === "batter") {
    const runner = next.plate.scoringRunners?.find(r => isCurrentBatterRunner(next, r));
    if (runner) next.plate.retiredBatter = {runner, destination: "home"};
  }
  next.plate.scoringRunners = next.plate.scoringRunners?.filter((runner) =>
    source === "batter" ? !isCurrentBatterRunner(next, runner) : runner.id !== runnerId);
  if (source === "batter") {
    delete next.plate.batterScored;
    removeCurrentBatterFromBases(next);
    next.plate.result = normalizeBatterOutResult(resultLabel || next.plate.result || "\u30a2\u30a6\u30c8");
    next.game.hitType = "";
    next.game.balls = 0;
    next.game.strikes = 0;
  }

  next.game.outs = Math.min(3, next.game.outs + 1);
  if (source === "batter") next.plate.outNumber = next.game.outs;
  cancelRunsOnThirdOut(next, source !== "batter" && Boolean(getCurrentBatterBase(next)) && isForceOutResult(resultLabel));
  syncRunnerFirst(next);
  return next;
}

// Initial fielding decisions may change a provisional hit. Subsequent
// throw judgments amend only the new leg, never this initial decision.
function setBatterError(state: AppState, runner: RunnerState, destination: RunnerDestination,
    label: string, hitBases: number, location = runner.scoreCard.hitLocation) {
  state.plate.result = hitBases ? "" : label;
  state.game.balls = state.game.strikes = 0;
  state.game.hitType = "";
  runner.scoreAdvances = runnerDestinationOrder.slice(0, runnerProgressRank[destination]).map((base, i) =>
    i < hitBases ? {destination: base, reason: "hit"} :
      {destination: base, reason: "error", errorLabel: hitBases && base === destination ? label : ""});
  runner.scoreCard = {...runner.scoreCard, result: state.plate.result, hitType: runnerHitType(runner.scoreAdvances),
    hitLocation: hitBases ? location : undefined};
  runner.scoreNotes = [];
}

function resolveOutfieldError(state: AppState, runner: RunnerState, destination: RunnerDestination) {
  const error = state.plate.outfieldError!;
  // A stop at first is a reach on error. At second, either input order
  // means a single. An additional drag preserves the bases selected before E.
  const hitBases = Math.min(error.bases, runnerProgressRank[destination] - 1);
  // Older games stored just the fielder's number (optionally followed by +).
  setBatterError(state, runner, destination, (error.position ?? error.location[0]) + "E", hitBases, error.location);
}

function currentBatterAt(state: AppState, destination: RunnerDestination) {
  const runner = destination === "home"
    ? state.plate.scoringRunners?.find(r => isCurrentBatterRunner(state, r))
    : state.game.runners[destination];
  return runner && isCurrentBatterRunner(state, runner) ? runner : undefined;
}

export function applyInitialFieldError(state: AppState, fieldingPosition?: string | number, hitLocation?: string): AppState {
  const next = structuredClone(state);
  next.game.firstPitchEntered = next.game.gameStarted = true;
  const position = normalizeNumber(fieldingPosition);
  const destination = getCurrentBatterBase(next) ?? (next.plate.batterScored ? "home" : "first");
  if (!currentBatterAt(next, destination)) advanceBatterToFirstInPlace(next, "error");
  const runner = currentBatterAt(next, destination)!;
  if (/^[789]$/.test(position)) {
    const location = hitLocation || runner.scoreCard.hitLocation || position;
    next.plate.outfieldError = { position, location, bases: runnerProgressRank[destination] };
    resolveOutfieldError(next, runner, destination);
  } else {
    setBatterError(next, runner, destination, /^[1-6]$/.test(position) ? position + "E" : "E", 0);
  }
  refreshOnBaseRunnersScoreLogInPlace(next);
  syncRunnerFirst(next);
  return next;
}

function runnerAtThrow(state: AppState, destination: RunnerDestination, runnerId?: string) {
  if (!runnerId) return currentBatterAt(state, destination);
  return destination === "home" ? state.plate.scoringRunners?.find(r => r.id === runnerId) : state.game.runners[destination];
}

// Reverse only the amendment made by applyThrowError. An earlier call can
// still be edited after another runner advanced or a second throw was made.
export function undoThrowError(
  state: AppState, before: AppState, destination: RunnerDestination, runnerId?: string, lastBattedError = false
) {
  const original = runnerAtThrow(before, destination, runnerId);
  if (!original || (runnerId && original.id !== runnerId)) return state;
  const next = structuredClone(state);
  const runner = runnerAtThrow(next, destination, original.id);
  if (runner?.id !== original.id) return state;
  runner.scoreAdvances = original.scoreAdvances;
  runner.scoreCard = original.scoreCard;
  runner.scoreNotes = original.scoreNotes;
  if (isCurrentBatterRunner(before, original)) {
    next.plate.result = before.plate.result;
    if (before.plate.outfieldError) next.plate.outfieldError = before.plate.outfieldError;
    next.game.balls = before.game.balls;
    next.game.strikes = before.game.strikes;
    next.game.hitType = before.game.hitType;
  } else {
    const index = getRunnerScoreLogIndex(before, original);
    if (index >= 0) next.scoreLog[index] = before.scoreLog[index];
  }
  // moveRunnerToDestination attributes later drags on this hit to the
  // fielding error. Keep the movements when the last such call is cleared.
  if (lastBattedError && !next.plate.outfieldError && !isErrorResult(next.plate.result)) {
    const group = getCurrentAdvancePlayGroup(next);
    for (const other of [...Object.values(next.game.runners), ...(next.plate.scoringRunners ?? [])]) {
      if (!other || other.id === runner.id) continue;
      const batter = isCurrentBatterRunner(next, other);
      const inferred = other.scoreAdvances.filter(leg => leg.reason === "error" && !leg.errorLabel &&
        (batter ? !leg.laterPlay : leg.playGroup === group));
      if (!inferred.length) continue;
      for (const leg of inferred) {
        leg.reason = "hit";
        delete leg.errorLabel;
      }
      if (!other.scoreAdvances.some(leg => leg.reason === "error")) {
        other.scoreNotes = other.scoreNotes.filter(note => note !== advanceReasonLabels.error);
      }
      if (!other.scoreNotes.includes(advanceReasonLabels.hit)) other.scoreNotes.push(advanceReasonLabels.hit);
      if (batter) other.scoreCard.hitType = runnerHitType(other.scoreAdvances);
      else if (other.scoreAdvances[other.scoreAdvances.length - 1]?.destination === "home") updateScoringRunnerLog(next, other);
    }
    refreshOnBaseRunnersScoreLogInPlace(next);
  }
  return next;
}

export function applyThrowError(state: AppState, resultLabel: string, destination: RunnerDestination = "first", runnerId?: string) {
  const next = structuredClone(state);
  const runner = runnerAtThrow(next, destination, runnerId);
  if (runnerId && runner?.id !== runnerId) return state;
  // The user can drag a runner to the target before judging the throw.
  // Amend that runner's provisional arrival, never a previous play.
  if (runner && !isCurrentBatterRunner(next, runner)) {
    const leg = runner.scoreAdvances[runner.scoreAdvances.length - 1];
    if (!leg || leg.destination !== destination || leg.playGroup !== getCurrentAdvancePlayGroup(next)) return state;
    if (isPitchMisplay(leg.reason)) leg.passedBallError = leg.reason === "wild-pitch" ? "WP" : true;
    leg.reason = "error";
    leg.errorLabel = resultLabel;
    if (destination === "home") {
      updateRunnerScoreLogEntryInPlace(next, runner, null, null, [
        { kind: "score", text: "", area: "center" },
        { kind: "note", text: getScoringBatterNumberText(next.game.battingOrder, false), area: "home" }
      ]);
    } else updateRunnerScoreLogEntryInPlace(next, runner, null, destination);
    return next;
  }
  if (!runner) return state;
  next.game.firstPitchEntered = next.game.gameStarted = true;
  delete next.plate.outfieldError;
  if (destination === "first") {
    if (recoveredBall(next.plate.result, resultLabel)) runner.scoreCard.recoveredAfterError = true;
    setBatterError(next, runner, destination, resultLabel, 0);
  } else {
    const leg = runner.scoreAdvances[runner.scoreAdvances.length - 1];
    if (!leg || leg.destination !== destination || leg.laterPlay) return state;
    leg.reason = "error";
    leg.errorLabel = resultLabel;
    runner.scoreCard.hitType = runnerHitType(runner.scoreAdvances);
    next.game.hitType = "";
  }
  return next;
}

// A drag on a batted ball defaults to "hit". Once a misplay has been
// recorded, any further bases taken on that play are error advances.
// Include runners already home and exclude errors on earlier plays.
function hasCurrentFieldError(state: AppState) {
  const group = getCurrentAdvancePlayGroup(state);
  return [...Object.values(state.game.runners), ...(state.plate.scoringRunners ?? []),
    ...(state.plate.displacedRunners ?? [])].some(runner =>
    runner && runner.scoreAdvances.some(a => a.reason === "error" &&
      (a.playGroup === group || (!a.laterPlay && isCurrentBatterRunner(state, runner)))));
}

export function applyHomeRun(state: AppState, hitLocation?: string): AppState {
  const next: AppState = structuredClone(state);
  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;
  next.game.hitType = "home-run";
  next.plate.result = "本";
  next.game.balls = 0;
  next.game.strikes = 0;
  const currentBatterBase = getCurrentBatterBase(next);
  const location = normalizeNumber(hitLocation ?? (currentBatterBase ? next.game.runners[currentBatterBase]?.scoreCard.hitLocation : undefined));
  if (/^[789]\+?$/.test(location)) next.plate.homeRunLocation = location;

  const runnersToScore = (["third", "second", "first"] as BaseKey[])
    .map((base) => next.game.runners[base])
    .filter((runner): runner is RunnerState => Boolean(runner))
    .map((runner) =>
      isCurrentBatterRunner(next, runner)
        ? {
            ...runner,
            scoreCard: getCurrentBatterScoreCard(next, "hit", runner.scoreCard.hitLocation)
          }
        : runner
    );

  next.game.runners = {
    first: null,
    second: null,
    third: null
  };

  runnersToScore.forEach((runner) => {
    scoreRunner(next, withAdvanceNote(next, runner, "hit", "home"));
  });

  if (!currentBatterBase) {
    scoreRunner(next, getCurrentBatterRunner(next, "hit"));
  }
  syncRunnerFirst(next);
  return next;
}

export function moveRunnerToDestination(
  state: AppState,
  source: RunnerSource,
  destination: RunnerDestination,
  reason: AdvanceReason,
  hitLocation?: string,
  resultLabel?: string
): AppState {
  if (!canMoveRunnerForward(state, source, destination)) return state;
  if (reason === "balk") return source !== "batter" && destination === nextBaseMap[source] ? advanceRunner(state, source, reason) : state;
  if (reason === "intentional-walk") return destination === "first" ? advanceRunner(state, source, reason) : state;
  if (source === "batter" && (reason === "dropped-third-strike" || reason === "catcher-interference")) {
    const reached = advanceRunner(state, "batter", reason);
    return destination === "first" ? reached : moveRunnerToDestination(reached, "first", destination, reason);
  }

  const afterError = reason === "hit" && hasCurrentFieldError(state);
  if (afterError) reason = "error";
  const next: AppState = structuredClone(state);
  const runner = removeRunnerFromSource(next, source, source === "batter" ? reason : undefined, hitLocation);
  if (!runner) return state;

  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;
  const batter = isCurrentBatterRunner(next, runner);
  const placed = withAdvanceNote(next, runner, reason, destination);
  if (batter && next.plate.outfieldError && afterError) {
    resolveOutfieldError(next, placed, destination);
  } else if (batter && reason === "error" && !runner.scoreAdvances.length && !isDroppedThirdStrikeResult(next.plate.result)) {
    setBatterError(next, placed, destination, resultLabel || "E", 0);
  } else if (reason === "error") {
    if (batter) delete next.plate.outfieldError;
    const last = placed.scoreAdvances[placed.scoreAdvances.length - 1];
    const previous = runner.scoreAdvances[runner.scoreAdvances.length - 1];
    const samePlay = previous && previous.playGroup === last.playGroup;
    if (resultLabel) last.errorLabel = resultLabel;
    if (samePlay && previous.passedBallError) {
      // The first advance was on the pitch, the next on the throw.
      // Only the PB/WP links back to the pitch.
      last.errorLabel = previous.errorLabel;
      previous.reason = previous.passedBallError === "WP" ? "wild-pitch" : "passed-ball";
      delete previous.errorLabel;
      delete previous.passedBallError;
    } else if (!batter && resultLabel && !samePlay && !next.plate.result && !getCurrentBatterBase(next) && !next.plate.batterScored) {
      last.timing = nextTiming(next);
    }
  }
  if (destination === "home") scoreRunner(next, placed);
  else placeRunnerOnBase(next, destination, placed, reason, false);

  refreshOnBaseRunnersScoreLogInPlace(next);
  syncRunnerFirst(next);
  return next;
}

export function setDroppedStrikeError(state: AppState, error: boolean): AppState {
  return setDroppedStrikeCause(state, error ? "2-3E" : "PB");
}

export function setDroppedStrikeCause(state: AppState, cause: DroppedStrikeCause): AppState {
  const runner = state.game.runners.first;
  if (state.plate.result !== advanceReasonLabels["dropped-third-strike"] || !runner || !isCurrentBatterRunner(state, runner)) return state;
  const next = structuredClone(state);
  next.game.runners.first!.scoreCard.droppedStrikeCause = cause;
  return next;
}

export function canUseDroppedThirdStrike(state: AppState) {
  const strikeCount = state.plate.pitches.filter(pitch => pitch === pitchSymbolMap.looking || pitch === pitchSymbolMap.swinging).length;
  const hasTwoStrikes = state.game.strikes >= 2 || strikeCount >= 2 || isStrikeout(state.plate.result);
  const outsBeforePitch = state.game.outs - (isStrikeout(state.plate.result) ? 1 : 0);
  return hasTwoStrikes && (!state.game.runners.first || outsBeforePitch >= 2);
}

function runnerCellKey(state: AppState, runner: RunnerState) {
  if (runner.scoreLogKey) return runner.scoreLogKey;
  const index = getRunnerScoreLogIndex(state, runner);
  return index >= 0 ? getScoreLogKey(state.scoreLog[index]) : runner.id;
}

// Reconstruct the half-inning without errors and passed balls (9.16).
// Only score marks change. A runner already home can still be on a virtual
// base until a later hit or force brings them in, or the third chance ends it.
function projectEarnedRuns(state: AppState) {
  const { game, plate } = state;
  const previous = game.earnedRunState;
  const currentKey = getCurrentScoreLogKey(state);
  const live = new Map<string, { runner: RunnerState; actualBase: number }>();
  function add(runner: RunnerState, actualBase: number) {
    live.set(runnerCellKey(state, runner), { runner, actualBase });
  }
  for (const base of ["first", "second", "third"] as const) {
    const runner = game.runners[base];
    if (runner) add(runner, runnerProgressRank[base]);
  }
  for (const runner of plate.scoringRunners ?? []) add(runner, 4);

  const before = new Map(previous?.runners.map(r => [r.key, r]));
  const batter = live.get(currentKey)?.runner;
  const advances = batter ? getRunnerScoreAdvances(batter) : [];
  // A wild pitch remains in the reconstructed inning, even on strike three.
  const cause = batter?.scoreCard.droppedStrikeCause;
  const error = isErrorResult(plate.result) || advances[0]?.reason === "error" || (cause !== undefined && cause !== "WP");
  const hitBases = plate.result === "本" ? 4 : error ? 0 :
    advances.filter(a => a.reason === "hit").length;
  const walk = plate.result === "B" || plate.result === "IB" || plate.result === "HP" ||
    advances[0]?.reason === "walk" || advances[0]?.reason === "intentional-walk" || advances[0]?.reason === "dead-ball";

  // An out of a runner erased in the reconstruction is not a second out.
  const erasedOuts = [...before.values()].filter(r => !live.has(r.key) && (r.base === 0 || r.base === 4)).length;
  const newOuts = Math.max(0, game.outs - (previous?.actualOuts ?? 0) - erasedOuts);
  const outs = (previous?.outs ?? 0) + newOuts + (error ? 1 : 0);
  // Force outs already erased the runs. A surviving run came before the
  // final tag, but an earlier third chance in the reconstruction still counts.
  const outsAtScore = outs - Number(game.outs === 3 && newOuts > 0);
  const runners: EarnedRunState["runners"] = [];
  const decisions = new Map<string, string>();
  function record(key: string, base: number, actualBase: number) {
    if (actualBase === 4) {
      decisions.set(key, outsAtScore < 3 && base >= 4 ? "E" : "");
      if (base === 0 || base >= 4 || outs >= 3) return;
    }
    runners.push({ key, base: Math.min(4, base), actualBase });
  }

  // Walks force only the contiguous occupied bases starting at first.
  let forcedThrough = 0;
  while (walk && forcedThrough < 3 && previous?.runners.some(r => r.base === forcedThrough + 1)) forcedThrough++;
  function progress(base: number, earnedSteps: number) {
    if (!base) return 0;
    return base + (walk ? Number(base <= forcedThrough) + earnedSteps : Math.max(earnedSteps, hitBases));
  }
  for (const r of before.values()) {
    if (r.actualBase === 4) record(r.key, progress(r.base, 0), 4);
  }
  for (const [key, {runner, actualBase}] of live) {
    // A TR counts for force plays and outs, unlike a runner erased by an
    // error. Never leave a scored TR on a virtual base to become earned later.
    if (runner.scoreCard.tieBreakBase) {
      if (actualBase === 4) decisions.set(key, "");
      else record(key, actualBase, actualBase);
      continue;
    }
    const prior = before.get(key);
    const history = getRunnerScoreAdvances(runner);
    // Field input initially advances forced runners as a hit. A later
    // error decision on that play supersedes the provisional hit.
    // Count a wild pitch as earned progress, and exclude a passed ball.
    const steps = history.filter(a => runnerProgressRank[a.destination] > (prior?.actualBase ?? 0) &&
      !(error && a.reason === "hit" && a.playGroup === getCurrentAdvancePlayGroup(state)) &&
      a.reason !== "error" && a.reason !== "passed-ball" && a.reason !== "runner-interference" &&
      a.reason !== "catcher-interference").length;
    if (prior) {
      // 9.16(d), note 2: a bases-loaded award on interference is unearned.
      // Do not let a later hit convert this forced run into an earned run.
      if (actualBase === 4 && history[history.length - 1]?.reason === "catcher-interference") {
        decisions.set(key, "");
        continue;
      }
      // Reconstruct a walk's force independently of any extra bases on a wild pitch.
      const extra = walk ? history.filter(a => runnerProgressRank[a.destination] > prior.actualBase &&
        (a.reason === "wild-pitch" || a.reason === "steal")).length : 0;
      record(key, progress(prior.base, walk ? extra : steps), actualBase);
    } else {
      // Catcher's interference prevents an earned run but is not an out chance.
      const erased = isErrorResult(runner.scoreCard.result) || history[0]?.reason === "error" ||
        history[0]?.reason === "catcher-interference" || history[0]?.reason === "runner-interference" ||
        (key === currentKey && error);
      const reached = key === currentKey && hitBases === 4 ? 4 : history.length ? steps : actualBase;
      record(key, erased ? 0 : reached, actualBase);
    }
  }
  return { decisions, reconstruction: { outs, actualOuts: game.outs, runners } };
}

export function settleEarnedRuns(state: AppState) {
  const { decisions, reconstruction } = projectEarnedRuns(state);
  state.game.earnedRunState = reconstruction;
  if (!decisions.size) return;
  for (const { entry } of getLatestScoreLogEntries(state.scoreLog)) {
    const text = decisions.get(getScoreLogKey(entry));
    if (text === undefined) continue;
    const score = entry.marks.find(mark => mark.kind === "score");
    if (score) score.text = text;
  }
}

// 9.11: one confirmed play with two or three distinct, consecutive outs. Keep the
// link on the out marks themselves so replacing a cell drops its old link.
function recordMultipleOuts(state: AppState, hasError: boolean) {
  const keys = state.plate.runnerOutKeys ?? [];
  if (!keys.length || hasError || isErrorResult(state.plate.result)) return;
  const participants = state.plate.outNumber ? [...keys, getCurrentScoreLogKey(state)] : keys;
  const count = participants.length;
  if ((count !== 2 && count !== 3) || new Set(participants).size !== count || state.game.outs < count) return;
  const cells = getLatestScoreLogEntries(state.scoreLog).filter(({entry}) =>
    entry.teamKey === getBattingTeamKey(state) && entry.inning === state.game.inning &&
    participants.includes(getScoreLogKey(entry)));
  const outs = cells.map(({entry}) => entry.marks.find(m => m.kind === "out")).filter(m => m !== undefined);
  if (outs.length !== count) return;
  const numbers = outs.map(m => outSymbols.indexOf(m.text)).sort((a,b) => a-b);
  if (numbers.some((n, i) => n !== state.game.outs - count + i + 1)) return;
  const group = `${count === 3 ? "tp" : "dp"}:${getCurrentAdvancePlayGroup(state)}:${state.scoreLog.length}`;
  for (const out of outs) out.playGroup = group;
}

export function multipleOutLabel(group?: ScorePlayGroup) {
  if (typeof group !== "string") return;
  if (group.startsWith("tp:")) return "TP";
  if (group.startsWith("dp:")) return "DP";
}

export type DoublePlayPart = "top" | "middle" | "through" | "bottom" | "end" | "split";
export function getDoublePlayParts(scoreLog: ScoreLogEntry[]) {
  const parts = new Map<string, DoublePlayPart>();
  const groups = new Map<string, ScoreLogEntry[]>();
  for (const {entry} of getLatestScoreLogEntries(scoreLog)) {
    const group = entry.marks.find(m => m.kind === "out")?.playGroup;
    if (typeof group !== "string" || !multipleOutLabel(group)) continue;
    const cells = groups.get(group) ?? [];
    cells.push(entry);
    groups.set(group, cells);
  }
  for (const [group, cells] of groups) {
    if (cells.length !== (multipleOutLabel(group) === "TP" ? 3 : 2)) continue;
    cells.sort((x, y) => (x.inningPlateIndex ?? 0) - (y.inningPlateIndex ?? 0));
    const a = cells[0], b = cells[cells.length - 1];
    if (cells.some(c => c.teamKey !== a.teamKey || c.inning !== a.inning)) continue;
    // A wrap through the lineup or into a new column separates all participants.
    if (cells.some((c,i) => i && cells[i-1].battingOrder >= c.battingOrder) ||
        getScorebookColumn(a.inningPlateIndex) !== getScorebookColumn(b.inningPlateIndex)) {
      for (const c of cells) parts.set(getScoreLogKey(c), "split");
      continue;
    }
    parts.set(getScoreLogKey(a), "top");
    parts.set(getScoreLogKey(b), b.battingOrder === a.battingOrder + 1 ? "bottom" : "end");
    for (let order = a.battingOrder + 1; order < b.battingOrder; order++) {
      parts.set(getScoreLogKey({...a, battingOrder: order}), order === a.battingOrder + 1 ? "middle" : "through");
    }
  }
  return parts;
}

function recordPlateStep(state: AppState) {
  const { plate, game } = state;
  // Do not attach a partial history to an in-progress plate from an older save.
  if ((plate.steps?.length ?? 0) !== (plate.confirmedPlayCount ?? 0)) return;
  const step: PlateStep = currentTiming(state) ?? { pitch: plate.pitches.length };
  const group = getCurrentAdvancePlayGroup(state);
  if (plate.runnerOutKeys?.length) step.outs = [...plate.runnerOutKeys];
  for (const runner of [...Object.values(game.runners), ...(plate.scoringRunners ?? [])]) {
    if (!runner) continue;
    const path = runner.scoreAdvances.filter(a => a.playGroup === group)
      .map(({ destination, reason, stealLabel, errorLabel, timing }) => ({
        destination, reason, ...(stealLabel && { stealLabel }), ...(errorLabel !== undefined && { errorLabel }), ...(timing && { timing })
      }));
    if (path.length) (step.moves ??= []).push({ key: runnerCellKey(state, runner), path });
  }
  (plate.steps ??= []).push(step);
}

function noPlayYet({ game, plate }: AppState) {
  return !game.firstPitchEntered && !game.outs && !game.strikes && !game.balls && !game.hitType &&
    !plate.confirmedPlayCount && !plate.pitches.length && !plate.pitchOwners?.length && !plate.result;
}

function isTieBreakOpening(state: AppState) {
  const { game } = state;
  return game.gameStarted && !game.gameEnded && !game.tieBreakInning && game.half === "表" &&
    !game.inningPlateIndex && noPlayYet(state) && !state.plate.steps?.length && !Object.values(game.runners).some(Boolean) &&
    !state.scoreLog.some(entry => entry.inning === game.inning && entry.teamKey === getBattingTeamKey(state));
}

export function canStartTieBreak(state: AppState) {
  return state.game.ownScore === state.game.opponentScore && isTieBreakOpening(state);
}

// Reserve the two slots immediately before the leadoff batter. This keeps the
// score keys unique even when either placed runner bats again in this half.
function placeTieBreakRunners(state: AppState) {
  const { game } = state;
  const teamKey = getBattingTeamKey(state);
  const lineup = teamKey === "own" ? state.ownOrder : state.opponentOrder;
  const tieBreakPitcher = pitcherNumber(state);
  const runners: EarnedRunState["runners"] = [];
  for (const tieBreakBase of ["second", "first"] as const) {
    const rank = runnerProgressRank[tieBreakBase];
    const battingOrder = (game.battingOrder - 1 - rank + 9) % 9 + 1;
    const player = lineup[battingOrder - 1];
    const slot = { teamKey, inning: game.inning, battingOrder, inningPlateIndex: runners.length };
    const key = getScoreLogKey(slot);
    const runner: RunnerState = {
      id: "TR-" + key, scoreLogKey: key, teamKey, battingOrder,
      name: player.name, jerseyNumber: player.jerseyNumber,
      scoreCard: { tieBreakBase, pitches: [], result: "TR", outNumber: 0, hitType: "" },
      scoreAdvances: [], scoreNotes: []
    };
    game.runners[tieBreakBase] = runner;
    runners.push({ key, base: rank, actualBase: rank });
    state.scoreLog.push({
      ...slot, ...batterRecord(player), runnerId: runner.id, tieBreakBase, tieBreakPitcher,
      pitchOwners: [], marks: buildRunnerScoreCellMarks(runner), hitType: "", showInningEndSlash: false
    });
  }
  game.earnedRunState = { actualOuts: 0, outs: 0, runners };
  game.inningPlateIndex = runners.length;
  syncRunnerFirst(state);
}

export function startTieBreak(state: AppState, mode: "start" | "replay" = "start"): AppState {
  // A correction must preserve a declaration already recorded in the game.
  if (!(mode === "replay" ? isTieBreakOpening(state) : canStartTieBreak(state))) return state;
  const next = structuredClone(state);
  next.game.tieBreakInning = next.game.inning;
  placeTieBreakRunners(next);
  return next;
}

// A third out prepares the next half immediately. If Game Set comes before
// it actually begins, don't print two runners or a zero in an unplayed half.
export function removeUnusedTieBreak(state: AppState): AppState {
  const { game, scoreLog } = state;
  if (!game.tieBreakInning || game.inningPlateIndex !== 2 || !noPlayYet(state) ||
      !game.runners.first?.scoreCard.tieBreakBase || !game.runners.second?.scoreCard.tieBreakBase ||
      scoreLog[scoreLog.length - 1]?.tieBreakBase !== "first" ||
      scoreLog[scoreLog.length - 2]?.tieBreakBase !== "second") return state;
  const next = structuredClone(state);
  next.scoreLog.splice(-2);
  next.game.inningPlateIndex = 0;
  next.game.runners = { first: null, second: null, third: null };
  next.game.runnerFirst = false;
  delete next.game.earnedRunState;
  if (game.half === "表" && game.inning === game.tieBreakInning) delete next.game.tieBreakInning;
  return next;
}

export function confirmPlateAppearance(state: AppState, hasFieldError = false): AppState {
  const next: AppState = structuredClone(classifyBuntOrChoice(state, [], hasFieldError));
  const battingTeamKey = getBattingTeamKey(next);
  const plateCompleted = isCurrentBatterPlateAppearanceComplete(next);
  const inningEnded = next.game.outs >= 3;

  // A runner out is written back to an earlier cell, possibly after a pitching change.
  const outKeys = new Set(next.plate.runnerOutKeys);
  if (plateCompleted) outKeys.add(getCurrentScoreLogKey(next));
  if (outKeys.size) {
    for (const { entry } of getLatestScoreLogEntries(next.scoreLog)) {
      if (!outKeys.has(getScoreLogKey(entry))) continue;
      const out = entry.marks.find(m => m.kind === "out");
      if (out) {
        out.outPitcher = pitcherNumber(next);
        if (next.plate.runnerOutKeys?.includes(getScoreLogKey(entry))) out.outAtKey = getCurrentScoreLogKey(next);
      }
    }
  }
  recordMultipleOuts(next, hasFieldError);
  if (!plateCompleted && !inningEnded) recordPlateStep(next);
  delete next.plate.runnerOutKeys;
  delete next.plate.displacedRunners;
  settleEarnedRuns(next);
  delete next.plate.scoringRunners;
  if (plateCompleted) {
    const currentTeamBattingOrder = getTeamBattingOrder(next, battingTeamKey);
    const nextBattingOrder = currentTeamBattingOrder >= 9 ? 1 : currentTeamBattingOrder + 1;
    setTeamBattingOrder(next, battingTeamKey, nextBattingOrder);
  }

  if (plateCompleted) next.game.inningPlateIndex = (next.game.inningPlateIndex ?? 0) + 1;

  if (inningEnded) {
    delete next.game.earnedRunState;
    next.game.inningPlateIndex = 0;
    next.game.outs = 0;
    next.game.runners = { first: null, second: null, third: null };
    next.game.half = next.game.half === "表" ? "裏" : "表";
    if (next.game.half === "表") next.game.inning += 1;
  }

  if (plateCompleted || inningEnded) {
    next.game.balls = 0;
    next.game.strikes = 0;
    next.game.hitType = "";
    next.game.firstPitchEntered = false;
    next.plate = {
      pitches: [],
      result: "",
      outNumber: 0
    };
  } else {
    // The next input is a separate play, even if the same batter stays at the plate.
    next.plate.confirmedPlayCount = (next.plate.confirmedPlayCount ?? 0) + 1;
  }

  syncActiveBattingOrder(next);
  const ownBatter = getCurrentOwnBatter(next);
  const opponentBatter = getCurrentOpponentBatter(next);
  next.game.currentBatterJerseyNumber = ownBatter?.jerseyNumber ?? "";
  next.game.currentOpponentBatterJerseyNumber = opponentBatter?.jerseyNumber ?? next.game.currentOpponentBatterJerseyNumber;
  if (inningEnded && next.game.tieBreakInning) placeTieBreakRunners(next);
  syncRunnerFirst(next);
  return next;
}

export function getDuplicateValues<T>(rows: T[], field: keyof T) {
  const counts = new Map<string, number>();

  for (const row of rows) {
    const value = normalizeNumber(row[field]);
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return new Set([...counts].filter(([, count]) => count > 1).map(([value]) => value));
}

export function applyPitch(state: AppState, type: PitchType): AppState {
  if (state.plate.result) return state;

  const next: AppState = structuredClone(state);
  next.plate = addDelivery(next);
  next.game.firstPitchEntered = true;
  next.game.gameStarted = true;

  const addSymbol = (pitchType: PitchType) => {
    const symbol = pitchSymbolMap[pitchType];
    if (symbol) next.plate.pitches.push(symbol);
  };

  const finish = (result: string, outNumber = 0) => {
    next.plate.result = result;
    next.plate.outNumber = outNumber;
    next.game.hitType = "";
    next.game.balls = 0;
    next.game.strikes = 0;
  };

  if (type === "strike" || type === "swinging" || type === "looking") {
    addSymbol(type);
    if (next.game.strikes >= 2) {
      next.game.outs = Math.min(3, next.game.outs + 1);
      if (type === "looking") next.plate.calledStrikeout = true;
      finish(type === "swinging" ? "SK" : "K", next.game.outs);
    } else {
      next.game.strikes += 1;
    }
  }

  if (type === "foul") {
    addSymbol("foul");
    if (next.game.strikes < 2) next.game.strikes += 1;
  }

  if (type === "ball") {
    addSymbol("ball");
    next.game.balls = Math.min(4, next.game.balls + 1);
    if (next.game.balls >= 4) {
      advanceBatterToFirstInPlace(next, "walk");
      finish("B");
    }
  }

  if (type === "dead") {
    advanceBatterToFirstInPlace(next, "dead-ball");
    finish("HP");
  }

  syncRunnerFirst(next);
  return next;
}

// A pitch can end with a batted ball or HP, neither of which has its own pitch mark.
export function boxLabel(box: Player["batterBox"]) {
  return box === "left" ? "左" : box === "right" ? "右" : "？";
}

export function nextBox(box: Player["batterBox"]): Player["batterBox"] {
  return box === "unknown" ? "right" : box === "right" ? "left" : "unknown";
}

// Only the score sheet uses aliases. Never save a placeholder in the roster.
export function sheetNames(state: AppState, team: TeamKey) {
  const order = team === "own" ? state.ownOrder : state.opponentOrder;
  const aliases = new Map<string, string>();
  function alias(key: string) {
    if (!aliases.has(key)) aliases.set(key, "不明選手" + (aliases.size + 1));
    return aliases.get(key)!;
  }
  function player(p: BatterRecord, slot: number) {
    const id = p.playerRowId || p.unregisteredId;
    return p.playerName.trim() || alias(id ? "@" + id : p.jerseyNumber || "slot:" + slot);
  }
  // Register in batting order before either table renders, including players
  // who left before their first plate appearance.
  for (let slot = 1; slot <= 9; slot++) {
    const { players } = getBatterHistory(state.scoreLog, team, slot, state.lineupChanges, state);
    if (!players.length && order[slot-1]) players.push({...batterRecord(order[slot-1]), positions:[]});
    for (const p of players) player(p, slot);
  }
  function pitcher(key: string) {
    const linked = key.startsWith("@") ? order.find(p => p.rowId === key.slice(1))
      : key ? order.find(p => p.jerseyNumber === key) : undefined;
    if (linked) return formatPlayerLabel({ ...linked, name: player(batterRecord(linked), 0) });
    if (/^\d+$/.test(key)) return formatJerseyNumber(key);
    return alias(key);
  }
  return { player, pitcher };
}

// Saved pitchOwners remain jersey numbers for edits and file compatibility.
// Resolve blank owners against each change at its exact pitch boundary.
// The pending ID follows an unlinked fielder even when they swap back.
function pitcherTimeline(state: AppState, batting: TeamKey) {
  const order = batting === "own" ? state.opponentOrder : state.ownOrder;
  const events = (state.lineupChanges ?? []).filter(c => c.team !== batting);
  const first = events.find(c => c.before.positionNumber === "1");
  const changes = events.filter(c => c.after.positionNumber === "1");
  function identity(p: BatterRecord, pending?: string) {
    const id = p.playerRowId || p.unregisteredId;
    return id ? "@" + id : pending ? "~" + pending : "";
  }
  const current = order.find(p => p.positionNumber === "1");
  const opening = first ? identity(first.before, first.pendingId)
    : !changes.length && current ? "@" + current.rowId : "";
  return (at: number, pitch: number) => {
    for (let i = changes.length-1; i >= 0; --i) {
      const c = changes[i];
      if (c.at < at || (c.at === at && (c.defense?.pitch ?? 0) <= pitch))
        return identity(c.after, c.pendingId);
    }
    return opening;
  };
}

export function activePitcherKey(state: AppState) {
  return pitcherNumber(state) || pitcherTimeline(state, getBattingTeamKey(state))(
    state.scoreLog.length, state.plate.pitchOwners?.length ?? state.plate.pitches.length);
}

export function pitcherNumber(state: AppState) {
  const defendingOwn = !isOwnBattingNow(state);
  const number = defendingOwn ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber;
  const order = defendingOwn ? state.ownOrder : state.opponentOrder;
  const jersey = normalizeNumber(number || order.find(p => p.positionNumber === "1")?.jerseyNumber);
  return /^\d+$/.test(jersey) ? jersey : "";
}

export function addDelivery(state: AppState) {
  const previous = state.plate.pitchOwners ?? state.plate.pitches.map(() => "");
  return { ...state.plate, pitchOwners: [...previous, pitcherNumber(state)] };
}

function legacyDeliveries(entry: ScoreLogEntry) {
  const pitches = entry.marks.filter(m => m.kind === "pitch");
  const contact = entry.marks.some(m => m.kind === "hitLocation" || ((m.area === "first" || m.area === "result") &&
    (m.kind === "result" || m.kind === "fielderOut") && !/^(B|IB|K|SK|振逃|K 2-3)$/.test(m.text)));
  const foulCatch = entry.marks.some(m => m.flyOut && m.text.startsWith("F")) && pitches[pitches.length - 1]?.text === "△";
  return Array<string>(pitches.length + Number((contact || !!entry.hitType) && !foulCatch)).fill("");
}

export function formatInnings(outs: number) {
  const whole = Math.floor(outs / 3);
  return outs % 3 ? whole + " " + (outs % 3) + "/3" : String(whole);
}

// Rule 9.16(h). Pitch counts stay with the thrower even when a walk
// and the resulting runner belong to a pitcher who left mid-appearance.
function platePitcher(entry: ScoreLogEntry, walk: boolean) {
  const owners = entry.pitchOwners ?? [];
  if (!walk) return owners[owners.length - 1] ?? "";
  const pitches = entry.marks.filter(m => m.kind === "pitch");
  let balls = 0, strikes = 0, owner = owners[0] ?? "";
  const inheritedWalk = () => balls === 3 || (balls === 2 && strikes < 2);
  owners.forEach((number, i) => {
    if (i && number !== owners[i - 1] && !inheritedWalk()) owner = number;
    if (pitches[i]?.text === "●") balls++;
    else strikes = Math.min(2, strikes + 1);
  });
  if (entry.intentionalWalkPitcher !== undefined &&
      entry.intentionalWalkPitcher !== owners[owners.length - 1] && !inheritedWalk()) return entry.intentionalWalkPitcher;
  return owner;
}

function emptyPitching() {
  return { total: 0, innings: {} as Record<number, number>, outs: 0, batters: 0,
    hits: 0, homeRuns: 0, strikeouts: 0, walks: 0, hbp: 0, runs: 0, earned: 0 };
}

export function pitchingTotals(state: AppState, batting: TeamKey, correction = false) {
  const rows = new Map<string, ReturnType<typeof emptyPitching>>();
  const sum = emptyPitching();
  let estimated = false;
  function row(number: string) {
    if (!rows.has(number)) rows.set(number, emptyPitching());
    return rows.get(number)!;
  }
  const byInning = new Map<number, Set<string>>();
  const add = (inning: number, numbers: string[]) => {
    for (const number of numbers) {
      if (!byInning.has(inning)) byInning.set(inning, new Set());
      byInning.get(inning)!.add(number);
      const stats = row(number);
      stats.total++;
      stats.innings[inning] = (stats.innings[inning] ?? 0) + 1;
      sum.innings[inning] = (sum.innings[inning] ?? 0) + 1;
    }
  };
  const oldOuts: number[] = [];
  const owner = pitcherTimeline(state, batting);
  const latest = getLatestScoreLogEntries(state.scoreLog);
  const outs = new Map<string,string>();
  function recordOuts(plate: Pick<ScoreLogEntry,"steps"|"pitchOwners">, index: number, key: string) {
    outs.set(key, owner(index, Math.max(0, (plate.pitchOwners?.length ?? 0)-1)));
    for (const step of plate.steps ?? []) {
      for (const id of step.outs ?? [])
        outs.set(id, owner(index, step.between ? step.pitch : Math.max(0,step.pitch-1)));
    }
  }
  for (const { entry, index } of latest)
    if (entry.teamKey === batting) recordOuts(entry, index, getScoreLogKey(entry));
  if (getBattingTeamKey(state) === batting)
    recordOuts(state.plate, state.scoreLog.length, getCurrentScoreLogKey(state));
  for (const { entry, index } of latest) {
    if (entry.teamKey !== batting) continue;
    if (correction && (entry.inning > state.game.inning ||
      (entry.inning === state.game.inning && (entry.inningPlateIndex ?? 0) >= (state.game.inningPlateIndex ?? 0)))) continue;
    const pitchOwners = entry.pitchOwners?.map((n,i) => n || owner(index,i));
    if (!entry.tieBreakBase) {
      if (!entry.pitchOwners) estimated = true;
      add(entry.inning, pitchOwners ?? legacyDeliveries(entry));
    }
    const out = entry.marks.find(m => m.kind === "out");
    if (out?.outPitcher !== undefined) row(out.outPitcher || outs.get(out.outAtKey || getScoreLogKey(entry)) || "").outs++;
    else if (out) oldOuts.push(entry.inning);
    if (entry.tieBreakBase) {
      if (entry.marks.some(m => m.kind === "score")) row(entry.tieBreakPitcher || owner(index + (entry.tieBreakBase === "second" ? 2 : 1),0)).runs++;
      continue;
    }
    const battingStats = battingTotals([entry]);
    if (!battingStats.appearances) continue;
    const stats = row(platePitcher({ ...entry, pitchOwners,
      intentionalWalkPitcher: entry.intentionalWalkPitcher === "" ? owner(index,pitchOwners?.length ?? 0) : entry.intentionalWalkPitcher
    }, !!battingStats.walks));
    stats.batters++;
    stats.hits += battingStats.hits;
    stats.homeRuns += Number(entry.hitType === "home-run");
    stats.walks += battingStats.walks;
    stats.hbp += battingStats.hbp;
    stats.strikeouts += battingStats.strikeouts;
    // Runs are marked on the original runner's cell, including inherited runners.
    stats.runs += battingStats.runs;
    stats.earned += Number(entry.marks.some(m => m.kind === "score" && m.text === "E"));
  }
  if (getBattingTeamKey(state) === batting) {
    add(state.game.inning, state.plate.pitchOwners?.map((n,i) => n || owner(state.scoreLog.length,i)) ?? state.plate.pitches.map(() => ""));
  }
  for (const inning of oldOuts) {
    const owners = byInning.get(inning);
    row(owners?.size === 1 ? [...owners][0] : "").outs++;
  }
  for (const stats of rows.values()) {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) {
      if (key !== "innings") sum[key] += stats[key];
    }
  }
  return { rows, estimated, sum, legacyOuts: oldOuts.length > 0 };
}

// A run and its cause are recorded on different players' cells. Prefer the
// exact play key and never match another inning or a different team's hitter.
function scoringPlateKey(runner: ScoreLogEntry, battingOrder: number) {
  const group = runner.marks.find(m => m.kind === "advance" && m.area === "home" && m.arrow)?.playGroup;
  if (typeof group === "string" && group.startsWith("play:")) return group.split(":")[1];
  // Older entries have only the batting order. Advance to the next occurrence.
  return getScoreLogKey({ ...runner, battingOrder,
    inningPlateIndex: (runner.inningPlateIndex ?? 0) + (battingOrder - runner.battingOrder + 9) % 9 });
}

// The circled RBI belongs to the hitter, but is written on the scoring
// runner's cell. Use the play key to distinguish two turns in the same inning.
export function runsBattedIn(records: ScoreLogEntry[]) {
  const credits = new Map<string, number>();
  for (const runner of records) {
    if (!runner.marks.some(m => m.kind === "score")) continue;
    const circled = runner.marks.find(m => m.kind === "note" && m.area === "home" && /^[①-⑨]$/.test(m.text));
    if (!circled) continue;
    const battingOrder = circled.text.charCodeAt(0) - 0x245f;
    const key = scoringPlateKey(runner, battingOrder);
    credits.set(key, (credits.get(key) ?? 0) + 1);
  }
  return credits;
}

export function battingTotals(entries: ScoreLogEntry[], credits = runsBattedIn(entries)) {
  const totals = { appearances: 0, atBats: 0, sacrificeFlies: 0, sacrificeBunts: 0, runs: 0, rbi: 0, steals: 0, hits: 0, walks: 0, hbp: 0, strikeouts: 0 };
  for (const entry of entries) {
    const has = (label: string) => entry.marks.some(m =>
      (m.kind === "result" || m.kind === "fielderOut") && m.text === label);
    // A caught stealing may close the inning during an unfinished plate appearance.
    if (!entry.tieBreakBase && !entry.marks.some(m => m.kind === "result" || m.kind === "hitLocation" || m.kind === "fielderOut" ||
      m.kind === "score" || (m.kind === "advance" && m.area === "first"))) continue;
    totals.steals += entry.marks.filter(m => m.kind === "note" && /^(S|DS|TS)$/.test(m.text)).length;
    if (entry.marks.some(m => m.kind === "score")) totals.runs++;
    if (entry.tieBreakBase) continue;
    totals.appearances++;
    totals.rbi += credits.get(getScoreLogKey(entry)) ?? 0;
    if (entry.marks.some(m => m.kind === "hitLocation" || (m.kind === "advance" && m.area === "first" && m.nonHit === false)) || entry.hitType === "home-run") totals.hits++;
    if (has("B") || has("IB")) totals.walks++;
    else if (has("HP")) totals.hbp++;
    else if (entry.marks.some(m => m.sacrificeFly)) totals.sacrificeFlies++;
    else if (entry.marks.some(m => m.sacrificeBunt)) totals.sacrificeBunts++;
    else if (!has("IF") && !has("CI")) totals.atBats++;
    if (has("K") || has("SK") || has("振逃") || has("K 2-3")) totals.strikeouts++;
  }
  return totals;
}

export function sameBatter(a: BatterRecord, b: BatterRecord) {
  return batterKey(a) === batterKey(b);
}

// Rule 9.15(b): the batter who left with two strikes gets a subsequent
// strikeout, but not any other result or the substitute's baserunning.
export function chargeStrikeoutToPreviousBatter(entry: ScoreLogEntry) {
  const after = entry.pinchHitAfterPitch;
  if (!entry.pinchHitFor || !after || after < 2) return false;
  const before = entry.marks.filter(m => m.kind === "pitch").slice(0, after);
  const strikes = before.filter(m => m.text === pitchSymbolMap.looking ||
    m.text === pitchSymbolMap.swinging || m.text === pitchSymbolMap.foul);
  return strikes.length >= 2 && entry.marks.some(m =>
    (m.kind === "result" || m.kind === "fielderOut") && (isStrikeout(m.text) || m.text === "振逃" || m.text === "K 2-3"));
}

/** Transfer only the running stats earned after each handover. Successive
 * substitutions in one cell pass later credits on to the next runner. */
export function playerBattingTotals(entries: ScoreLogEntry[], player: BatterRecord,
  changes: AppState["lineupChanges"] = [], credits = runsBattedIn(entries)) {
  const own = entries.filter(entry => sameBatter(entry, player));
  const stats = battingTotals(own, credits);
  let played = own.length > 0;
  for (const entry of entries) {
    if (!entry.pinchHitFor || !chargeStrikeoutToPreviousBatter(entry)) continue;
    const delta = Number(sameBatter(entry.pinchHitFor, player)) - Number(sameBatter(entry, player));
    if (!delta) continue;
    played = true;
    stats.appearances += delta;
    stats.atBats += delta;
    stats.strikeouts += delta;
  }
  for (const change of changes) {
    if (!change.pinchRun) continue;
    const { base, scoreLogKey } = change.pinchRun;
    const cell = entries.find(entry => getScoreLogKey(entry) === scoreLogKey);
    if (!cell) continue;
    const incoming = sameBatter(change.after, player);
    const delta = Number(incoming) - Number(sameBatter(change.before, player));
    if (!delta) continue;
    played = true;
    if (cell.marks.some(mark => mark.kind === "score")) stats.runs += delta;
    stats.steals += delta * cell.marks.filter(mark => mark.kind === "note" &&
      /^(S|DS|TS)$/.test(mark.text) &&
      runnerProgressRank[mark.area as RunnerDestination] > runnerProgressRank[base]).length;
  }
  return played ? stats : undefined;
}

// Interpret only recorded marks. A runner's cell can include several later plays.
export function explainAtBat(entry: ScoreLogEntry, rbi = 0, records: ScoreLogEntry[] = []) {
  const { marks } = entry;
  const positions = ["", "ピッチャー", "キャッチャー", "ファースト", "セカンド", "サード", "ショート", "レフト", "センター", "ライト"];
  const bases = { first: "一塁", second: "二塁", third: "三塁", home: "本塁" };
  const reasons: Record<string,string> = {
    S: "盗塁", DS: "重盗", TS: "三重盗", FC: "ほかのランナーへの守備プレー", P: "捕逸", WP: "暴投", BK: "ボーク", OB: "走塁妨害",
    IF: "捕手の打撃妨害", B: "四球", IB: "申告敬遠", HP: "死球"
  };
  const out = marks.find(m => m.kind === "out");
  const score = marks.find(m => m.kind === "score");
  const hit = getScoreHitType(marks, entry.hitType);
  const location = marks.find(m => m.kind === "hitLocation");
  const fielders = (s: string) => (s.match(/[1-9]/g) ?? []).map(n => positions[Number(n)]);
  function fielding(s: string) {
    const players = fielders(s);
    if (!players.length) return "";
    if (players.length === 1) return players[0] + "が";
    const relay = players.length > 2 ? players.slice(1, -1).join("、") + "を経由して" : "";
    return players[0] + "が" + relay + players[players.length - 1] + "に送球し、";
  }
  function error(s: string, recovered = s === code && result?.recoveredAfterError === true) {
    const players = fielders(s);
    if (players.length === 1) return players[0] + "のエラー";
    if (players.length >= 2) {
      const receiver = players[players.length - 1];
      const thrower = players[players.length - 2];
      const prefix = recovered && players.length > 2 ? players.shift() + "が後逸し、打球を拾った" : "";
      const relay = prefix + (players.length > 2 ? players.slice(0, -2).join("、") + "の送球を中継した" : "");
      return relay + (s.includes("E-") ? thrower + "から" + receiver + "への悪送球" :
        thrower + "が送球し、" + receiver + "の捕球エラー");
    }
    return "相手のエラー";
  }
  function hitDescription(type: HitType, where?: ScoreCellMark) {
    if (where?.bunt) return "バントヒット";
    const direction = where && fielders(where.text)[0];
    const label = { "": "ヒット", single: "ヒット", "two-base": "二塁打", "three-base": "三塁打", "home-run": "ホームラン" }[type];
    if (where && hitLocationNames[where.text]) return hitLocationNames[where.text] + label;
    return (direction ? direction + (where?.over ? "の頭上を越える" : "に") : "") + label;
  }
  const first = marks.some(m => m.kind === "advance" && m.area === "first");
  const result = entry.tieBreakBase ? undefined : marks.find(m =>
    m.kind === "result" || (m.kind === "fielderOut" && m.area === "first" && !first));
  const code = result?.text ?? "";
  let play = "";
  if (entry.tieBreakBase) play = "タイブレークの" + bases[entry.tieBreakBase] + "ランナーとしてスタートしました。";
  else if (code === "K 2-3") play = "振り逃げを試みましたが、キャッチャーが一塁に送球し、アウトになりました。";
  else if (code === "振逃" && !first) play = "振り逃げを試みましたが、アウトになりました。";
  else if (code === "振逃" && result?.droppedStrikeCause) {
    const cause = result.droppedStrikeCause;
    play = cause === "PB" || cause === "WP"
      ? (cause === "PB" ? "捕逸" : "暴投") + "による振り逃げで一塁に出ました。"
      : "振り逃げを試み、" + error(cause) + "で一塁に出ました。";
  }
  else if (code === "SK") play = "空振り三振です。";
  else if (code === "K" && entry.calledStrikeout) play = "見逃し三振です。";
  else if (code === "振逃" || code === "K") play = first ? "振り逃げで一塁に出ました。" : "三振しました。";
  else if (reasons[code]) play = reasons[code] + "で一塁に出ました。";
  else if (result?.sacrificeBunt && code.endsWith("FC")) play = "スクイズでランナーが生還し、バッターも野手選択で一塁に出ました。";
  else if (result?.sacrificeBunt && isErrorResult(code)) play = "犠牲バントでランナーが進み、バッターも" + error(code) + "で一塁に出ました。";
  else if (result?.sacrificeBunt) play = "犠牲バントでランナーが進み、バッターは一塁でアウトになりました。";
  else if (code.endsWith("FC")) play = fielders(code)[0] + "が先のランナーを狙いましたが、どちらもセーフとなり、野手選択で一塁に出ました。";
  else if (result?.bunt && isFielderChoiceResult(code)) play = "バントで先のランナーがアウトになり、バッターは一塁に出ました。";
  else if (isErrorResult(code)) play = error(code) + "で一塁に出ました。";
  else if (isFielderChoiceResult(code)) play = "守備側がほかのランナーをアウトにしようとしたため、バッターは一塁に出ました。";
  else if (result?.flyOut || (result?.flyOut === undefined && isBatterCaughtOutResult(code))) {
    const who = fielders(code)[0];
    play = result?.sacrificeFly
      ? who + "への犠牲フライで、ランナーがホームに帰りました。"
      : (who ? who + "が" : "守備側が") + (result?.bunt ? "バントのフライ" : code.startsWith("F") ? "ファウルフライ" : "フライ") + "を捕り、バッターはアウトになりました。";
    if (result?.flyThrow) play += "続けてほかのランナーを狙って送球しました。";
  } else if (result?.kind === "fielderOut" && !isCaughtStealingResult(code)) {
    const players = fielders(code);
    if (result.recoveredAfterError && players.length > 2) {
      play = players[0] + "が後逸し、打球を拾った" + fielding(code.slice(2)) + "バッターは一塁でアウトになりました。";
    } else if (players.length === 1 && code.endsWith("A")) play = players[0] + "が一塁を踏み、バッターはアウトになりました。";
    else if (result.grounder && players.length === 1) play = players[0] + "へのゴロで、バッターは一塁でアウトになりました。";
    else play = (players.length > 1 ? fielding(code) : "") + "バッターは一塁でアウトになりました。";
  } else if (hit || location) {
    play = hitDescription(hit, location) + "を打ちました。";
  } else if (first) play = "一塁に出ました。";
  else if (code) play = "打席には「" + code + "」と記録されています。";
  else if (!out && entry.showInningEndSlash) play = "打席の途中でチェンジになりました。";
  if (rbi) play += "この打席で" + rbi + "打点を挙げました。";

  function groundCause(order: number, code: string) {
    const [fielder] = fielders(code);
    if (isBatterGroundOutResult(code)) return order + "番のゴロで、" + fielding(code).replace(/送球し、$/, "送球する間に");
    if (isBatterBaseStepOutResult(code)) return order + "番が打ったゴロを" + fielder + "が処理する間に";
    return "";
  }

  function scoringCause(order: number, credited: boolean, note: string | undefined, why: string) {
    const fallback = order ? order + "番の打席で" : "";
    // Steals, passed balls and errors can precede the final pitch of this at-bat.
    if (why && note !== "B" && note !== "IB" && note !== "HP" && note !== "IF") return (order ? order + "番の打席中に、" : "") + why + "で";
    if (!order) return why ? why + "で" : "";
    const key = scoringPlateKey(entry, order);
    const batter = records.find(e => e.teamKey === entry.teamKey && e.inning === entry.inning &&
      e.battingOrder === order && getScoreLogKey(e) === key);
    const subject = order + "番のバッターが";
    const batterResult = batter?.marks.find(m => m.kind === "result" ||
      (m.kind === "fielderOut" && m.area === "first"));
    const code = batterResult?.text ?? "";
    const forced = note || (credited ? code : "");
    if (forced === "B" || forced === "HP") {
      return subject + (forced === "B" ? "四球を選び、" : "死球を受け、") + "押し出しで";
    }
    if (forced === "IB") return subject + "申告敬遠で出塁し、押し出しで";
    if (forced === "IF") return order + "番が打撃妨害で出塁し、押し出しで";
    if (!batter || batter === entry) return fallback;
    if (batter.marks.some(m => m.sacrificeBunt)) return order + "番の犠牲バントで";
    if (code === "振逃") return order + "番が振り逃げで出塁し、";
    if (isErrorResult(code)) return order + "番の打球を処理する際、" + error(code, !!batterResult?.recoveredAfterError) + "で";
    if (!credited) return fallback;
    const type = getScoreHitType(batter.marks, batter.hitType);
    const where = batter.marks.find(m => m.kind === "hitLocation");
    if (type || where) return subject + hitDescription(type, where) + "を打ち、";
    if (isFielderChoiceResult(code)) return order + "番の打球で守備側がほかのランナーを狙い、その間に";
    const fielder = fielders(code)[0];
    const fly = batter.marks.find(m => m.kind === "fielderOut" && m.area === "first");
    if (fielder && (fly?.flyOut || (fly?.flyOut === undefined && isBatterCaughtOutResult(code)))) {
      return order + "番が打った" + (code.startsWith("F") ? "ファウルフライ" : "フライ") + "を" + fielder + "が捕ったあと、";
    }
    if (fielder && (isBatterGroundOutResult(code) || isBatterBaseStepOutResult(code))) {
      return order + "番が打ったゴロを" + fielder + "が処理する間に";
    }
    return fallback;
  }

  const moves: string[] = [];
  const paths = marks.filter(m => m.kind === "advance" && m.area !== "pitch");
  // Keep the E at the base where the mistake happened, but explain how far
  // the runner actually got on it. Never carry a cause into a later play.
  let continuingError: string | undefined;
  for (const area of ["first","second","third","home"] as const) {
    const notes = marks.filter(m => m.kind === "note" && m.area === area).map(m => m.text);
    const path = paths.find(m => m.area === area);
    const source = notes.find(s => /^\([1-9]\)$/.test(s) || (area === "home" && /^[1-9①-⑨]$/.test(s)));
    const order = source && (/^[①-⑨]$/.test(source) ? source.charCodeAt(0)-0x245f : Number(source.replace(/[()]/g,"")));
    const note: string | undefined = notes.find(s => reasons[s] || isErrorResult(s)) ?? continuingError;
    const why = note ? reasons[note] || error(note, !path?.arrow &&
      (note === code ? !!result?.recoveredAfterError : recoveredBall(code, note))) : "";
    const misplay = area === "first" && isErrorResult(code) ? code : note;
    const following = area !== "home" && paths.find(m => m.area === nextBaseMap[area]);
    continuingError = misplay && isErrorResult(misplay) && path && following &&
      (path.arrow ? path.playGroup !== undefined && path.playGroup === following.playGroup : following.nonHit) &&
      !marks.some(m => m.kind === "note" && m.area === following.area && (reasons[m.text] || isErrorResult(m.text)))
      ? misplay : undefined;
    const samePlay = path?.playGroup !== undefined && paths.some(m => m.area && m.area in bases &&
      m.playGroup === path.playGroup && runnerProgressRank[m.area as RunnerDestination] > runnerProgressRank[area]);
    if (area === "home" && score && hit !== "home-run") {
      moves.push(scoringCause(order || 0, /^[①-⑨]$/.test(source ?? ""), note, why) + "ホームに帰りました。");
    } else if (area !== "first" && area !== "home" && !continuingError &&
      (!samePlay || note === "P" || note === "WP" || note === "S" || (note && isErrorResult(note))) && (path?.arrow || why || order)) {
      let cause = why ? why + "で" : order ? order + "番の打席で" : "";
      // The runner may have stolen a base earlier in this same at-bat.
      // Only use the linked batter's play when the advance has no other reason.
      if (order && !why && typeof path?.playGroup === "string" && path.playGroup.startsWith("play:")) {
        const key = path.playGroup.split(":")[1];
        const batter = records.find(e => e.battingOrder === order && getScoreLogKey(e) === key);
        const ground = batter?.marks.find(m => m.kind === "fielderOut" && m.area === "first" && !m.flyOut);
        if (batter?.marks.some(m => m.sacrificeBunt)) cause = order + "番の犠牲バントで";
        else if (batter?.marks.some(m => m.kind === "result" && m.text === "振逃")) cause = order + "番の振り逃げで";
        else if (ground) cause = groundCause(order, ground.text) || cause;
      }
      moves.push(cause + bases[area] + "に進みました。");
    }
    const retired = marks.find(m => m.kind === "fielderOut" && m.area === area && (m !== result || isCaughtStealingResult(m.text)));
    if (retired && out) {
      const chain = fielders(retired.text);
      const occupied = path || entry.tieBreakBase === area;
      if (retired.flyThrow && occupied && area !== "home") {
        moves.push(fielding(retired.text) + "ランナーは" + bases[area] + "に戻りきれずアウトになりました。");
        continue;
      }
      // Older saves only have the notation. An attempted advance loses its
      // path, but an out returning to an already reached base keeps it.
      const legacyPickoff = retired.text === "T.O" || /^[12]-[3456] T\.O$/.test(retired.text);
      if (occupied && area !== "home" && !multipleOutLabel(out.playGroup) &&
          (retired.pickoff ?? legacyPickoff)) {
        moves.push(chain.length === 2
          ? `${chain[0]}から${chain[1]}への送球で、${bases[area]}ランナーが牽制死しました。`
          : `${bases[area]}に戻りきれず、牽制死しました。`);
        continue;
      }
      const relay = retired.recoveredAfterError && chain.length > 2
        ? chain[0] + "が後逸し、打球を拾った" + fielding(retired.text.slice(2))
        : chain.length > 1 ? fielding(retired.text) : "";
      const caught = isCaughtStealingResult(retired.text);
      const action = retired.text.includes("T.O") || (caught && chain.length > 1) ? "タッチアウト" : "アウト";
      const attempt = caught ? "盗塁を試みましたが、" : "";
      moves.push(attempt + relay + bases[area] + "で" + action + "になりました。");
    }
  }
  const finish: string[] = [];
  if (out) {
    const n = outSymbols.indexOf(out.text);
    const label = multipleOutLabel(out.playGroup);
    if (label === "DP") finish.push("ダブルプレーで2人がアウトになりました。");
    if (label === "TP") finish.push("トリプルプレーで3人がアウトになりました。");
    if (n === 3) finish.push("これで3アウト、チェンジです。");
    else if (n > 0) finish.push("これがこの回の" + n + "つ目のアウトです。");
    else if (!play && !moves.length) finish.push("アウトになりました。");
  }
  if (marks.some(m => m.kind === "note" && m.text === "l")) finish.push("塁に残ったままチェンジになりました。");
  if (entry.showInningEndSlash && !play.includes("チェンジ") && !finish.some(s => s.includes("チェンジ"))) {
    finish.push("ここでチェンジになりました。");
  }
  return { play, moves, finish: finish.join("") };
}
