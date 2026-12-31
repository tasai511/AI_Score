import { runnerOutTimes } from "./orderCorrection";
import { pendingFielders } from "./defense";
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

// An opponent may have changed positions before anyone knew their batting order.
export function opponentRegistration(state: AppState, player: Player, jersey: string, position: string) {
  const others = state.opponentOrder.filter(p => p.rowId !== player.rowId);
  const pitcher = state.opponentOrder.some(p => p.positionNumber === "1") ? "" : state.game.currentOpponentPitcherJerseyNumber;
  const number = player.jerseyNumber || jersey;
  const field = player.positionNumber || position;
  const pending = [...pendingFielders(state, "opponent")].find(([,p]) =>
    field ? field === p.positionNumber : number && number === p.jerseyNumber);
  const active = pending?.[1];
  const selectedPosition = field || active?.positionNumber || (pitcher && number === pitcher ? "1" : "");
  const unnumberedSub = !!active?.playerRowId && !active.jerseyNumber;
  const incomingNumber = unnumberedSub && jersey !== player.jerseyNumber ? jersey : active?.jerseyNumber;
  const selectedNumber = (active?.playerRowId && player.jerseyNumber ? incomingNumber : number) ||
    active?.jerseyNumber || (selectedPosition === "1" ? pitcher : "");
  let warning = "";
  if (selectedNumber && others.some(p => p.rowId !== active?.playerRowId && p.jerseyNumber === selectedNumber))
    warning = "この背番号はすでに登録されています。";
  else if (selectedPosition && (!/^[1-9]$/.test(selectedPosition) || others.some(p => p.positionNumber === selectedPosition)))
    warning = "この守備位置はすでに登録されています。";
  else if (pitcher && selectedNumber && selectedPosition && (selectedPosition === "1") !== (selectedNumber === pitcher))
    warning = "現在のピッチャーは背番号" + pitcher + "です。";
  else if (active?.jerseyNumber && selectedNumber !== active.jerseyNumber)
    warning = "この守備位置の選手は背番号" + active.jerseyNumber + "です。";
  return { selectedNumber, selectedPosition, warning, pendingId:pending?.[0], unnumberedSub };
}

