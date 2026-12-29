import type { HitType, RunnerDestination, ScoreCellMark, ScorePlayGroup } from "./types";

// These are the outer perimeter tracks of the score cell (viewBox 1382 x 1025).
// Each destination corresponds to an entire quarter of the perimeter, not a
// short mark in the middle of a side. Preserve the existing rounded continuation
// line style, and leave a gap only at the ends of each independent play.
const RADIUS = 90;
const RIGHT_X = 1270;
const TOP_Y = 80;
const LEFT_X = 450;
const BOTTOM_Y = 960;
const FIRST_Y = 510;
const SECOND_X = 856;
const THIRD_Y = 510;
const HOME_X = 856;
const SIDE_GAP = 90;
const HORIZONTAL_GAP = 64;

function buildAdvanceRunD(runAreas: RunnerDestination[]) {
  const parts: string[] = [];

  runAreas.forEach((area, index) => {
    const startsRun = index === 0;
    const endsRun = index === runAreas.length - 1;

    if (area === "second") {
      // First -> second: right-hand side, then around the upper-right corner.
      parts.push(
        `M ${RIGHT_X} ${FIRST_Y - SIDE_GAP}`,
        `L ${RIGHT_X} ${TOP_Y + RADIUS}`,
        `Q ${RIGHT_X} ${TOP_Y} ${RIGHT_X - RADIUS} ${TOP_Y}`,
        `L ${SECOND_X + (endsRun ? HORIZONTAL_GAP : 0)} ${TOP_Y}`
      );
    } else if (area === "third") {
      // Second -> third: top edge, then around the upper-left corner.
      if (startsRun) parts.push(`M ${SECOND_X - HORIZONTAL_GAP} ${TOP_Y}`);
      parts.push(
        `L ${LEFT_X + RADIUS} ${TOP_Y}`,
        `Q ${LEFT_X} ${TOP_Y} ${LEFT_X} ${TOP_Y + RADIUS}`,
        `L ${LEFT_X} ${THIRD_Y - (endsRun ? SIDE_GAP : 0)}`
      );
    } else if (area === "home") {
      // Third -> home: left edge, then around the lower-left corner.
      if (startsRun) parts.push(`M ${LEFT_X} ${THIRD_Y + SIDE_GAP}`);
      parts.push(
        `L ${LEFT_X} ${BOTTOM_Y - RADIUS}`,
        `Q ${LEFT_X} ${BOTTOM_Y} ${LEFT_X + RADIUS} ${BOTTOM_Y}`,
        `L ${HOME_X - HORIZONTAL_GAP} ${BOTTOM_Y}`
      );
    }
  });

  return parts.join(" ");
}

// Advances only chain into one bent stroke when the SAME play carried the runner through
// multiple bases at once; each leg rounds its own corner. Advances made on separate plays draw as separate strokes even
// if the areas are adjacent, including moves confirmed separately under one batter.
// Legacy groups can still be numeric batting orders.
export function buildLaterAdvancePathD(entries: { area: RunnerDestination; group?: ScorePlayGroup }[]) {
  const order: RunnerDestination[] = ["second", "third", "home"];
  const byArea = new Map(entries.map((entry) => [entry.area, entry.group]));
  const runs: RunnerDestination[][] = [];
  let currentRun: RunnerDestination[] = [];
  let currentGroup: ScorePlayGroup | undefined | symbol = Symbol("none");

  order.forEach((area) => {
    if (!byArea.has(area)) {
      if (currentRun.length) runs.push(currentRun);
      currentRun = [];
      currentGroup = Symbol("none");
      return;
    }
    const group = byArea.get(area);
    if (currentRun.length && group === currentGroup) {
      currentRun.push(area);
    } else {
      if (currentRun.length) runs.push(currentRun);
      currentRun = [area];
      currentGroup = group;
    }
  });
  if (currentRun.length) runs.push(currentRun);

  return runs.map((run) => buildAdvanceRunD(run)).join(" ");
}



/** Scorebook fly marks: a visible arc over the full label (including F on a foul fly).
 * Numeric legacy marks without metadata keep their existing arc; new explicitly
 * non-fly outs must never acquire an arc just because the label is one digit.
 */
