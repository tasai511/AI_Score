import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";

type Drag = { pointer: number; from: string; x: number; y: number; moved: boolean };
type Props = {
  slots: Record<string, number>;
  points: Record<string, {x: number; y: number}>;
  onSwap?: (a: string, b: string) => void;
  onSelect?: (position: string) => void;
  selected?: string;
};

// The badge is a sibling of the cap. Dragging one never starts a position swap.
export function BattingBadges({ slots, points, onSwap, onSelect, selected }: Props) {
  const drag = useRef<Drag | null>(null);
  const [ghost, setGhost] = useState<{x: number; y: number; target: string}>();
  const ignoreClick = useRef(false);
  function cancel() {
    drag.current = null;
    setGhost(undefined);
  }
  useEffect(() => {
    if (!onSwap) return;
    window.addEventListener("resize", cancel);
    window.addEventListener("orientationchange", cancel);
    return () => {
      window.removeEventListener("resize", cancel);
      window.removeEventListener("orientationchange", cancel);
    };
  }, [!!onSwap]);

  function track(e: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (!start || e.pointerId !== start.pointer) return;
    const {clientX:x, clientY:y} = e;
    if (!start.moved && Math.hypot(x - start.x, y - start.y) < 5) return;
    start.moved = true;
    const plot = e.currentTarget.parentElement!;
    let distance = 32;
    let target = "";
    for (const el of plot.querySelectorAll<HTMLElement>("[data-order-at],[data-defense-position]")) {
      const pos = el.dataset.orderAt || el.dataset.defensePosition!;
      if (!slots[pos]) continue;
      const r = el.getBoundingClientRect();
      const d = Math.hypot(x - r.x - r.width / 2, y - r.y - r.height / 2);
      if (d < distance) { distance = d; target = pos; }
    }
    const box = plot.getBoundingClientRect();
    setGhost({ x: x - box.x, y: y - box.y, target });
    return target;
  }

  return <>
    {Object.entries(slots).map(([pos, number]) => {
      if (!number) return null;
      const point = points["position-" + pos];
      if (!point) return null;
      const attrs = {
        className: "field-order-badge",
        "data-order-at": pos, "data-batting-slot": number,
        "data-side": ["5","6","7"].includes(pos) ? "left" : "right",
        style: { left: point.x / 1254 * 100 + "%", top: point.y / 1380 * 100 + "%" }
      };
      return onSwap ? <button key={pos} {...attrs} type="button"
        aria-label={number + "番の打順を入れ替え"} aria-pressed={selected === pos}
        data-drop={ghost?.target === pos && drag.current?.from !== pos || undefined}
        data-dragging={ghost && drag.current?.from === pos || undefined}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0 || drag.current) return;
          ignoreClick.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {pointer:e.pointerId, from:pos, x:e.clientX, y:e.clientY, moved:false};
        }}
        onPointerMove={track}
        onPointerUp={e => {
          if (e.pointerId !== drag.current?.pointer) return;
          const to = track(e);
          ignoreClick.current = drag.current.moved;
          cancel();
          if (to && to !== pos) onSwap(pos, to);
        }}
        onLostPointerCapture={cancel} onPointerCancel={cancel}
        onClick={e => {
          if (!ignoreClick.current || !e.detail) onSelect?.(pos);
          ignoreClick.current = false;
        }}><b>{number}</b></button> :
        <span key={pos} {...attrs} aria-hidden="true"><b>{number}</b></span>;
    })}
    {ghost && drag.current && <span aria-hidden="true" className="field-order-ghost"
      style={{left:ghost.x,top:ghost.y}}>{slots[drag.current.from]}</span>}
  </>;
}
