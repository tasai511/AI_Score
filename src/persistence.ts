import { createSample, sampleEvent, sampleId, practiceId } from "./sample";
import type { AppState } from "./types";
import { upgradeLegacyScoreLogRecord } from "./scoreRules";

export type StateSnapshot = Omit<AppState, "scoreLog">;

export interface GameRecord {
  // Frozen at Play Ball, even when a substitution precedes the first delivery.
  openingOrders?: Pick<AppState, "ownOrder" | "opponentOrder">;
  notes?: Record<string, string>;
  state: AppState;
  preAtBatSnapshots: StateSnapshot[];
  currentAtBatStartSnapshot: StateSnapshot;
}

export interface GameSummary {
  id: string;
  updatedAt: number;
  date: string;
  event: string;
  time: string;
  battingSide: AppState["ownTeam"]["battingSide"];
  ownTeamName: string;
  opponentTeamName: string;
  ownScore: number;
  opponentScore: number;
  inning: number;
  half: "表" | "裏";
  gameStarted: boolean;
  gameEnded?: boolean;
}

const INDEX_KEY = "aiscore.gameIndex";
const GAME_KEY_PREFIX = "aiscore.game.";

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function stripScoreLog(state: AppState): StateSnapshot {
  const { scoreLog, ...rest } = state;
  return rest;
}

export function createNewGameId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `game-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const legacySampleIntro = "西武の先発メンバーは6月4日の阪神戦と同じです。試合内容は架空です。\nマスをタップすると打席の解説が読めます。\n";
const sampleRemoved = "aiscore.sampleRemoved";
const hintSeen = "aiscore.hintSeen";
let sample: GameRecord | undefined;
function defaultSample() {
  return sample ??= createSample();
}

export function showFirstHint() {
  try { return !getStorage()?.getItem(hintSeen); } catch { return true; }
}
export function dismissFirstHint() {
  try { getStorage()?.setItem(hintSeen, "1"); } catch { /* Private browsing */ }
}

// A built-in example costs no local storage until the user edits it.
export function loadGameIndex(): GameSummary[] {
  const games = savedGames();
  const savedSample = games.find(g => g.id === sampleId);
  if (savedSample) savedSample.gameEnded = true;
  // Keep saved examples together with their original roster and edits.
  try {
    if (!savedSample && !getStorage()?.getItem(sampleRemoved)) {
      const {state, notes} = defaultSample();
      games.push(buildGameSummary(sampleId, state, notes));
    }
  } catch { /* Always keep real games accessible. */ }
  return games;
}

function upgradeSampleEvent(id: string, event: string) {
  return id === sampleId && event === "サンプル試合　交流戦" ? sampleEvent : event;
}

function savedGames(): GameSummary[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Older summaries need the event from the saved score sheet.
    return parsed.map((entry: GameSummary) => {
      if (entry.battingSide && typeof entry.date === "string" && typeof entry.event === "string") return { ...entry, time: entry.time ?? "" };
      try {
        const { state, notes } = JSON.parse(storage.getItem(GAME_KEY_PREFIX + entry.id) || "{}");
        return {
          ...entry,
          battingSide: state?.ownTeam?.battingSide ?? entry.battingSide ?? "top",
          event: upgradeSampleEvent(entry.id, notes?.event ?? entry.event ?? "").trim(),
          ownTeamName: state?.ownTeam?.name || entry.ownTeamName,
          date: notes?.date ?? entry.date ?? "",
          time: notes?.time ?? entry.time ?? ""
        };
      } catch {
        return { ...entry, event: entry.event ?? "", battingSide: entry.battingSide ?? "top", date: entry.date ?? "", time: entry.time ?? "" };
      }
    });
  } catch {
    return [];
  }
}

function saveGameIndex(index: GameSummary[]) {
  const storage = getStorage();
  if (!storage) return false;
  storage.setItem(INDEX_KEY, JSON.stringify(index));
  return true;
}

export function buildGameSummary(id: string, state: AppState, notes: Record<string, string> = {}): GameSummary {
  return {
    id,
    updatedAt: Date.now(),
    date: notes.date || "",
    event: notes.event?.trim() ?? "",
    time: notes.time || "",
    battingSide: state.ownTeam.battingSide,
    ownTeamName: state.ownTeam.name || state.ownTeam.shortName || "自チーム",
    opponentTeamName: state.opponentTeam.name || "相手チーム",
    ownScore: state.game.ownScore,
    opponentScore: state.game.opponentScore,
    inning: state.game.inning,
    half: state.game.half,
    gameStarted: state.game.gameStarted,
    ...(state.game.gameEnded && { gameEnded: true })
  };
}

export function loadGame(id: string): GameRecord | null {
  const storage = getStorage();
  try {
    const raw = storage?.getItem(GAME_KEY_PREFIX + id);
    if (!raw && id === sampleId && !storage?.getItem(sampleRemoved)) return structuredClone(defaultSample());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.state) return null;
    const record = upgradeLegacyScoreLogRecord({
      state: parsed.state as AppState,
      preAtBatSnapshots: Array.isArray(parsed.preAtBatSnapshots) ? parsed.preAtBatSnapshots : [],
      currentAtBatStartSnapshot: parsed.currentAtBatStartSnapshot ?? stripScoreLog(parsed.state as AppState)
    });
    const notes = parsed.notes ?? {};
    if (id === sampleId) {
      // Old samples may have user edits. Keep their score sheet and snapshots.
      record.state.game.gameEnded = true;
      notes.event = upgradeSampleEvent(id, notes.event ?? "");
    }
    if (id === sampleId && typeof notes.memo === "string" && notes.memo.startsWith(legacySampleIntro)) {
      notes.memo = notes.memo.slice(legacySampleIntro.length);
    }
    return { ...record, notes, ...(parsed.openingOrders && { openingOrders: parsed.openingOrders }) };
  } catch {
    return null;
  }
}

export function saveGame(id: string, record: GameRecord) {
  if (id === practiceId) return false;
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(GAME_KEY_PREFIX + id, JSON.stringify(record));
    const index = savedGames();
    const summary = buildGameSummary(id, record.state, record.notes);
    const nextIndex = [summary, ...index.filter((entry) => entry.id !== id)];
    return saveGameIndex(nextIndex);
  } catch {
    return false;
  }
}

// A transfer is always a new game. Never take an ID from the selected file,
// or replace an unreadable index with an empty one during an import.
export function saveGameCopy(record: GameRecord): string | null {
  const storage = getStorage();
  if (!storage) return null;
  const id = createNewGameId();
  const key = GAME_KEY_PREFIX + id;
  try {
    const index = JSON.parse(storage.getItem(INDEX_KEY) ?? "[]");
    if (!Array.isArray(index) || index.some(game => game.id === id) || storage.getItem(key) !== null) return null;
    const summary = buildGameSummary(id, record.state, record.notes);
    storage.setItem(key, JSON.stringify(record));
    try {
      storage.setItem(INDEX_KEY, JSON.stringify([summary, ...index]));
    } catch {
      storage.removeItem(key);
      return null;
    }
    return id;
  } catch {
    return null;
  }
}

export function deleteGame(id: string) {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (id === sampleId) storage.setItem(sampleRemoved, "1");
    storage.removeItem(GAME_KEY_PREFIX + id);
    saveGameIndex(savedGames().filter((entry) => entry.id !== id));
  } catch {
    // ignore
  }
}
