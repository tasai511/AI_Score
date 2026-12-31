import { initialState, maxOrderRows } from "./data";
import { updateLineup } from "./scoreRules";
import type { AppState, Player } from "./types";
import { isLineup } from "./validateGameRecord";

// This local preference is independent of match files and the game's live lineup.
const key = "aiscore.startingOrder.v1";

export function ownTeamWithName(team: AppState["ownTeam"], name: string) {
  if (name === team.name) return team;
  const { id, shortName, ...rest } = team;
  return { ...rest, name };
}

export function newGameWithStarters(): AppState {
  const fresh = structuredClone(initialState);
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || "null");
    if (typeof saved?.name !== "string" || !isLineup(saved.rows) || saved.rows.length > maxOrderRows) return fresh;
    fresh.ownTeam = ownTeamWithName(fresh.ownTeam, saved.name);
    return updateLineup(fresh, "own", saved.rows, false);
  } catch {
    return fresh;
  }
}

// Only the explicit save action can change the lineup for future games.
export function saveStartingOrder(state: AppState): boolean {
  if (state.game.gameStarted || state.game.gameEnded || state.plate.pinchHit || state.scoreLog.length ||
      state.ownOrder.length > maxOrderRows || !isLineup(state.ownOrder)) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify({ name: state.ownTeam.name, rows: state.ownOrder }));
    return true;
  } catch {
    return false;
  }
}

export function blankOwnOrder(): Player[] {
  return initialState.opponentOrder.slice(0, initialState.ownOrder.length)
    .map((player, index) => ({ ...player, rowId: "own-slot-" + (index + 1),
      positionNumber: index < 9 ? String(index + 1) : "" }));
}

export function addOwnReserve(rows: Player[]): Player[] {
  if (rows.length >= maxOrderRows) return rows;
  let next = rows.length + 1;
  while (rows.some(row => row.rowId === "own-slot-" + next)) next++;
  return [...rows, { ...initialState.opponentOrder[9], rowId: "own-slot-" + next }];
}
