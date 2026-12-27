import type { RunnerDestination, ScorePlayGroup } from "./types";

const LATER_ADVANCE_CORNER_RADIUS = 90;
const LATER_ADVANCE_RIGHT_X = 1270;
const LATER_ADVANCE_TOP_Y = 110;
const LATER_ADVANCE_LEFT_X = 450;
const LATER_ADVANCE_TAIL_END_Y = 420;

// One contiguous run's stroke: a single area is a short tick on that side of the cell; a
// run spanning multiple areas (one play advancing several bases at once) is one bent
// stroke with a rounded corner where it turns.
function buildAdvanceRunD(runAreas: RunnerDestination[]) {
  const has = (area: RunnerDestination) => runAreas.includes(area);
  const parts: string[] = [];

  if (has("second")) {
    if (has("third")) {
      parts.push(
        `M ${LATER_ADVANCE_RIGHT_X} ${LATER_ADVANCE_TAIL_END_Y}`,
        `L ${LATER_ADVANCE_RIGHT_X} ${LATER_ADVANCE_TOP_Y + LATER_ADVANCE_CORNER_RADIUS}`,
        `Q ${LATER_ADVANCE_RIGHT_X} ${LATER_ADVANCE_TOP_Y} ${LATER_ADVANCE_RIGHT_X - LATER_ADVANCE_CORNER_RADIUS} ${LATER_ADVANCE_TOP_Y}`
      );
    } else {
      parts.push(`M ${LATER_ADVANCE_RIGHT_X} 620`, `L ${LATER_ADVANCE_RIGHT_X} 380`);
    }
  }
  if (has("third")) {
    if (!has("second")) parts.push(`M 990 ${LATER_ADVANCE_TOP_Y}`);
    if (has("home")) {
      parts.push(
        `L ${LATER_ADVANCE_LEFT_X + LATER_ADVANCE_CORNER_RADIUS} ${LATER_ADVANCE_TOP_Y}`,
        `Q ${LATER_ADVANCE_LEFT_X} ${LATER_ADVANCE_TOP_Y} ${LATER_ADVANCE_LEFT_X} ${LATER_ADVANCE_TOP_Y + LATER_ADVANCE_CORNER_RADIUS}`
      );
    } else if (has("second")) {
      parts.push(`L 920 ${LATER_ADVANCE_TOP_Y}`);
    } else {
      parts.push(`L 730 ${LATER_ADVANCE_TOP_Y}`);
    }
  }
  if (has("home")) {
    if (!has("third")) parts.push(`M ${LATER_ADVANCE_LEFT_X} 380`, `L ${LATER_ADVANCE_LEFT_X} 620`);
    else parts.push(`L ${LATER_ADVANCE_LEFT_X} ${LATER_ADVANCE_TAIL_END_Y}`);
  }

  return parts.join(" ");
}

// Advances only chain into one bent stroke when the SAME play carried the runner through
// multiple bases at once; advances made on separate plays draw as separate strokes even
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

