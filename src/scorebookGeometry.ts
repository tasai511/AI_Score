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
