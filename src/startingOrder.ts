import { hasPlayerInfo, hasRosterSpace, initialState, maxLineupRows, maxRosterPlayers } from "./data";
import type { AppState, Player, TeamKey } from "./types";
import { isLineup } from "./validateGameRecord";
import { exchangePlayers, getDuplicateValues } from "./scoreRules";

export { hasRosterSpace };

// Resolve only the completed number. A partial "1" may be the start of "10".
// Reuse the reserve's identity and batting side when filling an unknown slot.
export function enterStarterNumber(rows: Player[], slot: number, number: string): Player[] | string {
  if (slot < 0 || slot >= 9 || !rows[slot]) return rows;
  const current = rows[slot];
  const value = number.normalize("NFKC").replace(/\D/g, "");
  if (value === current.jerseyNumber) return rows;
  if (value) {
    const match = rows.findIndex(p => p.jerseyNumber === value);
    if (match !== -1) {
      if (match < 9) return "背番号 " + value + " は" + (match + 1) + "番で使用中です";
      if (current.jerseyNumber || current.name.trim() && current.name.trim() !== rows[match].name.trim()) {
        return "背番号 " + value + " は控えにいます。守備位置と控えをタップしてください";
      }
      const position = rows[match].positionNumber;
      if (position && current.positionNumber && position !== current.positionNumber)
        return "この選手は別の守備位置にいます。守備位置を確認してください";
      const next = exchangePlayers(rows, slot, match);
      if (position) next[slot] = { ...next[slot], positionNumber: position };
      // A provisional name is the same player, not an extra reserve.
      next[match] = { ...next[match], name:"", batterBox:"unknown" };
      return next;
    }
    if (!hasPlayerInfo(current) && !hasRosterSpace(rows)) return "名簿が満員です。控えから選んでください";
  }
  return rows.map((p,i) => i === slot ? { ...p, jerseyNumber: value } : p);
}

// Keep the existing roster key, including rosters saved before v220.
const rosterKey = "aiscore.startingOrder.v1";
const lineupKey = "aiscore.savedLineup.v1";

export function ownTeamWithName(team: AppState["ownTeam"], name: string) {
  if (name === team.name) return team;
  const { id, shortName, ...rest } = team;
  return { ...rest, name };
}

// IDs are stable throughout a game. Legacy rosters may contain any subset
// of the default slot IDs, including IDs previously assigned to substitutes.
function padRows(rows: Player[], team: TeamKey, length: number): Player[] {
  if (rows.length >= length) return rows;
  const next = [...rows];
  const ids = new Set(rows.map(p => p.rowId));
  const prefix = team === "own" ? "own-slot-" : "opponent-";
  for (let i = 1; next.length < length; i++) {
    const rowId = prefix + i;
    if (!ids.has(rowId)) next.push({ ...initialState.opponentOrder[9], rowId, batterBox:"unknown" });
  }
  return next;
}

function onBench(p: Player): Player {
  return { ...p, battingOrder: "", positionNumber: "" };
}

// Every new match starts with nine empty batting slots. A saved v219
// starting order and a saved roster go through the same conversion.
function newRoster(rows: Player[], team: TeamKey): Player[] {
  const bench = rows.filter(hasPlayerInfo).map(onBench);
  const blanks = padRows(bench, team, Math.min(maxLineupRows, 9 + bench.length + 3)).slice(bench.length);
  return [...blanks.slice(0, 9), ...bench, ...blanks.slice(9)];
}

function validRoster(rows: unknown): rows is Player[] {
  return isLineup(rows) && rows.length <= maxLineupRows && rows.filter(hasPlayerInfo).length <= maxRosterPlayers;
}

export function newGameWithStarters(): AppState {
  const fresh = structuredClone(initialState);
  let roster = fresh.ownOrder;
  try {
    const saved = JSON.parse(window.localStorage.getItem(rosterKey) || "null");
    if (typeof saved?.name === "string" && validRoster(saved.rows)) {
      fresh.ownTeam = ownTeamWithName(fresh.ownTeam, saved.name);
      roster = saved.rows;
    }
  } catch { /* Unavailable storage or an invalid preference. */ }
  fresh.ownOrder = newRoster(roster, "own");
  fresh.opponentOrder = newRoster([], "opponent");
  fresh.game.currentBatterJerseyNumber = "";
  return fresh;
}

function canEditSetup(state: AppState) {
  return !state.game.gameStarted && !state.game.gameEnded && !state.plate.pinchHit && !state.scoreLog.length &&
    validRoster(state.ownOrder) && !getDuplicateValues(state.ownOrder, "jerseyNumber").size;
}

export function saveRoster(state: AppState): boolean {
  if (!canEditSetup(state)) return false;
  try {
    const rows = newRoster(state.ownOrder, "own");
    window.localStorage.setItem(rosterKey, JSON.stringify({ name: state.ownTeam.name, rows }));
    return true;
  } catch {
    return false;
  }
}

