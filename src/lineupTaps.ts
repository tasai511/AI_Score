import { hasPlayerInfo } from "./data";
import { assignPosition, exchangePlayers } from "./scoreRules";
import type { Player } from "./types";

export type Pick = {slot?:number; pos?:string; reserveId?:string; continuing?:boolean};
type Fielders = Record<string,Player|undefined>;
export type LineupConflict = {slot:number; pos:string; fielder:number};
type Result = {rows?:Player[]; next?:Pick; conflict?:LineupConflict; error?:string};

export const normalizeOrder = (rows:Player[]) =>
  rows.map((p,i)=>({...p, battingOrder:i<9 ? String(i+1) : ""}));

export function swapBattingSlots(rows:Player[],a:number,b:number) {
  if (a<0 || b<0 || a>=9 || b>=9 || a===b) return rows;
  const next=[...rows];
  [next[a],next[b]]=[next[b],next[a]];
  return normalizeOrder(next);
}

export function rowOf(rows:Player[],fielders:Fielders,pick:Pick) {
  return pick.slot ?? rows.findIndex(p=>p.rowId===fielders[pick.pos!]?.rowId);
}

function selected(rows:Player[],fielders:Fielders,pick:Pick) {
  const p=pick.slot!=null ? rows[pick.slot] : fielders[pick.pos!];
  return p && (hasPlayerInfo(p)||p.positionNumber||pick.pos) ? p : undefined;
}

export function canChoose(rows:Player[], fielders:Fielders, pick:Pick|undefined, space:boolean) {
  if (!pick || pick.reserveId) return false;
  const p=selected(rows,fielders,pick);
  if (!p) return space;
  return !hasPlayerInfo(p) || (!!pick.pos&&!pick.continuing);
}

// A field-only player can later take a batting slot. Do not delete either
// player's profile if two independent observations need reconciling.
export function resolveLineup(rows:Player[],{slot,pos,fielder}:LineupConflict,keepFielder:boolean) {
  const next=keepFielder ? exchangePlayers(rows,slot,fielder)
    : rows.map((p,i)=>i===fielder?{...p,positionNumber:""}:p);
  return assignPosition(next,slot,pos);
}

export function tapBoard(rows:Player[],fielders:Fielders,current:Pick|undefined,target:Pick,space:boolean):Result {
  if (!current) return {next:target};
  if (current.reserveId) {
    // Resolve by ID: editing and moving a player can change the row index.
    const index = rows.findIndex(p => p.rowId === current.reserveId);
    const prior = selected(rows,fielders,target);
    // Fill empty or anonymous entries first. Replacing a known player is an
    // explicit field-first operation, except when all nine places are taken.
    if (prior && hasPlayerInfo(prior) && (space || target.slot!=null))
      return {error:space ? "空いている打順か守備をタップ" : "入れ替える守備をタップ"};
    if (!canChoose(rows,fielders,target,space)) return {error:"選手が未定の打順か、入れ替える守備をタップ"};
    return tapReserve(rows,fielders,target,index);
  }
  const byOrder=target.slot!=null;
  if (byOrder ? current.slot===target.slot : current.pos===target.pos) return {};
  // The two facts are already in the draft. Continue recording the next player.
  if (current.slot!=null && current.pos) return {next:target};
  const from=selected(rows,fielders,current);
  if (byOrder ? current.slot!=null : !!current.pos) {
    if (!from || current.continuing) return {next:target};
    if (byOrder) return {rows:swapBattingSlots(rows,current.slot!,target.slot!)};
    const pos=current.pos!, to=target.pos!;
    const other=fielders[to];
    if (!rows.some(p=>p.positionNumber===pos) || (other&&!rows.some(p=>p.positionNumber===to)))
      return {error:"先に打順が分かった選手を打順表と結び付けてください"};
    return {rows:rows.map(p=>p.positionNumber===pos ? {...p,positionNumber:to}
      : p.positionNumber===to ? {...p,positionNumber:pos} : p)};
  }

  const slot=(current.slot??target.slot)!, pos=(current.pos||target.pos)!;
  const batter=rows[slot], fielder=fielders[pos];
  if (batter.positionNumber===pos) return {};
  if (batter.positionNumber || rows.slice(0,9).some(p=>p.positionNumber===pos))
    return {error:"空いている打順か守備を選んでください"};
  if (!fielder && !hasPlayerInfo(batter)) {
    if (!space) return {error:"打順か守備が未定の選手を選んでください"};
    return {rows:assignPosition(rows,slot,pos),next:{slot,pos,continuing:true}};
  }
  if (!fielder) return {rows:assignPosition(rows,slot,pos)};
  const index=rows.findIndex(p=>p.rowId===fielder.rowId);
  if (index>=9) {
    const pair={slot,pos,fielder:index};
    if (hasPlayerInfo(batter) && hasPlayerInfo(fielder)) {
      if (!rows[index].positionNumber) return {error:"交代履歴のある選手です。打順と選手情報を確認してください"};
      return {conflict:pair};
    }
    return {rows:resolveLineup(rows,pair,!hasPlayerInfo(batter)||!rows[index].positionNumber)};
  }
  // A pitcher first observed by jersey number need not have a roster entry yet.
  if (fielder.jerseyNumber && batter.jerseyNumber && batter.jerseyNumber!==fielder.jerseyNumber)
    return {error:"背番号が一致しません。オーダーを確認してください"};
  return {rows:assignPosition(rows.map((p,i)=>i===slot && !p.jerseyNumber
    ? {...p,jerseyNumber:fielder.jerseyNumber} : p),slot,pos)};
}

export function tapReserve(rows:Player[],fielders:Fielders,pick:Pick,index:number):Result {
  if (index<9 || !rows[index] || rows[index].positionNumber || !hasPlayerInfo(rows[index])) return {};
  const at=rowOf(rows,fielders,pick);
  if (at>=0 && at<9) {
    const next=exchangePlayers(rows,at,index);
    return {rows:next,next:next[at].positionNumber ? undefined : {slot:at,continuing:true}};
  }
  const pos=pick.pos!;
  if (fielders[pos] && !rows[at]?.positionNumber) return {error:"先にこの選手の打順を登録してください"};
  return {rows:rows.map((p,i)=>i===index ? {...p,positionNumber:pos}
    : i===at ? {...p,positionNumber:""} : p),next:{pos,continuing:true}};
}
