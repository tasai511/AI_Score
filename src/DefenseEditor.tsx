import { BattingStrip, BenchMark, compactPoints, nameOf } from "./LineupBoard";
import { BattingBadges } from "./BattingBadges";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DefenseDraft, DefenseMove } from "./defense";
import { DefenseArrows, defenseOrigins } from "./DefenseArrows";
import { formatJerseyNumber } from "./scoreRules";
import type { Player, TeamKey } from "./types";
import "./defense-editor.css";

interface DefenseEditorProps {
  team: TeamKey;
  lesson?: ReactNode;
  battingOrders: Record<string, number>;
  draft: DefenseDraft;
  fielders: Record<string, Player | undefined>;
  rows: Player[];
  unlinked: Player[];
  reserves: Player[];
  former: Player[];
  cap: string;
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
  return player ? nameOf(player) : "";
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

  return <dialog ref={dialog} className={"order-position-dialog " + (live ? "defense-editor" : "starter-dialog")}
    data-team={team} aria-labelledby={heading}
    onCancel={event => {
      // Escape in the nested removal dialog belongs to that dialog.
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
      <button type="button" className="order-position-close" aria-label={live ? "守備交代を取消" : "オーダーの訂正を取消"}
        onClick={onClose} autoFocus>×</button>
    </div>
    {children}
  </dialog>;
}

export function PositionActions({ confirmLabel = "確定", canCancel = true, canUndo, canConfirm, onCancel, onUndo, onConfirm }: {
  confirmLabel?: string;
  canCancel?: boolean;
  canUndo: boolean;
  canConfirm: boolean;
  onCancel: () => void;
  onUndo: () => void;
  onConfirm: () => void;
}) {
  return <div className="order-position-dialog-actions order-position-final-actions">
    <button type="button" className="defense-cancel" disabled={!canCancel} onClick={onCancel}>取消</button>
    <button type="button" className="defense-undo" disabled={!canUndo} onClick={onUndo}>1つ戻す</button>
    <button type="button" className="order-position-confirm defense-confirm" disabled={!canConfirm}
      onClick={onConfirm}>{confirmLabel}</button>
  </div>;
}

// Shared field, caps and coordinate system for position selection and substitutions.
export function DefenseField({ fielders, cap, compact, points, positionName, selected, onChoose, origins, battingOrders, showVacant, showOrders }: {
  compact?: boolean;
  showOrders?: boolean;
  fielders: Record<string, Player | undefined>;
  cap: string;
  points: Record<string, { x: number; y: number }>;
  positionName: (number: string) => string;
  selected?: string;
  onChoose?: (position: string) => void;
  origins?: ReturnType<typeof defenseOrigins>;
  battingOrders?: Record<string, number>;
  showVacant?: boolean;
}) {
  const Fielder = onChoose ? "button" : "div";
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
          return <Fielder key={position} className="defense-fielder"
            type={onChoose ? "button" : undefined} role={onChoose ? undefined : "img"}
            data-defense-position={position} data-changed={changed || undefined} data-vacant={showVacant && !player || undefined}
            aria-pressed={onChoose ? selected === position : undefined}
            aria-label={[position + " " + positionName(position), battingOrders?.[position] ? battingOrders[position] + "番" : "", name, showVacant && !player ? "未配置" : "", incoming ? "控えから出場" : ""].filter(Boolean).join("　")}
            style={{left: x / 1254 * 100 + "%", top: y / 1380 * 100 + "%"}}
            onClick={onChoose ? () => onChoose(position) : undefined}>
            <span className="defense-cap" style={{backgroundImage: cap}}>{position}</span>
            {incoming && <span className="defense-in" aria-hidden="true">IN</span>}
            {compact && <span className="defense-label">{player
              ? name || "未登録"
              : positionName(position).slice(0,2)}</span>}
            {!compact && !name && player && <span className="defense-label">{!showOrders && battingOrders?.[position] ? battingOrders[position] + "番" : "未登録"}</span>}
            {!compact && name && <span className="defense-label">
              {formatJerseyNumber(player?.jerseyNumber)}
              <span className={player?.jerseyNumber ? "defense-optional-name" : ""}> {player?.name}</span>
            </span>}
          </Fielder>;
        })}
        {showOrders && battingOrders && <BattingBadges slots={battingOrders} points={points} />}
      </div>
    </div>;
}

function PlayerDetails({ player }: { player: Player }) {
  const number = formatJerseyNumber(player.jerseyNumber);
  return <>
    <span className="defense-jersey">{number || "—"}</span>
    <span className="defense-name">{player.name.trim() || (number ? "" : "未登録")}</span>
    <span className="defense-hand" data-box={player.batterBox}>{player.batterBox === "left" ? "左" : "右"}</span>
  </>;
}

