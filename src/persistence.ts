import type { AppState } from "./types";
import { upgradeLegacyScoreLogRecord } from "./scoreRules";

export type StateSnapshot = Omit<AppState, "scoreLog">;

export interface GameRecord {
  notes?: Record<string, string>;
  state: AppState;
  preAtBatSnapshots: StateSnapshot[];
  currentAtBatStartSnapshot: StateSnapshot;
}

export interface GameSummary {
  id: string;
  updatedAt: number;
  date: string;
  time: string;
  battingSide: AppState["ownTeam"]["battingSide"];
  ownTeamName: string;
  opponentTeamName: string;
  ownScore: number;
  opponentScore: number;
  inning: number;
  half: "表" | "裏";
  gameStarted: boolean;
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

export function loadGameIndex(): GameSummary[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Older indexes omitted batting order and stored only the short name.
    return parsed.map((entry: GameSummary) => {
      if (entry.battingSide && typeof entry.date === "string") return entry;
      try {
        const { state, notes } = JSON.parse(storage.getItem(GAME_KEY_PREFIX + entry.id) || "{}");
        return {
          ...entry,
          battingSide: state?.ownTeam?.battingSide ?? "top",
          ownTeamName: state?.ownTeam?.name || entry.ownTeamName,
          date: notes?.date ?? entry.date ?? "",
          time: notes?.time ?? entry.time ?? ""
        };
      } catch {
        return { ...entry, battingSide: "top", date: entry.date ?? "", time: entry.time ?? "" };
      }
    });
  } catch {
    return [];
  }
}

function saveGameIndex(index: GameSummary[]) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    // Storage full or unavailable: ignore, autosave will retry on next change.
  }
}

export function buildGameSummary(id: string, state: AppState, notes: Record<string, string> = {}): GameSummary {
  return {
    id,
    updatedAt: Date.now(),
    date: notes.date || "",
    time: notes.time || "",
    battingSide: state.ownTeam.battingSide,
    ownTeamName: state.ownTeam.name || state.ownTeam.shortName || "自チーム",
    opponentTeamName: state.opponentTeam.name || "相手チーム",
    ownScore: state.game.ownScore,
    opponentScore: state.game.opponentScore,
    inning: state.game.inning,
    half: state.game.half,
    gameStarted: state.game.gameStarted
  };
}

export function loadGame(id: string): GameRecord | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(GAME_KEY_PREFIX + id);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.state) return null;
    const record = upgradeLegacyScoreLogRecord({
      state: parsed.state as AppState,
      preAtBatSnapshots: Array.isArray(parsed.preAtBatSnapshots) ? parsed.preAtBatSnapshots : [],
      currentAtBatStartSnapshot: parsed.currentAtBatStartSnapshot ?? stripScoreLog(parsed.state as AppState)
    });
    return { ...record, notes: parsed.notes ?? {} };
  } catch {
    return null;
  }
}

export function saveGame(id: string, record: GameRecord) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(GAME_KEY_PREFIX + id, JSON.stringify(record));
    const index = loadGameIndex();
    const summary = buildGameSummary(id, record.state, record.notes);
    const nextIndex = [summary, ...index.filter((entry) => entry.id !== id)];
    saveGameIndex(nextIndex);
  } catch {
    // Storage full or unavailable: the in-memory game continues; the next successful
    // autosave will persist the latest state.
  }
}

export function deleteGame(id: string) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(GAME_KEY_PREFIX + id);
    saveGameIndex(loadGameIndex().filter((entry) => entry.id !== id));
  } catch {
    // ignore
  }
}