export function getFlyOutArcPath(mark: ScoreCellMark): string | undefined {
  if (mark.kind !== "fielderOut" || mark.flyOut === false || !/^F?[1-9]$/.test(mark.text)) return undefined;
  const halfWidth = mark.text.startsWith("F") ? 118 : 76;
  return `M ${-halfWidth} -96 Q 0 -218 ${halfWidth} -96`;
}

/** RBI numbers are stored as Unicode circled digits for compatibility. Draw the
 * numeral and its outline separately so the ring is not tied to the font weight. */
export function getRbiNumber(mark: ScoreCellMark): number | undefined {
  if (mark.kind !== "note" || mark.area !== "home" || !/^[①-⑳]$/.test(mark.text)) return undefined;
  return mark.text.charCodeAt(0) - 0x2460 + 1;
}

/** Existing outfield target = ordinary hit; over target = beyond that fielder.
 * There is no input for a foul-line or between-fielders landing point.
 * An explicitly confirmed home run uses the federation's red arc instead. */
export function getHitLocationDecoration(mark: ScoreCellMark, hitType: HitType = "") {
  if (mark.kind !== "hitLocation" || !/^[1-9]$/.test(mark.text)) return undefined;
  if (/^[1-6]$/.test(mark.text)) return "infield";
  if (hitType === "home-run") return "home-run";
  return mark.over === true ? "over" : mark.over === false ? "front" : undefined;
}

/** New records distinguish the actual advance reason from hit paths. For
 * legacy first-base marks, only an explicit non-hit result is sufficient. */
export function isNonHitAdvance(mark: ScoreCellMark, marks: ScoreCellMark[]) {
  if (mark.kind !== "advance" || mark.arrow) return false;
  if (mark.nonHit !== undefined) return mark.nonHit;
  return mark.area === "first" && marks.some((entry) =>
    entry.kind === "result" && /^(B|HP|IB|CI|IF|OB|E|[1-9]E|[1-9]E-[1-9]|Fc)$/i.test(entry.text)
  );
}

// Shared layout for the four scoring sectors in the 1382 × 1025 template.
// The labels are packed into the WHITE space outside the dotted center diamond;
// an own-base diagonal or rounded continuation also reserves its stroke area.
export type ScoreMarkArea = RunnerDestination | "center";

export type ScoreMarkLine = { text: string; y: number; fontSize: number; textLength?: number; strokeWidth?: number; reversedK?: boolean };
export type ScoreMarkVisual = {
  mark: ScoreCellMark;
  area: ScoreMarkArea;
  width: number;
  height: number;
  lines: ScoreMarkLine[];
  decoration?: "fly" | "front" | "over" | "infield" | "home-run" | "rbi" | "score";
  rbiNumber?: number;
};

export type ScoreMarkPlacement = ScoreMarkVisual & { x: number; y: number; scale: number };

const CELL_CENTER = { x: 856, y: 510 };
const LABEL_GAP = 26;

// The first-base stroke is the chord closing the red loop around the fielder.
export const FIRST_BASE_LINE = { x1: 856, y1: 955, x2: 1315, y2: 510 };
const dx = FIRST_BASE_LINE.x2 - FIRST_BASE_LINE.x1;
const dy = FIRST_BASE_LINE.y2 - FIRST_BASE_LINE.y1;
const length = Math.hypot(dx, dy);
const radius = 166;
const distance = 96;
const halfChord = Math.sqrt(radius ** 2 - distance ** 2);
const offsetX = -dy * distance / length;
const offsetY = dx * distance / length;
const chordX = dx * halfChord / length;
const chordY = dy * halfChord / length;
export const INFIELD_ARC = `M ${-offsetX - chordX} ${-offsetY - chordY} A ${radius} ${radius} 0 1 0 ${chordX - offsetX} ${chordY - offsetY}`;

