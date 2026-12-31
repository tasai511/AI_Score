import type { AppState, BaseKey, PlateStep, RunnerState, ScoreCellMark, ScoreLogEntry, TeamKey } from "./types";
import type { GameRecord, StateSnapshot } from "./persistence";
import { afterDefense } from "./defenseRevision";
import {
  advanceReasonLabels, buildRunnerScoreCellMarks, buildScoreLogEntry, getBattingTeamKey, getCurrentBatterRunner, settleEarnedRuns,
  getCurrentScoreLogKey, getLatestScoreLogEntries, buildCurrentScoreCellMarks, nextTiming, savedPitchTimings,
  getScoreLogKey, isStrikeout, outSymbols, recountScoresFromLog, refreshScoreLogWithRunners, selectBenchBatter,
  startTieBreak, removeUnusedTieBreak
} from "./scoreRules";

const bases = ["first", "second", "third"] as const;
const rank = (area?: string) => ["", ...bases, "home"].indexOf(area ?? "");
const sameHalf = (a: StateSnapshot, b: StateSnapshot) =>
  a.game.inning === b.game.inning && a.game.half === b.game.half;
const keyOf = (r: RunnerState) => r.scoreLogKey ?? r.id;
const asStart = ({ scoreLog: _, ...start }: AppState) => start;

// The old log can have multiple revisions of one cell. Keep the latest snapshot
// for each cell in playing order. Never feed future plays to the scoring engine.
export function startCorrection(original: GameRecord, index: number) {
  const cells = getLatestScoreLogEntries(original.state.scoreLog);
  const at = cells.findIndex(c => c.index === index);
  const start = original.preAtBatSnapshots[index];
  // TR cells record a starting position. Only an actual play can be replayed.
  if (at < 0 || !start || cells[at].entry.tieBreakBase) return;
  const prefix = cells.slice(0, at);
  const state = refreshScoreLogWithRunners(structuredClone({
    ...start, scoreLog: prefix.map(c => c.entry)
  }));
  if (cells[at].entry.memo) state.plate.memo = cells[at].entry.memo;
  else delete state.plate.memo;
  return { state, starts: prefix.map(c => original.preAtBatSnapshots[c.index]) };
}

type Occupant = { base: BaseKey; runner: RunnerState };
function occupants(s: StateSnapshot) {
  const map = new Map<string, Occupant>();
  for (const base of bases) {
    const runner = s.game.runners[base];
    if (runner) map.set(keyOf(runner), { base, runner });
  }
  return map;
}

// A runner's final cell contains both the marks already present at the
// boundary and later additions, including outs on a return to the same base.
function laterMarks(entry: ScoreLogEntry, old: Occupant) {
  const before = buildRunnerScoreCellMarks(old.runner, null, old.base);
  return entry.marks.filter(mark => {
    if (mark.kind === "pitch" || mark.kind === "timing" || mark.kind === "hitLocation" || mark.kind === "result") return false;
    const index = before.findIndex(m => m.kind === mark.kind && m.text === mark.text &&
      m.area === mark.area && m.playGroup === mark.playGroup);
    if (index < 0) return true;
    before.splice(index, 1);
    return false;
  });
}

// Compare actual lineups, not battingOrder (old saves may omit its display value).
function roster(s: StateSnapshot, team: TeamKey) {
  const own = team === "own";
  const rows = own ? s.ownOrder : s.opponentOrder;
  const pitcher = own ? s.game.currentPitcherJerseyNumber : s.game.currentOpponentPitcherJerseyNumber;
  return JSON.stringify([pitcher || rows.find(p => p.positionNumber === "1")?.jerseyNumber,
    (s.lineupChanges ?? []).filter(c => c.team === team && c.pendingId),
    rows.map(p => [p.rowId, p.jerseyNumber, p.name, p.positionNumber, p.batterBox])]);
}

// A reserve can be assigned a number when entering the game. Look it up
// after the substitution, but bring back just this player, not later changes.
function applySavedPinchHitter(state: AppState, entry: ScoreLogEntry, after: StateSnapshot): AppState {
  const key = entry.teamKey === "own" ? "ownOrder" : "opponentOrder";
  const rows = state[key];
  const rowId = entry.playerRowId || entry.unregisteredId;
  const matches = (p: typeof rows[number]) => rowId ? p.rowId === rowId :
    entry.jerseyNumber ? p.jerseyNumber === entry.jerseyNumber : p.name === entry.playerName;
  const incoming = after[key].find(matches) ?? rows.slice(9).find(matches);
  if (!incoming) return state;
  if (!rows.some(p => p.rowId === incoming.rowId)) {
    state = { ...state, [key]: [...rows, { ...incoming, battingOrder: "", positionNumber: "" }] };
  }
  return selectBenchBatter(state, incoming.rowId, entry.jerseyNumber);
}

