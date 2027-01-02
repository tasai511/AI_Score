import { hasPlayerInfo, hasRosterSpace, maxOrderRows } from "./data";
import { batterRecord, getBattingTeamKey, updateLineup } from "./scoreRules";
import type { AppState, BatterRecord, LineupChange, Player, TeamKey } from "./types";

export type DefenseMove = { position: string; swap: string }
  | { position: string; rowId: string; jerseyNumber?: string; name?: string; reentry?: boolean };
export type DefenseDraft = { selected: string; changes: DefenseMove[] };

// Keep the two sides of an anonymous swap distinct until their batting slots are known.
export function pendingFielders(state: Pick<AppState, "lineupChanges">, team: TeamKey) {
  const current = new Map<string, BatterRecord>();
  for (const c of state.lineupChanges ?? []) {
    if (c.team === team && c.pendingId) current.set(c.pendingId, c.after);
  }
  return current;
}

// A blank row which already appeared in the game is a former player, not
// an empty registration slot. Keep identities distinct even across batting
// and fielding substitutions. Named/numbered former players remain selectable.
export function usedPlayerIds(state: AppState, team: TeamKey) {
  const used = new Set((team === "own" ? state.ownOrder : state.opponentOrder).slice(0,9).map(p=>p.rowId));
  const add = (p?: BatterRecord) => { const id=p?.playerRowId || p?.unregisteredId; if(id)used.add(id); };
  for (const c of state.lineupChanges ?? []) if(c.team===team) { add(c.before);add(c.after); }
  for (const e of state.scoreLog) if(e.teamKey===team) {add(e);add(e.pinchHitFor);}
  if (getBattingTeamKey(state)===team && state.plate.pinchHit) used.add(state.plate.pinchHit.original.rowId);
  return used;
}

// A player who is already defending without a known batting slot is still active.
export function formerPlayers(state: AppState, team: TeamKey) {
  const used = usedPlayerIds(state, team);
  const active = new Set(Object.values(currentDefense(state, team).fielders).map(p => p?.rowId));
  const order = team === "own" ? state.ownOrder : state.opponentOrder;
  return order.slice(9).filter(p => used.has(p.rowId) && !active.has(p.rowId));
}

export function availableBench(state: AppState, team: TeamKey) {
  const pending = [...pendingFielders(state, team).values()];
  const active = new Set(pending.map(p => p.playerRowId));
  const numbers = new Set(pending.map(p => p.jerseyNumber));
  numbers.add(team === "own" ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber);
  const order = team === "own" ? state.ownOrder : state.opponentOrder;
  const space = hasRosterSpace(order);
  const used=usedPlayerIds(state,team);
  const original=getBattingTeamKey(state)===team ? state.plate.pinchHit?.original.rowId : undefined;
  return order.slice(9).filter(p =>
    !p.positionNumber && !active.has(p.rowId) && (!p.jerseyNumber || !numbers.has(p.jerseyNumber)) &&
    (hasPlayerInfo(p) || (space && !used.has(p.rowId)) || p.rowId === original));
}

type Assignment = { slot: number; pendingId: string; before: BatterRecord; player?: Player };
const positions = ["1","2","3","4","5","6","7","8","9"];

function initialDefense(state: AppState, team: TeamKey, draft?: Player[]) {
  const own = team === "own";
  const original = own ? state.ownOrder : state.opponentOrder;
  const order = [...(draft ?? original)];
  const observed = own ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber;
  const pending = [...pendingFielders(state, team)];
  // A draft may have moved either a rostered pitcher or one previously
  // known by number alone. Never recreate that player on the mound.
  const pitcher = draft && (original.some(p => p.positionNumber === "1") ||
    draft.some(p => p.positionNumber && p.jerseyNumber === observed)) ? "" : observed;
  const hats: Record<string, Assignment> = {};
  for (const position of positions) {
    const slot = order.findIndex((p,i) => i < 9 && p.positionNumber === position);
    const prior = pending.find(([,p]) => p.positionNumber === position &&
      (!draft || !draft.some(row => row.rowId === p.playerRowId && row.positionNumber)));
    const pendingId = prior?.[0] ?? team + "-" + (state.lineupChanges?.length ?? 0) + "-" + position;
    const player = slot >= 0 ? order[slot] : order.find(p => p.positionNumber === position) ??
      order.find(p => p.rowId === prior?.[1].playerRowId);
    const before = player ? { ...batterRecord(player), positionNumber:position } :
      { ...batterRecord(), positionNumber:position, jerseyNumber: prior?.[1].jerseyNumber || (position === "1" ? pitcher : "") };
    hats[position] = { slot, pendingId, before, player };
  }
  return { hats, order };
}

