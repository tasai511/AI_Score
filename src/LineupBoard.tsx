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

export type BattingMove = {from:number; to:number; previous:number};

// Keep the nine slots fixed. Only the players move, so the row underneath
// the pointer stays the same while its neighbours slide into place.
export function battingIndexAt(y:number, top:number, rowHeight:number) {
  const index=Math.floor((y-top)/rowHeight);
  return index>=0 && index<9 ? index : -1;
}

// A blank slot can also be a placement target during a game. Only filled rows can start a drag.
export function BattingStrip({rows,selected=-1,target=-1,allowEmpty=false,capTarget,onPick,onInsert,move,onPreview}: {
  rows: Player[]; selected?: number; target?: number; allowEmpty?:boolean; capTarget?:string;
  move?: BattingMove; onPreview?: (move?:BattingMove)=>void;
  onPick?: (i:number)=>void; onInsert?: (from:number,to:number)=>void;
}) {
  const drag = useRef<{id:number; index:number; x:number; y:number; moved:boolean; last:number} | null>(null);
  const ignoreClick = useRef(false);
  function cancel() {
    if (!drag.current) return;
    ignoreClick.current=drag.current.moved;
    drag.current = null;
    onPreview?.();
  }
  useEffect(()=>{
    if (!onInsert) return;
    window.addEventListener("resize",cancel);
    window.addEventListener("orientationchange",cancel);
    window.addEventListener("blur",cancel);
    return ()=>{
      window.removeEventListener("resize",cancel);
      window.removeEventListener("orientationchange",cancel);
      window.removeEventListener("blur",cancel);
    };
  },[!!onInsert,onPreview]);
  function track(e:PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || start.id!==e.pointerId) return;
    if (!start.moved && Math.hypot(e.clientX-start.x,e.clientY-start.y)<5) return;
    const r=e.currentTarget.getBoundingClientRect();
    const to=e.clientX<r.left || e.clientX>=r.right ? -1 :
      battingIndexAt(e.clientY,r.top-start.index*r.height,r.height);
    if (!start.moved || to!==start.last) {
      onPreview?.(to<0 ? undefined : {from:start.index,to,previous:start.last<0 ? start.index : start.last});
      start.last=to;
      start.moved=true;
    }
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
      const moving=move?.to===i;
      const slide=move && (move.to<i && i<=move.previous ? "down" : move.previous<=i && i<move.to ? "up" : undefined);
      return <button type="button" key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-next={i===target && selected<0 || undefined}
        data-selected={selected===i || undefined}
        data-moving={moving||undefined} data-cap-over={capTarget==="slot-"+(i+1) || undefined}
        data-slide={slide} data-capturing={move?.from===i || undefined}
        aria-label={description+(filled ? " 守備位置と名簿を表示" : allowEmpty ? " この打順に登録" : "")}
        aria-pressed={selected===i} disabled={!filled && !allowEmpty && move?.from!==i}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0 || drag.current) return;
          ignoreClick.current=false;
          if (!onInsert || !filled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current={id:e.pointerId,index:i,x:e.clientX,y:e.clientY,moved:false,last:i};
        }}
        onPointerMove={track}
        onPointerUp={e=>{
          const start=drag.current;
          if (!start || start.id!==e.pointerId) return;
          const to=track(e);
          cancel();
          if (to!==undefined && to>=0 && to!==start.index) onInsert?.(start.index,to);
        }}
        onPointerCancel={e=>{if (drag.current?.id===e.pointerId) cancel();}}
        onLostPointerCapture={e=>{if (drag.current?.id===e.pointerId) cancel();}} onContextMenu={e=>{if(onInsert)e.preventDefault();}}
        onClick={e=>{
          if (!e.detail || !ignoreClick.current) onPick(i);
          ignoreClick.current=false;
        }}>
        {content}
      </button>;
    })}
  </section>;
}
