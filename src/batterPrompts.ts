import { getBattingTeamKey, getCurrentBatter, normalizeNumber } from "./scoreRules";
import type { AppState } from "./types";

function promptKey(state: AppState) {
  return `${getBattingTeamKey(state)}-${state.game.inning}-${state.game.half}-${state.game.battingOrder}`;
}

// The automatic prompt and the pre-pitch guard must agree. Manual registration
// via the batter button is independent of the game's preference.
export function shouldPromptBatter(state: AppState, practicing: boolean, deferred: boolean) {
  const opponent = getBattingTeamKey(state) === "opponent" && !practicing;
  if ((opponent && deferred) || state.promptedBatterKeys.includes(promptKey(state))) return false;
  const batter = getCurrentBatter(state);
  return !normalizeNumber(batter?.jerseyNumber) || (opponent && !batter?.positionNumber);
}

export function markBatterPrompted(state: AppState): AppState {
  const key = promptKey(state);
  return state.promptedBatterKeys.includes(key) ? state :
    { ...state, promptedBatterKeys:[...state.promptedBatterKeys,key] };
}
