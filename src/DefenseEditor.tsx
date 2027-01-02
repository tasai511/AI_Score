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
  onEdit?: (rowId: string, field: "name" | "jerseyNumber" | "batterBox", value: string) => void;
  edited?: boolean;
  editedIds?: string[];
  canUndo?: boolean;
  onUndo?: () => void;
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

type Incoming = { rowId: string; jerseyNumber?: string; name?: string };
type Typing = { rowId: string; field: "name" | "jerseyNumber"; value: string };

export function DefenseEditor({
  team, lesson, draft, fielders, battingOrders, rows, unlinked, reserves, former, cap, positionName, onChange,
  onEdit, edited, editedIds = [], canUndo, onUndo, onCancel, onConfirm, error, revision
}: DefenseEditorProps) {
  const { selected, changes } = draft;
  const removeDialog = useRef<HTMLDialogElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false);
  const [incoming, setIncoming] = useState<Incoming>();
  const [typing, setTyping] = useState<Typing>();
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  // Offer everyone in the usual picker, including former players who still have no number or name.
  const formerIds = new Set(former.map(p=>p.rowId));
  const available = [...reserves.filter(p => !formerIds.has(p.rowId) && (playerName(p) || editedIds.includes(p.rowId))), ...former];
  const blank = reserves.find(p => !playerName(p) && !editedIds.includes(p.rowId));
  const match = number ? available.find(p => p.jerseyNumber.trim() === number) : undefined;
  const onField = number && [...rows, ...Object.values(fielders)].some(p => p?.jerseyNumber.trim() === number);
  const origins = useMemo(() => defenseOrigins(changes), [changes]);
  const slot = battingOrders[selected] ? battingOrders[selected] - 1 : -1;
  const selectedPlayer = selected && playerName(fielders[selected]);
  const selectedLabel = selected && [positionName(selected), selectedPlayer].filter(Boolean).join(" ");

  // A player entered before choosing a hat is only a selection, not a substitution.
  // Keep the registration local until it has a destination, even when both fields were skipped.
  const pending = blank && incoming?.rowId === blank.rowId ? { ...blank, ...incoming } : undefined;
  const bench = pending ? [pending, ...available] : available;
  const picked = incoming && bench.find(p => p.rowId === incoming.rowId);

  function replacement(position:string, player:Incoming): DefenseMove {
    return formerIds.has(player.rowId) ? {position, ...player, reentry:true} : {position, ...player};
  }

  function add(move: DefenseMove) {
    setIncoming(undefined);
    onChange({ ...draft, selected: "", changes: [...changes, move] });
  }

  function choose(position: string) {
    if (incoming && picked) add(replacement(position, incoming));
    else if (selected && selected !== position) add({ position: selected, swap: position });
    else onChange({ ...draft, selected: selected ? "" : position });
  }

  function chooseReserve(player: Incoming) {
    if (selected) add(replacement(selected, player));
    else setIncoming(incoming?.rowId === player.rowId ? undefined : player);
  }

  function register(player: Incoming) {
    dialog.current?.close();
    setActive(false);
    if (selected) add(replacement(selected, player));
    else setIncoming(player);
  }

  function undo() {
    setIncoming(undefined);
    if (onUndo) onUndo();
    else onChange({ ...draft, selected: "", changes: changes.slice(0, -1) });
  }

  function fields(p: Player, label: string) {
    const editable = onEdit && p !== pending;
    function fieldProps(field: Typing["field"]) {
      const value = typing?.rowId === p.rowId && typing.field === field ? typing.value : p[field];
      return {
        value, readOnly: !editable, autoComplete: "off", enterKeyHint: "done" as const,
        "aria-label": label + (field === "name" ? "の名前" : "の背番号"),
        onChange(e: React.ChangeEvent<HTMLInputElement>) {
          const text = e.currentTarget.value;
          setTyping({ rowId:p.rowId, field, value:field === "name" ? text : text.normalize("NFKC").replace(/\D/g, "") });
        },
        onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
        },
        onBlur(e: React.FocusEvent<HTMLInputElement>) {
          setTyping(undefined);
          if (editable && p[field] !== e.currentTarget.value) onEdit(p.rowId, field, e.currentTarget.value);
        }
      };
    }
    const left = p.batterBox === "left";
    return <>
      <input className="order-jersey" inputMode="numeric" placeholder="#" data-long={p.jerseyNumber.length >= 3 || undefined}
        {...fieldProps("jerseyNumber")}/>
      <input className="order-name" placeholder={p === pending ? "未登録" : "名前"} data-long={p.name.length >= 4 || undefined}
        {...fieldProps("name")}/>
      <button type="button" className="setup-box" disabled={!editable} data-box={p.batterBox}
        aria-label={label+"の打席　"+(left ? "左" : "右")}
        onClick={() => onEdit?.(p.rowId, "batterBox", left ? "right" : "left")}>
        <span>{left ? "左" : "右"}</span>
      </button>
    </>;
  }

  const hint = picked ? (playerName(picked) || "未登録の選手")+"　交代する帽子をタップ" :
    selected ? selectedLabel+"　交代相手を選択" :
    !available.length ? (blank ? "帽子を2つ選ぶか、「＋ 追加」で控えと交代" : "入れ替える帽子を2つ選択") :
    <>帽子を2つ、または帽子と控えの<BenchMark label="上向きマーク"/>をタップ</>;
  const dirty = !!changes.length || !!edited;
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
            <PositionActions canUndo={canUndo ?? dirty} canConfirm={(dirty || !!typing) && !selected && !picked && !error}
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
        {blank && <button type="button" className="defense-add" aria-haspopup="dialog" aria-label="控え選手を追加"
          onClick={() => { setName(""); setNumber(""); dialog.current?.showModal(); }}>＋ 追加</button>}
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
              {fields(p,positionName(p.positionNumber))}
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
            {fields(p,(i+1)+"番")}
          </div>) : bench.map(p =>
          <div className="setup-reserve" key={p.rowId} data-order-row={p.rowId} data-order-team={team}
            data-selected={picked===p || undefined}>
            <button type="button" className="setup-assign defense-reserve" data-row-id={p.rowId} data-roster-id={p.rowId}
              aria-pressed={picked===p} aria-label={(formerIds.has(p.rowId) ? "交代済み " : "")+(playerName(p)||"未登録")+"を配置"}
              onClick={() => chooseReserve({rowId:p.rowId})}>
              <BenchMark selected={picked===p}/>
            </button>
            {fields(p,(formerIds.has(p.rowId) ? "交代済み " : "控え ")+(playerName(p)||"未登録"))}
          </div>)}
        {!active && !bench.length && <span className="roster-empty">
          {blank ? "名前も背番号も不明なら「＋ 追加」→「スキップ」" : "控え選手はいません"}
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

    <dialog ref={dialog} className="defense-dialog" aria-labelledby="defense-heading">
      <header>
        <strong id="defense-heading">{selected ? selectedLabel + " と交代" : "控え選手登録"}</strong>
        <button type="button" onClick={() => dialog.current?.close()}>戻る</button>
      </header>
      {blank && <form onSubmit={e => {
        e.preventDefault();
        if (!onField && (number || name.trim())) {
          register(match ? {rowId:match.rowId} : {rowId:blank.rowId, jerseyNumber:number, name:name.trim()});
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
          <button type="button" className="defense-skip" onClick={() => register({rowId:blank.rowId})}>スキップ</button>
          <button className="defense-register" type="submit" disabled={(!number && !name.trim()) || !!onField}>
            {!selected ? "この選手を選択" : match ? "この選手と交代" : "登録して交代"}
          </button>
        </div>
      </form>}
    </dialog>
    {lesson && <div className="defense-lesson-layer">{lesson}</div>}
  </PositionDialog>;
}
