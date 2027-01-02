import { useEffect, useRef, type PointerEvent } from "react";
import { formatJerseyNumber } from "./scoreRules";
import { positionNames } from "./StarterPicker";
import type { Player } from "./types";

type Points = Record<string, {x:number; y:number}>;
export const nameOf = (p: Player) => [formatJerseyNumber(p.jerseyNumber),p.name.trim()].filter(Boolean).join(" ");
export const positionName = (pos: string) => positionNames[Number(pos)] || "";
export const occupied = (p: Player) => !!(nameOf(p) || p.positionNumber);
// More separation between the bases on the narrow half-width field.
// The artwork and the tap targets use the same 1254 x 1380 coordinate space.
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

// Keep the number and name in one outline only while both are missing.
export function PlayerInfoIcon({kind, known=false}: {
  kind:"position" | "number" | "name" | "player" | "box"; known?:boolean;
}) {
  const person = kind==="name" || kind==="player";
  return <span data-missing={!known ? kind : undefined} data-known={known || undefined}
    className={"strip-missing missing-"+(kind==="player" ? "name combined-player" : kind)} aria-hidden="true">
    {(kind==="number" || kind==="player") && <span className="info-hash">#</span>}
    {(kind==="position" || person) && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      {kind==="position"
        ? <path d="M4 15v-3.5a8 8 0 0 1 16 0V15M12 3V2m-3 12V10q0-5 3-6 3 1 3 6v4M4 15q8-2.5 16 0l2 4.5q0 1-1 1Q12 18 3 20.5q-1 0-1-1Z"/>
        : <><circle cx="12" cy="8" r="4"/><path d="M4 20a8 7 0 0 1 16 0"/></>}
    </svg>}
    {kind==="box" ? "打席" : kind==="player" ? "未登録" : kind==="name" && !known ? "名無し" : null}
  </span>;
}

// A tap selects a batting slot. Only a vertical drag inserts a player.
export function BattingStrip({rows,showUnknown=false,selected=-1,allowEmpty=true,onPick,onInsert,isTarget,move,onPreview}: {
  rows: Player[]; showUnknown?:boolean; selected?: number; allowEmpty?:boolean;
  move?: BattingMove; onPreview?: (move?:BattingMove)=>void;
  isTarget?: (i:number)=>boolean;
  onPick?: (i:number)=>void; onInsert?: (from:number,to:number)=>void;
}) {
  const drag = useRef<{id:number; index:number; y:number; moved:boolean; last:number} | null>(null);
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
    if (!start.moved && Math.abs(e.clientY-start.y)<10) return;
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
    <div className="strip-heading" aria-hidden="true"><span>打</span><span>守</span><span>#</span><span>名前</span></div>
    {rows.slice(0,9).map((p,i)=>{
      const filled=occupied(p);
      const show = filled || showUnknown;
      const number=p.jerseyNumber.trim();
      const name=p.name.trim();
      const pos=positionName(p.positionNumber);
      const content = (
        <span className="strip-content">
          <b data-batting-grip={!!onInsert && filled || undefined}>{i+1}</b>
          <span className="strip-position">{pos ? pos[0] : show && <PlayerInfoIcon kind="position"/>}</span>
          {show && !number && !name
            ? <strong className="strip-player strip-unregistered"><PlayerInfoIcon kind="player"/></strong>
            : <>
              <span className="strip-jersey">{number || (show && <PlayerInfoIcon kind="number"/>)}</span>
              <strong className="strip-player">{name || (show && <PlayerInfoIcon kind="name"/>)}</strong>
            </>}

        </span>
      );
      const description = filled ? [(i+1)+"番",pos || "守備未定",formatJerseyNumber(number) || "背番号未登録",
        name || "名前未登録"].filter(Boolean).join(" ") : (i+1)+"番 空き";
      if (!onPick) return <div key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-selected={selected===i||undefined}
        role="group" aria-label={description}>{content}</div>;
      const moving=move?.to===i;
      const slide=move && (move.to<i && i<=move.previous ? "down" : move.previous<=i && i<move.to ? "up" : undefined);
      return <button type="button" key={i} className="strip-row" data-slot={i+1}
        data-filled={filled||undefined} data-target={isTarget?.(i) || undefined}
        data-selected={selected===i || undefined}
        data-moving={moving||undefined}
        data-slide={slide} data-capturing={move?.from===i || undefined}
        aria-label={description+(!filled && allowEmpty ? " この打順に登録" : "")}
        aria-pressed={selected===i} disabled={!filled && !allowEmpty && move?.from!==i}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0 || drag.current) return;
          ignoreClick.current=false;
          // Only the tab owns this gesture. A swipe over any other column
          // belongs to the browser, even when it crosses into the tab later.
          if (!onInsert || !filled || !(e.target instanceof Element) || !e.target.closest("[data-batting-grip]")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current={id:e.pointerId,index:i,y:e.clientY,moved:false,last:i};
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
