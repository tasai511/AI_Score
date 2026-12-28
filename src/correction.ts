import type { AppState, BaseKey, RunnerState, ScoreCellMark, ScoreLogEntry, TeamKey } from "./types";
import type { GameRecord, StateSnapshot } from "./persistence";
import {
  buildRunnerScoreCellMarks, getBattingTeamKey, getCurrentBatterRunner, settleEarnedRuns,
  getCurrentScoreLogKey, getLatestScoreLogEntries,
  getScoreLogKey, outSymbols, recountScoresFromLog, refreshScoreLogWithRunners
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
  if (at < 0 || !start) return;
  const prefix = cells.slice(0, at);
  const state = refreshScoreLogWithRunners(structuredClone({
    ...start, scoreLog: prefix.map(c => c.entry)
  }));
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
    if (mark.kind === "pitch" || mark.kind === "hitLocation" || mark.kind === "result") return false;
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
    rows.map(p => [p.rowId, p.jerseyNumber, p.name, p.positionNumber, p.batterBox])]);
}

// Carry over pre-pitch substitutions only for the original next plate.
// Keep the corrected runners, score and outs and any deliberately edited team.
export function restoreCorrectionLineup(next: AppState, saved: AppState, starts: StateSnapshot[]) {
  const cells = getLatestScoreLogEntries(saved.scoreLog);
  const i = next.scoreLog.length;
  const before = starts[cells[i - 1]?.index], after = starts[cells[i]?.index];
  if (!before || !after || getCurrentScoreLogKey(next) !== getCurrentScoreLogKey(after)) return next;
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
    game: { ...next.game,
      currentBatterJerseyNumber: own ? after.game.currentBatterJerseyNumber : next.game.currentBatterJerseyNumber,
      currentPitcherJerseyNumber: own ? after.game.currentPitcherJerseyNumber : next.game.currentPitcherJerseyNumber,
      currentOpponentBatterJerseyNumber: opponent ? after.game.currentOpponentBatterJerseyNumber : next.game.currentOpponentBatterJerseyNumber,
      currentOpponentPitcherJerseyNumber: opponent ? after.game.currentOpponentPitcherJerseyNumber : next.game.currentOpponentPitcherJerseyNumber },
    plate: batting && after.plate.pinchHit ? { ...next.plate, pinchHit: after.plate.pinchHit } : next.plate,
    promptedBatterKeys: batting ? after.promptedBatterKeys : next.promptedBatterKeys };
}