// Replay only the assignments for this slot. Each snapshot owns its prefix of
// the history, so rewinding across the change still restores the original fielder.
function linkDefense(record: GameRecord, history: AppState[], team: TeamKey, current: Player, pendingId: string, number: string): RevisedGame {
  const key = orderKey(team);
  const own = team === "own";
  const slot = record.state[key].indexOf(current);
  const first = record.state.lineupChanges!.find(c => c.pendingId === pendingId)!;
  const initial = first.before.positionNumber;
  const original = getStarters(record, team);
  const starters = original.map(p => p.rowId === current.rowId ? { ...p, positionNumber:initial } : p);
  function frame(s: StateSnapshot): StateSnapshot {
    let rows = s[key].map((p,i) => i === slot && p.rowId === current.rowId
      ? { ...p, positionNumber:initial } : p);
    const changes = s.lineupChanges?.map(c => {
      if (c.pendingId !== pendingId) return c;
      const { pendingId: _id, ...change } = c;
      const before = batterRecord(rows[slot]);
      if (c.after.playerRowId && rows[slot].rowId !== c.after.playerRowId) {
        const index = rows.findIndex(p => p.rowId === c.after.playerRowId);
        if (index >= 9) rows = exchangePlayers(rows, slot, index);
      }
      rows[slot] = { ...rows[slot], positionNumber:c.after.positionNumber };
      return { ...change, slot:slot+1, before, after:batterRecord(rows[slot]) };
    });
    const game = { ...s.game };
    if (rows[slot].positionNumber === "1" && rows[slot].jerseyNumber)
      game[own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"] = rows[slot].jerseyNumber;
    const batting = getBattingTeamKey(s) === team;
    if ((batting ? game.battingOrder : own ? game.ownBattingOrder : game.opponentBattingOrder) === slot+1)
      game[own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = rows[slot].jerseyNumber;
    return { ...s, game, [key]:rows, ...(changes && {lineupChanges:changes}) };
  }
  const starts = record.preAtBatSnapshots.map(frame);
  function live(s: AppState): AppState {
    return { ...frame(s), scoreLog:s.scoreLog.map((e,i) => {
      if (e.teamKey !== team || e.battingOrder !== slot+1 || e.pinchHitFor) return e;
      const player = starts[i]?.[key][slot];
      if (!player) return e;
      const { unregisteredId, ...rest } = e;
      return { ...rest, ...batterRecord(player) };
    }) };
  }
  const openingOrders = record.openingOrders ?? {
    ownOrder:getStarters(record,"own"), opponentOrder:getStarters(record,"opponent")
  };
  const linked: GameRecord = { ...record, openingOrders:{ ...openingOrders, [key]:starters },
    state:live(record.state), preAtBatSnapshots:starts, currentAtBatStartSnapshot:frame(record.currentAtBatStartSnapshot) };
  const previous = history.map(live);
  // For a substitution the new number belongs to the reserve, never the starter.
  const incoming = linked.state[key][slot];
  const starterNumber = incoming.rowId === current.rowId ? number : first.before.jerseyNumber;
  if (starterNumber && !current.jerseyNumber)
    return editPlayerInfo(linked, team, current.rowId, "jerseyNumber", starterNumber, previous);
  if (current.jerseyNumber && (initial === "1" || linked.state.lineupChanges?.some(
    c => c.team === team && c.slot === slot+1 && c.after.positionNumber === "1"))) {
    // A number could have been registered while the position was still blank.
    return rewriteRecord(linked, team, previous, rosterHistory(linked,team), starters,
      new Map([[current.rowId,current]]), { rowId:current.rowId, field:"jerseyNumber" });
  }
  return { record:linked, history:previous };
}

// Learning a missing position doesn't replace the player or swap any fielders.
export function registerOpponentPlayer(record: GameRecord, rowId: string, jersey: string, position: string,
  history: AppState[] = []): RevisedGame {
  const current = record.state.opponentOrder.slice(0, 9).find(p => p.rowId === rowId);
  const unchanged = { record, history };
  if (!current) return unchanged;
  const { selectedNumber: number, selectedPosition: field, warning, pendingId } = opponentRegistration(record.state, current, jersey, position);
  if (warning) return unchanged;
  if (pendingId && !current.positionNumber) {
    const linked = linkDefense(record, history, "opponent", current, pendingId, number);
    const incoming = linked.record.state.opponentOrder[record.state.opponentOrder.indexOf(current)];
    if (number && incoming.rowId !== current.rowId && !incoming.jerseyNumber) {
      return editPlayerInfo(linked.record, "opponent", incoming.rowId, "jerseyNumber", number, linked.history);
    }
    return linked;
  }

  const result = number && !current.jerseyNumber
    ? editPlayerInfo(record, "opponent", rowId, "jerseyNumber", number, history) : unchanged;
  if (!field || current.positionNumber) return result;
  const roster = rosterHistory(result.record, "opponent");
  const next = { ...current, jerseyNumber: number, positionNumber: field };
  const rows = roster.original.map((p,i) => i < 9 && p.rowId === rowId && !p.positionNumber &&
    !roster.starters.some(s => s.positionNumber === field) ? { ...p, positionNumber: field } : p);
  return rewriteRecord(result.record, "opponent", result.history, roster, rows,
    new Map([[rowId, next]]), { rowId, field: "positionNumber" });
}

export function correctStarters(record: GameRecord, team: TeamKey, rows: Player[], history: AppState[] = []): Correction {
  const roster = rosterHistory(record, team);
  const { key, original, frames, starters, identify } = roster;
  if (rows.length < 9 || new Set(rows.map(p => p.rowId)).size !== rows.length ||
      original.some(p => !rows.some(r => r.rowId === p.rowId))) {
    return { conflict: "訂正前の選手が見つかりません。オーダーを開き直してください。" };
  }
  const unique = (values: string[]) => new Set(values.filter(Boolean)).size === values.filter(Boolean).length;
  if (!unique(rows.map(p => p.jerseyNumber)) || !unique(rows.slice(0,9).map(p => p.positionNumber))) {
    return { conflict: "背番号、守備位置の重複を確認してください。" };
  }
  rows = rows.map((p,i) => ({ ...p, battingOrder: i < 9 ? String(i+1) : "",
    positionNumber: i < 9 ? p.positionNumber : "" }));

  // Assign the replacement by batting slot, never by the new batting order of
  // the old player. Bench players who actually came in keep their own identity.
  const incoming = rows.slice(0, 9).filter(p => !starters.some(old => old.rowId === p.rowId));
  const used = incoming.find(p =>
    frames.some(frame => frame[key].slice(0, 9).some(r => r.rowId === p.rowId)) ||
    record.state.lineupChanges?.some(c => c.team === team && identify(c.after) === p.rowId) ||
    record.state.scoreLog.some(e => e.teamKey === team && identify(e) === p.rowId));
  if (used) return { conflict: (used.name || (used.jerseyNumber ? "背番号" + used.jerseyNumber : "この選手")) +
    "はすでに途中出場しています。交代記録と重なるため、先発には変更できません。" };

  const replacements = new Map(starters.map((p, i) => [p.rowId, rows[i]]));
  const outgoing = rows.slice(9).filter(p => starters.some(old => old.rowId === p.rowId));
  for (const p of original.slice(9)) {
    const match = rows.find(row => row.rowId === p.rowId);
    if (match) replacements.set(p.rowId, match.battingOrder ? outgoing.shift()! : match);
  }
  let result = rewriteRecord(record, team, history, roster, rows, replacements);
  // A correction supplies the opening position, whereas the batter dialog
  // supplies the current one. Follow each unresolved assignment from its start.
  for (const id of pendingFielders(record.state,team).keys()) {
    const first = record.state.lineupChanges!.find(c => c.pendingId === id)!;
    const index = rows.findIndex((p,i) => i < 9 && p.positionNumber === first.before.positionNumber);
    if (index < 0) continue;
    const player = result.record.state[key][index];
    result = linkDefense(result.record, result.history, team, player, id, player.jerseyNumber);
  }
  return result;
}

function rewriteRecord(record: GameRecord, team: TeamKey, history: AppState[], roster: ReturnType<typeof rosterHistory>,
  rows: Player[], replacements: Map<string, Player>, edit?: { rowId: string; field: PlayerInfoField | "positionNumber" }): RevisedGame {
  const { key, starters, byNumber, identify } = roster;
  const rebuilt = new Map<StateSnapshot, Pick<StateSnapshot, "lineupChanges"> & { order: Player[] }>();
  function correctedOrder(frame: StateSnapshot) {
    const before = frame[key];
    if (edit) {
      const player = replacements.get(edit.rowId)!;
      if (edit.field === "positionNumber") {
        if (before.some(p => p.positionNumber === player.positionNumber)) return before;
        return before.map((p,i) => i < 9 && p.rowId === edit.rowId && !p.positionNumber
          ? { ...p, positionNumber: player.positionNumber } : p);
      }
      return before.map(p => p.rowId === edit.rowId ? { ...p, [edit.field]: player[edit.field] } : p);
    }
    const cached = rebuilt.get(frame);
    if (cached) return cached.order;
    let order = before.map((p, i) => {
      const next = replacements.get(p.rowId) ?? p;
      return { ...next, battingOrder: i < 9 ? String(i+1) : "",
        positionNumber: i < 9 ? rows[i].positionNumber : "" };
    });
    // Added reserves must also be available after a rewind.
    for (const p of rows) if (!order.some(row => row.rowId === p.rowId)) order.push({ ...p });
    // Each snapshot contains just the substitutions effective at that time.
    // A pinch runner or hitter inherits the corrected position until a real
    // fielding assignment, including a later return to the original position.
    let prior = order;
    const seen = new Set<number>();
    const assigned = new Map<number,string>();
    const lineupChanges = frame.lineupChanges?.map((c, n, all) => {
      if (c.team !== team || !c.slot) return c;
      const i = c.slot - 1;
      const last = all[n-1];
      // The two sides of a swap share the same pre-change lineup.
      if (!last || last.team !== team || last.at !== c.at || seen.has(i) ||
          last.defense?.pitch !== c.defense?.pitch) {
        prior = order;
        seen.clear();
      }
      seen.add(i);
      const from = prior[i].positionNumber;
      if (c.defense || c.before.positionNumber !== c.after.positionNumber) {
        assigned.set(i, c.after.positionNumber);
        order = assignPosition(order, i, c.after.positionNumber);
      }
      return { ...c,
        before: { ...revisePlayer(c.before, c.slot), positionNumber: from },
        after: { ...revisePlayer(c.after, c.slot, true), positionNumber: order[i].positionNumber } };
    });
    // Older saves may only have a snapshot for a later registration or edit.
    before.slice(0,9).forEach((p, i) => {
      if (p.positionNumber !== (assigned.get(i) ?? starters[i].positionNumber)) {
        order = assignPosition(order, i, p.positionNumber);
      }
    });
    rebuilt.set(frame, { order, lineupChanges });
    return order;
  }

  function revisePlayer(player: BatterRecord, slot: number, preservePosition = false, fallbackId?: string): BatterRecord {
    const id = identify(player) || fallbackId || (!edit && starters[slot - 1]?.rowId);
    if (!id) return player;
    const next = replacements.get(id);
    if (!next) return player;
    if (edit) {
      if (edit.field === "positionNumber") return player.positionNumber ? player : { ...player, positionNumber: next.positionNumber };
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
  const fillingPitcher = edit?.field === "positionNumber" && rows.some(p => p.rowId === edit.rowId && p.positionNumber === "1");
  const pitcherChanges = (record.state.lineupChanges ?? []).filter(c => c.team === team && c.after.positionNumber === "1");
  function owner(number: string, at: number, pitch: number) {
    if (edit && edit.field !== "jerseyNumber" && !fillingPitcher) return number;
    if (fillingPitcher && number) return number;
    if (!edit) {
      const start = record.preAtBatSnapshots[at] ?? record.currentAtBatStartSnapshot;
      const arm = start[key].find(p => p.positionNumber === "1");
      const relief = pitcherChanges.some(c => c.at === at && c.defense && c.defense.pitch > 0 && c.defense.pitch <= pitch);
      if (!relief && (!number || arm?.jerseyNumber === number)) {
        return correctedOrder(start).find(p => p.positionNumber === "1")?.jerseyNumber ?? (arm ? "" : number);
      }
    }
    // A relief appearance may start partway through a plate appearance.
    for (let i = pitcherChanges.length - 1; i >= 0; --i) {
      const c = pitcherChanges[i];
      if (c.at < at || (c.at === at && (c.defense?.pitch ?? 0) <= pitch)) {
        if (edit) return identify(c.after) === edit.rowId ? replacements.get(edit.rowId)!.jerseyNumber : number;
        return number === c.after.jerseyNumber ? revisePlayer(c.after, c.slot, true).jerseyNumber : number;
      }
    }
    if (fillingPitcher) return newPitcher;
    if (edit) return oldPitcher?.rowId === edit.rowId && (!number || number === oldPitcher.jerseyNumber) ? newPitcher : number;
    return !number || (oldPitcher && byNumber.get(number) === oldPitcher.rowId) ? newPitcher : number;
  }
  function deliveries(plate: Pick<ScoreLogEntry, "pitchOwners" | "intentionalWalkPitcher">, at: number) {
    return {
      ...(plate.pitchOwners && { pitchOwners: plate.pitchOwners.map((n, pitch) => owner(n, at, pitch)) }),
      ...(plate.intentionalWalkPitcher !== undefined &&
        { intentionalWalkPitcher: owner(plate.intentionalWalkPitcher, at, plate.pitchOwners?.length ?? 0) })
    };
  }
  const runnerOuts = runnerOutTimes(record);
  function entry(e: ScoreLogEntry, at: number): ScoreLogEntry {
    if (e.teamKey !== team) {
      if (edit && edit.field !== "jerseyNumber" && !fillingPitcher) return e;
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
    let batter = revisePlayer(e, e.battingOrder, !!e.pinchHitFor, e.pinchHitFor ? start?.plate.pinchHit?.incomingId : current);
    let previous = e.pinchHitFor && revisePlayer(e.pinchHitFor, e.battingOrder, false,
      start?.plate.pinchHit?.original.rowId ?? current);
    if (!edit && start) {
      const positionNumber = correctedOrder(start)[e.battingOrder - 1].positionNumber;
      if (previous) previous = { ...previous, positionNumber };
      else batter = { ...batter, positionNumber };
    }
    if (batter === e && previous === e.pinchHitFor) return e;
    const { unregisteredId, ...rest } = e;
    return { ...rest, ...batter, ...(previous && { pinchHitFor: previous }) };
  }
  function snapshot(frame: StateSnapshot, at: number): StateSnapshot {
    const order = correctedOrder(frame);
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const batting = getBattingTeamKey(frame) === team;
    const slot = batting ? game.battingOrder : team === "own" ? game.ownBattingOrder : game.opponentBattingOrder;
    const batter = order[slot - 1];
    let pitcher = order.find(p => p.positionNumber === "1");
    if (!pitcher && edit) {
      const pending = [...pendingFielders(frame, team).values()].find(p => p.positionNumber === "1");
      if (pending?.playerRowId) pitcher = order.find(p => p.rowId === pending.playerRowId);
    }
    if (!edit || batter?.rowId === edit.rowId)
      game[team === "own" ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = batter?.jerseyNumber ?? "";
    if ((!edit && (pitcher || oldPitcher)) || (edit && pitcher?.rowId === edit.rowId))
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
    const lineupChanges = rebuilt.get(frame)?.lineupChanges ?? frame.lineupChanges?.map(c => c.team !== team ? c : {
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