// A mid-plate substitution belongs between two deliveries. A pickoff, steal,
// or another runner-only confirmation at the same pitch must not repeat it.
export function restoreCorrectionPinchHitter(next: AppState, saved: AppState, starts: StateSnapshot[]) {
  const { pitches, steps, pinchHit } = next.plate;
  if (pinchHit || !pitches.length || (steps && steps[steps.length - 2]?.pitch === pitches.length)) return next;
  const cells = getLatestScoreLogEntries(saved.scoreLog);
  const i = next.scoreLog.length;
  const cell = cells[i];
  const entry = cell?.entry ?? (saved.plate.pinchHit ? buildScoreLogEntry(saved) : undefined);
  if (!entry?.pinchHitFor || !entry.pinchHitAfterPitch || entry.pinchHitAfterPitch !== pitches.length ||
      getScoreLogKey(entry) !== getCurrentScoreLogKey(next)) return next;
  const start = starts[cell?.index];
  const key = entry.teamKey === "own" ? "ownOrder" : "opponentOrder";
  const slot = entry.battingOrder - 1;
  if (start && start[key][slot].rowId !== next[key][slot].rowId) return next;
  return applySavedPinchHitter(next, entry, starts[cells[i + 1]?.index] ?? saved);
}

// Compare a replay with the lineup *after* a recorded mid-plate handover.
// The actual start snapshot must keep the original hitter for rewind.
function afterPinchHitter(start: StateSnapshot, entry: ScoreLogEntry | undefined, after: StateSnapshot) {
  return entry?.pinchHitAfterPitch && entry.pinchHitFor
    ? applySavedPinchHitter({ ...start, scoreLog: [] }, entry, after) : start;
}

// A replay can replace the batting card while retaining a later substitution.
// Only apply handovers already present in this snapshot, never a future one.
function withPinchRunners(runners: AppState["game"]["runners"], changes: AppState["lineupChanges"]) {
  const next = { ...runners };
  for (const change of changes ?? []) {
    if (!change.pinchRun) continue;
    for (const base of bases) {
      const runner = next[base];
      if (runner?.scoreLogKey === change.pinchRun.scoreLogKey) {
        next[base] = { ...runner, name: change.after.playerName, jerseyNumber: change.after.jerseyNumber };
      }
    }
  }
  return next;
}

// Carry over pre-pitch substitutions only for the original next plate.
// Keep the corrected runners, score and outs and any deliberately edited team.
export function restoreCorrectionLineup(next: AppState, saved: AppState, starts: StateSnapshot[]) {
  const cells = getLatestScoreLogEntries(saved.scoreLog);
  const i = next.scoreLog.length;
  const start = starts[cells[i - 1]?.index], after = starts[cells[i]?.index];
  if (!start || !after || getCurrentScoreLogKey(next) !== getCurrentScoreLogKey(after)) return next;
  const before = afterDefense(afterPinchHitter(start, cells[i - 1].entry, after), saved, cells[i - 1].index);
  if (cells[i].entry.memo) next = { ...next, plate: { ...next.plate, memo: cells[i].entry.memo } };
  if (after.orderCorrections) next = { ...next, orderCorrections: after.orderCorrections };
  const restore = (["own", "opponent"] as const).filter(team =>
    roster(before, team) === roster(next, team) && roster(before, team) !== roster(after, team));
  if (!restore.length) return next;
  const own = restore.includes("own"), opponent = restore.includes("opponent");
  const lineupChanges = [
    ...(next.lineupChanges ?? []).filter(c => !restore.includes(c.team)),
    ...(after.lineupChanges ?? []).filter(c => restore.includes(c.team))
  ].sort((a, b) => a.at - b.at);
  const batting = restore.includes(getBattingTeamKey(next));
  return { ...next, lineupChanges,
    ownOrder: own ? after.ownOrder : next.ownOrder,
    opponentOrder: opponent ? after.opponentOrder : next.opponentOrder,
    game: { ...next.game, runners: withPinchRunners(next.game.runners, lineupChanges),
      currentBatterJerseyNumber: own ? after.game.currentBatterJerseyNumber : next.game.currentBatterJerseyNumber,
      currentPitcherJerseyNumber: own ? after.game.currentPitcherJerseyNumber : next.game.currentPitcherJerseyNumber,
      currentOpponentBatterJerseyNumber: opponent ? after.game.currentOpponentBatterJerseyNumber : next.game.currentOpponentBatterJerseyNumber,
      currentOpponentPitcherJerseyNumber: opponent ? after.game.currentOpponentPitcherJerseyNumber : next.game.currentOpponentPitcherJerseyNumber },
    plate: batting && after.plate.pinchHit ? { ...next.plate, pinchHit: after.plate.pinchHit } : next.plate,
    promptedBatterKeys: batting ? after.promptedBatterKeys : next.promptedBatterKeys };
}