function placeInfieldHit(visual: ScoreMarkVisual, others: ScoreMarkVisual[], slash: boolean) {
  // Slide the loop toward first base while keeping its chord on the hit line.
  const out = others.length === 1 && others[0].mark.kind === "fielderOut" ? others[0].mark.text : "";
  const tag = out === "T.O";
  const withThrow = /^[1-9](?:-[1-9])+ T\.O$/.test(out);
  let along = 0.5, scale = slash ? 0.74 : 1;
  if (tag) {
    along = slash ? 0.68 : 0.635;
    scale = slash ? 0.68 : 0.78;
    // Lower just the standalone T.O ink, leaving the loop and label scale fixed.
    others[0].lines[0].y = 38;
  } else if (withThrow) {
    along = 0.737;
    scale = 0.59;
  } else if (others.length) {
    along = 0.715;
    scale = 0.49;
  }
  const digit = tag || withThrow ? { text: visual.mark.text, y: 21, fontSize: 206 } : visual.lines[0];
  const loop = { ...visual, scale, lines: [digit],
    x: FIRST_BASE_LINE.x1 + dx * along + offsetX * scale,
    y: FIRST_BASE_LINE.y1 + dy * along + offsetY * scale };
  // T.O is outlined and painted last, so only the digit needs clearance.
  // Half the tallest Yomogi digit including the 1.08 ink scale is < 0.41 em.
  const clearance = tag ? (digit.y + digit.fontSize * 0.41) * scale + 4 : visual.height * scale / 2 + (withThrow ? 4 : 14);
  return { loop, minV: loop.y - CELL_CENTER.y + clearance };
}

// Use conservative glyph widths so the fit also works with iOS/Android fonts.
// Geometry includes extra allowance for the white outline of fielder marks.
function labelWidth(line: ScoreMarkLine) {
  if (line.textLength) return line.textLength + 6 + (line.strokeWidth ?? 0);
  const units = Array.from(line.text).reduce((sum, char) => {
    if (char === " " || char === "." || char === "I" || char === "l") return sum + 0.4;
    if (char === "-" || char === "(" || char === ")") return sum + 0.48;
    if (/[0-9]/.test(char)) return sum + 0.7;
    if (/[MW]/.test(char)) return sum + 0.98;
    if (/^[A-Z]$/.test(char)) return sum + 0.81;
    return sum + 1;
  }, 0);
  return Math.max(44, units * line.fontSize + (line.strokeWidth ?? 0) + 16);
}

