import type { HitType, RunnerDestination, ScoreCellMark, ScorePlayGroup } from "./types";
import { isErrorResult, isFielderChoiceResult } from "./scoreRules";

// The inning's runner-event ticks can sit on a pitch or between pitches.
// Only the latter need their own space. Keep both columns aligned, including
// the gap before the first pitch and a gap after the last pitch of a column.
export function layoutPitches(total: number, marks: ScoreCellMark[]) {
  const columnCount = total > 6 ? 2 : 1;
  const rowCount = Math.max(6, Math.ceil(total / columnCount));
  // The right column fills up before the left column starts.
  const usedRows = Math.min(total, rowCount);
  // Separate plays in the same gap (e.g. a steal then a pickoff before
  // pitch one) read top to bottom. Columns share the larger row height.
  const events = new Map<number, number[]>();
  const gapRows = new Map<number, number>();
  for (const mark of marks) {
    if (mark.kind !== "timing") continue;
    const after = mark.pitchIndex ?? 0;
    const group = events.get(after) ?? [];
    group.push(mark.timing ?? 1);
    events.set(after, group);
    const row = (after - 1) % rowCount;
    gapRows.set(row, Math.max(gapRows.get(row) ?? 0, group.length));
  }
  const extra = 0.75;
  const extraRows = [...gapRows.values()].reduce((sum, n) => sum + n, 0);
  const rows = Math.max(6, usedRows + extraRows * extra);
  const top = rows <= 6 ? 165 : 145;
  const bottom = rows <= 6 ? 845 : 913;
  const yGap = Math.min(136, (bottom - top) / (rows - 1));
  const scale = rowCount <= 6 ? (columnCount === 1 ? 1.72 : 1.34) : rowCount <= 9 ? 1.12 : Math.max(0.82, 9 / rowCount);
  // ◎ has a diameter of 66 units including its stroke. Leave room above
  // and below even in a long plate appearance with several runner events.
  const symbolScale = gapRows.size ? Math.min(scale, yGap / 79) : scale;

  function pitch(index: number) {
    const row = index % rowCount;
    let offset = row;
    for (const [gap, count] of gapRows) if (gap < row) offset += count * extra;
    // Every symbol stays on its column axis. Reserve a right margin for
    // timing marks even when only one pitch in the column has a prime.
    const x = columnCount === 1 ? 180 : 232 - Math.floor(index / rowCount) * 150;
    return { x, y: top + offset * yGap };
  }

  function pitchTiming(index: number, timing: number) {
    const { x, y } = pitch(index);
    // Clear the outer ring of ◎ and keep repeated primes inside the strip.
    const left = x + 33 * symbolScale + 12;
    const width = Math.min(timing * 48, columnCount === 1 ? 76 : 40);
    return { x: left + width / 2, y: y - yGap * .27, width,
      height: Math.min(columnCount === 1 ? 64 : 54, yGap * .47) };
  }

  function between(afterPitch: number, timing?: number) {
    const { x, y } = pitch(Math.max(0, afterPitch - 1));
    const count = gapRows.get((afterPitch - 1) % rowCount) ?? 0;
    const center = y + (afterPitch ? 1 : -1) * (1 + count * extra) * yGap / 2;
    const group = events.get(afterPitch);
    const offset = timing !== undefined && group ? group.indexOf(timing) - (group.length - 1) / 2 : 0;
    return { x, y: center + offset * extra * yGap };
  }

  function batterChange(afterPitch: number) {
    // Long counts wrap from the right pitch column to the left. Start the
    // wave beside the incoming batter's first pitch, including at the wrap.
    const after = Math.min(total, Math.max(0, afterPitch));
    const narrow = columnCount > 1;
    const x = narrow ? (after > 0 && after < rowCount ? 161 : 16) : 30;
    const y = !after || (narrow && after === rowCount) ? 54 : between(after).y;
    return { x, y, narrow };
  }

  return { columnCount, yGap, symbolScale, pitch, pitchTiming, between, batterChange };
}

// A later play connects only the corners the runner passed through.
// The destination stays clear for the batting order or the scoring mark.
export function buildLaterAdvancePathD(entries: { area: RunnerDestination; group?: ScorePlayGroup }[]) {
  const byArea = new Map(entries.map(e => [e.area, e.group]));
  const connects = (a: RunnerDestination, b: RunnerDestination) =>
    byArea.has(a) && byArea.has(b) && byArea.get(a) !== undefined && byArea.get(a) === byArea.get(b);
  const pastSecond = connects("second", "third");
  const pastThird = connects("third", "home");
  if (!pastSecond && !pastThird) return "";
  const start = pastSecond ? "M 1180 476 V 214 Q 1180 134 1100 134" : "M 820 134";
  return start + (pastThird
    ? " H 612 Q 532 134 532 214 V 542 m -34 -36 l 34 36 34 -36"
    : " H 820");
}

