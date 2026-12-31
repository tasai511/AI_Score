import { useLayoutEffect, useRef, useState } from "react";
import type { DefenseMove } from "./defense";

type Point = { x: number; y: number };
type Props = { changes: DefenseMove[]; points: Record<string, Point> };

// Each destination has one original hat, or no origin when a reserve enters.
function origins(changes: DefenseMove[]) {
  const at: Record<string, string> = {};
  for (const move of changes) {
    const p = move.position;
    if ("swap" in move) {
      const q = move.swap;
      [at[p], at[q]] = [at[q] ?? q, at[p] ?? p];
    } else at[p] = "";
  }
  return at;
}

export function changedPositions(changes: DefenseMove[]) {
  return new Set(Object.entries(origins(changes)).filter(([to, from]) => to !== from).map(([to]) => to));
}

type Hat = Point & { radius: number; label?: DOMRect };
type Line = { path: string; start: Point; end: Point; track: Point[]; reserveAt?: string };

function clearance({x, y}: Point, hat: Hat) {
  const gap = Math.hypot(x - hat.x, y - hat.y) - hat.radius;
  if (!hat.label) return gap;
  const { left, right, top, bottom } = hat.label;
  return Math.min(gap, Math.max(left - x, x - right, top - y, y - bottom));
}

function head({x, y}: Point, toward: Point, size: number) {
  const angle = Math.atan2(toward.y - y, toward.x - x);
  const wing = (offset: number) => `${x + size * Math.cos(angle + offset)} ${y + size * Math.sin(angle + offset)}`;
  return `M${wing(.65)}L${x} ${y}L${wing(-.65)}`;
}

// Enter from the bench side (bottom right), or bottom left if crowded.
// When the name sits below the cap, aim at its side so the shaft clears the name.
function reserveArrow(hat: Hat, others: Hat[], bounds: DOMRect, to: string) {
  const labelBelow = hat.label && hat.label.top > hat.y;
  const directions = labelBelow ? [42, 50, 32] : [45, 60, 30, 75, 90];
  let best = -Infinity;
  let choice: Line | undefined;
  for (const side of [1, -1]) {
    for (const length of [hat.radius * 1.05, hat.radius * .7]) {
      for (const degrees of directions) {
        const angle = degrees * Math.PI / 180;
        const aim = labelBelow ? 5 * Math.PI / 180 : angle;
        const tip = {
          x: hat.x + side * (hat.radius + 3) * Math.cos(aim),
          y: hat.y + (hat.radius + 3) * Math.sin(aim)
        };
        const track = Array.from({length: 9}, (_, i) => ({
          x: tip.x + side * length * i / 8 * Math.cos(angle),
          y: tip.y + length * i / 8 * Math.sin(angle)
        }));
        let gap = Infinity;
        for (const p of track) {
          gap = Math.min(gap, p.x - bounds.left, bounds.right - p.x, p.y - bounds.top, bounds.bottom - p.y);
          for (const h of others) gap = Math.min(gap, clearance(p, h));
        }
        if (gap <= best) continue;
        const start = track[track.length - 1];
        best = gap;
        choice = { start, end: tip, track, reserveAt: to,
          path: `M${start.x} ${start.y}L${tip.x} ${tip.y}` + head(tip, start, length * .35) };
        if (gap >= 6) return choice;
      }
    }
  }
  return choice;
}