// A manual declaration is between plays, so replaying the third out before
// it must also restore the declaration and any lineup set before it. Later
// halves already place their two runners in confirmPlateAppearance.
export function restoreCorrectionTieBreak(next: AppState, saved: AppState, starts: StateSnapshot[]) {
  if (!saved.game.tieBreakInning || next.game.outs || next.plate.confirmedPlayCount ||
      next.plate.pitches.length || next.plate.result) return next;
  const cells = getLatestScoreLogEntries(saved.scoreLog);
  if (!next.game.tieBreakInning && next.game.half === "表" && !next.game.inningPlateIndex &&
      saved.game.tieBreakInning === next.game.inning &&
      cells[next.scoreLog.length]?.entry.tieBreakBase === "second") {
    next = startTieBreak(restoreCorrectionLineup(next, saved, starts), "replay");
  }
  const i = next.scoreLog.length - 2;
  if (next.game.inningPlateIndex !== 2 || next.scoreLog[i]?.tieBreakBase !== "second" ||
      next.scoreLog[i + 1]?.tieBreakBase !== "first") return next;
  if (saved.game.gameEnded && i === cells.length) return removeUnusedTieBreak(next);

  // The defense may have changed pitchers after the two TR cells were
  // created, but before the first play. Preserve that charge, not later marks.
  const pair = next.scoreLog.slice(i);
  if (pair.some((entry, j) => !cells[i + j]?.entry.tieBreakBase ||
    getScoreLogKey(entry) !== getScoreLogKey(cells[i + j].entry))) return next;
  const pitcher = cells[i].entry.tieBreakPitcher;
  if (pitcher === undefined || pair.every(e => e.tieBreakPitcher === pitcher)) return next;
  return { ...next, scoreLog: [...next.scoreLog.slice(0, i), ...pair.map(e => ({ ...e, tieBreakPitcher: pitcher }))] };
}

function correctionLineup(
  original: GameRecord, edited: AppState, cells: { index: number; entry: ScoreLogEntry }[],
  firstEditIndex: number, inProgress: boolean
): { live: AppState } | { conflict: string } {
  const live = original.state;
  const first = original.preAtBatSnapshots[cells[firstEditIndex]?.index];
  if (!first) return { conflict: "修正前のオーダーを確認できません。" };
  // Compare with the original last re-entered plate. If "Next" was tapped
  // before saving, its pre-pitch substitution may already have been restored.
  const count = edited.scoreLog.length;
  const index = edited.plate.confirmedPlayCount ? count : count - 1;
  const start = original.preAtBatSnapshots[cells[index]?.index] ??
    (edited.plate.confirmedPlayCount && inProgress ? original.currentAtBatStartSnapshot : first);
  const entry = cells[index]?.entry ?? (live.plate.pinchHit ? buildScoreLogEntry(live) : undefined);
  const after = original.preAtBatSnapshots[cells[index + 1]?.index] ?? live;
  const batting = edited.plate.confirmedPlayCount && !edited.plate.pinchHit &&
    edited.plate.pitches.length < (entry?.pinchHitAfterPitch ?? 0)
    ? start : afterPinchHitter(start, entry, after);
  const last = afterDefense(batting, live, cells[index]?.index ?? live.scoreLog.length,
    edited.plate.confirmedPlayCount ? edited.plate.pitches.length : Infinity);
  const next = !edited.plate.confirmedPlayCount && original.preAtBatSnapshots[cells[count]?.index];
  const touched = (["own", "opponent"] as const).filter(team => {
    const value = roster(edited, team);
    return value !== roster(last, team) && (!next || value !== roster(next, team));
  });
  if (!touched.length) return { live };
  // Saved later pitches and plate results are tied to the previous participants.
  // Do not silently assign them to a new pitcher/batter or discard the edit.
  if (edited.plate.confirmedPlayCount || edited.scoreLog.length < cells.length || inProgress) {
    return { conflict: "選手が変わるため、後の打席をそのまま引き継げません。交代を戻すか、続きの打席も入力してください。" };
  }
  for (const team of touched) {
    const current = roster(live, team);
    if (current !== roster(last, team) && current !== roster(edited, team)) {
      return { conflict: "その後の選手交代と重なります。オーダーを確認してください。" };
    }
  }
  const own = touched.includes("own"), opponent = touched.includes("opponent");
  const changes = [
    ...(live.lineupChanges ?? []).filter(c => !touched.includes(c.team)),
    ...(edited.lineupChanges ?? []).filter(c => touched.includes(c.team))
  ].sort((a, b) => a.at - b.at);
  return { live: { ...live,
    ownOrder: own ? edited.ownOrder : live.ownOrder,
    opponentOrder: opponent ? edited.opponentOrder : live.opponentOrder,
    lineupChanges: changes,
    game: { ...live.game,
      currentPitcherJerseyNumber: own ? edited.game.currentPitcherJerseyNumber : live.game.currentPitcherJerseyNumber,
      currentOpponentPitcherJerseyNumber: opponent ? edited.game.currentOpponentPitcherJerseyNumber : live.game.currentOpponentPitcherJerseyNumber }
  } };
}

