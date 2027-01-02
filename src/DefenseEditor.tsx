import { BenchCap, useCapDrag } from "./CapDrag";
import { practiceSubstitute } from "./sample";
import { BattingStrip, compactPoints, nameOf, positionName as fieldName } from "./LineupBoard";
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

// Identify the player even when the moving cap covers the destination.
export function capTargetName(position:string | undefined, fielders:DefenseEditorProps["fielders"]) {
  if (position==="bench") return "控えに戻す";
  if (position?.startsWith("slot-")) return position.slice(5)+"番に配置";
  if (!position || !positions.includes(position)) return "";
  const player=fielders[position];
  return [fieldName(position),player && (playerName(player) || "未登録")].filter(Boolean).join("　");
}

export function LineupGuide({hint,destination,error}:{hint:string;destination:string;error?:string}) {
  return <div className="setup-hint field-hint" role={error ? "alert" : "status"}
    data-destination={!!destination && !error || undefined}>
    {error || destination || hint}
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
export function DefenseField({ fielders, cap, compact, points, positionName, selected, onChoose, drag, origins, battingOrders, showVacant, showOrders }: {
  compact?: boolean;
  showOrders?: boolean;
  fielders: Record<string, Player | undefined>;
  cap: string;
  points: Record<string, { x: number; y: number }>;
  positionName: (number: string) => string;
  selected?: string;
  drag?: ReturnType<typeof useCapDrag>;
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
            {...drag?.bind({position})} data-cap-over={drag?.over===position || undefined}
            data-defense-position={position} data-changed={changed || undefined} data-vacant={showVacant && !player || undefined}
            aria-pressed={onChoose ? !drag?.ghost && selected === position : undefined}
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
  team, lesson, draft, fielders, battingOrders, rows, reserves, former, cap, positionName, onChange,
  onCancel, onConfirm, error, revision
}: DefenseEditorProps) {
  const { changes } = draft;
  const removeDialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false);
  // Inspection is independent of the substitution draft. It never arms a second tap.
  const [highlight, setHighlight] = useState<{position?: string; slot?: number; rowId?: string}>({});
  const {position:selected = "", slot = -1} = highlight;
  const highlightedRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!lesson) highlightedRow.current?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [highlight, lesson]);

  // Include a pitcher known only by number even before a substitution has been recorded.
  const unlinked = positions.flatMap(pos => {
    const player = fielders[pos];
    return player && !battingOrders[pos] ? [player] : [];
  });
  // Offer everyone in the usual picker, including former players who still have no number or name.
  const formerIds = new Set(former.map(p=>p.rowId));
  const bench = [...reserves.filter(p => !formerIds.has(p.rowId) && playerName(p)), ...former];
  const blank = reserves.find(p => !formerIds.has(p.rowId) && !playerName(p));
  const origins = useMemo(() => defenseOrigins(changes), [changes]);

  function inspect(position: string, index = (battingOrders[position] ?? 0) - 1) {
    if (lesson) return;
    setActive(true);
    setHighlight(selected === position && slot === index ? {} : {position, slot:index});
  }

  function inspectReserve(rowId: string) {
    if (lesson) return;
    setHighlight(highlight.rowId === rowId ? {} : {rowId});
  }

  const drag = useCapDrag((source, target) => {
    if (!positions.includes(target)) return;
    let move: DefenseMove;
    if ("position" in source) {
      if (source.position === target) return;
      if (lesson && (changes.length !== 0 || source.position !== "1" || target !== "8")) return;
      move = {position:source.position, swap:target};
    } else {
      const {rowId} = source;
      if (lesson && (changes.length !== 1 || rowId !== practiceSubstitute.rowId || target !== "7")) return;
      if (rowId !== blank?.rowId && !bench.some(p => p.rowId === rowId)) return;
      move = formerIds.has(rowId) ? {position:target, rowId, reentry:true} : {position:target, rowId};
    }
    setHighlight({});
    onChange({selected:"", changes:[...changes, move]});
  }, {bench:false});

  function undo() {
    setHighlight({});
    onChange({selected:"", changes:changes.slice(0, -1)});
  }

  const destination=capTargetName(drag.over,fielders);
  const hint = "帽子を重ねて守備交代、タップで選手を確認";
  const dirty = changes.length > 0;
  return <PositionDialog team={team} live title={(team === "own" ? "自チーム" : "相手チーム") + "の守備交代"}
    onClose={onCancel}>
    <section className={"lineup-setup lineup-modal "+team+"-order"}>
      {drag.ghost}
      {revision && <div className="defense-revision">
        {revision.times.length > 1 ? <select aria-label="交代のタイミング" value={revision.index}
          onChange={e => {
            setHighlight({});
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
      <LineupGuide hint={hint} destination={destination} error={error}/>
      <div className="setup-board">
        <BattingStrip rows={rows} selected={slot} onPick={i => inspect(rows[i].positionNumber, i)}/>
        <div className="setup-field">
          <DefenseField compact fielders={fielders} battingOrders={battingOrders} showOrders cap={cap}
            points={compactPoints} positionName={positionName} selected={selected} onChoose={inspect} drag={drag} origins={origins}/>
          <div className="setup-controls defense-controls">
            <PositionActions canUndo={dirty} canConfirm={dirty && !error}
              onCancel={onCancel} onUndo={undo} onConfirm={onConfirm}/>
          </div>
        </div>
      </div>
      <div className="setup-bench-head">
        <div className="roster-switch" role="group" aria-label="交代する選手">
          <button type="button" aria-pressed={!active} onClick={() => {setHighlight({}); setActive(false);}}>控え <small>{bench.length}</small></button>
          <button type="button" aria-pressed={active} onClick={() => {setHighlight({}); setActive(true);}}>出場中</button>
        </div>
        {blank && <button type="button" className="defense-add" aria-label="未登録の選手の帽子を守備位置へドラッグ"
          {...drag.bind({rowId:blank.rowId})}><BenchCap cap={cap}/>未登録</button>}
      </div>
      <section className="setup-bench" aria-label={active ? "出場中の選手" : "控え選手"}>
        {active && unlinked.length>0 && <>
          <div className="entered-label">打順が未確認の選手</div>
          {unlinked.map(p =>
            <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
              ref={selected===p.positionNumber ? highlightedRow : undefined}
              data-selected={selected===p.positionNumber || undefined} onClick={() => inspect(p.positionNumber)}>
              <button type="button" className="setup-slot" aria-label={positionName(p.positionNumber)+"を確認"}
                aria-pressed={selected===p.positionNumber}>
                <b>{positionName(p.positionNumber)[0]}</b>
              </button>
              <PlayerDetails player={p}/>
            </div>)}
          <div className="entered-label">打順別</div>
        </>}
        {active ? rows.map((p,i) =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
            ref={slot===i ? highlightedRow : undefined}
            data-selected={slot===i || undefined} onClick={() => inspect(p.positionNumber,i)}>
            <button type="button" className="setup-slot" aria-label={(i+1)+"番の選手を確認"}
              aria-pressed={slot===i}>
              <b>{i+1}</b>
            </button>
            <PlayerDetails player={p}/>
          </div>) : bench.map(p =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
            data-selected={highlight.rowId===p.rowId || undefined} onClick={() => inspectReserve(p.rowId)}>
            <button type="button" className="setup-assign defense-reserve" data-row-id={p.rowId} data-roster-id={p.rowId}
              aria-pressed={highlight.rowId===p.rowId} aria-label={(formerIds.has(p.rowId) ? "交代済み " : "")+(playerName(p)||"未登録")+"の帽子を守備位置へドラッグ"}
              {...drag.bind({rowId:p.rowId})}>
              <BenchCap cap={cap}/>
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
