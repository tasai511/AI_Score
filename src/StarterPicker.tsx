import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { formatJerseyNumber } from "./scoreRules";
import { starterBench } from "./starterCorrection";
import type { AppState, Player, TeamKey } from "./types";
import "./starter-picker.css";

export const positionNames = ["", "投手", "捕手", "一塁手", "二塁手", "三塁手", "遊撃手", "左翼手", "中堅手", "右翼手"];

// Identify a previously unknown starter without recording a substitution.
export function StarterPicker({ state, team, player, onChoose, onManual, onSkip, onPinch, promptAction }: {
  state: AppState;
  team: TeamKey;
  player: Player;
  onChoose: (rowId: string, position: string) => string | undefined;
  onManual: (position: string) => void;
  onSkip: () => void;
  onPinch?: () => void;
  promptAction?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [position, setPosition] = useState(player.positionNumber);
  const [error, setError] = useState<string>();
  const own = team === "own";
  const starters = (own ? state.ownOrder : state.opponentOrder).slice(0, 9);
  const pitcher = own ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber;
  const choices = starterBench(state, team);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className="starter-picker" data-team={team} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onSkip(); }}>
    <header>
      <span>{own ? "自チーム" : "相手チーム"}</span>
      <strong id={title}>{state.game.battingOrder}番の選手を選択</strong>
    </header>
    <label>守備位置{!player.positionNumber && "（任意）"}
      <select aria-label="守備位置" value={position} disabled={!!player.positionNumber}
        onChange={e => { setPosition(e.target.value); setError(undefined); }}>
        <option value="">未登録</option>
        {positionNames.slice(1).map((name, index) => {
          const number = String(index + 1);
          return <option key={number} value={number}
            disabled={starters.some(p => p.rowId !== player.rowId && p.positionNumber === number)}>
            {number} {name}
          </option>;
        })}
      </select>
    </label>
    <div className="starter-picker-list">
      {choices.map(p => <button key={p.rowId} type="button" data-player={p.rowId}
        onClick={() => setError(onChoose(p.rowId, position))}>
        {p.jerseyNumber && <b>{formatJerseyNumber(p.jerseyNumber)}</b>}
        {p.name && <span>{p.name}</span>}
        {pitcher && p.jerseyNumber === pitcher && <small>投手</small>}
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <footer data-pinch={!!onPinch || undefined}>
      <button type="button" onClick={onSkip}>スキップ</button>
      {onPinch && <button type="button" onClick={onPinch}>代打を選ぶ</button>}
      <button type="button" onClick={() => onManual(position)}>背番号を入力</button>
    </footer>
    {promptAction}
  </dialog>;
}