// Older saves have pitch marks and numbered runner advances, but no explicit
// mapping from non-pitch plays to deliveries. Only reconstruct identifiable
// runner actions. Never treat a runner's advance on the final hit as a steal.
function legacySteps(saved: ScoreLogEntry, start: StateSnapshot, entries: Map<string, ScoreLogEntry>) {
  const pitches = saved.marks.filter(m => m.kind === "pitch");
  const endOnPitch = saved.marks.some(m => m.kind !== "pitch" &&
    (isStrikeout(m.text) || m.text === "K 2-3" || m.text === "振逃" ||
     (m.kind === "result" && m.text === "B") || (m.flyOut && m.text.startsWith("F"))));
  const count = Math.max(0, pitches.length - Number(endOnPitch));
  const steps: PlateStep[] = Array.from({length: count}, (_, i) => ({ pitch: i + 1 }));
  const prefix = "play:" + getScoreLogKey(saved) + ":";
  const reasons = { S: "steal", DS: "steal", TS: "steal", FC: "steal", P: "passed-ball", WP: "wild-pitch",
    BK: "balk", OB: "runner-interference" } as const;
  for (const key of occupants(start).keys()) {
    const marks = entries.get(key)?.marks ?? [];
    for (const m of marks) {
      if (m.kind !== "advance" || typeof m.playGroup !== "string" || !m.playGroup.startsWith(prefix)) continue;
      const i = Number(m.playGroup.slice(prefix.length));
      const destination = m.area;
      if (!Number.isInteger(i) || i < 0 || i > steps.length ||
          (destination !== "second" && destination !== "third" && destination !== "home")) continue;
      const note = marks.find(n => n.kind === "note" && n.area === destination && Object.prototype.hasOwnProperty.call(reasons, n.text));
      if (!note) continue;
      const reason = reasons[note.text as keyof typeof reasons];
      if (i === steps.length || (reason === "balk" && !steps[i].moves)) {
        steps.splice(i, 0, { pitch: steps[i-1]?.pitch ?? 0 });
      }
      const moves = (steps[i].moves ??= []);
      let move = moves.find(r => r.key === key);
      if (!move) moves.push(move = { key, path: [] });
      move.path.push({ destination, reason,
        ...(note.text === "DS" || note.text === "TS" || note.text === "FC" ? { stealLabel: note.text } : {}) });
    }
  }
  return steps;
}

// Replay the base changes simultaneously, including a double steal, an out
// or a run on a pitch that did not end the plate appearance.
function advanceStep(state: StateSnapshot, step: PlateStep, index: number, scoreLog: ScoreLogEntry[]) {
  const game = state.game;
  const runners = occupants(state);
  const scoringRunners: RunnerState[] = [];
  for (const key of step.outs ?? []) {
    if (!runners.delete(key)) return false;
    game.outs++;
  }
  for (const { key, path } of step.moves ?? []) {
    const current = runners.get(key);
    if (!current || !path.length) return false;
    const {runner} = current;
    for (const advance of path) {
      if (rank(advance.destination) !== rank(current.base) + 1) return false;
      runner.scoreAdvances.push({ ...advance, laterPlay: true, byBattingOrder: game.battingOrder,
        playGroup: "play:" + getCurrentScoreLogKey(state) + ":" + index });
      const label = advanceReasonLabels[advance.reason];
      if (label && !runner.scoreNotes.includes(label)) runner.scoreNotes.push(label);
      if (advance.destination === "home") {
        runners.delete(key);
        scoringRunners.push(runner);
        game[runner.teamKey === "own" ? "ownScore" : "opponentScore"]++;
      } else current.base = advance.destination;
    }
  }
  game.runners = { first: null, second: null, third: null };
  for (const {runner, base} of runners.values()) {
    if (game.runners[base]) return false;
    game.runners[base] = runner;
  }
  game.runnerFirst = !!game.runners.first;
  settleEarnedRuns({ ...state, scoreLog, plate: { ...state.plate, confirmedPlayCount: index, scoringRunners } });
  return true;
}