export function getScoreMarkVisual(mark: ScoreCellMark, hitType: HitType = ""): ScoreMarkVisual | undefined {
  if (mark.kind === "pitch" || mark.kind === "advance") return undefined;
  const area = mark.kind === "out" || mark.kind === "score" ? "center" :
    mark.kind === "hitLocation" ? "first" :
    mark.area === "second" || mark.area === "third" || mark.area === "home" || mark.area === "center" ? mark.area : "first";
  const make = (
    lines: ScoreMarkLine[],
    height: number,
    minWidth = 0,
    decoration?: ScoreMarkVisual["decoration"],
    rbiNumber?: number
  ): ScoreMarkVisual => ({
    mark, area, lines, height, width: Math.max(minWidth, ...lines.map(labelWidth)),
    ...(decoration ? { decoration } : {}),
    ...(rbiNumber !== undefined ? { rbiNumber } : {})
  });

  if (mark.kind === "score") return make([], 188, 188, "score");
  if (mark.kind === "out") {
    // I / II / III should be the same height, not shrink as the count rises.
    // Reserve the widest count's box for each one; the text remains Roman.
    const visual = make([{ text: mark.text, y: 0, fontSize: 240 }], 278);
    return /^I{1,3}$/.test(mark.text) ? { ...visual, width: 246 } : visual;
  }
  const rbiNumber = getRbiNumber(mark);
  if (rbiNumber !== undefined) {
    return make([{ text: String(rbiNumber), y: 0, fontSize: rbiNumber > 9 ? 105 : 144 }], 203, 203, "rbi", rbiNumber);
  }
  if (mark.kind === "hitLocation") {
    const decoration = getHitLocationDecoration(mark, hitType);
    if (decoration === "infield") {
      const diameter = 2 * radius + 20;
      return make([{ text: mark.text, y: 10, fontSize: 192 }], diameter, diameter, decoration);
    }
    if (decoration === "front" || decoration === "over") {
      return make([{ text: mark.text, y: decoration === "front" ? -31 : 31, fontSize: 168, strokeWidth: 12 }], 234, 140, decoration);
    }
    if (decoration === "home-run") return make([{ text: mark.text, y: 35, fontSize: 168, strokeWidth: 12 }], 268, 184, decoration);
    return make([{ text: mark.text, y: 0, fontSize: 168, strokeWidth: 12 }], 160);
  }
  if (!mark.text) return undefined;

  // Keep the saved result code stable. A reversed K with a tick denotes reaching first.
  if (mark.text === "振逃") return make([{ text: "K", reversedK: true, y: 0, fontSize: 205 }], 230, 232);
  // Fit the ink height and a fixed SVG advance width into the diagonal wedge.
  if (/^[1-9](?:E-[1-9]|-[1-9]A?E)$/.test(mark.text)) {
    const long = mark.text.length > 4;
    return make([{ text: mark.text, y: 0, fontSize: long ? 137 : 150, textLength: long ? 286 : 276 }], long ? 118 : 128);
  }
  if (/^[1-9]E$/.test(mark.text)) {
    return make([{ text: mark.text, y: 0, fontSize: 190, textLength: 222 }], 168);
  }
  if (mark.kind === "fielderOut") {
    if (getFlyOutArcPath(mark)) {
      return make([{ text: mark.text, y: 35, fontSize: 186, strokeWidth: 12 }], 270, mark.text.startsWith("F") ? 268 : 184, "fly");
    }
    if (mark.text === "K 2-3") {
      return make([{ text: "K", reversedK: true, y: -66, fontSize: 208, strokeWidth: 12 }, { text: "2-3", y: 91, fontSize: 116, strokeWidth: 9 }], 335);
    }
    if (/^CS(?: [1-9](?:-[1-9])+)?$/.test(mark.text)) {
      const chain = mark.text.startsWith("CS ") ? mark.text.slice(3) : "";
      if (!chain) return make([{ text: "CS", y: 0, fontSize: 165, strokeWidth: 10 }], 178);
      return make([{ text: "CS", y: -67, fontSize: 160, strokeWidth: 10 }, { text: chain, y: 75, fontSize: chain.length > 5 ? 94 : 112, strokeWidth: 9 }], 290);
    }
    if (/^[1-9](?:-[1-9])+ T\.O$/.test(mark.text)) {
      return make([{ text: mark.text.slice(0, -4), y: -68, fontSize: 138, strokeWidth: 10 }, { text: "T.O", y: 70, fontSize: 112, strokeWidth: 9 }], 285);
    }
    const fontSize = mark.text === "K" ? 230 : mark.text === "SK" ? 210 : /^[1-9]-[1-9]$/.test(mark.text) ? 198 : mark.text.length > 4 ? 135 : 165;
    return make([{ text: mark.text, y: 0, fontSize, strokeWidth: 12 }], fontSize + 20);
  }

  const fontSize = mark.text === "l" ? 190 :
    area === "home" && /^\d{1,2}$/.test(mark.text) ? 195 :
    /^\(\d{1,2}\)$/.test(mark.text) ? 150 :
    mark.kind === "result" ? 178 : 145;
  return make([{ text: mark.text, y: 0, fontSize }], fontSize + 12);
}

type ScoreLayoutRow = {
  items: { visual: ScoreMarkVisual; offsetX: number }[];
  width: number;
  height: number;
  offset: number;
};

function groupRows(visuals: ScoreMarkVisual[], pairNotes = false): ScoreLayoutRow[] {
  const rows: ScoreLayoutRow[] = [];
  const plainNote = (visual: ScoreMarkVisual) => visual.mark.kind === "note" && !visual.decoration;
  for (let i = 0; i < visuals.length; i++) {
    const first = visuals[i];
    const second = visuals[i + 1];
    if (pairNotes && second && plainNote(first) && plainNote(second)) {
      const width = first.width + LABEL_GAP + second.width;
      rows.push({
        items: [
          { visual: first, offsetX: -width / 2 + first.width / 2 },
          { visual: second, offsetX: width / 2 - second.width / 2 }
        ],
        width, height: Math.max(first.height, second.height), offset: 0
      });
      i++;
    } else {
      rows.push({ items: [{ visual: first, offsetX: 0 }], width: first.width, height: first.height, offset: 0 });
    }
  }
  const verticalGap = visuals.length >= 3 || visuals[0]?.area === "center" ? 48 : LABEL_GAP;
  const height = rows.reduce((sum, row) => sum + row.height, 0) + Math.max(0, rows.length - 1) * verticalGap;
  let top = -height / 2;
  for (const row of rows) {
    row.offset = top + row.height / 2;
    top += row.height + verticalGap;
  }
  return rows;
}

