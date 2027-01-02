import { practiceSubstitute } from "./sample";
import { BattingStrip, compactPoints, nameOf } from "./LineupBoard";
import { BattingBadges } from "./BattingBadges";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DefenseDraft, DefenseMove } from "./defense";
import { DefenseArrows, defenseOrigins } from "./DefenseArrows";
import { formatJerseyNumber, boxLabel } from "./scoreRules";
import type { Player, TeamKey } from "./types";
import "./defense-editor.css";

interface DefenseEditorProps {
  team: TeamKey;
  lesson?: ReactNode;
  battingOrders: Record<string, number>;
  draft: DefenseDraft;
  fielders: Record<string, Player | undefined>;
  rows: Player[];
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

export function LineupGuide({ hint, destination, error, action }: {
  hint: string;
  destination?: string;
  error?: string;
  action?: ReactNode;
}) {
  return <div className="setup-hint field-hint" role={error ? "alert" : "status"}
    data-destination={!!destination && !error || undefined}>
    <span>{error || destination || hint}</span>
    {action && <span className="setup-hint-action">{action}</span>}
  </div>;
}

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

export function PositionActions({ cancelLabel = "取消", confirmLabel = "確定", canCancel = true, canUndo, canConfirm, onCancel, onUndo, onConfirm }: {
  cancelLabel?: string;
  confirmLabel?: string;
  canCancel?: boolean;
  canUndo: boolean;
  canConfirm: boolean;
  onCancel: () => void;
  onUndo: () => void;
  onConfirm: () => void;
}) {
  return <div className="order-position-dialog-actions order-position-final-actions">
    <button type="button" className="defense-cancel" disabled={!canCancel} onClick={onCancel}>{cancelLabel}</button>
    <button type="button" className="defense-undo" disabled={!canUndo} onClick={onUndo}>1つ戻す</button>
    <button type="button" className="order-position-confirm defense-confirm" disabled={!canConfirm}
      onClick={onConfirm}>{confirmLabel}</button>
  </div>;
}

// Shared field, caps and coordinate system for position selection and substitutions.
export function DefenseField({ fielders, cap, compact, points, positionName, selected, isTarget, disabledPosition, onChoose, origins, battingOrders, showVacant = true, showOrders }: {
  compact?: boolean;
  showOrders?: boolean;
  fielders: Record<string, Player | undefined>;
  cap: string;
  points: Record<string, { x: number; y: number }>;
  positionName: (number: string) => string;
  selected?: string;
  isTarget?: (position:string) => boolean;
  disabledPosition?: (position:string) => boolean;
  onChoose?: (position: string) => void;
  origins?: ReturnType<typeof defenseOrigins>;
  battingOrders?: Record<string, number>;
  showVacant?: boolean;
}) {
  const badges: Record<string,number | "!"> = {...battingOrders};
  if (showOrders) for (const pos of positions) {
    if (!badges[pos] && playerName(fielders[pos])) badges[pos] = "!";
  }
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
          return <Fielder key={position} className="defense-fielder" disabled={disabledPosition?.(position)}
            type={onChoose ? "button" : undefined} role={onChoose ? undefined : "img"}
            data-defense-position={position} data-target={isTarget?.(position) || undefined} data-changed={changed || undefined}
            data-vacant={showVacant && !name || undefined} data-numbered={!!battingOrders?.[position] || undefined}
            aria-pressed={onChoose ? selected === position : undefined}
            aria-label={[position + " " + positionName(position), badges[position] === "!" ? "打順未登録" : battingOrders?.[position] ? battingOrders[position] + "番" : "",
              name || (player ? "選手未定" : "未配置"), incoming ? "控えから出場" : ""].filter(Boolean).join("　")}
            style={{left: x / 1254 * 100 + "%", top: y / 1380 * 100 + "%"}}
            onClick={onChoose ? () => onChoose(position) : undefined}>
            <span className="defense-cap" style={{backgroundImage: cap}}>{position}</span>
            {incoming && <span className="defense-in" aria-hidden="true">IN</span>}
            {(compact || !name) && <span className="defense-label">{name || positionName(position).slice(0,2)}</span>}
            {!compact && name && <span className="defense-label">
              {formatJerseyNumber(player?.jerseyNumber)}
              <span className={player?.jerseyNumber ? "defense-optional-name" : ""}> {player?.name}</span>
            </span>}
          </Fielder>;
        })}
        {showOrders && battingOrders && <BattingBadges slots={badges} points={points} />}
      </div>
    </div>;
}

function PlayerDetails({ player }: { player: Player }) {
  const number = formatJerseyNumber(player.jerseyNumber);
  return <>
    <span className="defense-jersey">{number}</span>
    <span className="defense-name">{player.name.trim() || (number ? "" : "未登録")}</span>
    <span className="defense-hand" data-box={player.batterBox}>{boxLabel(player.batterBox)}</span>
  </>;
}

