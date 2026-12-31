import { useLayoutEffect, useRef, useState } from "react";
import type { DefenseMove } from "./defense";

type Point = { x: number; y: number };
type Props = { origins: Record<string, string>; points: Record<string, Point> };

// Each destination has one original hat, or no origin when a reserve enters.
export function defenseOrigins(changes: DefenseMove[]) {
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

type Hat = Point & { radius: number; labels?: DOMRect[] };
type Line = { path: string; start: Point; end: Point };

function clearance({x, y}: Point, hat: Hat) {
  let gap = Math.hypot(x - hat.x, y - hat.y) - hat.radius;
  for (const { left, right, top, bottom } of hat.labels ?? []) {
    gap = Math.min(gap, Math.max(left - x, x - right, top - y, y - bottom));
  }
  return gap;
}

function head({x, y}: Point, toward: Point, size: number) {
  const angle = Math.atan2(toward.y - y, toward.x - x);
  const wing = (offset: number) => `${x + size * Math.cos(angle + offset)} ${y + size * Math.sin(angle + offset)}`;
  return `M${wing(.65)}L${x} ${y}L${wing(-.65)}`;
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
    choice = { start, end,
      path: shaft + head(end, control, size) + (both ? head(start, control, size) : "") };
    if (gap >= 5) break;
  }
  return choice;
}

export function DefenseArrows({ origins, points }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<Line[]>([]);
  useLayoutEffect(() => {
    const layer = svg.current!;
    const ground = layer.closest(".defense-ground")!;
    const buttons = ground.querySelectorAll<HTMLElement>("[data-defense-position]");
    function draw() {
      const { left, top, width, height } = layer.getBoundingClientRect();
      const hats: Record<string, Hat> = {};
      buttons.forEach(button => {
        const pos = button.dataset.defensePosition!;
        const p = points["position-" + pos];
        const labels = Array.from(button.querySelectorAll(".defense-label, .defense-in"), label => {
          const box = label.getBoundingClientRect();
          return new DOMRect(box.x - left, box.y - top, box.width, box.height);
        });
        hats[pos] = {
          x: p.x * width / 1254, y: p.y * height / 1380,
          radius: button.offsetWidth / 2,
          labels
        };
      });
      const lines: Line[] = [];
      const obstacles = Object.values(hats);
      for (const [to, from] of Object.entries(origins)) {
        const both = origins[from] === to;
        if (!from || from === to || (both && from > to)) continue;
        const a = hats[from], b = hats[to];
        if (!width || !height || !a || !b) continue;
        const line = arrow(a, b, both, obstacles.filter(h => h !== a && h !== b));
        if (!line) continue;
        lines.push(line);
        // Keep later connectors off the tips of earlier arrows.
        obstacles.push({ ...line.start, radius: 9 }, { ...line.end, radius: 9 });
      }
      setPaths(lines);
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(layer);
    resize.observe(ground);
    return () => resize.disconnect();
  }, [origins, points]);

  return <svg ref={svg} className="defense-arrows" width="100%" height="100%" aria-hidden="true"
    style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    fill="none" strokeLinecap="round" strokeLinejoin="round">
    {paths.map(({path: d}, i) => <g key={i}>
      <path d={d} stroke="white" strokeWidth="5.5" />
      <path d={d} stroke="var(--defense-color)" strokeWidth="3" />
    </g>)}
  </svg>;
}