function matchPrefix(start: StateSnapshot, saved: ScoreLogEntry, edited: AppState,
  entries: Map<string, ScoreLogEntry>): { boundary: StateSnapshot; entry: ScoreLogEntry; consumed: number } | { conflict: string } {
  const pitch = edited.plate.pitches.length;
  const marks = saved.marks.filter(m => m.kind === "pitch");
  const balls = marks.slice(0, pitch).filter(m => m.text === "●").length;
  const owners = saved.pitchOwners;
  if (pitch > marks.length || balls !== edited.game.balls || Math.min(2, pitch - balls) !== edited.game.strikes ||
      (owners && edited.plate.pitchOwners?.some((owner,i) => owners[i] !== owner))) {
    return { conflict: "元の投球数やカウント、投手と合いません。続きのプレーを入力してください。" };
  }
  const steps = saved.steps ?? legacySteps(saved, start, entries);
  const boundary = structuredClone(start);
  const g = boundary.game;
  const matches = () => g.outs === edited.game.outs && g.ownScore === edited.game.ownScore &&
    g.opponentScore === edited.game.opponentScore && bases.every(base => {
      const a = g.runners[base], b = edited.game.runners[base];
      return a && b ? keyOf(a) === keyOf(b) : !a && !b;
    });
  // Stop at the same pitch. Several consecutive plays can share a pitch
  // count (e.g. a pitch then a pickoff). Consume only the matching prefix.
  for (let i = 0; i <= steps.length; i++) {
    if ((i ? steps[i - 1].pitch : 0) === pitch && matches()) {
      const entry = structuredClone(saved);
      const pitches = entry.marks.filter(m => m.kind === "pitch");
      edited.plate.pitches.forEach((text,j) => { pitches[j].text = text; });
      if (edited.plate.memo) entry.memo = edited.plate.memo;
      else delete entry.memo;
      if (edited.plate.pinchHit && entry.pinchHitFor) {
        if (edited.plate.pinchHit.afterPitch !== undefined) entry.pinchHitAfterPitch = edited.plate.pinchHit.afterPitch;
        else delete entry.pinchHitAfterPitch;
      }
      entry.steps = [...(edited.plate.steps ?? []), ...steps.slice(i)];
      return { boundary, entry, consumed: i };
    }
    if (i === steps.length || steps[i].pitch > pitch || !advanceStep(boundary, steps[i], i, [])) break;
  }
  return { conflict: "同じ球数の時点で、走者の位置、アウト数、得点が元の記録と合いません。続きのプレーを入力してください。" };
}

