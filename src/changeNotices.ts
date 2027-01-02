import type { AppState } from "./types";
import { chargeStrikeoutToPreviousBatter, sameBatter, type PitcherChange } from "./scoreRules";

export type ChangeNotice = { afterPitch:number; text:string };

const positions = ["","ピッチャー","キャッチャー","ファースト","セカンド","サード","ショート","レフト","センター","ライト"];
export function playerLabel(p:{playerName:string;jerseyNumber:string}) {
  return p.playerName?.trim() || (p.jerseyNumber ? "#"+p.jerseyNumber : "未登録");
}

// Match by position, not batting slot: two players may change roles together.
export function changeNotices(state:AppState,index:number,pitchers:PitcherChange[]=[]):ChangeNotice[] {
  const entry = state.scoreLog[index];
  if (!entry || entry.tieBreakBase) return [];
  const result:ChangeNotice[] = [];
  function note(afterPitch:number,text:string) { result.push({afterPitch,text}); }
  const changes = state.lineupChanges ?? [];
  let from = index;
  while (from>0 && state.scoreLog[from-1]?.tieBreakBase) from--;
  const events = changes.filter(c=>c.at>=from && c.at<=index);
  const defense = events.filter(c=>c.team!==entry.teamKey && c.defense?.inning===entry.inning);
  const swap = (before:string,after:string) => before && before!==after ? before+" → "+after : after;
  const order = entry.teamKey==="own" ? state.opponentOrder : state.ownOrder;
  const byNumber = (n?:string) => n ? order.find(p=>p.jerseyNumber===n)?.name.trim() || "#"+n : "";
  const previous = state.scoreLog.slice(0,index).reverse().find(e=>e.teamKey===entry.teamKey && e.pitchOwners?.length);
  for (const {afterPitch,label} of pitchers) {
    const before = afterPitch ? entry.pitchOwners?.[afterPitch-1] : previous?.pitchOwners?.[previous.pitchOwners.length-1];
    note(afterPitch,"ピッチャー交代　"+swap(byNumber(before),label));
  }
  for (const c of defense) {
    const pitch = c.defense!.pitch;
    const pos = c.after.positionNumber;
    const role = positions[Number(pos)];
    if (!role || (pos==="1" && pitchers.some(p=>p.afterPitch===pitch))) continue;
    const sameTime = defense.filter(d=>d.defense!.pitch===pitch);
    if ([...sameTime].reverse().find(d=>d.after.positionNumber===pos)!==c) continue;
    const old = sameTime.find(d=>d.before.positionNumber===pos);
    const title = pos==="1" ? "ピッチャー交代　" : "守備交代　"+role+"　";
    note(pitch, title+swap(old ? playerLabel(old.before) : "",playerLabel(c.after)));
  }
  for (const c of events) {
    if (c.team===entry.teamKey && c.pinchRun)
      note(0,"代走　"+swap(playerLabel(c.before),playerLabel(c.after)));
  }
  const pinch = entry.pinchHitFor;
  if (pinch) note(entry.pinchHitAfterPitch ?? 0,
    "代打　"+entry.battingOrder+"番 "+swap(playerLabel(pinch),playerLabel(entry)));
  else {
    const prior = state.scoreLog.slice(0,index).reverse().find(e=>e.teamKey===entry.teamKey &&
      e.battingOrder===entry.battingOrder && !e.tieBreakBase);
    if (prior && !sameBatter(prior,entry) && changes.some(c=>c.team===entry.teamKey &&
        c.slot===entry.battingOrder && c.at<=index && sameBatter(c.after,entry)))
      note(0,"打者変更　"+entry.battingOrder+"番 "+swap(playerLabel(prior),playerLabel(entry)));
  }
  return result.sort((a,b)=>a.afterPitch-b.afterPitch);
}

export function explainChanges(state:AppState,index:number,pitchers?:PitcherChange[]) {
  const lines = changeNotices(state,index,pitchers).map(({afterPitch,text})=>
    (afterPitch ? afterPitch+"球目の後" : "打席前")+"　"+text);
  if (chargeStrikeoutToPreviousBatter(state.scoreLog[index]))
    lines.push("2ストライクからの交代なので、打数と三振は交代前のバッターに付きます。");
  return lines;
}
