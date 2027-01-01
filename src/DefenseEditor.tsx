import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DefenseDraft, DefenseMove } from "./defense";
import { DefenseArrows, defenseOrigins } from "./DefenseArrows";
import { formatJerseyNumber } from "./scoreRules";
import type { Player, TeamKey } from "./types";
import "./defense-editor.css";

interface DefenseEditorProps {
  team: TeamKey;
  lesson?: ReactNode;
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
  revision?: {
    times: number[];
    index: number;
    onSelect: (index: number) => void;
    onRemove?: () => void;
  };
}

function playerName(player?: Player) {
  return player ? [formatJerseyNumber(player.jerseyNumber), player.name.trim()].filter(Boolean).join(" ") : "";
}

const positions = ["1","2","3","4","5","6","7","8","9"];

// The same modal and controls serve the starting order and an in-game change.
// Only the caller decides how a draft is recorded when it is confirmed.
export function PositionDialog({ team, title, live = false, onClose, children }: {
  team: TeamKey;
  title: string;
  live?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  return <dialog ref={dialog} className={live ? "order-position-dialog defense-editor" : "order-position-dialog"}
    data-team={team} aria-labelledby={heading}
    onCancel={event => {
      // Escape in a nested reserve or removal dialog belongs to that dialog.
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();
    }}>
    <div className="order-position-dialog-header">
      <strong id={heading}>{title}</strong>
      <button type="button" className="order-position-close" aria-label={live ? "守備交代を取消" : "守備配置を取消"}
        onClick={onClose} autoFocus>×</button>
    </div>
    {children}
  </dialog>;
}

export function PositionActions({ canUndo, canConfirm, onCancel, onUndo, onConfirm }: {
  canUndo: boolean;
  canConfirm: boolean;
  onCancel: () => void;
  onUndo: () => void;
  onConfirm: () => void;
}) {
  return <div className="order-position-dialog-actions order-position-final-actions">
    <button type="button" className="defense-cancel" onClick={onCancel}>取消</button>
    <button type="button" className="defense-undo" disabled={!canUndo} onClick={onUndo}>1つ戻す</button>
    <button type="button" className="order-position-confirm defense-confirm" disabled={!canConfirm}
      onClick={onConfirm}>確定</button>
  </div>;
}

// Shared field, caps and coordinate system for position selection and substitutions.
export function DefenseField({ fielders, cap, points, positionName, selected, onChoose, origins, battingOrders, showVacant }: {
  fielders: Record<string, Player | undefined>;
  cap: string;
  points: Record<string, { x: number; y: number }>;
  positionName: (number: string) => string;
  selected: string;
  onChoose: (position: string) => void;
  origins?: ReturnType<typeof defenseOrigins>;
  battingOrders?: Record<string, number>;
  showVacant?: boolean;
}) {
  return <div className="defense-ground">
      <div className="defense-plot">
        <img className="defense-turf" src="assets/school-field.svg" alt="" />
        {origins && <DefenseArrows origins={origins} points={points} />}
        {positions.map(position => {
          const {x, y} = points["position-" + position];
          const player = fielders[position];
          const name = playerName(player);
          const incoming = origins?.[position] === "";
          const changed = (origins?.[position] ?? position) !== position;
          return <button type="button" key={position} className="defense-fielder"
            data-defense-position={position} data-changed={changed || undefined} data-vacant={showVacant && !player || undefined}
            aria-pressed={selected === position} aria-label={[position + " " + positionName(position), battingOrders?.[position] ? battingOrders[position] + "番" : "", name, showVacant && !player ? "未配置" : "", incoming ? "控えから出場" : ""].filter(Boolean).join("　")}
            style={{left: x / 1254 * 100 + "%", top: y / 1380 * 100 + "%"}}
            onClick={() => onChoose(position)}>
            <span className="defense-cap" style={{backgroundImage: cap}}>{position}</span>
            {incoming && <span className="defense-in" aria-hidden="true">IN</span>}
            {!name && player && <span className="defense-label">{battingOrders?.[position] ? battingOrders[position] + "番" : "未登録"}</span>}
            {name && <span className="defense-label">
              {formatJerseyNumber(player?.jerseyNumber)}
              <span className={player?.jerseyNumber ? "defense-optional-name" : ""}> {player?.name}</span>
            </span>}
          </button>;
        })}
      </div>
    </div>;
}

export function DefenseEditor({
  team, lesson, draft, fielders, reserves, cap, points, positionName, onChange, onCancel, onConfirm, error, revision
}: DefenseEditorProps) {
  const { selected, changes } = draft;
  const removeDialog = useRef<HTMLDialogElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [registering, setRegistering] = useState(false);
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const available = reserves.filter(player => playerName(player));
  const blank = reserves.find(player => !playerName(player));
  const match = number ? available.find(player => player.jerseyNumber.trim() === number) : undefined;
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

  function substitute(rowId: string, jerseyNumber?: string, name?: string) {
    dialog.current?.close();
    add({ position: selected, rowId, jerseyNumber, name });
  }

  const origins = useMemo(() => defenseOrigins(changes), [changes]);
  // Use the open cell in a short list. Keep registration outside scrollable lists.
  const inGrid = !!blank && available.length <= 5 && available.length % 2 === 1;
  const addReserve = blank ? <button type="button" className="defense-add" onClick={() => {
    setName(""); setNumber(""); setRegistering(true);
  }}>＋ 控え選手登録</button> : <p>控え選手の登録枠に空きがありません。</p>;

  return <PositionDialog team={team} live title={(team === "own" ? "自チーム" : "相手チーム") + "の守備交代"}
    onClose={onCancel}>
    <DefenseField fielders={fielders} cap={cap} points={points} positionName={positionName}
      selected={selected} onChoose={choose} origins={origins} />

    <div className="order-position-body defense-controls">
      {revision && <div className="defense-revision">
        {revision.times.length > 1 ? <select aria-label="交代のタイミング" value={revision.index}
          onChange={e => revision.onSelect(Number(e.target.value))}>
          {revision.times.map((pitch, i) =>
            <option key={pitch} value={i}>{pitch ? pitch + "球目の後" : "初球前"}</option>)}
        </select> : <strong>初球前</strong>}
        {revision.onRemove ? <>
          <span>交代前から選び直し</span>
          <button type="button" onClick={() => removeDialog.current?.showModal()}>交代を削除</button>
        </> : <span>守備交代を追加</span>}
      </div>}
      <div className="order-position-instruction" aria-live="polite">
        {selected ? <><strong>{label(selected)}</strong>　交代相手を選択</> : "入れ替える帽子を2つ選択"}
      </div>
      {error && <div role="alert" className="defense-error">{error}</div>}
      <div className="order-position-dialog-actions">
        <button type="button" className="defense-bench" aria-haspopup="dialog" disabled={!selected}
          onClick={() => { setRegistering(false); dialog.current?.showModal(); }}>控え選手と交代</button>
      </div>
      <PositionActions canUndo={!!changes.length} canConfirm={!!changes.length && !selected && !error}
        onCancel={onCancel} onUndo={() => onChange({selected: "", changes: changes.slice(0, -1)})}
        onConfirm={onConfirm} />
    </div>

    {revision?.onRemove && <dialog ref={removeDialog} className="confirm-panel defense-remove"
      aria-labelledby="defense-remove-heading" role="alertdialog">
      <p id="defense-remove-heading">この時点の守備交代を削除しますか？</p>
      <div className="confirm-actions">
        <button type="button" className="confirm-cancel" onClick={() => removeDialog.current?.close()}>キャンセル</button>
        <button type="button" className="confirm-ok" onClick={() => {
          removeDialog.current?.close();
          revision.onRemove?.();
        }}>実行</button>
      </div>
    </dialog>}

    <dialog ref={dialog} className="defense-dialog" aria-labelledby="defense-heading">
      <header>
        <strong id="defense-heading">{registering ? "控え選手登録" : selected && label(selected) + " と交代"}</strong>
        <button type="button" onClick={() => registering ? setRegistering(false) : dialog.current?.close()}>戻る</button>
      </header>
      {registering && blank ? <form onSubmit={e => {
        e.preventDefault();
        if (!onField && (number || name.trim())) {
          if (match) substitute(match.rowId);
          else substitute(blank.rowId, number, name.trim());
        }
      }}>
        <div className="defense-inputs">
          <input className="defense-number" type="text" inputMode="numeric" aria-label="交代選手の背番号"
            autoComplete="off" placeholder="背番号" value={number}
            onChange={e => setNumber(e.target.value.normalize("NFKC").replace(/\D/g, ""))} />
          <input type="text" autoComplete="off" placeholder="名前（任意）" aria-label="交代選手の名前"
            disabled={!!match} value={match?.name ?? name} onChange={e => setName(e.target.value)} />
        </div>
        {onField ? <p role="alert">この背番号の選手は出場中です。</p>
          : match ? <p>{playerName(match)} は登録済みです。</p>
          : <p>名前も背番号もあとで入力できます。</p>}
        <div className="defense-registration-actions">
          <button type="button" className="defense-skip" onClick={() => substitute(blank.rowId)}>スキップ</button>
          <button className="defense-register" type="submit" disabled={(!number && !name.trim()) || !!onField}>
            {match ? "この選手と交代" : "登録して交代"}
          </button>
        </div>
      </form> : <>
        {!!available.length && <div className="defense-reserves">
          {available.map(player =>
            <button type="button" key={player.rowId} data-row-id={player.rowId}
              className="defense-reserve" onClick={() => substitute(player.rowId)}>
              {playerName(player)}
            </button>)}
          {inGrid && addReserve}
        </div>}
        {!inGrid && addReserve}
      </>}
    </dialog>
    {lesson && <div className="defense-lesson-layer">{lesson}</div>}
  </PositionDialog>;
}