// Unlike later plays, the batter's own extra-base attempt is an arrow
// even for a single leg. A later out at the same base must not add one.
export function buildBatterAdvancePathD(marks: ScoreCellMark[]) {
  const bases: RunnerDestination[] = ["first", "second", "third", "home"];
  const own = marks.filter(m => m.kind === "advance" && !m.arrow);
  const hits = own.filter(m => m.nonHit === false).length;
  const failed = marks.find(m => m.kind === "fielderOut" && m.batterAdvance);
  const end = failed ? bases.indexOf(failed.area as RunnerDestination) + 1 : own.length;
  const error = marks.some(m => (m.kind === "note" || m.kind === "result") && isErrorResult(m.text)
    && !marks.some(a => a.kind === "advance" && a.arrow && a.area === m.area));
  const extraOnThrow = own.some(m => m.area === "second" && m.nonHit) &&
    marks.some(m => m.kind === "result" && isFielderChoiceResult(m.text));
  if (!failed && !error && !extraOnThrow) return "";
  const start = Math.max(1, hits);
  if (end <= start) return "";
  let d = start === 1 ? "M 1236 625" : start === 2 ? "M 928 135" : "M 474 410";
  if (end === 2) return d + " V 384 m -34 36 l 34 -36 34 36";
  if (start === 1) d += " V 215 Q 1236 135 1156 135";
  if (end === 3) return d + " H 790 m 36 -34 l -36 34 36 34";
  if (start < 3) d += " H 554 Q 474 135 474 215";
  return d + " V 596 m -34 -36 l 34 36 34 -36";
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
 * Gap and foul-line labels have their own dot and need no extra decoration.
 * On a home run the diamond itself identifies the hit. */
export function getHitLocationDecoration(mark: ScoreCellMark, hitType: HitType = "") {
  if (mark.kind !== "hitLocation" || !/^[1-9]$/.test(mark.text)) return undefined;
  if (hitType === "home-run") return "home-run";
  if (/^[1-6]$/.test(mark.text)) return "infield";
  return mark.over === true ? "over" : mark.over === false ? "front" : undefined;
}

/** New records distinguish the actual advance reason from hit paths. For
 * legacy first-base marks, only an explicit non-hit result is sufficient. */
export function isNonHitAdvance(mark: ScoreCellMark, marks: ScoreCellMark[]) {
  if (mark.kind !== "advance" || mark.arrow) return false;
  if (mark.nonHit !== undefined) return mark.nonHit;
  return marks.some((entry) =>
    entry.kind === "result" && (isErrorResult(entry.text.toUpperCase()) || /^(B|HP|DB|IB|CI|IF2?|OB|振逃|K逃|K|[1-9]-|[1-9]?Fc)$/i.test(entry.text))
  );
}

/** Stored codes also drive explanations, corrections and stats. Only suppress
 * redundant labels on the sheet, never drop their underlying advances. */
export function scoreDisplayMarks(marks: ScoreCellMark[], hitType: HitType = "") {
  const next = { first: "second", second: "third", third: "home" } as const;
  return marks.flatMap<ScoreCellMark>(m => {
    if (m.kind === "note") {
      const other = (matches: (text: string) => boolean) =>
        marks.some(n => n.kind === "note" && n.area === m.area && matches(n.text));
      const order = /^\(\d+\)$|^[①-⑳]$/;
      if (hitType === "home-run" && getRbiNumber(m) !== undefined) return [];
      if ((order.test(m.text) || (m.area === "home" && /^\d+$/.test(m.text))) &&
          other(isErrorResult)) return [];
      if (/^(B|IB|HP|IF)$/.test(m.text) && other(text => order.test(text))) return [];
      if ((/^\(\d+\)$/.test(m.text) || (m.area === "home" && /^\d+$/.test(m.text))) &&
          other(text => /^(S|DS|TS|FC|P|WP|BK)$/.test(text))) return [];
    }
    if (m.kind === "fielderOut" && (m.area === "first" || m.area === "second" || m.area === "third")) {
      // Use the same conservative fallback as the play explanation for pre-v164 saves.
      const legacy = m.pickoff === undefined && /^(?:[12]-[3456] )?T\.O$/.test(m.text) &&
        marks.some(a => a.kind === "advance" && a.area === m.area) &&
        !marks.some(a => a.kind === "out" && /^(dp|tp):/.test(String(a.playGroup)));
      if (m.pickoff || legacy) return [{ ...m, area: next[m.area], pickoff: true }];
    }
    return [m];
  });
}

// Shared layout for the four scoring sectors in the 1382 × 1025 template.
// The labels are packed into the WHITE space outside the dotted center diamond;
// an own-base diagonal or rounded continuation also reserves its stroke area.
export type ScoreMarkArea = RunnerDestination | "center";

export const SCORE_MATRIX_HIT_PATHS: Record<Exclude<HitType, "">, RunnerDestination[]> = {
  single: ["first"],
  "two-base": ["first", "second"],
  "three-base": ["first", "second", "third"],
  "home-run": ["first", "second", "third", "home"]
};

// A correction is a visual guide only. Preserve the original play as a whole
// for placement and arrow geometry, then mask the parts already filled in.
export function correctionGuide(current: ScoreCellMark[], hitType: HitType, original: ScoreCellMark[], pitchCount: number) {
  const covered = new Set<ScoreMarkArea>();
  const timings = new Set<number>();
  let hasPaths = false;
  for (const mark of scoreDisplayMarks(current, hitType)) {
    if (mark.kind === "timing") timings.add(mark.pitchIndex ?? 0);
    if (mark.kind === "advance" && mark.area) {
      hasPaths = true;
      if (mark.area === "first" || mark.area === "second" || mark.area === "third" || mark.area === "home") {
        covered.add(mark.area);
      }
    } else {
      const visual = getScoreMarkVisual(mark, hitType);
      if (visual) covered.add(visual.area);
    }
  }
  // Older records may have a hit type without explicit base paths.
  if (!hasPaths && hitType) for (const area of SCORE_MATRIX_HIT_PATHS[hitType]) covered.add(area);
  let originalPitches = 0;
  const marks = original.filter(mark => {
    if (mark.kind === "pitch") return originalPitches++ >= pitchCount;
    if (mark.kind !== "timing") return true;
    const index = mark.pitchIndex ?? 0;
    return index >= pitchCount && !timings.has(index);
  });
  return { covered, marks, totalPitches: Math.max(pitchCount, originalPitches) };
}

export type ScoreMarkLine = { text: string; y: number; fontSize: number; textLength?: number; strokeWidth?: number; reversedK?: boolean };
export type ScoreMarkVisual = {
  mark: ScoreCellMark;
  area: ScoreMarkArea;
  width: number;
  height: number;
  lines: ScoreMarkLine[];
  timing?: { x: number; y: number; width: number; height: number; labelX: number };
  decoration?: "fly" | "sacrificeFly" | "sacrificeBunt" | "buntFly" | "front" | "over" | "infield" | "home-run" | "rbi" | "score" | "swing" | "ground";
  rbiNumber?: number;
};

export type ScoreMarkPlacement = ScoreMarkVisual & { x: number; y: number; scale: number };

const CELL_CENTER = { x: 856, y: 510 };
const LABEL_GAP = 26;

// The first-base stroke is the chord closing the red loop around the fielder.
export const FIRST_BASE_LINE = { x1: 856, y1: 834, x2: 1180, y2: 510 };
const dx = FIRST_BASE_LINE.x2 - FIRST_BASE_LINE.x1;
const dy = FIRST_BASE_LINE.y2 - FIRST_BASE_LINE.y1;
const length = Math.hypot(dx, dy);
const radius = 158;
const distance = 100;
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
    along = slash ? 0.67 : 0.635;
    scale = slash ? 0.68 : 0.78;
    // Lower just the standalone T.O ink, leaving the loop and label scale fixed.
    others[0].lines[0].y = 38;
  } else if (withThrow) {
    along = 0.695;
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
  if (mark.kind === "pitch" || mark.kind === "timing" || mark.kind === "advance") return undefined;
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
    return make([{ text: String(rbiNumber), y: 0, fontSize: rbiNumber > 9 ? 123 : 162 }], 237, 237, "rbi", rbiNumber);
  }
  if (mark.kind === "hitLocation") {
    if (mark.text.includes("・")) {
      return make([{ text: mark.text, y: 0, fontSize: 219, strokeWidth: 12 }], mark.text.length === 3 ? 324 : 222, 182);
    }
    const decoration = getHitLocationDecoration(mark, hitType);
    if (decoration === "infield") {
      const diameter = 2 * radius + 20;
      return make([{ text: mark.text, y: 8, fontSize: 219 }], diameter, diameter, decoration);
    }
    if (decoration === "front" || decoration === "over") {
      return make([{ text: mark.text, y: decoration === "front" ? -33 : 33, fontSize: 219, strokeWidth: 12 }], 274, 160, decoration);
    }
    if (decoration === "home-run") return make([{ text: mark.text, y: 0, fontSize: 219, strokeWidth: 12 }], 224, 190, decoration);
    return make([{ text: mark.text, y: 0, fontSize: 168, strokeWidth: 12 }], 160);
  }
  if (!mark.text) return undefined;

  if (mark.sacrificeBunt) {
    return make([{ text: mark.text, y: 0, fontSize: mark.text.length > 4 ? 134 : 176, textLength: 326 }], 225, 390, "sacrificeBunt");
  }
  if (mark.bunt && (mark.kind === "fielderOut" || /^[1-6]-$/.test(mark.text))) {
    const fly = getFlyOutArcPath(mark);
    const text = mark.flyThrow ? mark.text + "-" : mark.text;
    return make([{ text: "BH", y: -89, fontSize: 158 },
      { text, y: fly ? 103 : 73, fontSize: text.length > 3 ? 126 : 158 }],
      fly ? 363 : 328, 0, fly ? "buntFly" : undefined);
  }

  if (mark.text === "振逃") {
    if (!mark.droppedStrikeCause) return make([{ text: "K", reversedK: true, y: 0, fontSize: 248 }], 252, 232);
    return make([{ text: "K", reversedK: true, y: -76, fontSize: 200, strokeWidth: 12 },
      { text: mark.droppedStrikeCause, y: 96, fontSize: mark.droppedStrikeCause.length === 2 ? 155 : 136, strokeWidth: 9 }], 348);
  }
  if (mark.text === "SK") return make([{ text: "K", y: 0, fontSize: 207 }], 285, 285, "swing");
  if (mark.text.includes("-") && isErrorResult(mark.text)) {
    const long = mark.text.length > 4;
    return make([{ text: mark.text, y: 0, fontSize: long ? 165 : 185, textLength: long ? 360 : 348 }], 175);
  }
  if (/^[1-9]E$/.test(mark.text)) return make([{ text: mark.text, y: 0, fontSize: 219 }], 210);

  if (mark.grounder) {
    const size = mark.text.length > 3 ? 158 : 212;
    return make([{ text: mark.text, y: -24, fontSize: size, strokeWidth: 10 }], size + 54, 0, "ground");
  }
  if (mark.kind === "fielderOut") {
    if (getFlyOutArcPath(mark)) {
      const text = mark.flyThrow ? mark.text + "-" : mark.text;
      if (mark.sacrificeFly) {
        return make([{ text, y: 65, fontSize: mark.flyThrow ? 134 : 157 }], 340, 376, "sacrificeFly");
      }
      return make([{ text, y: 38, fontSize: 210, strokeWidth: 12 }], 290, mark.text.startsWith("F") ? 268 : 190, "fly");
    }
    if (mark.text === "K 2-3") {
      return make([{ text: "K", y: -69, fontSize: 220, strokeWidth: 12 }, { text: "2-3", y: 97, fontSize: 141, strokeWidth: 9 }], 345);
    }
    if (/^CS(?: [1-9](?:-[1-9])+)?$/.test(mark.text)) {
      const chain = mark.text.slice(3);
      if (!chain) return make([{ text: "ST", y: 0, fontSize: 208, strokeWidth: 10 }], 210);
      return make([{ text: "ST", y: -69, fontSize: 180, strokeWidth: 10 },
        { text: chain + "TO", y: 73, fontSize: chain.length > 5 ? 100 : 133, textLength: 355, strokeWidth: 9 }], 300);
    }
    if (/^[1-9](?:-[1-9])+ T\.O$/.test(mark.text)) {
      const chain = mark.text.slice(0, -4);
      if (mark.flyThrow) return make([{ text: chain, y: 0, fontSize: 205, strokeWidth: 10 }], 210);
      if (mark.pickoff || mark.timing) return make([{ text: chain + "TO", y: 0, fontSize: 165, textLength: 370, strokeWidth: 10 }], 165);
      return make([{ text: chain, y: -71, fontSize: 173, strokeWidth: 10 }, { text: "TO", y: 78, fontSize: 139, strokeWidth: 9 }], 302);
    }
    const fontSize = mark.text === "K" ? 255 : /^[1-9]-[1-9]$/.test(mark.text) ? 213 : mark.text.length > 4 ? 142 : 190;
    return make([{ text: mark.text === "T.O" ? "TO" : mark.text, y: 0, fontSize, strokeWidth: 12 }], fontSize + 20);
  }

  const text = mark.text === "HP" ? "DB" : mark.text === "IF" ? "IF2" : mark.text === "P" ? "PB" : mark.text;
  const fontSize = text === "l" ? 190 : /^\(\d+\)$/.test(text) ? 197 :
    text.length === 1 ? 237 : text.length === 2 ? 214 : 189;
  return make([{ text, y: 0, fontSize }], fontSize + 12);
}