type Result = { record: GameRecord } | { conflict: string };
export function mergeCorrection(original: GameRecord, edited: AppState, starts: StateSnapshot[],
  partialStart?: StateSnapshot, firstEditIndex?: number): Result {
  const cells = getLatestScoreLogEntries(original.state.scoreLog);
  const previousCount = edited.scoreLog.length;
  edited = restoreCorrectionTieBreak(edited, original.state, original.preAtBatSnapshots);
  const count = edited.scoreLog.length;
  // Keep snapshot and log indices aligned even when saving directly at a
  // change of sides, without stepping into the next batter first.
  if (count === starts.length + 2 && edited.scoreLog[count - 2]?.tieBreakBase === "second" &&
      edited.scoreLog[count - 1]?.tieBreakBase === "first") {
    starts = [...starts, asStart(edited), asStart(edited)];
  } else if (count < previousCount && starts.length === previousCount) starts = starts.slice(0, count);
  if (starts.length !== count || edited.scoreLog.some((entry, i) =>
      !cells[i] || entry.tieBreakBase !== cells[i].entry.tieBreakBase ||
      getScoreLogKey(entry) !== getScoreLogKey(cells[i].entry))) {
    return { conflict: "修正した打順やイニングが元の記録と合いません。" };
  }
  const later = cells.slice(count);
  let boundary = later.length ? original.preAtBatSnapshots[later[0].index] : original.currentAtBatStartSnapshot;
  // A partial correction replaces the beginning of an at-bat. Its pitches
  // are already in the saved batter cell and must not be counted twice.
  const originalEntries = new Map(cells.map(c => [getScoreLogKey(c.entry), c.entry]));
  const partial = edited.plate.confirmedPlayCount ?? 0;
  const { plate } = original.state;
  const inProgress = !!(plate.confirmedPlayCount || plate.pitches.length || plate.result);
  let consumed = 0;
  let currentSteps: PlateStep[] | undefined;
  if (partial) {
    // When the correction reaches today's unfinished batter, compare against
    // the live pitches without creating a completed plate in the score log.
    const saved = later[0]?.entry ?? (inProgress ? buildScoreLogEntry(original.state) : undefined);
    if (!partialStart || !boundary || !saved || getCurrentScoreLogKey(partialStart) !== getCurrentScoreLogKey(edited)) {
      return { conflict: "引き継げる打席結果がありません。この打席を最後まで入力してください。" };
    }
    const match = matchPrefix(boundary, saved, edited, originalEntries);
    if ("conflict" in match) return match;
    boundary = match.boundary;
    consumed = match.consumed;
    if (later.length) later[0] = { ...later[0], entry: match.entry };
    else currentSteps = match.entry.steps;
  }
  const lineup = correctionLineup(original, edited, cells, firstEditIndex ?? (partial ? count : count - 1), inProgress);
  if ("conflict" in lineup) return lineup;
  const { live } = lineup;
  const log = structuredClone(edited.scoreLog);
  // Do not reattach a substitution to a different base or a retired batter.
  for (const change of live.lineupChanges ?? []) {
    if (!change.pinchRun || change.at < count) continue;
    const { scoreLogKey } = change.pinchRun;
    const before = occupants(later.length || inProgress ? boundary : live).get(scoreLogKey);
    if (before && before.base !== occupants(edited).get(scoreLogKey)?.base) {
      return { conflict: change.slot + "番の走者の位置が変わり、代走を引き継げません。続きのプレーを入力してください。" };
    }
  }
  const scores = () => {
    const { own, opponent } = recountScoresFromLog(log);
    return { ownScore: own, opponentScore: opponent };
  };

  // At the live edge there is nothing to replay. Keep lineup changes made
  // after the last play, but take the bases, outs and turn from the correction.
  if (!later.length && !inProgress) {
    const game = { ...live.game, ...edited.game, ...scores(),
      runners: withPinchRunners(edited.game.runners, live.lineupChanges),
      currentPitcherJerseyNumber: live.game.currentPitcherJerseyNumber,
      currentOpponentPitcherJerseyNumber: live.game.currentOpponentPitcherJerseyNumber,
      currentBatterJerseyNumber: live.ownOrder[edited.game.battingOrder - 1]?.jerseyNumber ?? "",
      currentOpponentBatterJerseyNumber: live.opponentOrder[edited.game.battingOrder - 1]?.jerseyNumber ?? "" };
    const state = { ...live, game, plate: edited.plate, scoreLog: log };
    return { record: { state, preAtBatSnapshots: starts, currentAtBatStartSnapshot: asStart(state) } };
  }
  if (!boundary || getCurrentScoreLogKey(boundary) !== getCurrentScoreLogKey(edited) ||
      later.some(c => !original.preAtBatSnapshots[c.index])) {
    return { conflict: "攻守交代のタイミングか、次の打順が元の記録と合いません。" };
  }
  const old = occupants(boundary);
  const now = occupants(edited);
  const changed = new Map(log.map(e => [getScoreLogKey(e), e]));
  const outDelta = edited.game.outs - boundary.game.outs;
  const ownDelta = edited.game.ownScore - boundary.game.ownScore;
  const opponentDelta = edited.game.opponentScore - boundary.game.opponentScore;
  const endsHalf = !sameHalf(boundary, live);
  if (outDelta && endsHalf) return { conflict: "アウトの数が変わり、後の記録と合わせると3アウトで交代できません。" };

  // A separate runner play may have been combined with a pitch or vice versa.
  // Shift only the remaining events by the difference in confirmed actions.
  const groupPrefix = "play:" + getCurrentScoreLogKey(edited) + ":";
  // The prefix can add/remove a timed event or combine it with a pitch.
  // Shift only the saved suffix, including simultaneous steals, and only
  // through the end of this half. The edited prefix is already numbered.
  const savedPlate = cells[count]?.entry ?? original.state.plate;
  const prefix = savedPlate.steps?.slice(0, consumed) ?? [];
  const before = nextTiming({ ...boundary, plate: { ...boundary.plate, steps: prefix, confirmedPlayCount: prefix.length },
    scoreLog: cells.slice(0,count).map(c => c.entry) }) ?? 1;
  const timingDelta = (nextTiming(edited) ?? before) - before;
  function shiftTiming(item: { timing?: number }) {
    if (item.timing && item.timing >= before) item.timing += timingDelta;
  }
  function shiftSteps(steps: PlateStep[] | undefined, start: number) {
    for (const step of steps?.slice(start) ?? []) {
      shiftTiming(step);
      for (const move of step.moves ?? []) move.path.forEach(shiftTiming);
    }
  }
  function shiftPlay(item: Pick<ScoreCellMark, "playGroup">) {
    if (!partial || typeof item.playGroup !== "string" || !item.playGroup.startsWith(groupPrefix)) return;
    const index = Number(item.playGroup.slice(groupPrefix.length));
    if (Number.isInteger(index) && index >= consumed) item.playGroup = groupPrefix + (index + partial - consumed);
  }
  function shiftOut(mark: ScoreCellMark) {
    shiftTiming(mark);
    if (outDelta && mark.kind === "out") mark.text = outSymbols[outSymbols.indexOf(mark.text) + outDelta];
  }
  for (const [key, prior] of old) {
    const entry = originalEntries.get(key);
    const updated = changed.get(key);
    if (!entry || !updated) return { conflict: "走者が出塁した打席を特定できません。" };
    const tail = structuredClone(laterMarks(entry, prior));
    const next = now.get(key);
    const number = prior.runner.battingOrder;
    const group = tail.find(m => m.kind === "advance" && m.playGroup)?.playGroup;
    const at = originalEntries.get(String(group).split(":")[1]);
    const when = at ? at.battingOrder + "番の打席での" : "後の";
    if (!next) {
      if (tail.some(m => m.kind === "advance" || m.kind === "score" || m.kind === "out")) {
        return { conflict: number + "番の走者が塁にいないため、" + when + "進塁やアウトを引き継げません。" };
      }
      continue;
    }
    if (next.base !== prior.base) {
      const first = tail.find(m => m.kind === "advance");
      if (first && rank(first.area) !== rank(next.base) + 1) {
        return { conflict: number + "番の走者の位置が変わり、" + when + "進塁と合いません。" };
      }
      if (tail.some(m => m.kind === "fielderOut" && rank(m.area) < rank(next.base))) {
        return { conflict: number + "番の走者がアウトになった塁と合いません。" };
      }
    }
    tail.forEach(shiftPlay);
    tail.forEach(shiftOut);
    updated.marks.push(...tail);
    updated.runnerId = next.runner.id;
  }
  for (const [key] of now) {
    if (old.has(key)) continue;
    // An extra runner has no saved advances. We cannot leave them on base
    // while a later batter scores (including on a home run).
    const runner = changed.get(key);
    if (!runner) return { conflict: "走者が出塁した打席を特定できません。" };
    const passed = cells.find(({entry}) => {
      const current = changed.get(getScoreLogKey(entry)) ?? entry;
      return current.teamKey === runner.teamKey && current.inning === runner.inning &&
        (current.inningPlateIndex ?? 0) > (runner.inningPlateIndex ?? 0) &&
        current.marks.some(m => m.kind === "score");
    });
    if (passed) {
      return { conflict: runner.battingOrder + "番の走者が塁に残ったまま、" + passed.entry.battingOrder + "番が生還してしまいます。続きの打席で走者の動きも入力してください。" };
    }
    if (endsHalf) runner.marks.push({kind:"note", text:"l", area:"center"});
  }
  for (const { entry } of later) {
    const copy = structuredClone(entry);
    if (copy.teamKey === getBattingTeamKey(boundary) && copy.inning === boundary.game.inning) {
      const replace = partial && entry === later[0].entry;
      shiftSteps(copy.steps, replace ? partial : 0);
      if (replace) {
        const head = buildCurrentScoreCellMarks(edited);
        const pitches = copy.marks.filter(m => m.kind === "pitch").slice(edited.plate.pitches.length);
        const gaps = copy.marks.filter(m => m.kind === "timing" && (m.timing ?? 0) >= before);
        const other = copy.marks.filter(m => m.kind !== "pitch" && m.kind !== "timing");
        [...pitches, ...gaps, ...other].forEach(shiftOut);
        copy.marks = [...head.filter(m => m.kind === "pitch"), ...pitches,
          ...head.filter(m => m.kind === "timing"), ...gaps, ...other];
      } else copy.marks.forEach(shiftOut);
    }
    log.push(copy);
  }

  // Rebase every later snapshot, including the active plate. Otherwise a
  // second edit or the next runner movement would resurrect the old marks.
  const future = [...later.map(c => original.preAtBatSnapshots[c.index]), original.currentAtBatStartSnapshot, asStart(live)];
  if (partial) future[0] = boundary;
  const patched = future.map(s => structuredClone(s));
  if (currentSteps) {
    const active = patched[patched.length - 1].plate;
    if (edited.plate.memo) active.memo = edited.plate.memo;
    else delete active.memo;
    if (edited.plate.pinchHit && active.pinchHit) active.pinchHit = structuredClone(edited.plate.pinchHit);
    active.steps = structuredClone(currentSteps);
    active.confirmedPlayCount = currentSteps.length;
    active.pitches.splice(0, edited.plate.pitches.length, ...edited.plate.pitches);
  }
  for (const snap of patched) {
    const game = snap.game;
    game.ownScore += ownDelta;
    game.opponentScore += opponentDelta;
    if (!sameHalf(boundary, snap)) continue;
    game.outs += outDelta;
    if (game.outs >= 3 || game.outs < 0) return { conflict: "アウトの数が変わり、後の打席をそのまま続けられません。" };
    const players = occupants(snap);
    // A later advance regenerates this batter's entire cell from their card.
    shiftSteps(snap.plate.steps, currentSteps ? partial : 0);
    for (const { runner } of players.values()) {
      runner.scoreAdvances.forEach(shiftTiming);
      runner.scoreCard.pitchTimings?.forEach(shiftTiming);
    }
    const batter = partial && players.get(getCurrentScoreLogKey(edited));
    if (batter) {
      const card = batter.runner.scoreCard;
      card.pitches.splice(0, edited.plate.pitches.length, ...edited.plate.pitches);
      const timings = savedPitchTimings(log[count]?.marks ?? []);
      if (timings.length) card.pitchTimings = timings;
      else delete card.pitchTimings;
    }
    for (const [key, prior] of old) {
      const player = players.get(key);
      if (!player) continue;
      game.runners[player.base] = null;
      const next = now.get(key);
      if (!next) continue;
      const moves = player.runner.scoreAdvances.slice(prior.runner.scoreAdvances.length);
      moves.forEach(shiftPlay);
      const rebased = { ...next.runner, scoreAdvances: [...next.runner.scoreAdvances, ...moves],
        scoreNotes: [...new Set([...next.runner.scoreNotes, ...player.runner.scoreNotes.filter(n => !prior.runner.scoreNotes.includes(n))])] };
      players.set(key, {base: moves.length ? player.base : next.base, runner: rebased});
    }
    for (const [key, next] of now) {
      const place = old.has(key) ? players.get(key) : next;
      if (!place) continue;
      if (game.runners[place.base]) return { conflict: snap.game.battingOrder + "番の打席で同じ塁に走者が2人います。" };
      game.runners[place.base] = place.runner;
    }
    game.runners = withPinchRunners(game.runners, snap.lineupChanges);
    const occupied = bases.map(b => game.runners[b]).filter((r): r is RunnerState => !!r);
    for (let i = 1; i < occupied.length; i++) {
      const behind = changed.get(keyOf(occupied[i - 1])) ?? originalEntries.get(keyOf(occupied[i - 1]));
      const ahead = changed.get(keyOf(occupied[i])) ?? originalEntries.get(keyOf(occupied[i]));
      if (behind && ahead && (behind.inningPlateIndex ?? 0) < (ahead.inningPlateIndex ?? 0)) {
        return { conflict: "後の進塁で、前の走者を追い越してしまいます。" };
      }
    }
    game.runnerFirst = !!game.runners.first;
  }
  if (JSON.stringify(boundary.game.earnedRunState) !== JSON.stringify(edited.game.earnedRunState)) {
    replayEarnedRuns(edited, patched, log, inProgress, partial);
  }
  // Reopening a partially edited plate must still start before its first pitch.
  if (partial && partialStart) patched[0] = structuredClone(partialStart);
  const final = patched.pop()!;
  const currentAtBatStartSnapshot = patched.pop()!;
  const state = { ...final, game: { ...final.game, ...scores() }, scoreLog: log };
  return { record: { state, preAtBatSnapshots: [...starts, ...patched], currentAtBatStartSnapshot } };
}