function validStarters(rows: unknown): rows is Player[] {
  return isLineup(rows) && rows.length <= 18 &&
    rows.slice(9).every(p => !p.battingOrder && !!p.positionNumber && hasPlayerInfo(p)) &&
    rows.every(p => /^[1-9]?$/.test(p.positionNumber) && /^\d*$/.test(p.jerseyNumber)) &&
    rows.filter(p => hasPlayerInfo(p) || p.positionNumber).length <= 9 &&
    rows.some(p => hasPlayerInfo(p) || p.positionNumber) &&
    !getDuplicateValues(rows, "jerseyNumber").size && !getDuplicateValues(rows, "positionNumber").size;
}

// Keep the original nine slots, including unnamed or batting-only starters.
// Only fielders without a known batting slot follow them, never true reserves.
function savedParticipants(rows: Player[]) {
  return rows.filter((p,i) => i < 9 || !!p.positionNumber);
}

export function saveStartingOrder(state: AppState): boolean {
  if (!canEditSetup(state)) return false;
  const starters = savedParticipants(state.ownOrder);
  if (!validStarters(starters)) return false;
  try {
    window.localStorage.setItem(lineupKey, JSON.stringify(starters));
    return true;
  } catch {
    return false;
  }
}

// Slot IDs can be re-used after clearing a roster. Require a matching name
// or number as well, and always use the current player's details.
function samePlayer(a: Player, b: Player) {
  return a.rowId === b.rowId && (
    (!!a.jerseyNumber && a.jerseyNumber === b.jerseyNumber) ||
    (!!a.name.trim() && a.name.trim() === b.name.trim())
  );
}

export function hasUnsavedStarters(state: AppState) {
  const roster = newGameWithStarters().ownOrder;
  return savedParticipants(state.ownOrder).some(p => hasPlayerInfo(p) && !roster.some(q =>
    p.rowId === q.rowId && p.jerseyNumber === q.jerseyNumber && p.name === q.name && p.batterBox === q.batterBox
  ));
}

export function readSavedStarters(): Player[] | string {
  let saved: unknown;
  try {
    const value = window.localStorage.getItem(lineupKey);
    if (value === null) return "保存したオーダーがありません";
    saved = JSON.parse(value);
  } catch {
    return "オーダーを読み込めません";
  }
  return validStarters(saved) ? saved : "保存したオーダーが正しくありません";
}

export function canLoadStartingOrder(state: AppState, saved = readSavedStarters()): boolean {
  return canEditSetup(state) && typeof saved !== "string" && saved.some(starter =>
    hasPlayerInfo(starter) ? state.ownOrder.some(p => samePlayer(p, starter)) : !!starter.positionNumber
  );
}

export function loadStartingOrder(state: AppState): { rows: Player[]; missing: number } | string {
  if (!canEditSetup(state)) return "オーダーを読み込めません";
  const saved = readSavedStarters();
  if (typeof saved === "string") return saved;
  let rows = newRoster(state.ownOrder, "own");
  let missing = 0;
  for (const [i, starter] of saved.entries()) {
    if (hasPlayerInfo(starter)) {
      const index = rows.findIndex((p, j) => j >= 9 && samePlayer(p, starter));
      if (index < 0) {
        missing++;
        continue;
      }
      if (i >= 9) {
        rows[index] = { ...rows[index], positionNumber: starter.positionNumber };
        continue;
      }
      rows = exchangePlayers(rows, i, index);
    }
    rows[i] = { ...rows[i], battingOrder: String(i + 1), positionNumber: starter.positionNumber };
  }
  if (!validStarters(savedParticipants(rows))) return "保存したオーダーの選手が名簿にいません";
  return { rows, missing };
}

export function blankOwnOrder(): Player[] {
  return newRoster([], "own");
}

export function addReserve(rows: Player[], team: TeamKey): Player[] {
  if (rows.length >= maxLineupRows || !hasRosterSpace(rows)) return rows;
  return padRows(rows, team, rows.length + 1);
}

export function addOwnReserve(rows: Player[]): Player[] {
  return addReserve(rows, "own");
}

// Returning an existing player to the bench needs a destination row even
// when the roster has reached its cap. It never creates another player.
export function ensureVacantReserve(rows: Player[], team: TeamKey, protectedIds?: ReadonlySet<string>): Player[] {
  if (rows.length >= maxLineupRows ||
      rows.slice(9).some(p => !hasPlayerInfo(p) && !protectedIds?.has(p.rowId))) return rows;
  return padRows(rows, team, rows.length + 1);
}

// Expand the reserve pool once at Play Ball. Empty starter slots can refer
// to known bench players, so don't count those people twice when allocating
// rows for anonymous substitutes. A complete order still needs just 21 rows.
export function prepareForPlay(rows: Player[], team: TeamKey = rows[0]?.rowId.startsWith("opponent-") ? "opponent" : "own"): Player[] {
  const starters = rows.slice(0, 9).map((p, i) => ({ ...p, battingOrder: String(i + 1) }));
  const bench = rows.slice(9).filter(hasPlayerInfo).map(p => ({ ...p, battingOrder: "" }));
  const extra = Math.min(bench.length, starters.filter(p => !hasPlayerInfo(p)).length);
  const total = maxRosterPlayers + extra;
  const blanks = rows.slice(9).filter(p => !hasPlayerInfo(p)).slice(0, Math.max(0, total - 9 - bench.length)).map(onBench);
  return padRows([...starters, ...bench, ...blanks], team, total);
}
