import { assignPosition, batterRecord, exchangePlayers, getBattingTeamKey, getScoreLogKey } from "./scoreRules";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { AppState, BatterRecord, Player, RunnerState, ScoreLogEntry, TeamKey } from "./types";

function orderKey(team: TeamKey): "ownOrder" | "opponentOrder" {
  return team === "own" ? "ownOrder" : "opponentOrder";
}

// The opening snapshot owns the slots. Registrations can arrive much later,
// including after a player has already returned to the bench.
export function getStarters(record: GameRecord, team: TeamKey): Player[] {
  const key = orderKey(team);
  const start = record.preAtBatSnapshots[0] ?? record.currentAtBatStartSnapshot;
  let order = record.openingOrders?.[key] ?? start[key];
  const pinch = start.plate.pinchHit;
  if (!record.openingOrders && pinch && getBattingTeamKey(start) === team) {
    order = exchangePlayers(order, order.findIndex(p => p.rowId === pinch.incomingId),
      order.findIndex(p => p.rowId === pinch.original.rowId));
  }
  const live = record.state[key];
  return [...order, ...live.filter(p => !order.some(old => old.rowId === p.rowId))].map((p, i) => ({
    ...(live.find(row => row.rowId === p.rowId) ?? p),
    battingOrder: i < 9 ? String(i + 1) : "",
    positionNumber: i < 9 ? p.positionNumber : ""
  }));
}

type RevisedGame = { record: GameRecord; history: AppState[] };
type Correction = RevisedGame | { conflict: string };
export type PlayerInfoField = "name" | "jerseyNumber" | "batterBox";

function rosterHistory(record: GameRecord, team: TeamKey) {
  const key = orderKey(team);
  const original = getStarters(record, team);
  const frames = [...record.preAtBatSnapshots, record.currentAtBatStartSnapshot, record.state];
  const starters = original.slice(0, 9);
  // Older games only stored a number or a name. Do not infer identity from
  // an ambiguous value (including the first digit of a number being edited).
  const byNumber = new Map<string, string>();
  const byName = new Map<string, string>();
  function remember(index: Map<string, string>, value: string, id: string) {
    if (value) index.set(value, index.has(value) && index.get(value) !== id ? "" : id);
  }
  for (const rows of [record.openingOrders?.[key] ?? [], ...frames.map(frame => frame[key])]) {
    for (const p of rows) {
      remember(byNumber, p.jerseyNumber.trim(), p.rowId);
      remember(byName, p.name.trim(), p.rowId);
    }
  }
  function identify(player: BatterRecord) {
    return player.playerRowId || player.unregisteredId || byNumber.get(player.jerseyNumber) || byName.get(player.playerName);
  }
  return { key, original, frames, starters, byNumber, identify };
}

// Edit the same person in every lineup without replaying or reordering it.
export function editPlayerInfo(record: GameRecord, team: TeamKey, rowId: string, field: PlayerInfoField,
  value: string, history: AppState[] = []): RevisedGame {
  const roster = rosterHistory(record, team);
  const player = roster.original.find(p => p.rowId === rowId);
  if (!player || player[field] === value || (field === "batterBox" && value !== "left" && value !== "right")) {
    return { record, history };
  }
  const next = { ...player, [field]: value };
  const rows = roster.original.map(p => p.rowId === rowId ? next : p);
  return rewriteRecord(record, team, history, roster, rows, new Map([[rowId, next]]), { rowId, field });
}

export function correctStarters(record: GameRecord, team: TeamKey, rows: Player[], history: AppState[] = []): Correction {
  const roster = rosterHistory(record, team);
  const { key, original, frames, starters, identify } = roster;
  if (rows.length < 9 || new Set(rows.map(p => p.rowId)).size !== rows.length ||
      original.some(p => !rows.some(r => r.rowId === p.rowId))) {
    return { conflict: "訂正前の選手が見つかりません。オーダーを開き直してください。" };
  }

  // Assign the replacement by batting slot, never by the new batting order of
  // the old player. Bench players who actually came in keep their own identity.
  const incoming = rows.slice(0, 9).filter(p => !starters.some(old => old.rowId === p.rowId));
  const used = incoming.find(p =>
    frames.some(frame => frame[key].slice(0, 9).some(r => r.rowId === p.rowId)) ||
    record.state.lineupChanges?.some(c => c.team === team && identify(c.after) === p.rowId) ||
    record.state.scoreLog.some(e => e.teamKey === team && identify(e) === p.rowId));
  if (used) return { conflict: (used.name || (used.jerseyNumber ? "背番号" + used.jerseyNumber : "この選手")) +
    "はすでに途中出場しています。交代記録と重なるため、スタメンには入れられません。" };

  const replacements = new Map(starters.map((p, i) => [p.rowId, rows[i]]));
  const outgoing = rows.slice(9).filter(p => starters.some(old => old.rowId === p.rowId));
  for (const p of original.slice(9)) {
    const match = rows.find(row => row.rowId === p.rowId);
    if (match) replacements.set(p.rowId, match.battingOrder ? outgoing.shift()! : match);
  }
  return rewriteRecord(record, team, history, roster, rows, replacements);
}