// A return to an occupied base shares its corner with the original reach.
// Use the actual glyph bounds and reserve more ink for the throw than "T.O".
function pickoffVisual(visual: ScoreMarkVisual): ScoreMarkVisual {
  const tag = visual.mark.text.endsWith(" T.O");
  const lines = [{ text: visual.mark.text.slice(0, 3), y: tag ? -54 : 0, fontSize: 244, textLength: 282, strokeWidth: 11 }];
  if (tag) lines.push({ text: "T.O", y: 107, fontSize: 114, textLength: 163, strokeWidth: 8 });
  return { ...visual, lines, height: tag ? 316 : 218, width: labelWidth(lines[0]) };
}

type SectorShape = { alignWidth?: number; sx: number; sy: number; maxU: number; minV: number; maxV: number; own: boolean; slash: boolean };

function fitSector(
  rows: ReturnType<typeof groupRows>, shape: SectorShape, scale: number, targetU: number, targetV: number
) {
  // Local u/v increase away from the central axes. Each row is centered on
  // a common axis unless a pickoff shares a corner. Align those rows
  // against the outer edge so the narrow arrival mark fits beside the line.
  const min = 38;
  let vLow = shape.minV;
  let vHigh = shape.maxV;
  rows.forEach(({ height, offset }) => {
    const shift = shape.sy * offset * scale;
    const half = height * scale / 2;
    vLow = Math.max(vLow, shape.minV - shift + half);
    vHigh = Math.min(vHigh, shape.maxV - shift - half);
  });
  if (vLow > vHigh) return undefined;

  let best: { u: number; v: number; cost: number } | undefined;
  const check = (v: number) => {
    let uLow = min;
    let uHigh = shape.maxU;
    for (const { width, height, offset } of rows) {
      const vv = v + shape.sy * offset * scale;
      const vMin = vv - height * scale / 2;
      const vMax = vv + height * scale / 2;
      const half = width * scale / 2;
      // Dotted diamond radius ~250 plus ink clearance. Own advance segments
      // are near u + 1.03v = 459; put labels on the OUTER side of the segment.
      const diagonalMin = shape.own ? 500 - 1.033 * vMin : 289 - vMin;
      const shift = shape.alignWidth ? (shape.alignWidth - width) * scale / 2 : 0;
      uLow = Math.max(uLow, Math.max(min, diagonalMin) + half - shift);
      uHigh = Math.min(uHigh, shape.maxU - half - shift);
      if (shape.slash) uHigh = Math.min(uHigh, 750 - vMax - half - shift);
    }
    if (uLow > uHigh) return;
    const u = Math.max(uLow, Math.min(uHigh, targetU));
    const cost = (u - targetU) ** 2 + (v - targetV) ** 2;
    if (!best || cost < best.cost) best = { u, v, cost };
  };
  check(vLow);
  check(vHigh);
  check(Math.max(vLow, Math.min(vHigh, targetV)));
  for (let v = vLow + 4; v < vHigh; v += 4) check(v);
  return best;
}

function findSectorFit(rows: ScoreLayoutRow[], shape: SectorShape, targetU: number, targetV: number) {
  let scale = 1;
  let fit = fitSector(rows, shape, scale, targetU, targetV);
  if (!fit) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 15; i++) {
      const mid = (lo + hi) / 2;
      if (fitSector(rows, shape, mid, targetU, targetV)) lo = mid;
      else hi = mid;
    }
    scale = lo * 0.98;
    fit = fitSector(rows, shape, scale, targetU, targetV);
  }
  return { rows, scale, fit };
}

/** Position ALL composite symbols in their semantic quadrant together; scale a
 * crowded group uniformly only when it cannot fit at its preferred size.
 * No mark is removed, moved to another base, or semantically changed. */