function defenseDisplay({ hats, order }: ReturnType<typeof initialDefense>) {
  const fielders: Record<string, Player | undefined> = {};
  const battingOrders: Record<string, number> = {};
  for (const positionNumber of positions) {
    const { slot, before, pendingId, player } = hats[positionNumber];
    if (player) fielders[positionNumber] = { ...player, positionNumber, battingOrder: slot >= 0 ? String(slot + 1) : "" };
    else if (before.jerseyNumber) {
      // Display a known pitcher's name without assigning a slot or recording
      // a substitution. The pending lineage is linked at their first at-bat.
      const known = order.slice(9).find(p => p.jerseyNumber === before.jerseyNumber);
      fielders[positionNumber] = known ? { ...known, positionNumber } : { rowId:pendingId, name:"", battingOrder:"",
        positionNumber, jerseyNumber:before.jerseyNumber, batterBox:before.batterBox };
    }
    if (slot >= 0) battingOrders[positionNumber] = slot + 1;
  }
  return { fielders, battingOrders };
}

// The order tab can show either side, even while that team is batting.
export function currentDefense(state: AppState, team: TeamKey, draft?: Player[]) {
  return defenseDisplay(initialDefense(state, team, draft));
}

export function previewDefense(state: AppState, moves: DefenseMove[]) {
  const team = getBattingTeamKey(state) === "own" ? "opponent" : "own";
  const own = team === "own";
  const { hats, order } = initialDefense(state, team);
  let error = "";
  // A blank jersey can belong to a real former player. Never allocate that
  // identity to a new anonymous substitute, including within the same draft.
  const used = usedPlayerIds(state,team);
  // An anonymous former player may only return by explicitly selecting that
  // same row. Never offer the row as a fresh, unregistered replacement.
  function choices(formerOnly = false) {
    const occupants = Object.values(hats);
    const active = new Set(occupants.map(h => h.player?.rowId));
    const observed = new Set(occupants.filter(h => !h.player).map(h => h.before.jerseyNumber));
    const space = hasRosterSpace(order);
    const bench = order.slice(9).filter(p => !active.has(p.rowId) && (!p.jerseyNumber || !observed.has(p.jerseyNumber)) &&
      (formerOnly ? used.has(p.rowId) : hasPlayerInfo(p) || (space && !used.has(p.rowId))));
    if (formerOnly) return bench;
    if (space && order.length < maxOrderRows && !bench.some(p => !hasPlayerInfo(p))) {
      let n = order.length;
      while (order.some(p => p.rowId === team + "-reserve-" + n)) n++;
      bench.push({ rowId: team + "-reserve-" + n, battingOrder:"", positionNumber:"", name:"", jerseyNumber:"", batterBox:"unknown" });
    }
    return bench;
  }
  // A swap moves the person and their batting slot. A substitute inherits that slot.
  for (const move of moves) {
    const place = hats[move.position];
    if (!place) { error = "守備位置を選んでください。"; break; }
    if ("swap" in move) {
      if (!hats[move.swap]) { error = "入れ替える守備位置を選んでください。"; break; }
      hats[move.position] = hats[move.swap];
      hats[move.swap] = place;
      continue;
    }
    const bench = choices(move.reentry).find(p => p.rowId === move.rowId);
    if (!bench) { error = "控え選手を選び直してください。"; break; }
    const number = bench.jerseyNumber || move.jerseyNumber?.trim() || "";
    if (number && (order.some(p => p.rowId !== bench.rowId && p.jerseyNumber === number) ||
      Object.values(hats).some(h => !h.player && h.before.jerseyNumber === number))) {
      error = "この背番号はすでに登録されています。"; break;
    }
    used.add(bench.rowId);
    const incoming = { ...bench, jerseyNumber:number, name:bench.name || move.name?.trim() || "" };
    let index = order.findIndex(p => p.rowId === bench.rowId);
    if (index < 0) index = order.length;
    if (place.slot >= 0) {
      order[index] = { ...order[place.slot], positionNumber:"", battingOrder:"" };
      order[place.slot] = incoming;
    } else {
      // Until linked, keep this player out of the bench picker without inventing a batting order.
      order[index] = incoming;
    }
    place.player = incoming;
  }
  const { fielders, battingOrders } = defenseDisplay({ hats, order });
  const anonymous: LineupChange[] = [];
  for (const positionNumber of positions) {
    const { slot, before, pendingId, player } = hats[positionNumber];
    if (slot >= 0) {
      order[slot] = { ...order[slot], positionNumber };
    } else if (before.positionNumber !== positionNumber || player?.rowId !== before.playerRowId) {
      // From the first actual change onward, the pending event chain owns
      // this position. Retaining the original marker would put them in twice.
      const from = order.findIndex((p,i) => i >= 9 && p.positionNumber && p.rowId === before.playerRowId);
      if (from >= 9) order[from] = { ...order[from], positionNumber: "" };
      anonymous.push({ team, slot:0, pendingId, before, at:state.scoreLog.length,
        after: player ? batterRecord({ ...player, positionNumber }) : { ...before, positionNumber },
        defense: { inning:state.game.inning, outs:state.game.outs, pitch:state.plate.pitches.length } });
    }
  }
  const next = updateLineup(state, team, order);
  const battingSlot = (own ? state.game.ownBattingOrder : state.game.opponentBattingOrder) - 1;
  next.game[own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = order[battingSlot]?.jerseyNumber ?? "";
  if (anonymous.length) next.lineupChanges = [...(next.lineupChanges ?? []), ...anonymous];
  next.game[own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"] = fielders["1"]?.jerseyNumber ?? "";
  const changed = (next.lineupChanges?.length ?? 0) > (state.lineupChanges?.length ?? 0);
  if (moves.length && !changed && !error) error = "守備位置が元に戻っています。";
  return { fielders, battingOrders, reserves:choices(), former:choices(true), error, next:changed && !error && state.game.gameStarted && !state.game.gameEnded ? next : state };
}

// The pitcher's shortcut must record both halves of a field swap even
// when one of the players has no batting slot yet. Use row IDs so this
// works for a named player without a jersey number as well.
export function swapPendingPitcher(state: AppState, team: TeamKey, player: Player) {
  if (!state.game.gameStarted || state.game.gameEnded || team === getBattingTeamKey(state)) return;
  const { fielders, battingOrders } = previewDefense(state, []);
  const from = positions.find(pos => fielders[pos]?.rowId === player.rowId);
  if (!from || from === "1" || !fielders["1"] || (battingOrders["1"] && battingOrders[from])) return;
  return previewDefense(state, [{ position:"1", swap:from }]).next;
}

// Record a new pitcher without guessing their batting slot. The first
// observation is registration; a subsequent different number is a substitution.
export function observeUnlinkedPitcher(state: AppState, team: TeamKey, number: string): AppState {
  const key = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  if (!number || number === state.game[key] || state.game.gameEnded) return state;
  if (!state.game.gameStarted)
    return { ...state, game: { ...state.game, [key]: number } };
  if (getBattingTeamKey(state) === team) return state;
  const { reserves, fielders } = previewDefense(state, []);
  // An observed starter can move to another position and pitch again
  // before the batting order or the interim pitcher's number is known.
  const active = Object.entries(fielders).find(([, p]) => p?.jerseyNumber === number);
  if (active) return previewDefense(state, [{ position: "1", swap: active[0] }]).next;
  if (!state.game[key] && !fielders["1"])
    return { ...state, game: { ...state.game, [key]: number } };
  const reserve = reserves.find(p => p.jerseyNumber === number) ?? reserves.find(p => !hasPlayerInfo(p));
  if (!reserve) return state;
  return previewDefense(state, [{ position: "1", rowId: reserve.rowId, jerseyNumber: number }]).next;
}

export function observeUnlinkedOpponentPitcher(state: AppState, number: string): AppState {
  return observeUnlinkedPitcher(state, "opponent", number);
}