function rewriteRecord(record: GameRecord, team: TeamKey, history: AppState[], roster: ReturnType<typeof rosterHistory>,
  rows: Player[], replacements: Map<string, Player>, edit?: { rowId: string; field: PlayerInfoField }): RevisedGame {
  const { key, starters, byNumber, identify } = roster;
  function correctedOrder(frame: StateSnapshot) {
    const before = frame[key];
    if (edit) {
      const player = replacements.get(edit.rowId)!;
      return before.map(p => p.rowId === edit.rowId ? { ...p, [edit.field]: player[edit.field] } : p);
    }
    let order = before.map((p, i) => {
      const next = replacements.get(p.rowId) ?? p;
      return { ...next, battingOrder: i < 9 ? String(i+1) : "",
        positionNumber: i < 9 ? rows[i].positionNumber : "" };
    });
    // Added reserves must also be available after a rewind.
    for (const p of rows) if (!order.some(row => row.rowId === p.rowId)) order.push({ ...p });
    // Apply the actual fielding assignments over the corrected opening positions.
    before.slice(0,9).forEach((p, i) => {
      if (p.positionNumber !== starters[i].positionNumber || !starters.some(s => s.rowId === p.rowId)) {
        order = assignPosition(order, i, p.positionNumber);
      }
    });
    return order;
  }

  function revisePlayer(player: BatterRecord, slot: number, preservePosition = false, fallbackId?: string): BatterRecord {
    const id = identify(player) || fallbackId || (!edit && starters[slot - 1]?.rowId);
    if (!id) return player;
    const next = replacements.get(id);
    if (!next) return player;
    if (edit) {
      const updated = { name: player.playerName, jerseyNumber: player.jerseyNumber, batterBox: player.batterBox,
        [edit.field]: next[edit.field] };
      return batterRecord({ ...next, ...updated, positionNumber: player.positionNumber });
    }
    const starter = starters.find(p => p.rowId === id);
    const positionNumber = !preservePosition && starter && player.positionNumber === starter.positionNumber
      ? next.positionNumber : player.positionNumber;
    return batterRecord({ ...next, positionNumber });
  }

  const oldPitcher = starters.find(p => p.positionNumber === "1");
  const newPitcher = rows.find(p => p.positionNumber === "1")?.jerseyNumber ?? "";
  const pitcherChanges = (record.state.lineupChanges ?? []).filter(c => c.team === team && c.after.positionNumber === "1");
  function owner(number: string, at: number, pitch: number) {
    if (edit && edit.field !== "jerseyNumber") return number;
    // A relief appearance may start partway through a plate appearance.
    for (let i = pitcherChanges.length - 1; i >= 0; --i) {
      const c = pitcherChanges[i];
      if (c.at < at || (c.at === at && (c.defense?.pitch ?? 0) <= pitch)) {
        if (edit) return identify(c.after) === edit.rowId ? replacements.get(edit.rowId)!.jerseyNumber : number;
        return number === c.after.jerseyNumber ? revisePlayer(c.after, c.slot, true).jerseyNumber : number;
      }
    }
    if (edit) return oldPitcher?.rowId === edit.rowId ? newPitcher : number;
    return !number || (oldPitcher && byNumber.get(number) === oldPitcher.rowId) ? newPitcher : number;
  }
  function deliveries(plate: Pick<ScoreLogEntry, "pitchOwners" | "intentionalWalkPitcher">, at: number) {
    return {
      ...(plate.pitchOwners && { pitchOwners: plate.pitchOwners.map((n, pitch) => owner(n, at, pitch)) }),
      ...(plate.intentionalWalkPitcher !== undefined &&
        { intentionalWalkPitcher: owner(plate.intentionalWalkPitcher, at, plate.pitchOwners?.length ?? 0) })
    };
  }
  // A runner's out is written back to the original batter's cell. On a
  // completed play (e.g. a double play), use the last plate appearance
  // that started with this runner on base. An explicit step takes priority.
  const runnerOuts = new Map<string, { at: number; pitch: number }>();
  [...record.state.scoreLog, record.state.plate].forEach((plate, at) => {
    const start = record.preAtBatSnapshots[at] ?? record.currentAtBatStartSnapshot;
    for (const runner of Object.values(start.game.runners)) {
      if (runner?.scoreLogKey) {
        runnerOuts.set(runner.scoreLogKey, { at, pitch: Math.max(0, (plate.pitchOwners?.length ?? 0) - 1) });
      }
    }
    for (const step of plate.steps ?? []) {
      for (const id of step.outs ?? []) runnerOuts.set(id, { at, pitch: step.between ? step.pitch : Math.max(0, step.pitch - 1) });
    }
  });
  function entry(e: ScoreLogEntry, at: number): ScoreLogEntry {
    if (e.teamKey !== team) {
      if (edit && edit.field !== "jerseyNumber") return e;
      const out = runnerOuts.get(getScoreLogKey(e));
      // Both TR runners belong to the pitcher at the first actual play,
      // including a change entered just after automatic placement.
      const firstPlay = at + (e.tieBreakBase === "second" ? 2 : 1);
      return { ...e, ...deliveries(e, at),
        ...(e.tieBreakPitcher !== undefined && { tieBreakPitcher: owner(e.tieBreakPitcher, firstPlay, 0) }),
        marks: e.marks.map(m => {
          if (m.outPitcher === undefined) return m;
          // Older saves may not have the runner's scoreLogKey.
          const known = edit && byNumber.get(m.outPitcher);
          const outPitcher = edit && known
            ? (known === edit.rowId ? replacements.get(edit.rowId)!.jerseyNumber : m.outPitcher)
            : owner(m.outPitcher, out?.at ?? at, out?.pitch ?? Math.max(0, (e.pitchOwners?.length ?? 0) - 1));
          return { ...m, outPitcher };
        }) };
    }
    const start = record.preAtBatSnapshots[at];
    const current = start?.[key][e.battingOrder - 1]?.rowId;
    const batter = revisePlayer(e, e.battingOrder, !!e.pinchHitFor, e.pinchHitFor ? start?.plate.pinchHit?.incomingId : current);
    const previous = e.pinchHitFor && revisePlayer(e.pinchHitFor, e.battingOrder, false,
      start?.plate.pinchHit?.original.rowId ?? current);
    if (batter === e && previous === e.pinchHitFor) return e;
    const { unregisteredId, ...rest } = e;
    return { ...rest, ...batter, ...(previous && { pinchHitFor: previous }) };
  }
  function snapshot(frame: StateSnapshot, at: number): StateSnapshot {
    const order = correctedOrder(frame);
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const batting = getBattingTeamKey(frame) === team;
    const slot = batting ? game.battingOrder : team === "own" ? game.ownBattingOrder : game.opponentBattingOrder;
    const batter = order[slot - 1], pitcher = order.find(p => p.positionNumber === "1");
    if (!edit || batter?.rowId === edit.rowId)
      game[team === "own" ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = batter?.jerseyNumber ?? "";
    if (!edit || pitcher?.rowId === edit.rowId)
      game[team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"] = pitcher?.jerseyNumber ?? "";
    function runner(r: RunnerState): RunnerState {
      const player = order[r.battingOrder - 1];
      return r.teamKey !== team || !player || (edit && player.rowId !== edit.rowId) ? r :
        { ...r, name: player.name, jerseyNumber: player.jerseyNumber };
    }
    for (const base of ["first", "second", "third"] as const) {
      const r = game.runners[base];
      if (r) game.runners[base] = runner(r);
    }
    const plate = { ...frame.plate };
    if (!batting) Object.assign(plate, deliveries(plate, at));
    else {
      if (plate.pinchHit) {
        const { original } = plate.pinchHit;
        const next = replacements.get(original.rowId);
        if (next) plate.pinchHit = { ...plate.pinchHit, original: edit ? { ...original, [edit.field]: next[edit.field] } : { ...original, ...next,
          battingOrder: original.battingOrder, positionNumber: order[slot-1].positionNumber } };
      }
      if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
      if (plate.displacedRunners) plate.displacedRunners = plate.displacedRunners.map(runner);
      if (plate.retiredBatter) plate.retiredBatter = { ...plate.retiredBatter, runner: runner(plate.retiredBatter.runner) };
    }
    const lineupChanges = frame.lineupChanges?.map(c => c.team !== team ? c : {
      ...c, before: revisePlayer(c.before, c.slot), after: revisePlayer(c.after, c.slot, true)
    });
    return { ...frame, [key]: order, game, plate, ...(lineupChanges && { lineupChanges }) };
  }
  function live(state: AppState): AppState {
    return { ...snapshot(state, state.scoreLog.length), scoreLog: state.scoreLog.map(entry) };
  }
  const openingOrders = record.openingOrders ?? {
    ownOrder: getStarters(record, "own"), opponentOrder: getStarters(record, "opponent")
  };
  return { record: { ...record, openingOrders: { ...openingOrders, [key]: rows }, state: live(record.state),
    preAtBatSnapshots: record.preAtBatSnapshots.map(snapshot),
    currentAtBatStartSnapshot: snapshot(record.currentAtBatStartSnapshot, record.state.scoreLog.length)
  }, history: history.map(live) };
}