// A hit changed to an error can affect other runners as well. Use the same
// virtual-inning calculation as live scoring, stopping at the change of sides.
function replayEarnedRuns(edited: AppState, future: StateSnapshot[], scoreLog: ScoreLogEntry[], inProgress: boolean, partial: number) {
  const entries = new Map(scoreLog.map(e => [getScoreLogKey(e), e]));
  future[0].game.earnedRunState = structuredClone(edited.game.earnedRunState);
  for (let i = 1; i < future.length; i++) {
    const before = structuredClone(future[i - 1]), after = future[i];
    if (!sameHalf(before, after)) break;
    if (i === future.length - 1 && !inProgress) {
      after.game.earnedRunState = before.game.earnedRunState;
      break;
    }
    const key = getCurrentScoreLogKey(before);
    const entry = entries.get(key);
    const steps = entry?.steps ?? (!entry ? after.plate.steps : undefined);
    if (steps) {
      for (let j = i === 1 ? partial : 0; j < steps.length; j++) {
        if (!advanceStep(before, steps[j], j, scoreLog)) break;
      }
    }
    const result = entry?.hitType === "home-run" ? "本" :
      entry?.marks.find(m => m.kind === "result")?.text ?? after.plate.result;
    const state: AppState = { ...before, scoreLog,
      game: { ...before.game, runners: after.game.runners, outs: after.game.outs },
      plate: { ...before.plate, result, scoringRunners: [] } };
    // Runners already home are no longer in the next snapshot. Their paths
    // and the play that brought them in are stored in their original cells.
    const candidates = [...occupants(before).values()].map(p => p.runner);
    candidates.push(getCurrentBatterRunner(state));
    for (const runner of candidates) {
      const marks = entries.get(keyOf(runner))?.marks ?? [];
      const home = marks.find(m => m.kind === "advance" && m.area === "home");
      if (!marks.some(m => m.kind === "score") ||
          (keyOf(runner) !== key && !String(home?.playGroup).startsWith("play:" + key + ":"))) continue;
      const scored = structuredClone(runner);
      const dropped = marks.find(m => m.kind === "result" && m.droppedStrikeCause);
      if (dropped) scored.scoreCard.droppedStrikeCause = dropped.droppedStrikeCause;
      for (const mark of marks) {
        const destination = mark.area;
        if (mark.kind !== "advance" || !destination || destination === "pitch" || destination === "result" ||
            destination === "center" || scored.scoreAdvances.some(a => a.destination === destination)) continue;
        const note = marks.find(m => m.area === destination && m.kind === "note")?.text ?? "";
        // An extra-base error is labeled once, at the final base only.
        const extraOnError = mark.nonHit && !mark.arrow && !note && keyOf(runner) === key && entries.get(key)?.hitType;
        scored.scoreAdvances.push({ destination, playGroup: mark.playGroup,
          reason: note === "P" ? "passed-ball" : note === "WP" ? "wild-pitch" : note.includes("E") || extraOnError ? "error" :
            note === "OB" ? "runner-interference" : note === "IF" ? "catcher-interference" : "hit" });
      }
      state.plate.scoringRunners!.push(scored);
    }
    settleEarnedRuns(state);
    after.game.earnedRunState = state.game.earnedRunState;
  }
}
