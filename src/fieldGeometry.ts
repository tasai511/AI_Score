type Point = { x: number; y: number };
type Segment = { from: Point; to: Point };
export type ThrowLine = Segment & { short?: boolean; offset?: Point };

// Separate a return throw (or a leg of a relay) from the hit it retraces.
// Work on the visible shaft, leaving actual fielding and touch points intact.
export function separateThrow(line: ThrowLine, hit: Segment, scale: number): ThrowLine {
  const dx = hit.to.x - hit.from.x;
  const dy = hit.to.y - hit.from.y;
  const length = Math.hypot(dx, dy);
  if (!length || line.short) return line;
  const ux = dx / length;
  const uy = dy / length;
  const project = (p: Point) => (p.x - hit.from.x) * ux + (p.y - hit.from.y) * uy;
  const a = project(line.from);
  const b = project(line.to);
  const overlap = Math.min(length, Math.max(a, b)) - Math.max(0, Math.min(a, b));
  if (overlap < 10 * scale) return line;

  const side = (p: Point) => (p.y - hit.from.y) * ux - (p.x - hit.from.x) * uy;
  const start = side(line.from);
  const end = side(line.to);
  // Leave ordinary crossings and throws that only meet at the fielder alone.
  if (Math.max(Math.abs(start), Math.abs(end)) > 10 * scale ||
      Math.abs(end - start) > .16 * Math.abs(b - a)) return line;
  const sign = Math.abs(start + end) < scale ? (ux < -.05 ? -1 : 1) : Math.sign(start + end);
  const shift = sign * (12 * scale - Math.min(start * sign, end * sign));
  const offset = { x: -uy * shift, y: ux * shift };
  const move = (p: Point) => ({ x: p.x + offset.x, y: p.y + offset.y });
  return { from: move(line.from), to: move(line.to), offset };
}