export function layoutScoreMarks(
  marks: ScoreCellMark[], hitType: HitType,
  ownAreas: readonly RunnerDestination[], laterAreas: readonly RunnerDestination[], showInningEndSlash = false
): ScoreMarkPlacement[] {
  const visuals = marks.map((mark) => getScoreMarkVisual(mark, hitType)).filter((visual): visual is ScoreMarkVisual => Boolean(visual));
  const placements: ScoreMarkPlacement[] = [];
  const areas: ScoreMarkArea[] = ["first", "second", "third", "home", "center"];
  for (const area of areas) {
    const items = visuals.filter((visual) => visual.area === area);
    if (!items.length) continue;
    let minV = 38;
    const infield = items.findIndex(v => v.decoration === "infield");
    if (infield >= 0) {
      const [hit] = items.splice(infield, 1);
      const placed = placeInfieldHit(hit, items, showInningEndSlash);
      placements.push(placed.loop);
      if (!items.length) continue;
      minV = placed.minV;
    }
    const pickoff = area !== "center" && area !== "home" && (ownAreas.includes(area) || laterAreas.includes(area))
      ? items.findIndex(v => v.mark.kind === "fielderOut" && /^[12]-[3456]( T\.O)?$/.test(v.mark.text)) : -1;
    if (pickoff >= 0) {
      const label = pickoffVisual(items.splice(pickoff, 1)[0]);
      if (area === "first") items.push(label);
      else items.unshift(label);
    }
    const rows = groupRows(items);
    if (area === "center") {
      // Keep even combined score/out/LOB markings inside the small diamond.
      const extent = Math.max(...rows.map(({ width, height, offset }) => Math.abs(offset) + (height + width) / 2));
      const scale = Math.min(1, 215 / extent);
      placements.push(...rows.flatMap(({ items, offset }) => items.map(({ visual, offsetX }) => ({ ...visual, x: CELL_CENTER.x + offsetX * scale, y: CELL_CENTER.y + offset * scale, scale }))));
      continue;
    }
    const sx = area === "first" || area === "second" ? 1 : -1;
    const sy = area === "first" || area === "home" ? 1 : -1;
    const own = ownAreas.includes(area);
    const later = laterAreas.includes(area);
    const slash = area === "first" && showInningEndSlash;
    // Actual green borders are at x=363/1354, y=27/993. Inset from both
    // those edges and the existing rounded later-play path when present.
    const maxU = later ? (sx === 1 ? 371 : 363) : (sx === 1 ? 458 : 453);
    const maxV = later ? (sy === 1 ? 407 : 387) : 445;
    const alignWidth = pickoff >= 0 && own && !slash ? Math.max(...rows.map(row => row.width)) : 0;
    const shape = { sx, sy, maxU, minV, maxV, own, slash, alignWidth };
    // Optical center of the available corner: closer to the outside for a
    // diagonal hit, otherwise centered in the larger open quadrant.
    const targetU = own ? 326 : later ? 239 : 265;
    const targetV = own ? 320 : later ? 239 : 265;
    let arranged = findSectorFit(rows, shape, targetU, targetV);
    // Three or more marks sometimes fit substantially better if two short,
    // successive note labels share a centered row. Keep normal two-mark
    // notation vertical, and never split an RBI, catch or hit glyph.
    if (items.length >= 3 && arranged.scale < 0.95) {
      const paired = groupRows(items, true);
      if (paired.length < rows.length) {
        const alternative = findSectorFit(paired, shape, targetU, targetV);
        if (alternative.fit && alternative.scale > arranged.scale * 1.08) arranged = alternative;
      }
    }
    // At arbitrarily small scale the known sectors have room, even with a
    // reserved slash; never discard a mark on account of crowding.
    const fit = arranged.fit ?? { u: targetU, v: targetV, cost: 0 };
    const scale = arranged.fit ? arranged.scale : 0.01;
    for (const row of arranged.rows) {
      const shift = alignWidth ? (alignWidth - row.width) / 2 : 0;
      for (const { visual, offsetX } of row.items) {
        placements.push({ ...visual, x: CELL_CENTER.x + sx * fit.u + (sx * shift + offsetX) * scale,
          y: CELL_CENTER.y + sy * fit.v + row.offset * scale, scale });
      }
    }

  }
  return placements;
}
