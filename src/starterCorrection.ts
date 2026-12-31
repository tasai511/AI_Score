import { assignPosition, batterRecord, exchangePlayers, getBattingTeamKey, getScoreLogKey } from "./scoreRules";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { AppState, BatterRecord, Player, RunnerState, ScoreLogEntry, TeamKey } from "./types";

function orderKey(team: TeamKey) {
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

type Correction = { record: GameRecord; history: AppState[] } | { conflict: string };

export function correctStarters(record: GameRecord, team: TeamKey, rows: Player[], history: AppState[] = []): Correction {
  const key = orderKey(team);
  const original = getStarters(record, team);
  if (rows.length < 9 || new Set(rows.map(p => p.rowId)).size !== rows.length ||
      original.some(p => !rows.some(r => r.rowId === p.rowId))) {
    return { conflict: "訂正前の選手が見つかりません。オーダーを開き直してください。" };
  }
  const frames = [...record.preAtBatSnapshots, record.currentAtBatStartSnapshot, record.state];
  const starters = original.slice(0, 9);
  const byNumber = new Map<string, string>();
  for (const p of record.openingOrders?.[key] ?? []) if (p.jerseyNumber) byNumber.set(p.jerseyNumber, p.rowId);
  for (const frame of frames) {
    for (const p of frame[key]) if (p.jerseyNumber) byNumber.set(p.jerseyNumber, p.rowId);
  }
  function identify(player: BatterRecord) {
    return player.unregisteredId || byNumber.get(player.jerseyNumber) ||
      (player.playerName && original.find(p => p.name === player.playerName)?.rowId);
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
  function correctedOrder(frame: StateSnapshot) {
    const before = frame[key];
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

  function revisePlayer(player: BatterRecord, slot: number, preservePosition = false): BatterRecord {
    const id = identify(player) || starters[slot - 1]?.rowId;
    const next = replacements.get(id);
    if (!next) return player;
    const starter = starters.find(p => p.rowId === id);
    const positionNumber = !preservePosition && starter && player.positionNumber === starter.positionNumber
      ? next.positionNumber : player.positionNumber;
    return batterRecord({ ...next, positionNumber });
  }

  const oldPitcher = starters.find(p => p.positionNumber === "1");
  const newPitcher = rows.find(p => p.positionNumber === "1")?.jerseyNumber ?? "";
  const pitcherChanges = (record.state.lineupChanges ?? []).filter(c => c.team === team && c.after.positionNumber === "1");
  function owner(number: string, at: number, pitch: number) {
    // A relief appearance may start partway through a plate appearance.
    for (let i = pitcherChanges.length - 1; i >= 0; --i) {
      const c = pitcherChanges[i];
      if (c.at < at || (c.at === at && (c.defense?.pitch ?? 0) <= pitch)) {
        return number === c.after.jerseyNumber ? revisePlayer(c.after, c.slot, true).jerseyNumber : number;
      }
    }
    return !number || (oldPitcher && byNumber.get(number) === oldPitcher.rowId) ? newPitcher : number;
  }
  function deliveries(plate: Pick<ScoreLogEntry, "pitchOwners" | "intentionalWalkPitcher">, at: number) {
    return {
      ...(plate.pitchOwners && { pitchOwners: plate.pitchOwners.map((n, pitch) => owner(n, at, pitch)) }),
      ...(plate.intentionalWalkPitcher !== undefined &&
        { intentionalWalkPitcher: owner(plate.intentionalWalkPitcher, at, plate.pitchOwners?.length ?? 0) })
    };
  }
  // A pickoff or steal is written back to the original batter's cell, but
  // belongs to the pitcher on the mound at the time of the out.
  const runnerOuts = new Map<string, { at: number; pitch: number }>();
  [...record.state.scoreLog, record.state.plate].forEach((plate, at) => {
    for (const step of plate.steps ?? []) {
      for (const id of step.outs ?? []) runnerOuts.set(id, { at, pitch: step.between ? step.pitch : Math.max(0, step.pitch - 1) });
    }
  });
  function entry(e: ScoreLogEntry, at: number): ScoreLogEntry {
    if (e.teamKey !== team) {
      const out = runnerOuts.get(getScoreLogKey(e));
      // Both TR runners belong to the pitcher at the first actual play,
      // including a change entered just after automatic placement.
      const firstPlay = at + (e.tieBreakBase === "second" ? 2 : 1);
      return { ...e, ...deliveries(e, at),
        ...(e.tieBreakPitcher !== undefined && { tieBreakPitcher: owner(e.tieBreakPitcher, firstPlay, 0) }),
        marks: e.marks.map(m => m.outPitcher === undefined ? m :
        { ...m, outPitcher: owner(m.outPitcher, out?.at ?? at, out?.pitch ?? Math.max(0, (e.pitchOwners?.length ?? 0) - 1)) }) };
    }
    const { unregisteredId, ...rest } = e;
    return { ...rest, ...revisePlayer(e, e.battingOrder, !!e.pinchHitFor),
      ...(e.pinchHitFor && { pinchHitFor: revisePlayer(e.pinchHitFor, e.battingOrder) }) };
  }
  function snapshot(frame: StateSnapshot, at: number): StateSnapshot {
    const order = correctedOrder(frame);
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const batting = getBattingTeamKey(frame) === team;
    const slot = batting ? game.battingOrder : team === "own" ? game.ownBattingOrder : game.opponentBattingOrder;
    game[team === "own" ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = order[slot - 1]?.jerseyNumber ?? "";
    game[team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"] =
      order.find(p => p.positionNumber === "1")?.jerseyNumber ?? "";
    function runner(r: RunnerState): RunnerState {
      const player = order[r.battingOrder - 1];
      return r.teamKey !== team || !player ? r : { ...r, name: player.name, jerseyNumber: player.jerseyNumber };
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
        if (next) plate.pinchHit = { ...plate.pinchHit, original: { ...original, ...next,
          battingOrder: original.battingOrder, positionNumber: order[slot-1].positionNumber } };
      }
      if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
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