function arrow(a: Hat, b: Hat, both: boolean, others: Hat[]) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const r = a.radius;
  const length = Math.hypot(dx, dy);
  // Start straight. Bend around intervening hats, or make room between close ones.
  let best = -Infinity;
  let choice: Line | undefined;
  const steps = Math.ceil(length / 3);
  for (const scale of [0, 1.6, -1.6, 2.8, -2.8, 4, -4, 6, -6]) {
    const bend = scale * r / length;
    const curve = (t: number) => ({
      x: a.x + dx * t - dy * bend * 2 * t * (1 - t),
      y: a.y + dy * t + dx * bend * 2 * t * (1 - t)
    });
    // Trim both ends to the hats and their labels, using actual screen pixels.
    const points = Array.from({length: steps + 1}, (_, i) => curve(i / steps));
    const first = points.findIndex(p => clearance(p, a) > 3);
    if (first < 0) continue;
    let last = steps;
    while (last > first && clearance(points[last], b) <= 3) last--;
    if (last <= first) continue;
    const start = points[first], end = points[last];
    const span = Math.hypot(end.x - start.x, end.y - start.y);
    let gap = span - 18;
    for (let i = first; i <= last; i++) {
      for (const h of others) gap = Math.min(gap, clearance(points[i], h));
    }
    if (gap <= best) continue;
    best = gap;

    // Recover the exact quadratic between the trimmed tips from its midpoint.
    const mid = curve((first + last) / (2 * steps));
    const cx = 2 * mid.x - (start.x + end.x) / 2, cy = 2 * mid.y - (start.y + end.y) / 2;
    const control = {x: cx, y: cy};
    const size = Math.min(9, r * .32, span * .32);
    const shaft = `M${start.x} ${start.y}Q${cx} ${cy} ${end.x} ${end.y}`;
    choice = { start, end, track: points.slice(first, last + 1),
      path: shaft + head(end, control, size) + (both ? head(start, control, size) : "") };
    if (gap >= 5) break;
  }
  return choice;
}

export function DefenseArrows({ changes, points }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<Line[]>([]);
  useLayoutEffect(() => {
    const layer = svg.current!;
    const ground = layer.closest(".defense-ground")!;
    const buttons = ground.querySelectorAll<HTMLElement>("[data-defense-position]");
    const at = origins(changes);
    function draw() {
      const { left, top, width, height } = layer.getBoundingClientRect();
      const hats: Record<string, Hat> = {};
      buttons.forEach(button => {
        const pos = button.dataset.defensePosition!;
        const p = points["position-" + pos];
        const box = button.querySelector(".defense-label")?.getBoundingClientRect();
        hats[pos] = {
          x: p.x * width / 1254, y: p.y * height / 1380,
          radius: button.offsetWidth / 2,
          label: box && new DOMRect(box.x - left, box.y - top, box.width, box.height)
        };
      });
      const lines: Line[] = [];
      const obstacles = Object.values(hats);
      for (const [to, from] of Object.entries(at)) {
        const both = at[from] === to;
        if (!from || from === to || (both && from > to)) continue;
        const a = hats[from], b = hats[to];
        if (!width || !height || !a || !b) continue;
        const line = arrow(a, b, both, obstacles.filter(h => h !== a && h !== b));
        if (!line) continue;
        lines.push(line);
        // Keep later connectors off the tips of earlier arrows.
        obstacles.push({ ...line.start, radius: 9 }, { ...line.end, radius: 9 });
      }
      const frame = ground.getBoundingClientRect();
      const x = Math.max(0, frame.left - left), y = Math.max(0, frame.top - top);
      const bounds = new DOMRect(x, y, Math.min(width, frame.right - left) - x, Math.min(height, frame.bottom - top) - y);
      for (const [to, from] of Object.entries(at)) {
        if (from || !width || !height) continue;
        const target = hats[to];
        const nearby = obstacles.filter(h => h !== target);
        if (target.label) nearby.push({ ...target, radius: 0 });
        for (const line of lines) for (const p of line.track) nearby.push({ ...p, radius: 3 });
        const line = reserveArrow(target, nearby, bounds, to);
        if (line) lines.push(line);
      }
      setPaths(lines);
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(layer);
    resize.observe(ground);
    return () => resize.disconnect();
  }, [changes, points]);

  return <svg ref={svg} className="defense-arrows" width="100%" height="100%" aria-hidden="true"
    style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    fill="none" strokeLinecap="round" strokeLinejoin="round">
    {paths.map(({path: d, reserveAt}, i) => <g key={i} data-reserve-at={reserveAt}>
      <path d={d} stroke="white" strokeWidth="5.5" />
      <path d={d} stroke="var(--defense-color)" strokeWidth="3" />
    </g>)}
  </svg>;
}