type ScoreLayoutRow = {
  items: { visual: ScoreMarkVisual; offsetX: number }[];
  width: number;
  height: number;
  offset: number;
};

export function scoreInkScale({ decoration, mark, lines }: ScoreMarkVisual) {
  return decoration || mark.kind === "out" || lines.length > 1 ? 1.08 : 1.13;
}

// Fit the first line and its superscript as one label. Yomogi's letters and
// digits have half-em advances. A second line (e.g. ST over 2-6TO) stays centered.
function withTimingSpace(visual: ScoreMarkVisual): ScoreMarkVisual {
  const { mark, lines } = visual;
  if (!mark.timing || !lines.length) return visual;
  const line = lines[0];
  const scale = scoreInkScale(visual);
  const size = line.fontSize * scale;
  const inkWidth = (l: ScoreMarkLine) => l.textLength ? l.textLength * 1.04 : l.text.length * l.fontSize * scale / 2;
  const firstWidth = inkWidth(line);
  const height = Math.min(78, size * .36);
  const width = Math.min(128, mark.timing * 50);
  const gap = 10;
  const labelX = -(width + gap) / 2;
  const y = line.y - size * .27;
  return {
    ...visual,
    width: Math.max(firstWidth + gap + width, ...lines.slice(1).map(inkWidth)),
    height: Math.max(visual.height, 2 * Math.abs(y) + height),
    timing: { x: (firstWidth + gap) / 2, y, width, height, labelX }
  };
}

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
  if (tag) lines.push({ text: "TO", y: 107, fontSize: 114, textLength: 163, strokeWidth: 8 });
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
      // are at u + v = 324; put labels on the OUTER side of the segment.
      const diagonalMin = shape.own ? 362 - vMin : 289 - vMin;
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
  ownAreas: readonly RunnerDestination[], laterAreas: readonly RunnerDestination[], showInningEndSlash = false,
  measure: (v:ScoreMarkVisual) => ScoreMarkVisual = v => v
): ScoreMarkPlacement[] {
  const visuals = marks.map((mark) => getScoreMarkVisual(mark, hitType)).filter((visual): visual is ScoreMarkVisual => Boolean(visual)).map(measure);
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
      ? items.findIndex(v => v.mark.kind === "fielderOut" && !v.mark.flyThrow && /^[12]-[3456]( T\.O)?$/.test(v.mark.text)) : -1;
    if (pickoff >= 0) {
      const label = pickoffVisual(items.splice(pickoff, 1)[0]);
      if (area === "first") items.push(label);
      else items.unshift(label);
    }
    const labels = items.map(withTimingSpace);
    const rows = groupRows(labels);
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
    const timedTurn = later && sy === -1 && labels.some(label => label.timing);
    const maxU = timedTurn ? 298 : later ? (sx === 1 ? 371 : 363) : (sx === 1 ? 458 : 453);
    const maxV = timedTurn ? 336 : later ? (sy === 1 ? 407 : 387) : 445;
    const alignWidth = pickoff >= 0 && own && !slash ? Math.max(...rows.map(row => row.width)) : 0;
    const shape = { sx, sy, maxU, minV, maxV, own, slash, alignWidth };
    // Optical center of the available corner: closer to the outside for a
    // diagonal hit, otherwise centered in the larger open quadrant.
    const targetU = own ? 297 : later ? 253 : 265;
    const targetV = own ? 300 : later ? 260 : 265;
    let arranged = findSectorFit(rows, shape, targetU, targetV);
    // Three or more marks sometimes fit substantially better if two short,
    // successive note labels share a centered row. Keep normal two-mark
    // notation vertical, and never split an RBI, catch or hit glyph.
    if (items.length >= 3 && arranged.scale < 0.95) {
      const paired = groupRows(labels, true);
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
