import { useLayoutEffect, useState } from "react";

// Coordinates are relative to the 1254 × 1380 field artwork, shared with the bases and caps.
type Point = { x: number; y: number };
export type HitZone = Point & {
  key: string;
  name: string;
  kind: "gap" | "landing" | "bt";
  location: string;
  angle?: number;
  /** Visual reference only. The scorer still chooses who picks up the ball. */
  inFrontOf?: 7 | 8 | 9;
};

export const fieldZones: HitZone[] = [
  {key:"gap-left", name:"三遊間", kind:"gap", location:"5・6", x:405, y:668, inFrontOf:7, angle:-24},
  {key:"gap-middle", name:"二遊間", kind:"gap", location:"6・4", x:627, y:680, inFrontOf:8},
  {key:"gap-right", name:"一二塁間", kind:"gap", location:"4・3", x:849, y:668, inFrontOf:9, angle:24},
  {key:"position-7-over", name:"レフトオーバー", kind:"landing", location:"7+", x:260, y:158},
  {key:"position-8-over", name:"センターオーバー", kind:"landing", location:"8+", x:627, y:132},
  {key:"position-9-over", name:"ライトオーバー", kind:"landing", location:"9+", x:994, y:158},
  {key:"left-center", name:"左中間", kind:"landing", location:"7・8", x:438, y:256},
  {key:"right-center", name:"右中間", kind:"landing", location:"8・9", x:816, y:256},
  {key:"left-line", name:"左線", kind:"landing", location:"・7", x:203, y:503},
  {key:"right-line", name:"右線", kind:"landing", location:"9・", x:1051, y:503},
  {key:"bt-left", name:"三塁側バント", kind:"bt", location:"", x:507, y:923},
  {key:"bt-right", name:"一塁側バント", kind:"bt", location:"", x:747, y:923}
];

export function ZoneIcon({zone}: {zone: HitZone}) {
  if (zone.kind === "bt") return <span aria-hidden="true">BT</span>;
  return zone.kind === "gap"
    ? <svg width="32" height="32" viewBox="-16 -16 32 32" aria-hidden="true">
        <path transform={"rotate(" + (zone.angle ?? 0) + ")"} d="M-1.53 -10.95 Q0 -12.65 1.53 -10.95 L9.52 -2.12 Q11.18 -.12 8.5 -.12 H5.25 Q4.1 -.12 4.1 1 V8.6 Q4.1 10.65 2.05 10.65 H-2.05 Q-4.1 10.65 -4.1 8.6 V1 Q-4.1 -.12 -5.25 -.12 H-8.5 Q-11.18 -.12 -9.52 -2.12 Z"/>
      </svg>
    : <svg width="40" height="39" viewBox="-20 -19.5 40 39" aria-hidden="true"><ellipse rx="15" ry="7"/></svg>;
}

export function BallAtPoint({point, picked, left, flight}: {point: Point; picked: boolean; left?: boolean; flight?: "pitch" | "contact"}) {
  return <svg className={"field-ball" + (picked ? " picked" : "") + (flight ? " " + flight + "-flight-ball" : "")} data-left={left || undefined} aria-hidden="true"
    viewBox="-16 -16 32 32" style={{left:point.x, top:point.y}} strokeLinecap="round">
    {!picked && <circle r="14" stroke="#fffdf3" strokeWidth="1.3" fill="#ffd15c"/>}
    <circle r="9.15" fill="#fffdf3" stroke="#163e3a" strokeWidth="1.55"/>
    <path d="M-8 -4C-2.6 -3 -1 4 -2 8M2 -8C1 -1 4 3 8 4" fill="none" stroke="#dd4932" strokeWidth="1.5"/>
  </svg>;
}

// Animate only the artwork. A pitch must never count as a fielding throw.
export function PitchFlight({ delivered, x, pitcherY, catcherY, scale }: {
  delivered: boolean; x: number; pitcherY: number; catcherY: number; scale: number;
}) {
  // A remount (e.g. rotating the phone) should show an already delivered pitch at the catcher.
  const [progress, setProgress] = useState(delivered ? 1 : 0);
  useLayoutEffect(() => {
    if (!delivered || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setProgress(delivered ? 1 : 0);
      return;
    }
    if (progress === 1) return;
    // Start the clock on the first frame, even if updating the score took a while.
    let start: number | undefined;
    let frame: number;
    const move = (now: number) => {
      start ??= now;
      const fraction = Math.min(1, (now - start) / 300);
      setProgress(fraction);
      if (fraction < 1) frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [delivered]);

  const y = pitcherY + 10 * scale + (catcherY - pitcherY) * progress;
  const startY = pitcherY + 14 * scale;
  const endY = y - 12 * scale;
  return <>
    {endY > startY && <svg className="field-play-lines" aria-hidden="true">
      <path className="field-play-line throw pitch-flight-line" markerEnd="url(#field-throw-arrow)"
        d={`M ${x} ${startY} V ${endY}`} />
    </svg>}
    <BallAtPoint point={{x,y}} picked flight="pitch" />
  </>;
}

// Only the artwork waits for contact. The scoring state accepts the next action immediately.
const CONTACT_MS = 160;
export const HIT_START_MS = CONTACT_MS + 24;

export function ContactFlight({ pitcher, home, target, scale, onFinish }: {
  pitcher: Point; home: Point; target: Point; scale: number; onFinish: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  // Moving the anchors during a layout change must not restart the clock.
  const [hitDuration] = useState(() => {
    const distance = Math.hypot(target.x - home.x, target.y - home.y);
    return Math.min(310, Math.max(165, 95 + distance / scale * .72));
  });

  useLayoutEffect(() => {
    let start: number | undefined;
    let frame: number;
    const move = (now: number) => {
      start ??= now;
      const ms = now - start;
      if (ms >= HIT_START_MS + hitDuration) {
        onFinish();
        return;
      }
      setElapsed(ms);
      frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [hitDuration, onFinish]);

  const hit = elapsed >= HIT_START_MS;
  const from = hit ? home : pitcher;
  const to = hit ? target : home;
  const progress = hit ? (elapsed - HIT_START_MS) / hitDuration : Math.min(1, elapsed / CONTACT_MS);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ball = { x: from.x + dx * progress, y: from.y + dy * progress };
  const length = Math.hypot(dx, dy) || 1;
  // Leave room for the ball even on a short hit to the catcher on a small screen.
  const ballGap = Math.min(12 * scale / length, .4);
  const trail = Math.min(progress - ballGap, hit && length > 28 ? 1 - 20 / length : 1);
  return <>
    {trail > 0 && <svg className="field-play-lines" aria-hidden="true">
      <path className={hit ? "field-play-line hit contact-hit-line" : "field-play-line throw contact-pitch-line"}
        markerEnd={hit ? "url(#field-hit-arrow)" : "url(#field-throw-arrow)"}
        d={`M ${from.x} ${from.y} L ${from.x + dx * trail} ${from.y + dy * trail}`} />
    </svg>}
    <BallAtPoint point={ball} picked flight="contact" />
  </>;
}