export function DefenseEditor({
  team, lesson, draft, fielders, battingOrders, rows, unlinked, reserves, former, cap, positionName, onChange,
  onCancel, onConfirm, error, revision
}: DefenseEditorProps) {
  const { selected, changes } = draft;
  const removeDialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false);
  const [incoming, setIncoming] = useState<string>();
  // Offer everyone in the usual picker, including former players who still have no number or name.
  const formerIds = new Set(former.map(p=>p.rowId));
  const available = [...reserves.filter(p => !formerIds.has(p.rowId) && playerName(p)), ...former];
  const blank = reserves.find(p => !formerIds.has(p.rowId) && !playerName(p));
  const origins = useMemo(() => defenseOrigins(changes), [changes]);
  const slot = battingOrders[selected] ? battingOrders[selected] - 1 : -1;
  const selectedPlayer = selected && playerName(fielders[selected]);
  const selectedLabel = selected && [positionName(selected), selectedPlayer].filter(Boolean).join(" ");

  // Selecting an unregistered player never creates a roster entry until a position is chosen.
  const pending = blank && incoming === blank.rowId;
  const bench = pending ? [blank, ...available] : available;
  const picked = bench.find(p => p.rowId === incoming);

  function replacement(position: string, rowId: string): DefenseMove {
    return formerIds.has(rowId) ? {position, rowId, reentry:true} : {position, rowId};
  }

  function add(move: DefenseMove) {
    setIncoming(undefined);
    onChange({ ...draft, selected: "", changes: [...changes, move] });
  }

  function choose(position: string) {
    if (picked) add(replacement(position, picked.rowId));
    else if (selected && selected !== position) add({ position: selected, swap: position });
    else onChange({ ...draft, selected: selected ? "" : position });
  }

  function chooseReserve(rowId: string) {
    if (selected) add(replacement(selected, rowId));
    else setIncoming(incoming === rowId ? undefined : rowId);
  }

  function undo() {
    setIncoming(undefined);
    onChange({ ...draft, selected: "", changes: changes.slice(0, -1) });
  }

  const hint = picked ? (playerName(picked) || "未登録の選手")+"　交代する守備位置をタップ" :
    selected ? selectedLabel+"　交代相手を選択" :
    !available.length ? (blank ? "守備位置を2つ選ぶか、守備位置と「未登録」をタップ" : "入れ替える守備位置を2つ選択") :
    <>守備位置を2つ、または守備位置と控えの<BenchMark label="上向きマーク"/>をタップ</>;
  const dirty = changes.length > 0;
  return <PositionDialog team={team} live title={(team === "own" ? "自チーム" : "相手チーム") + "の守備交代"}
    onClose={onCancel}>
    <section className={"lineup-setup lineup-modal "+team+"-order"}>
      {revision && <div className="defense-revision">
        {revision.times.length > 1 ? <select aria-label="交代のタイミング" value={revision.index}
          onChange={e => {
            setIncoming(undefined);
            revision.onSelect(Number(e.target.value));
          }}>
          {revision.times.map((pitch, i) =>
            <option key={pitch} value={i}>{pitch ? pitch + "球目の後" : "初球前"}</option>)}
        </select> : <strong>初球前</strong>}
        {revision.onRemove ? <>
          <span>交代前から選び直し</span>
          <button type="button" onClick={() => removeDialog.current?.showModal()}>交代を削除</button>
        </> : <span>守備交代を追加</span>}
      </div>}
      <div className="setup-board">
        <BattingStrip rows={rows} selected={slot}/>
        <div className="setup-field">
          <DefenseField compact fielders={fielders} battingOrders={battingOrders} showOrders cap={cap}
            points={compactPoints} positionName={positionName} selected={selected} onChoose={choose} origins={origins}/>
          <div className="setup-controls defense-controls">
            <PositionActions canUndo={dirty} canConfirm={dirty && !selected && !picked && !error}
              onCancel={onCancel} onUndo={undo} onConfirm={onConfirm}/>
          </div>
        </div>
      </div>
      {error ? <div role="alert" className="setup-hint defense-error">{error}</div>
        : <div className="setup-hint" role="status"><span>{hint}</span></div>}
      <div className="setup-bench-head">
        <div className="roster-switch" role="group" aria-label="交代する選手">
          <button type="button" aria-pressed={!active} onClick={() => setActive(false)}>控え <small>{bench.length}</small></button>
          <button type="button" aria-pressed={active} onClick={() => setActive(true)}>出場中</button>
        </div>
        {blank && <button type="button" className="defense-add" aria-label="未登録の選手と交代" aria-pressed={pending}
          onClick={() => { setActive(false); chooseReserve(blank.rowId); }}>未登録</button>}
      </div>
      <section className="setup-bench" aria-label={active ? "出場中の選手" : "控え選手"}>
        {active && unlinked.length>0 && <>
          <div className="entered-label">打順が未確認の選手</div>
          {unlinked.map(p =>
            <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
              data-selected={selected===p.positionNumber || undefined}>
              <button type="button" className="setup-slot" aria-label={positionName(p.positionNumber)+"を選択"}
                aria-pressed={selected===p.positionNumber} onClick={() => choose(p.positionNumber)}>
                <b>{positionName(p.positionNumber)[0]}</b>
              </button>
              <PlayerDetails player={p}/>
            </div>)}
          <div className="entered-label">打順別</div>
        </>}
        {active ? rows.map((p,i) =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
            data-selected={slot===i || undefined}>
            <button type="button" className="setup-slot" aria-label={(i+1)+"番の守備を選択"}
              disabled={!p.positionNumber} aria-pressed={slot===i} onClick={() => choose(p.positionNumber)}>
              <b>{i+1}</b>
            </button>
            <PlayerDetails player={p}/>
          </div>) : bench.map(p =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
            data-selected={picked===p || undefined}>
            <button type="button" className="setup-assign defense-reserve" data-row-id={p.rowId} data-roster-id={p.rowId}
              aria-pressed={picked===p} aria-label={(formerIds.has(p.rowId) ? "交代済み " : "")+(playerName(p)||"未登録")+"を配置"}
              onClick={() => chooseReserve(p.rowId)}>
              <BenchMark selected={picked===p}/>
            </button>
            <PlayerDetails player={p}/>
          </div>)}
        {!active && !bench.length && <span className="roster-empty">
          {blank ? "選手情報はオーダーで入力できます" : "控え選手はいません"}
        </span>}
      </section>
    </section>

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

    {lesson && <div className="defense-lesson-layer">{lesson}</div>}
  </PositionDialog>;
}
