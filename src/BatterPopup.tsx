import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { availableBench, formerPlayers } from "./defense";
import { hasPlayerInfo } from "./data";
import { BatterOrder, ReserveArrow, type OrderEdit } from "./LineupSetup";
import { nameOf } from "./LineupBoard";
import { getBattingTeamKey, getCurrentBattingIndex } from "./scoreRules";
import type { AppState, Player } from "./types";
import "./batter-popup.css";

export type PinchProfile = Pick<Player,"jerseyNumber"|"name"|"batterBox">;

export function BatterPopup({state,register,apply,choose,close,lesson,practiceReady}: {
  state:AppState; register:boolean; apply:OrderEdit["apply"];
  choose:(id:string,profile?:PinchProfile)=>void; close:()=>void;
  lesson?:ReactNode; practiceReady?:(ready:boolean)=>void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const team = getBattingTeamKey(state);
  const slot = getCurrentBattingIndex(state);
  const title = (slot+1)+"番　"+(register ? "オーダー" : "代打を選択");
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    const selected=dialog.querySelector<HTMLElement>(".setup-bench [data-selected]");
    if (selected && selected.getBoundingClientRect().bottom > dialog.getBoundingClientRect().bottom)
      selected.scrollIntoView({block:"nearest"});
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className={"batter-popup lineup-setup "+team+"-order"} aria-label={title}
    onCancel={event=>{event.preventDefault();if(!lesson)close();}}>
    <header className="batter-popup-title">
      <strong>{title}</strong>
      <button type="button" aria-label="閉じる" onClick={close}>×</button>
    </header>
    <div className="batter-popup-body">
      {register ? <BatterOrder state={state} team={team} slot={slot} apply={apply}
        practiceNumber={lesson ? "2" : undefined} practiceReady={practiceReady}/> :
        <PinchBench state={state} choose={choose}/>}
    </div>
    {lesson && <div className="defense-lesson-layer">{lesson}</div>}
  </dialog>;
}

function PinchBench({state,choose}:{state:AppState;choose:(id:string,profile?:PinchProfile)=>void}) {
  const team=getBattingTeamKey(state);
  const rows=team==="own"?state.ownOrder:state.opponentOrder;
  const former=formerPlayers(state,team);
  const used=new Set(former.map(p=>p.rowId));
  const pool=availableBench(state,team).filter(p=>!used.has(p.rowId));
  const bench=pool.filter(hasPlayerInfo);
  const blank=pool.find(p=>!hasPlayerInfo(p));
  const [draft,setDraft]=useState<PinchProfile>({jerseyNumber:"",name:"",batterBox:"right"});
  const duplicate=draft.jerseyNumber && rows.some(p=>p.jerseyNumber===draft.jerseyNumber);
  function choice(p:Player) {
    const original=state.plate.pinchHit?.original.rowId===p.rowId;
    return <button type="button" className="setup-reserve reserve-edit pinch-choice" key={p.rowId}
      data-player={p.rowId} aria-label={(original?"元の打者に戻す":"代打に選択")+" "+(nameOf(p)||"未登録")}
      onClick={()=>choose(p.rowId)}>
      <span className="reserve-up"><ReserveArrow/></span>
      <span className="defense-jersey">{p.jerseyNumber && "#"+p.jerseyNumber}</span>
      <span className="defense-name">{original?"元の打者":p.name || (!p.jerseyNumber && "未登録")}</span>
      <span className="defense-hand" data-box={p.batterBox}>{p.batterBox==="left"?"左":"右"}</span>
    </button>;
  }
  return <>
    <div className="setup-bench-head">控え　{bench.length}人</div>
    <section className="setup-bench" aria-label="控え選手">
      {bench.map(choice)}
      {blank && <div className="setup-reserve reserve-edit" data-unregistered="true">
        <button type="button" className="reserve-up" aria-label="新しい代打を選択" disabled={!!duplicate}
          onClick={()=>choose(blank.rowId,{...draft,name:draft.name.trim()})}><ReserveArrow/></button>
        <label className="jersey-field"><span aria-hidden="true">#</span>
          <input className="order-jersey" inputMode="numeric" autoComplete="off" aria-label="新しい代打の背番号"
            aria-invalid={!!duplicate} value={draft.jerseyNumber}
            onChange={e=>setDraft({...draft,jerseyNumber:e.target.value.normalize("NFKC").replace(/\D/g,"")})}/>
        </label>
        <input className="order-name" aria-label="新しい代打の名前" autoComplete="off" placeholder="名前"
          value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/>
        <button type="button" className="setup-box" data-box={draft.batterBox} aria-label="新しい代打の打席"
          onClick={()=>setDraft({...draft,batterBox:draft.batterBox==="left"?"right":"left"})}>
          <span>{draft.batterBox==="left"?"左":"右"}</span>
        </button>
      </div>}
      {!blank && !bench.length && <span className="roster-empty">控え選手はいません</span>}
    </section>
    {duplicate && <p role="alert">背番号 {draft.jerseyNumber} は登録済みです</p>}
    {!!former.length && <>
      <div className="setup-bench-head">交代済み　{former.length}人</div>
      <section className="setup-bench" aria-label="交代済みの選手">{former.map(choice)}</section>
    </>}
  </>;
}
