import { hasPlayerInfo, maxRosterPlayers } from "./data";
import { pendingFielders, previewDefense, type DefenseMove } from "./defense";
import type { GameRecord } from "./persistence";
import { getDuplicateValues } from "./scoreRules";
import { editPlayerInfo, type PlayerInfoField } from "./starterCorrection";
import type { AppState, Player, TeamKey } from "./types";

export type DefenseInfoEdit = { rowId: string; field: PlayerInfoField; value: string };

// Intermediate values belong to the dialog's undo stack, never to a saved plate.
function finalEdits(edits: DefenseInfoEdit[]) {
  const latest = new Map<string, DefenseInfoEdit>();
  for (const edit of edits) {
    if (edit.field === "batterBox" && edit.value !== "left" && edit.value !== "right" && edit.value !== "unknown") continue;
    latest.set(edit.rowId + ":" + edit.field, edit);
  }
  return latest.values();
}

// Overlay personal details only. A substitution changes a player's slot, while
// their data stays attached to the same ID, including an unnumbered substitute.
export function previewDefenseInfo(state: AppState, team: TeamKey, preview: ReturnType<typeof previewDefense>,
  edits: DefenseInfoEdit[]) {
  const key = team === "own" ? "ownOrder" : "opponentOrder";
  const order = preview.next[key];
  // A substitute can be on the field before we know which batting slot they
  // inherited. Expose their real roster row separately from the nine slots.
  const unlinked: Player[] = [];
  for (const pending of pendingFielders(preview.next,team).values()) {
    const pos = pending.positionNumber;
    const fielder = preview.fielders[pos];
    if (fielder && !preview.battingOrders[pos] && pending.playerRowId === fielder.rowId
        && order.some(p => p.rowId === fielder.rowId)) unlinked.push(fielder);
  }
  if (!edits.length) return { ...preview, rows: order.slice(0, 9), unlinked, editedIds: [] as string[] };

  const patches = new Map<string, Partial<Pick<Player, PlayerInfoField>>>();
  for (const { rowId, field, value } of finalEdits(edits)) {
    patches.set(rowId, { ...patches.get(rowId), [field]: value });
  }
  const editedIds = [...patches.keys()];
  function project(player: Player): Player {
    const patch = patches.get(player.rowId);
    return patch ? { ...player, ...patch } : player;
  }
  const projected = order.map(project);
  const fielders = { ...preview.fielders };
  const numbers = [...projected];
  for (const [pos, p] of Object.entries(fielders)) {
    if (!p) continue;
    fielders[pos] = project(p);
    // A pitcher may be known by number without a row in the batting order.
    if (!projected.some(row => row.rowId === p.rowId)) numbers.push(p);
  }
  const duplicates = getDuplicateValues(numbers, "jerseyNumber");
  const error = preview.error || (
    editedIds.some(id => !projected.some(p => p.rowId === id)) ? "選手を選び直してください。" :
    duplicates.size ? "背番号 " + [...duplicates].join("・") + " が重複しています" :
    projected.filter(hasPlayerInfo).length > Math.max(maxRosterPlayers, state[key].filter(hasPlayerInfo).length)
      ? "選手の登録枠に空きがありません。" : "");
  return { ...preview, fielders, rows: projected.slice(0, 9), unlinked: unlinked.map(project),
    reserves: preview.reserves.map(project), former: preview.former.map(project), editedIds, error };
}

// Registration normally lets previewDefense assign the number. If it was
// released in this draft, reserve the new row first and number it *after*
// updating the previous player's records. No historical frame sees two owners.
export function buildDefensePreview(state: AppState, team: TeamKey, changes: DefenseMove[], edits: DefenseInfoEdit[]) {
  const renumbered = new Map(edits.filter(e => e.field === "jerseyNumber").map(e => [e.rowId, e.value]));
  const effectiveEdits = [...edits];
  let moves = changes;
  if (renumbered.size && changes.length) {
    const order = team === "own" ? state.ownOrder : state.opponentOrder;
    const owner = new Map(order.filter(p => p.jerseyNumber).map(p => [p.jerseyNumber, p.rowId]));
    moves = changes.map(move => {
      if (!("rowId" in move) || !move.jerseyNumber) return move;
      const { rowId, jerseyNumber } = move;
      const previous = owner.get(jerseyNumber);
      owner.set(jerseyNumber, rowId);
      if (!previous || !renumbered.has(previous) || renumbered.get(previous) === jerseyNumber) return move;
      if (!renumbered.has(rowId)) effectiveEdits.push({ rowId, field: "jerseyNumber", value: jerseyNumber });
      return { ...move, jerseyNumber: "" };
    });
  }
  const preview = previewDefenseInfo(state, team, previewDefense(state, moves), effectiveEdits);
  return { ...preview, effectiveEdits };
}

// Only run after the moves are final so edits also reach any new handover
// records. Reuse the roster correction path for past deliveries and undo.
export function applyDefenseInfo(record: GameRecord, team: TeamKey, edits: DefenseInfoEdit[], history: AppState[]) {
  let result = { record, history };
  for (const { rowId, field, value } of finalEdits(edits)) {
    result = editPlayerInfo(result.record, team, rowId, field, value, result.history);
  }
  return result;
}
