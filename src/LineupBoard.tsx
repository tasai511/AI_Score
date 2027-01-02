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

// A gap is numbered 0..9, so removing the original row first shifts
// the destination back one place when inserting further down the order.
export function insertionIndex(from:number, gap:number) {
  return gap > from ? gap-1 : gap;
}

// A blank slot can also be a placement target during a game. Only filled rows can start a drag.
export function BattingStrip({rows,selected=-1,target=-1,allowEmpty=false,capTarget,onPick,onInsert}: {
  rows: Player[]; selected?: number; target?: number; allowEmpty?:boolean; capTarget?:string;
  onPick?: (i:number)=>void; onInsert?: (from:number,to:number)=>void;
}) {
  const drag = useRef<{id:number; index:number; x:number; y:number; moved:boolean} | null>(null);
  const ignoreClick = useRef(false);
  const [dragging,setDragging] = useState<{index:number; gap:number; offset:number}>();
  function cancel() {
    drag.current = null;
    setDragging(undefined);
  }
  useEffect(()=>{
    if (!onInsert) return;
    window.addEventListener("resize",cancel);
    window.addEventListener("orientationchange",cancel);
    return ()=>{
      window.removeEventListener("resize",cancel);
      window.removeEventListener("orientationchange",cancel);
    };
  },[!!onInsert]);
  function track(e:PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || start.id!==e.pointerId) return;
    const shift = e.clientY-start.y;
    if (!start.moved && Math.hypot(e.clientX-start.x,shift)<5) return;
    start.moved=true;
    let gap=-1;
    for (const row of e.currentTarget.parentElement!.querySelectorAll<HTMLElement>("[data-slot]")) {
      const r=row.getBoundingClientRect();
      const index=Number(row.dataset.slot)-1;
      if (e.clientY>=r.top-(index===0?8:0) && e.clientY<r.bottom+(index===8?8:0) &&
          e.clientX>=r.left-8 && e.clientX<=r.right+8) {
        // At the centre, favour the destination row in the direction of travel.
        gap=index+Number(e.clientY>=r.top+r.height/2+(index<start.index ? 2 : -2));
        break;
      }
    }
    const to=insertionIndex(start.index,gap);
    setDragging({index:start.index,gap:to===start.index ? -1 : gap,offset:shift});
    return to;
  }
  return <section className="setup-starters" aria-label={onInsert ? "打順表" : "打順表（固定）"} data-fixed={!onInsert || undefined}>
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
      if (!onPick) return <div key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-selected={selected===i||undefined}
        role="group" aria-label={description}>{content}</div>;
      const moving=dragging?.index===i;
      return <button type="button" key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-next={i===target && selected<0 || undefined}
        data-selected={selected===i || undefined}
        data-moving={moving||undefined} data-cap-over={capTarget==="slot-"+(i+1) || undefined}
        data-insert={dragging?.gap===i ? "before" : i===8 && dragging?.gap===9 ? "after" : undefined}
        aria-label={description+(filled ? " 守備位置と名簿を表示" : allowEmpty ? " この打順に登録" : "")}
        aria-pressed={selected===i} disabled={!filled && !allowEmpty}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0 || drag.current) return;
          ignoreClick.current=false;
          if (!onInsert || !filled) return;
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
          if (to!==undefined && to>=0 && to!==i) onInsert?.(i,to);
        }}
        onPointerCancel={cancel} onLostPointerCapture={cancel} onContextMenu={e=>{if(onInsert)e.preventDefault();}}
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