export function DefenseEditor({
  team, lesson, draft, fielders, battingOrders, rows, reserves, former, cap, positionName, onChange,
  onCancel, onConfirm, error, revision
}: DefenseEditorProps) {
  const { changes, selected } = draft;
  const removeDialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false);
  const slot = (battingOrders[selected] ?? 0) - 1;

  // Include a pitcher known only by number even before a substitution has been recorded.
  const unlinked = positions.flatMap(pos => {
    const player = fielders[pos];
    return player && !battingOrders[pos] ? [player] : [];
  });
  // Offer everyone in the usual picker, including former players who still have no number or name.
  const formerIds = new Set(former.map(p=>p.rowId));
  const bench = reserves.filter(p => !formerIds.has(p.rowId) && playerName(p));
  const blank = reserves.find(p => !formerIds.has(p.rowId) && !playerName(p));
  const origins = useMemo(() => defenseOrigins(changes), [changes]);

  // Selecting a cap never records a change. Only a second, distinct tap
  // appends a swap or a substitution to the staged moves.
  function clearSelection() {
    if (selected) onChange({selected:"", changes});
  }
  function stage(move:DefenseMove) {
    onChange({selected:"", changes:[...changes, move]});
  }
  function choosePosition(position:string) {
    if (lesson) {
      const expected = changes.length===0 ? (selected==="1" ? "8" : "1")
        : changes.length===1 && !selected ? "7" : "";
      if (position!==expected) return;
    }
    if (position===selected) return clearSelection();
    if (selected) return stage({position:selected, swap:position});
    setActive(false);
    onChange({selected:position, changes});
  }
  function substitute(rowId:string) {
    if (!selected) return;
    if (lesson && (changes.length!==1 || selected!=="7" || rowId!==practiceSubstitute.rowId)) return;
    if (formerIds.has(rowId)) return stage({position:selected, rowId, reentry:true});
    if (rowId===blank?.rowId || bench.some(p => p.rowId===rowId)) stage({position:selected, rowId});
  }
  function showRoster(inGame:boolean) {
    if (lesson) return;
    if (inGame) clearSelection();
    setActive(inGame);
  }
  function choice(player:Player) {
    const reentry=formerIds.has(player.rowId);
    return <button type="button" key={player.rowId} className="setup-reserve reserve-choice defense-reserve"
      data-order-row={player.rowId} data-order-team={team} data-roster-id={player.rowId}
      data-armed={!!selected || undefined} disabled={!selected}
      aria-label={(reentry ? "交代済み " : "控え ")+(playerName(player)||"未登録")+(selected ? "を"+positionName(selected)+"に起用" : "")}
      onClick={() => substitute(player.rowId)}>
      <PlayerDetails player={player}/>
    </button>;
  }
  const hint = selected
    ? positionName(selected)+"　別の守備か控えの選手をタップ"
    : "交代する守備位置をタップ";
  const dirty = changes.length > 0;
  return <PositionDialog team={team} live title={(team === "own" ? "自チーム" : "相手チーム") + "の守備交代"}
    onClose={onCancel}>
    <section className={"lineup-setup lineup-modal "+team+"-order"}>
      {revision && <div className="defense-revision">
        {revision.times.length > 1 ? <select aria-label="交代のタイミング" value={revision.index}
          onChange={e => {
            setActive(false);
            revision.onSelect(Number(e.target.value));
          }}>
          {revision.times.map((pitch, i) =>
            <option key={pitch} value={i}>{pitch ? pitch + "球目の後" : "初球前"}</option>)}
        </select> : <strong>初球前</strong>}
        {revision.onRemove ? <>
          <span>交代前から選び直し</span>
          <button type="button" onClick={() => { clearSelection(); removeDialog.current?.showModal(); }}>交代を削除</button>
        </> : <span>守備交代を追加</span>}
      </div>}
      <LineupGuide hint={hint} error={error}
        action={selected && !lesson && <button type="button" onClick={clearSelection}>解除</button>}/>
      <div className="setup-board">
        <BattingStrip showUnknown rows={rows} selected={slot}/>
        <div className="setup-field">
          <DefenseField compact fielders={fielders} battingOrders={battingOrders} showOrders cap={cap}
            points={compactPoints} positionName={positionName} selected={selected} isTarget={pos=>!!selected && selected!==pos} onChoose={choosePosition} origins={origins}/>
          <div className="setup-controls defense-controls">
            <PositionActions canUndo={dirty} canConfirm={dirty && !error && !selected}
              onCancel={onCancel} onUndo={()=>onChange({selected:"", changes:changes.slice(0,-1)})} onConfirm={onConfirm}/>
          </div>
        </div>
      </div>
      <div className="setup-bench-head">
        <div className="roster-switch" role="group" aria-label="交代する選手">
          <button type="button" aria-pressed={!active} onClick={() => showRoster(false)}>控え <small>{bench.length}</small></button>
          <button type="button" aria-pressed={active} onClick={() => showRoster(true)}>出場中</button>
        </div>
        {blank && !active && <button type="button" className="defense-add" disabled={!selected}
          aria-label="未登録の選手と交代" onClick={() => substitute(blank.rowId)}>未登録</button>}
      </div>
      <section className="setup-bench" aria-label={active ? "出場中の選手" : "控え選手"}>
        {active && unlinked.length>0 && <>
          <div className="entered-label">打順が未確認の選手</div>
          {unlinked.map(p =>
            <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}>
              <span className="setup-slot"><b>{positionName(p.positionNumber)[0]}</b></span>
              <PlayerDetails player={p}/>
            </div>)}
          <div className="entered-label">打順別</div>
        </>}
        {active ? rows.map((p,i) =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}>
            <span className="setup-slot"><b>{i+1}</b></span>
            <PlayerDetails player={p}/>
          </div>) : <>
          {bench.map(choice)}
          {former.length>0 && <>
            <div className="entered-label">交代済み</div>
            {former.map(choice)}
          </>}
          {!bench.length && !former.length && <span className="roster-empty">
            {blank ? "選手情報はオーダーで入力できます" : "控え選手はいません"}
          </span>}
        </>}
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
