import { maxOrderRows } from "./data";
import { batterRecord, getBattingTeamKey, updateLineup } from "./scoreRules";
import type { AppState, BatterRecord, LineupChange, Player, TeamKey } from "./types";

export type DefenseMove = { position: string; swap: string }
  | { position: string; rowId: string; jerseyNumber?: string; name?: string };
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
function usedPlayerIds(state: AppState, team: TeamKey) {
  const used = new Set((team === "own" ? state.ownOrder : state.opponentOrder).slice(0,9).map(p=>p.rowId));
  const add = (p?: BatterRecord) => { const id=p?.playerRowId || p?.unregisteredId; if(id)used.add(id); };
  for (const c of state.lineupChanges ?? []) if(c.team===team) { add(c.before);add(c.after); }
  for (const e of state.scoreLog) if(e.teamKey===team) {add(e);add(e.pinchHitFor);}
  if (getBattingTeamKey(state)===team && state.plate.pinchHit) used.add(state.plate.pinchHit.original.rowId);
  return used;
}

export function availableBench(state: AppState, team: TeamKey) {
  const active = new Set([...pendingFielders(state, team).values()].map(p => p.playerRowId));
  const used=usedPlayerIds(state,team);
  const original=getBattingTeamKey(state)===team ? state.plate.pinchHit?.original.rowId : undefined;
  return (team === "own" ? state.ownOrder : state.opponentOrder).slice(9).filter(p =>
    !active.has(p.rowId) && (p.name || p.jerseyNumber || !used.has(p.rowId) || p.rowId===original));
}

type Assignment = { slot: number; pendingId: string; before: BatterRecord; player?: Player };
const positions = ["1","2","3","4","5","6","7","8","9"];

export function previewDefense(state: AppState, moves: DefenseMove[]) {
  const team = getBattingTeamKey(state) === "own" ? "opponent" : "own";
  const own = team === "own";
  const order = [...(own ? state.ownOrder : state.opponentOrder)];
  const pitcher = own ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber;
  const pending = [...pendingFielders(state, team)];
  const hats: Record<string, Assignment> = {};
  let error = "";
  for (const position of positions) {
    const slot = order.findIndex((p,i) => i < 9 && p.positionNumber === position);
    const prior = pending.find(([,p]) => p.positionNumber === position);
    const pendingId = prior?.[0] ?? team + "-" + (state.lineupChanges?.length ?? 0) + "-" + position;
    const player = slot >= 0 ? order[slot] : order.find(p => p.rowId === prior?.[1].playerRowId);
    const before = player ? { ...batterRecord(player), positionNumber:position } :
      { ...batterRecord(), positionNumber:position, jerseyNumber: prior?.[1].jerseyNumber || (position === "1" ? pitcher : "") };
    hats[position] = { slot, pendingId, before, player };
  }
  // A blank jersey can belong to a real former player. Never allocate that
  // identity to a new anonymous substitute, including within the same draft.
  const used = usedPlayerIds(state,team);
  function choices() {
    const active = new Set(Object.values(hats).map(h => h.player?.rowId));
    const bench = order.slice(9).filter(p => !active.has(p.rowId) &&
      (p.name || p.jerseyNumber || !used.has(p.rowId)));
    if (order.length < maxOrderRows && !bench.some(p => !p.name && !p.jerseyNumber)) {
      bench.push({ rowId: team + "-reserve-" + order.length, battingOrder:"", positionNumber:"", name:"", jerseyNumber:"", batterBox:"right" });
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
    const bench = choices().find(p => p.rowId === move.rowId);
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
  const fielders: Record<string, Player | undefined> = {};
  const anonymous: LineupChange[] = [];
  for (const positionNumber of positions) {
    const { slot, before, pendingId, player } = hats[positionNumber];
    if (player) fielders[positionNumber] = { ...player, positionNumber };
    else if (before.jerseyNumber) fielders[positionNumber] = { rowId:pendingId, name:"", battingOrder:"",
      positionNumber, jerseyNumber:before.jerseyNumber, batterBox:before.batterBox };
    if (slot >= 0) {
      order[slot] = { ...order[slot], positionNumber };
    } else if (before.positionNumber !== positionNumber || player?.rowId !== before.playerRowId) {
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
  return { fielders, reserves:choices(), error, next:changed && !error && state.game.gameStarted && !state.game.gameEnded ? next : state };
}

// Record a new pitcher without guessing their batting slot. The first
// observation is registration; a subsequent different number is a substitution.
export function observeUnlinkedOpponentPitcher(state:AppState,number:string):AppState {
  const previous=state.game.currentOpponentPitcherJerseyNumber;
  if(!previous || previous===number || !state.game.gameStarted || state.game.gameEnded)
    return {...state,game:{...state.game,currentOpponentPitcherJerseyNumber:number}};
  const choices=previewDefense(state,[]).reserves;
  const reserve=choices.find(p=>p.jerseyNumber===number)??choices.find(p=>!p.jerseyNumber&&!p.name);
  if(!reserve)return state;
  return previewDefense(state,[{position:"1",rowId:reserve.rowId,jerseyNumber:number}]).next;
}
