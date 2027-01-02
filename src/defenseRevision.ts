import { assignPosition, exchangePlayers, getBattingTeamKey, getCurrentScoreLogKey, getLatestScoreLogEntries, getScoreLogKey } from "./scoreRules";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { AppState, LineupChange } from "./types";

export type DefenseRevision = {
  pitch: number;
  before: AppState;
  after: AppState;
  original: LineupChange[];
};

// A substitute registered during the plate appearance may not have had a
// bench row yet. Restore that identity without pulling in later assignments.
function withReserves<T extends StateSnapshot>(frame: T, saved: AppState, events: LineupChange[]): T {
  if (!events.length) return frame;
  const key = events[0].team === "own" ? "ownOrder" : "opponentOrder";
  const order = [...frame[key]];
  for (const c of events) {
    const player = saved[key].find(p => p.rowId === c.after.playerRowId);
    if (!player) continue;
    const i = order.findIndex(p => p.rowId === player.rowId);
    const reserve = { ...player, positionNumber: "", battingOrder: "" };
    if (i < 0) order.push(reserve);
    else if (i >= 9) order[i] = { ...reserve, positionNumber: order[i].positionNumber };
  }
  return { ...frame, [key]: order };
}

// Position swaps keep their batting slots. Substitutes exchange their rows
// with the bench. Unassigned fielders (slot 0) live in lineupChanges only.
function assignFielders<T extends StateSnapshot>(frame: T, events: LineupChange[], reverse = false): T {
  const own = getBattingTeamKey(frame) === "opponent";
  const key = own ? "ownOrder" : "opponentOrder";
  const pitcherKey = own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  const batterKey = own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber";
  const battingSlot = (own ? frame.game.ownBattingOrder : frame.game.opponentBattingOrder) - 1;
  const game = { ...frame.game };
  let order = frame[key].map((p, i) => events.length && i < 9 ? { ...p, battingOrder: String(i + 1) } : p);
  for (const c of events) {
    const target = reverse ? c.before : c.after;
    const slot = c.slot - 1;
    if (slot >= 0 && order[slot]) {
      const player = order.findIndex(p => target.playerRowId
        ? p.rowId === target.playerRowId : target.jerseyNumber && p.jerseyNumber === target.jerseyNumber);
      if (player >= 9) order = exchangePlayers(order, slot, player);
      // A starter correction may have reassigned this position to a third player.
      order = assignPosition(order, slot, target.positionNumber);
    } else if (c.pendingId && c.before.playerRowId) {
      // Rewinding a position-only starter's first true change restores the
      // pre-existing assignment. Later moves are owned by the event chain.
      const first = frame.lineupChanges?.find(e => e.pendingId === c.pendingId && e.team === c.team);
      const prior = order.findIndex((p,i) => i >= 9 && p.rowId === c.before.playerRowId);
      if (prior >= 9 && (!reverse || !first || first === c))
        order[prior] = { ...order[prior], positionNumber: reverse ? c.before.positionNumber : "" };
    }
    if (target.positionNumber === "1") game[pitcherKey] = order[slot]?.jerseyNumber ?? target.jerseyNumber;
  }
  game[pitcherKey] = order.find(p => p.positionNumber === "1")?.jerseyNumber ?? game[pitcherKey];
  game[batterKey] = order[battingSlot]?.jerseyNumber ?? "";
  return { ...frame, [key]: order, game };
}

/** The score log index includes TR cells. Defensive changes made immediately
 * before declaring the tie-break belong to its first real batter too. */
export function defenseRevisions(record: GameRecord, index: number): DefenseRevision[] {
  const { state } = record;
  const start = record.preAtBatSnapshots[index];
  const entry = state.scoreLog[index];
  if (!start || !entry || entry.tieBreakBase) return [];

  const scoreLog = state.scoreLog.slice(0, index);
  const first = scoreLog[index - 1]?.tieBreakBase === "first" &&
    scoreLog[index - 2]?.tieBreakBase === "second" ? index - 2 : index;
  const here = (c: LineupChange) => c.team !== entry.teamKey && c.at >= first && c.at <= index &&
    c.defense?.inning === entry.inning;
  const timeline = state.lineupChanges ?? [];
  const changes = timeline.filter(here);
  const previous = start.lineupChanges ?? timeline.filter(c => c.at < index);

  // Between batters the app refreshes the start snapshot after a change.
  // Undo just those changes already present in it, then replay in pitch order.
  let current = assignFielders(start, previous.filter(here).reverse(), true);
  const pitches = entry.marks.filter(m => m.kind === "pitch").map(m => m.text);
  const frames = new Set([0, ...changes.map(c => c.defense!.pitch)]);
  return [...frames].sort((a, b) => a - b).map(pitch => {
    const original = changes.filter(c => c.defense!.pitch === pitch);
    // Preserve any intervening offensive changes, including a pinch runner.
    const end = timeline.lastIndexOf(original[original.length - 1]) + 1;
    const prefix = end > previous.length ? timeline.slice(0, end) : previous;
    const before: AppState = {
      ...withReserves(current, state, original), scoreLog,
      lineupChanges: prefix.filter(c => !here(c) || c.defense!.pitch < pitch),
      game: { ...current.game, gameStarted: true, gameEnded: false,
        outs: original[0]?.defense?.outs ?? start.game.outs },
      plate: { ...start.plate, pitches: pitches.slice(0, pitch), pitchOwners: entry.pitchOwners?.slice(0, pitch) }
    };
    const after = assignFielders({ ...before, lineupChanges: [...(before.lineupChanges ?? []), ...original] }, original);
    current = after;
    return { pitch, before, after, original };
  });
}

// Compare a replay against the fielders actually in play at this pitch,
// without importing a substitution that belongs to the following batter.
export function afterDefense<T extends StateSnapshot>(frame: T, saved: AppState, index: number, through = Infinity): T {
  const batting = getBattingTeamKey(frame);
  const events = saved.lineupChanges?.filter(c => c.at === index && c.team !== batting &&
    c.defense?.inning === frame.game.inning && c.defense.pitch > 0 && c.defense.pitch <= through &&
    !frame.lineupChanges?.some(old => old.at === index && old.team === c.team && old.defense?.pitch === c.defense?.pitch));
  if (!events?.length) return frame;
  const restored = assignFielders(withReserves(frame, saved, events), events);
  return { ...restored, lineupChanges: [...(frame.lineupChanges ?? []), ...events] };
}

// A score replay can span several pitches. Apply the saved handover only
// once, even when a runner-only play is confirmed at the same pitch count.
export function restoreCorrectionDefense(next: AppState, record: GameRecord): AppState {
  const pitch = next.plate.pitches.length;
  if (!pitch) return next;
  const { state } = record;
  const cell = getLatestScoreLogEntries(state.scoreLog)[next.scoreLog.length];
  const key = cell ? getScoreLogKey(cell.entry) : getCurrentScoreLogKey(state);
  if (getCurrentScoreLogKey(next) !== key) return next;
  return afterDefense(next, state, cell?.index ?? state.scoreLog.length, pitch);
}
