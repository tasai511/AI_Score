import { useRef, useState } from "react";
import type { DefenseDraft, DefenseMove } from "./defense";
import { formatJerseyNumber } from "./scoreRules";
import type { Player } from "./types";
import "./defense-editor.css";

interface DefenseEditorProps {
  draft: DefenseDraft;
  fielders: Record<string, Player | undefined>;
  reserves: Player[];
  cap: string;
  points: Record<string, { x: number; y: number }>;
  positionName: (number: string) => string;
  onChange: (draft: DefenseDraft) => void;
  onCancel: () => void;
  onConfirm: () => void;
  error?: string;
}

function playerName(player?: Player) {
  return player ? [formatJerseyNumber(player.jerseyNumber), player.name.trim()].filter(Boolean).join(" ") : "";
}

const positions = ["1","2","3","4","5","6","7","8","9"];

export function DefenseEditor({
  draft, fielders, reserves, cap, points, positionName, onChange, onCancel, onConfirm, error
}: DefenseEditorProps) {
  const { selected, changes } = draft;
  const dialog = useRef<HTMLDialogElement>(null);
  const [number, setNumber] = useState("");
  const available = reserves.filter(player => playerName(player));
  const blank = reserves.find(player => !playerName(player));
  const match = available.find(player => player.jerseyNumber.trim() === number);
  const onField = number && Object.values(fielders).some(player => player?.jerseyNumber.trim() === number);
  const title = (position: string) => position + " " + positionName(position);
  const label = (position: string) => [title(position), playerName(fielders[position])].filter(Boolean).join("　");

  function add(move: DefenseMove) {
    onChange({ selected: "", changes: [...changes, move] });
  }

  function choose(position: string) {
    if (selected && selected !== position) add({position: selected, swap: position});
    else onChange({selected: selected ? "" : position, changes});
  }

  function substitute(rowId: string, jerseyNumber?: string) {
    dialog.current?.close();
    add({ position: selected, rowId, jerseyNumber });
  }

  // Show the assignments after all swaps, including a replacement following a swap.
  const changed = new Set(changes.flatMap(move => "swap" in move ? [move.position, move.swap] : [move.position]));
  const summaries = changes.map(move => "swap" in move
    ? positionName(move.position) + "↔" + positionName(move.swap)
    : positionName(move.position) + "に" + (formatJerseyNumber(move.jerseyNumber) ||
      playerName(Object.values(fielders).find(player => player?.rowId === move.rowId)) || "控え選手"));

  return <section className="defense-editor" aria-label="守備交代">
    <div className="defense-ground">
      <div className="defense-plot">
        <img className="defense-turf" src="assets/school-field.svg" alt="" />
        {positions.map(position => {
          const {x, y} = points["position-" + position];
          const player = fielders[position];
          const name = playerName(player);
          return <button type="button" key={position} className="defense-fielder"
            data-defense-position={position} data-changed={changed.has(position) || undefined}
            aria-pressed={selected === position} aria-label={label(position)}
            style={{left: x / 1254 * 100 + "%", top: y / 1380 * 100 + "%"}}
            onClick={() => choose(position)}>
            <span className="defense-cap" style={{backgroundImage: cap}}>{position}</span>
            {name && <span className="defense-label">
              {formatJerseyNumber(player?.jerseyNumber)}
              <span className={player?.jerseyNumber ? "defense-optional-name" : ""}> {player?.name}</span>
            </span>}
          </button>;
        })}
      </div>
    </div>

    <div className="defense-controls">
      <div className="defense-instruction" aria-live="polite">
        <strong>{selected ? label(selected) : "守備交代"}</strong>
        <span>{selected ? "交代相手を選びます" : "入れ替える帽子を2つ選びます"}</span>
      </div>
      {!!changes.length && <div className="defense-review">
        <div aria-live="polite" className="defense-summary" key={changes.length}>
          {error ? <span role="alert">{error}</span> : summaries.join("、")}
        </div>
        <button type="button" className="defense-undo" onClick={() =>
          onChange({selected: "", changes: changes.slice(0, -1)})}>1つ戻す</button>
      </div>}
      {!changes.length && error && <span role="alert">{error}</span>}
      <div className="defense-actions">
        <button type="button" className="defense-cancel" onClick={onCancel}>取消</button>
        <button type="button" className="defense-bench" disabled={!selected}
          onClick={() => { setNumber(""); dialog.current?.showModal(); }}>控え選手と交代</button>
        <button type="button" className="defense-confirm" disabled={!changes.length || !!selected || !!error}
          onClick={onConfirm}>確定</button>
      </div>
    </div>

    <dialog ref={dialog} className="defense-dialog" aria-labelledby="defense-heading">
      <header>
        <strong id="defense-heading">{selected && label(selected)} と交代</strong>
        <button type="button" onClick={() => dialog.current?.close()}>戻る</button>
      </header>
      {blank && <form onSubmit={e => {
        e.preventDefault();
        if (number && !onField) substitute(match?.rowId ?? blank.rowId, match ? undefined : number);
      }}>
        <input className="defense-number" type="text" inputMode="numeric" aria-label="交代選手の背番号"
          autoComplete="off" placeholder="背番号を入力" value={number}
          onChange={e => setNumber(e.target.value.normalize("NFKC").replace(/\D/g, ""))} />
        <button className="defense-register" type="submit" disabled={!number || !!onField}>交代</button>
      </form>}
      {onField && <p role="alert">この背番号の選手は出場中です。</p>}
      {!!available.length && <div className="defense-reserves">
        {available.map(player =>
          <button type="button" key={player.rowId} data-row-id={player.rowId}
            className="defense-reserve" onClick={() => substitute(player.rowId)}>
            {playerName(player)}
          </button>)}
      </div>}
      {!blank && !available.length && <p>交代できる控え選手がいません。</p>}
    </dialog>
  </section>;
}
