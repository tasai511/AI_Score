import { useEffect, useRef, useState, type PointerEvent } from "react";
import { formatJerseyNumber } from "./scoreRules";
import { positionNames } from "./StarterPicker";
import type { Player } from "./types";

type Points = Record<string, {x:number; y:number}>;
export const nameOf = (p: Player) => [formatJerseyNumber(p.jerseyNumber),p.name.trim()].filter(Boolean).join(" ");
export const positionName = (pos: string) => positionNames[Number(pos)] || "";
export const occupied = (p: Player) => !!(nameOf(p) || p.positionNumber);
// More separation between the bases on the narrow half-width field.
// The artwork and the drag targets use the same 1254 x 1380 coordinate space.
export const compactPoints: Points = {
  "position-8": {x:627,y:171}, "position-7": {x:227,y:286}, "position-9": {x:1027,y:286},
  "position-6": {x:388,y:565}, "position-4": {x:866,y:565},
  "position-5": {x:227,y:800}, "position-3": {x:1027,y:800},
  "position-1": {x:627,y:898}, "position-2": {x:627,y:1188}
};

export function BenchMark({selected=false, label}: {selected?:boolean; label?:string}) {
  return <svg className="bench-mark" viewBox="0 0 24 24" focusable="false"
    role={label ? "img" : undefined} aria-label={label} aria-hidden={!label}>
    {selected ? <>
      <circle cx="12" cy="12" r="11.25" fill="currentColor"/>
      <path d="m6.6 12.1 3.7 3.9 7.3-8.1" fill="none" stroke="#ffdf78" strokeWidth="2.5"/>
    </> : <path d="m5.4 12 6.6-6 6.6 6M5.4 19l6.6-6 6.6 6" fill="none" stroke="currentColor" strokeWidth="2.6"/>}
  </svg>;
}

// A blank slot can also be a placement target during a game. Only filled rows can start a drag.
export function BattingStrip({rows,selected=-1,target=-1,allowEmpty=false,onPick,onSwap}: {
  rows: Player[]; selected?: number; target?: number; allowEmpty?:boolean;
  onPick?: (i:number)=>void; onSwap?: (from:number,to:number)=>void;
}) {
  const drag = useRef<{id:number; index:number; x:number; y:number; moved:boolean} | null>(null);
  const ignoreClick = useRef(false);
  const [dragging,setDragging] = useState<{index:number; over:number; offset:number}>();
  function cancel() {
    drag.current = null;
    setDragging(undefined);
  }
  useEffect(()=>{
    if (!onSwap) return;
    window.addEventListener("resize",cancel);
    window.addEventListener("orientationchange",cancel);
    return ()=>{
      window.removeEventListener("resize",cancel);
      window.removeEventListener("orientationchange",cancel);
    };
  },[!!onSwap]);
  function track(e:PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || start.id!==e.pointerId) return;
    const shift = e.clientY-start.y;
    if (!start.moved && Math.hypot(e.clientX-start.x,shift)<5) return;
    start.moved=true;
    let over=-1;
    for (const row of e.currentTarget.parentElement!.querySelectorAll<HTMLElement>("[data-slot]")) {
      const r=row.getBoundingClientRect();
      if (e.clientY>=r.top && e.clientY<r.bottom && e.clientX>=r.left-8 && e.clientX<=r.right+8) {
        over=Number(row.dataset.slot)-1;
        break;
      }
    }
    setDragging({index:start.index,over,offset:shift});
    return over;
  }
  return <section className="setup-starters" aria-label={onSwap ? "打順表" : "打順表（固定）"} data-fixed={!onSwap || undefined}>
    <div className="strip-heading" aria-hidden="true"><span>打</span><span>守</span><span>選手</span></div>
    {rows.slice(0,9).map((p,i)=>{
      const filled=occupied(p);
      const number=formatJerseyNumber(p.jerseyNumber);
      const name=p.name.trim();
      const pos=positionName(p.positionNumber);
      const content = (
        <span className="strip-content">
          <b>{i+1}</b><span className="strip-position">{pos ? pos[0] : ""}</span>
          <span className="strip-player">
            <span className="strip-jersey">{number}</span>
            <strong>{name}</strong>
          </span>
        </span>
      );
      const description = [(i+1)+"番",pos || "守備未定",nameOf(p)||(filled ? "未登録":"空き")].filter(Boolean).join(" ");
      if (!onSwap || !onPick) return <div key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-selected={selected===i||undefined}
        role="group" aria-label={description}>{content}</div>;
      const moving=dragging?.index===i;
      return <button type="button" key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-next={i===target && selected<0 || undefined}
        data-selected={selected===i || undefined}
        data-moving={moving||undefined} data-drop={dragging?.over===i && !moving || undefined}
        aria-label={description+(filled ? " 守備位置と名簿を表示" : allowEmpty ? " この打順に登録" : "")}
        aria-pressed={selected===i} disabled={!filled && !allowEmpty}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0 || drag.current) return;
          ignoreClick.current=false;
          if (!filled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current={id:e.pointerId,index:i,x:e.clientX,y:e.clientY,moved:false};
        }}
        onPointerMove={track}
        onPointerUp={e=>{
          const start=drag.current;
          if (!start || start.id!==e.pointerId) return;
          const to=track(e);
          ignoreClick.current=start.moved;
          cancel();
          if (to!==undefined && to>=0 && to!==i) onSwap(i,to);
        }}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onClick={e=>{
          if (!e.detail || !ignoreClick.current) onPick(i);
          ignoreClick.current=false;
        }}>
        {content}
        {moving && <span aria-hidden="true" className="strip-ghost"
          style={{transform:"translateY("+dragging.offset+"px)"}}>{i+1}　{name || number || pos}</span>}
      </button>;
    })}
  </section>;
}
