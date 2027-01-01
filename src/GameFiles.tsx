import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { exportGame, importGame, readGameFile } from "./gameTransfer";
import { capPreview, sampleUniforms } from "./appearance";
import { sampleId } from "./sample";
import { buildGameSummary, type GameRecord, type GameSummary } from "./persistence";

export function GameResult({ game }: { game: GameSummary }) {
  const sample = game.id === sampleId;
  const own = { name: game.ownTeamName, score: game.ownScore, cap: "assets/cap-red.svg",
    style: sample ? {content: capPreview(sampleUniforms.own)} : undefined };
  const opponent = { name: game.opponentTeamName, score: game.opponentScore, cap: "assets/cap-blue.svg",
    style: sample ? {content: capPreview(sampleUniforms.opponent)} : undefined };
  const [first, second] = game.battingSide === "bottom" ? [opponent, own] : [own, opponent];
  return (
    <span className="title-game-teams">
      <span><img src={first.cap} style={first.style} alt="" />{first.name}</span>
      <span className="title-game-score"><b>{first.score}</b>–<b>{second.score}</b></span>
      <span><img src={second.cap} style={second.style} alt="" />{second.name}</span>
    </span>
  );
}

export type FileAction = {mode: "export"; game: GameSummary} | {mode: "import"; file: File};

export function TransferIcon({mode}: {mode: FileAction["mode"]}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 15v5h18v-5"/>
    <path d={mode === "import" ? "M12 3v12m-5-5 5 5 5-5" : "M12 15V3m-5 5 5-5 5 5"}/>
  </svg>;
}

function downloadGame(id: string) {
  const { text, filename } = exportGame(id);
  const url = URL.createObjectURL(new Blob([text], {type: "application/json"}));
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

export function GameFileDialog({action, games, onClose, onRetry, onAdded}: {
  action: FileAction;
  games: GameSummary[];
  onClose: () => void;
  onRetry: () => void;
  onAdded: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [record, setRecord] = useState<GameRecord>();
  const [error, setError] = useState("");
  const importing = action.mode === "import";
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (action.mode !== "import") return;
    let active = true;
    readGameFile(action.file).then(
      value => { if (active) setRecord(value); },
      reason => { if (active) setError(reason.message); }
    );
    return () => { active = false; };
  }, [action]);

  const game = action.mode === "export" ? action.game : record && buildGameSummary("", record.state, record.notes);
  const similar = importing && game && games.some(g => g.date === game.date &&
    g.ownTeamName === game.ownTeamName && g.opponentTeamName === game.opponentTeamName);
  function confirm() {
    try {
      if (action.mode === "export") downloadGame(action.game.id);
      else if (record) onAdded(importGame(record));
      else return;
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "試合ファイルを処理できませんでした。");
    }
  }

  const retry = error && importing && !record;
  return <dialog className="game-file-dialog" ref={dialog} aria-labelledby="file-heading" onCancel={onClose}>
    <h2 id="file-heading"><TransferIcon mode={action.mode}/>{importing ? "試合の読み込み" : "試合の書き出し"}</h2>
    <div className="game-file-content">
      {game && <div className="game-file-preview">
        <div className="game-file-date">{game.date?.replace(/-/g, "/") || "日付未設定"} {game.time}</div>
        {game.event && <strong>{game.event}</strong>}
        <GameResult game={game}/>
      </div>}
      {error ? <p role="alert">{error}</p> : !game ? <p role="status">ファイルを確認しています…</p> :
        importing ? <p>{similar && <strong>同じ日付・対戦カードの試合があります。</strong>}
          保存済みの試合はそのまま残し、別の試合として一覧に追加します。</p>
        : <p>選手名や打席メモを含む試合データを保存します。別の端末では「読み込み」からこのファイルを選んでください。</p>}
    </div>
    <div className="game-file-actions">
      <button type="button" onClick={onClose}>{error ? "閉じる" : "キャンセル"}</button>
      <button type="button" onClick={retry ? onRetry : confirm} disabled={!game && !retry}>
        {retry ? "選び直す" : importing ? "試合を追加" : "ファイルに保存"}
      </button>
    </div>
  </dialog>;
}
