import { buildGameSummary, loadGame, saveGameCopy, type GameRecord } from "./persistence";
import { isGameRecord } from "./validateGameRecord";

const format = "dream-score";
const version = 1;
// A full localStorage game can be several MB once Japanese text is UTF-8 encoded.
const maxBytes = 16 * 1024 * 1024;
const wrongFile = "ドリームスコアの「書き出し」で保存した試合ファイル（.json）を選んでください。";
const invalidGame = "試合データに不足や誤りがあります。元の端末でもう一度書き出してください。";

export function exportGame(id: string) {
  const record = loadGame(id);
  if (!record) throw new Error("試合が見つかりません。試合一覧を開き直してください。");
  const text = JSON.stringify({ format, version, record });
  // Validate the persisted form, which omits undefined fields.
  parseGameFile(text);
  const game = buildGameSummary(id, record.state, record.notes);
  const teams = [game.ownTeamName, game.opponentTeamName];
  if (game.battingSide === "bottom") teams.reverse();
  const stem = [game.date, teams.join("対")].filter(Boolean).join("_")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  const filename = Array.from(stem).slice(0, 55).join("") + ".dreamscore.json";
  return { text, filename };
}

export function parseGameFile(text: string): GameRecord {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(wrongFile);
  }
  if (data?.format !== format) throw new Error(wrongFile);
  if (data.version !== version) throw new Error("この形式の試合ファイルには対応していません。アプリのバージョンを確認してください。");
  if (!isGameRecord(data.record)) throw new Error(invalidGame);
  return data.record;
}

export async function readGameFile(file: File) {
  if (file.size > maxBytes) throw new Error("ファイルが大きすぎます。16 MB以内の試合ファイルを選んでください。");
  const text = await file.text().catch(() => { throw new Error("ファイルを開けませんでした。もう一度選んでください。"); });
  return parseGameFile(text);
}

export function importGame(record: GameRecord) {
  if (!isGameRecord(record)) throw new Error(invalidGame);
  const id = saveGameCopy(record);
  if (!id) throw new Error("試合を追加できませんでした。端末の空き容量とブラウザの保存設定を確認してください。");
  return id;
}