function correctionLineup(
  original: GameRecord, edited: AppState, cells: { index: number }[],
  firstEditIndex: number, inProgress: boolean
): { live: AppState } | { conflict: string } {
  const live = original.state;
  const first = original.preAtBatSnapshots[cells[firstEditIndex]?.index];
  if (!first) return { conflict: "修正前のオーダーを確認できません。" };
  // Compare with the original last re-entered plate. If "Next" was tapped
  // before saving, its pre-pitch substitution may already have been restored.
  const count = edited.scoreLog.length;
  const index = edited.plate.confirmedPlayCount ? count : count - 1;
  const last = original.preAtBatSnapshots[cells[index]?.index] ?? first;
  const next = original.preAtBatSnapshots[cells[count]?.index];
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

type Result = { record: GameRecord } | { conflict: string };
export function mergeCorrection(original: GameRecord, edited: AppState, starts: StateSnapshot[],
  partialStart?: StateSnapshot, firstEditIndex?: number): Result {
  const cells = getLatestScoreLogEntries(original.state.scoreLog);
  const count = edited.scoreLog.length;
  if (starts.length !== count || edited.scoreLog.some((entry, i) =>
      !cells[i] || getScoreLogKey(entry) !== getScoreLogKey(cells[i].entry))) {
    return { conflict: "修正した打順やイニングが元の記録と合いません。" };
  }
  const later = cells.slice(count);
  const boundary = later.length ? original.preAtBatSnapshots[later[0].index] : original.currentAtBatStartSnapshot;
  // A partial correction replaces the beginning of an at-bat. Its pitches
  // are already in the saved batter cell and must not be counted twice.
  const partial = edited.plate.confirmedPlayCount ?? 0;
  if (partial) {
    const saved = later[0]?.entry;
    if (!partialStart || !boundary || !saved || getCurrentScoreLogKey(partialStart) !== getCurrentScoreLogKey(edited)) {
      return { conflict: "引き継げる打席結果がありません。この打席を最後まで入力してください。" };
    }
    const pitches = saved.marks.filter(m => m.kind === "pitch");
    if (edited.plate.pitches.some((p, i) => pitches[i]?.text !== p ||
        (saved.pitchOwners && saved.pitchOwners[i] !== edited.plate.pitchOwners?.[i]))) {
      return { conflict: "元の投球記録と一致しません。投球を見直すか、この打席を最後まで入力してください。" };
    }
    const sameBases = bases.every(base => {
      const a = boundary.game.runners[base], b = edited.game.runners[base];
      return a && b ? keyOf(a) === keyOf(b) : !a && !b;
    });
    if (!sameBases || boundary.game.outs !== edited.game.outs ||
        boundary.game.ownScore !== edited.game.ownScore || boundary.game.opponentScore !== edited.game.opponentScore) {
      return { conflict: "走者の位置、アウト数、得点が元の打席開始時と合いません。この打席の入力を続けてください。" };
    }
  }
  const {plate} = original.state;
  const inProgress = !!(plate.confirmedPlayCount || plate.pitches.length || plate.result);
  const lineup = correctionLineup(original, edited, cells, firstEditIndex ?? (partial ? count : count - 1), inProgress);
  if ("conflict" in lineup) return lineup;
  const { live } = lineup;
  const log = structuredClone(edited.scoreLog);
  const scores = () => {
    const { own, opponent } = recountScoresFromLog(log);
    return { ownScore: own, opponentScore: opponent };
  };

  // At the live edge there is nothing to replay. Keep lineup changes made
  // after the last play, but take the bases, outs and turn from the correction.
  if (!later.length && !inProgress) {
    const game = { ...live.game, ...edited.game, ...scores(),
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
  const originalEntries = new Map(cells.map(c => [getScoreLogKey(c.entry), c.entry]));
  const changed = new Map(log.map(e => [getScoreLogKey(e), e]));
  const outDelta = edited.game.outs - boundary.game.outs;
  const ownDelta = edited.game.ownScore - boundary.game.ownScore;
  const opponentDelta = edited.game.opponentScore - boundary.game.opponentScore;
  const endsHalf = !sameHalf(boundary, live);
  if (outDelta && endsHalf) return { conflict: "アウトの数が変わり、後の記録と合わせると3アウトで交代できません。" };

  // The original hit and a newly recorded steal can both be play zero.
  // Keep their paths separate in the sheet and in subsequent snapshots.
  const groupPrefix = "play:" + getCurrentScoreLogKey(edited) + ":";
  function shiftPlay(item: Pick<ScoreCellMark, "playGroup">) {
    if (!partial || typeof item.playGroup !== "string" || !item.playGroup.startsWith(groupPrefix)) return;
    const index = Number(item.playGroup.slice(groupPrefix.length));
    if (Number.isInteger(index)) item.playGroup = groupPrefix + (index + partial);
  }
  function shiftOut(mark: ScoreCellMark) {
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
    if (copy.teamKey === getBattingTeamKey(boundary)
        && copy.inning === boundary.game.inning) copy.marks.forEach(shiftOut);
    log.push(copy);
  }

  // Rebase every later snapshot, including the active plate. Otherwise a
  // second edit or the next runner movement would resurrect the old marks.
  const future = [...later.map(c => original.preAtBatSnapshots[c.index]), original.currentAtBatStartSnapshot, asStart(live)];
  const patched = future.map(s => structuredClone(s));
  for (const snap of patched) {
    const game = snap.game;
    game.ownScore += ownDelta;
    game.opponentScore += opponentDelta;
    if (!sameHalf(boundary, snap)) continue;
    game.outs += outDelta;
    if (game.outs >= 3 || game.outs < 0) return { conflict: "アウトの数が変わり、後の打席をそのまま続けられません。" };
    const players = occupants(snap);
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
    replayEarnedRuns(edited, patched, log, inProgress);
  }
  // The replay boundary is after the steal, but reopening this at-bat
  // must start before its first pitch, with the runner still on second.
  if (partial && partialStart) patched[0] = structuredClone(partialStart);
  const final = patched.pop()!;
  const currentAtBatStartSnapshot = patched.pop()!;
  const state = { ...final, game: { ...final.game, ...scores() }, scoreLog: log };
  return { record: { state, preAtBatSnapshots: [...starts, ...patched], currentAtBatStartSnapshot } };
}

// A hit changed to an error can affect other runners as well. Use the same
// virtual-inning calculation as live scoring, stopping at the change of sides.
function replayEarnedRuns(edited: AppState, future: StateSnapshot[], scoreLog: ScoreLogEntry[], inProgress: boolean) {
  const entries = new Map(scoreLog.map(e => [getScoreLogKey(e), e]));
  future[0].game.earnedRunState = structuredClone(edited.game.earnedRunState);
  for (let i = 1; i < future.length; i++) {
    const before = future[i - 1], after = future[i];
    if (!sameHalf(before, after)) break;
    if (i === future.length - 1 && !inProgress) {
      after.game.earnedRunState = before.game.earnedRunState;
      break;
    }
    const key = getCurrentScoreLogKey(before);
    const entry = entries.get(key);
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
      for (const mark of marks) {
        const destination = mark.area;
        if (mark.kind !== "advance" || !destination || destination === "pitch" || destination === "result" ||
            destination === "center" || scored.scoreAdvances.some(a => a.destination === destination)) continue;
        const note = marks.find(m => m.area === destination && m.kind === "note")?.text ?? "";
        scored.scoreAdvances.push({ destination, playGroup: mark.playGroup,
          reason: note === "P" ? "passed-ball" : note.includes("E") ? "error" :
            note === "OB" ? "runner-interference" : note === "IF" ? "catcher-interference" : "hit" });
      }
      state.plate.scoringRunners!.push(scored);
    }
    settleEarnedRuns(state);
    after.game.earnedRunState = state.game.earnedRunState;
  }
}
