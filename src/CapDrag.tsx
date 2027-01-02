import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

export type CapSource = {position:string} | {rowId:string};
type Drag = {
  id:number; source:CapSource; root:HTMLElement; handle:HTMLElement;
  x:number; y:number; startX:number; startY:number; image:string; moved:boolean;
};

export function BenchCap({cap}:{cap:string}) {
  return <span className="bench-cap" aria-hidden="true" style={{backgroundImage:cap}}/>;
}

function viewport(root:HTMLElement) {
  const panel=root.closest("dialog");
  const bounds=panel?.getBoundingClientRect();
  return {
    top:panel?.querySelector(".setup-hint")?.getBoundingClientRect().bottom ??
      bounds?.top ?? document.querySelector(".main-tabs")?.getBoundingClientRect().bottom ?? 0,
    bottom:bounds?.bottom ?? window.innerHeight,
    scroller:panel ?? document.scrollingElement
  };
}

// The visible cap, the highlight and the final drop share a single anchor.
// Never flip the cap below the finger near the top edge.
const capLift=51;
type Options = {bench:boolean; canDrop?:(source:CapSource,target:string)=>boolean};
type CapPoint = Pick<Drag,"root"|"source"|"x"|"y">;
export function capPreview(d:CapPoint, options:Options, area:Pick<ReturnType<typeof viewport>,"top"|"bottom">) {
  const {root,source,x}=d;
  const y=d.y-capLift;
  return {x,y,over:destination({root,source,x,y},options,area)};
}
function destination(d:CapPoint, {bench,canDrop}:Options, {top,bottom}:{top:number;bottom:number}) {
  const {root,x,y,source}=d;
  // An outfielder hidden beneath the fixed header must not stop edge scrolling.
  if (y<top || y>bottom) return "";
  const valid=(target:string)=>target && canDrop?.(source,target)!==false ? target : "";
  const contains=(r:DOMRect)=>x>=r.left && x<=r.right && y>=r.top && y<=r.bottom;
  if (bench && "position" in source) {
    const list=root.querySelector(".setup-bench")!;
    const tab=root.querySelector(".roster-switch button")!;
    if (contains(tab.getBoundingClientRect()) ||
        (tab.getAttribute("aria-pressed")==="true" && contains(list.getBoundingClientRect()))) return valid("bench");
    for (const row of root.querySelectorAll<HTMLElement>("[data-slot]")) {
      if (contains(row.getBoundingClientRect())) return valid("slot-"+row.dataset.slot);
    }
  }
  if (!contains(root.querySelector(".defense-ground")!.getBoundingClientRect())) return "";
  let closest="", best=Infinity;
  for (const el of root.querySelectorAll<HTMLElement>("[data-defense-position]")) {
    const r=el.getBoundingClientRect();
    if (r.top+r.height/2<top) continue;
    const distance=Math.hypot(x-r.left-r.width/2,y-r.top-r.height/2);
    if (distance<best && distance<Math.max(28,r.width*.68)) {
      best=distance;
      closest=el.dataset.defensePosition!;
    }
  }
  return "position" in source && closest===source.position ? "" : valid(closest);
}

export function useCapDrag(drop:(source:CapSource,target:string)=>void, options:Options) {
  const start=useRef<Drag|null>(null);
  const frame=useRef(0);
  const suppress=useRef(false);
  const [view,setView]=useState<{x:number;y:number;image:string;over:string;source:CapSource}>();
  function reset() {
    start.current=null;
    cancelAnimationFrame(frame.current);
    frame.current=0;
    setView(undefined);
  }
  useEffect(()=>{
    window.addEventListener("resize",reset);
    window.addEventListener("orientationchange",reset);
    window.addEventListener("blur",reset);
    return ()=>{
      cancelAnimationFrame(frame.current);
      window.removeEventListener("resize",reset);
      window.removeEventListener("orientationchange",reset);
      window.removeEventListener("blur",reset);
    };
  },[]);
  function preview() {
    frame.current=0;
    const d=start.current;
    if (!d || !d.moved) return;
    const {image,handle,root}=d;
    if (!handle.isConnected) return reset();
    const area=viewport(root);
    const point=capPreview(d,options,area);
    setView({...point,image,source:d.source});
    // On a short phone the first outfielder and the last bench player can
    // be more than a screen apart. Scroll only while held against that edge.
    const {top,bottom,scroller}=area;
    const edge=point.y<top+24 ? -1 : d.y>bottom-24 ? 1 : 0;
    if (!edge || point.over) return;
    if (!scroller) return;
    const before=scroller.scrollTop;
    scroller.scrollTop+=edge*7;
    if (scroller.scrollTop!==before) frame.current=requestAnimationFrame(preview);
  }
  function track(e:PointerEvent) {
    const d=start.current;
    if (!d || d.id!==e.pointerId) return;
    d.x=e.clientX;
    d.y=e.clientY;
    if (Math.hypot(d.x-d.startX,d.y-d.startY)>=6) d.moved=true;
    return d;
  }
  function cancel(e:PointerEvent) {
    if (start.current?.id===e.pointerId) reset();
  }
  function bind(source:CapSource) {
    const moving=view?.source;
    const origin=moving && ("position" in source
      ? "position" in moving && moving.position===source.position
      : "rowId" in moving && moving.rowId===source.rowId);
    return {
      "data-cap-handle":true,
      "data-cap-origin":origin || undefined,
      onPointerDown(e:PointerEvent<HTMLElement>) {
        if (!e.isPrimary || e.button!==0 || start.current) return;
        suppress.current=false;
        const handle=e.currentTarget;
        const root=handle.closest<HTMLElement>(".lineup-setup")!;
        const image=getComputedStyle(handle.querySelector(".defense-cap,.bench-cap")!).backgroundImage;
        handle.setPointerCapture(e.pointerId);
        start.current={id:e.pointerId,source,root,handle,image,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,moved:false};
      },
      onPointerMove(e:PointerEvent) {
        if (!track(e)?.moved) return;
        if (!frame.current) frame.current=requestAnimationFrame(preview);
      },
      onPointerUp(e:PointerEvent) {
        const d=track(e);
        if (!d) return;
        suppress.current=d.moved;
        const target=d.moved ? capPreview(d,options,viewport(d.root)).over : "";
        reset();
        if (target) drop(d.source,target);
      },
      onPointerCancel:cancel, onLostPointerCapture:cancel,
      onClickCapture(e:MouseEvent) {
        if (suppress.current && e.detail) {
          e.stopPropagation();
          e.preventDefault();
        }
        suppress.current=false;
      },
      onContextMenu(e:MouseEvent) {e.preventDefault();}
    };
  }
  // Keep the original control mounted for pointer capture. Only its artwork
  // moves, so a cancelled gesture restores it without changing the lineup.
  return {bind,over:view?.over,ghost:view && <span aria-hidden="true" className="cap-ghost"
    style={{backgroundImage:view.image,
      transform:`translate3d(${view.x}px, ${view.y}px, 0) translate(-50%, -50%)`}}>
    {"position" in view.source ? view.source.position : ""}
  </span>};
}
