import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { capTargetName, DefenseField, PositionActions } from "./DefenseEditor";
import { getDuplicateValues, assignPosition, exchangePlayers } from "./scoreRules";
import {
  canLoadStartingOrder, enterStarterNumber, ensureVacantReserve, hasRosterSpace, hasUnsavedStarters,
  loadStartingOrder, readSavedStarters, saveRoster, saveStartingOrder
} from "./startingOrder";
import { type BattingMove, BattingStrip, compactPoints, nameOf, occupied, positionName } from "./LineupBoard";
import { BenchCap, useCapDrag } from "./CapDrag";
import { completePracticeLineup, practiceNewPlayerId, practiceSwap } from "./sample";
import type { OrderLesson } from "./Lesson";
import { currentDefense } from "./defense";
import { maxLineupRows } from "./data";
import { protectedSubstitutes, type PlayerInfoField } from "./starterCorrection";
import type { AppState, Player, TeamKey } from "./types";
import "./lineup-setup.css";

type Entry = {player: Player; index: number};
export const starterCount = (rows: Player[]) => rows.slice(0,9).filter(occupied).length;
const normalize = (rows: Player[]) => rows.map((p,i) => ({...p, battingOrder: i < 9 ? String(i+1) : "",
  positionNumber: i < 9 ? p.positionNumber : ""}));

// Move the player, including their position, to another batting slot.
export function insertBattingSlot(rows: Player[], a: number, b: number) {
  if (a < 0 || b < 0 || a >= 9 || b >= 9 || a === b) return rows;
  const next = [...rows];
  const [player] = next.splice(a,1);
  next.splice(b,0,player);
  return normalize(next);
}

function returnToBench(rows: Player[], i: number, team: TeamKey, protectedIds?:ReadonlySet<string>) {
  const spare = rows.findIndex((p,j) => j >= 9 && !nameOf(p) && !protectedIds?.has(p.rowId));
  const pool = ensureVacantReserve(rows,team,protectedIds);
  if (nameOf(rows[i]) && spare < 0 && pool.length === rows.length) return rows;
  const next = !nameOf(rows[i]) ? [...rows] : exchangePlayers(pool, i, spare < 0 ? rows.length : spare);
  if (next === rows) return rows;
  next[i] = {...next[i],positionNumber:""};
  return normalize(next);
}

type ViewProps = {
  state: AppState;
  onName: (team: TeamKey, name: string) => void;
  onSide: (side: "top" | "bottom") => void;
  onChange: (team: TeamKey, next: Player[]) => void;
  onClear: () => void;
  orderEdit?: OrderEdit;
  updateOrderValue: (team:TeamKey, rowId:string, field:PlayerInfoField, value:string) => void;
  onAddReserve?: (team:TeamKey) => void;
  onColor?: (team: TeamKey) => void;
  practiceStep?: OrderLesson;
  onStep: (step: OrderLesson) => void;
};

type PlayedIds = Partial<Record<TeamKey, Set<string>>>;

function OrderTeamTabs({state,team,onChoose,draft,played}: {
  played: PlayedIds;
  state:AppState; team:TeamKey; onChoose:(team:TeamKey)=>void; draft?:Player[];
}) {
  return (
    <div role="tablist" aria-label="チーム切替" className="setup-tabs">
      {(["own","opponent"] as const).map(t => <button type="button" role="tab" key={t}
        className={t+"-order"} aria-selected={t===team} aria-label={t==="own" ? "自チーム" : "相手チーム"}
        disabled={!!draft} onClick={()=>onChoose(t)}>
        <i aria-hidden="true"/>{t==="own" ? "自チーム" : "相手チーム"}
        <small>{(draft && t===team ? draft : t==="own" ? state.ownOrder : state.opponentOrder).filter(p=>occupied(p) || played[t]?.has(p.rowId)).length}人</small>
      </button>)}
    </div>
  );
}

export type OrderEdit = {
  past?: boolean;
  apply: (team: TeamKey, rows: Player[]) => string | undefined;
  onEditingChange: (editing: boolean) => void;
};

export function LineupSetup(props: ViewProps) {
  const {state,practiceStep,orderEdit} = props;
  const [side,setSide] = useState<TeamKey>(()=>orderEdit?.past ?
    (state.ownTeam.battingSide === (state.game.half==="表" ? "top" : "bottom") ? "own" : "opponent") : "own");
  const [draft,setDraft] = useState<Player[]>();
  const team = practiceStep === "order" ? "opponent" : side;
  // Count players who left before their names or numbers were known, without counting empty rows.
  const played: PlayedIds = state.game.gameStarted || state.game.gameEnded ? {
    own: protectedSubstitutes(state,"own",state.ownOrder),
    opponent: protectedSubstitutes(state,"opponent",state.opponentOrder)
  } : {};
  // Editing a formation is a single transaction. Leave the current team and
  // main navigation available until an actual change has been made.
  function edit(rows?: Player[]) {
    setDraft(rows);
    orderEdit?.onEditingChange(!!rows);
  }
  return <section className="view order-view lineup-setup">
    <OrderTeamTabs played={played} state={state} team={team} draft={draft} onChoose={next=>{
      setSide(next);
      if (practiceStep==="opponent" && next==="opponent") props.onStep("order");
      if (practiceStep==="lateOpponent" && next==="opponent") props.onStep("lateEntry");
    }}/>
    <OrderBoard {...props} protectedIds={played[team]} key={team} team={team} draft={draft} onClose={()=>edit()}
      onChange={orderEdit ? (_,rows)=>edit(rows) : props.onChange}/>
  </section>;
}

function OrderBoard(props: ViewProps & {
  team:TeamKey; draft?:Player[]; onClose:()=>void; protectedIds?: Set<string>;
}) {
  const {state,team,onChange,draft,orderEdit,practiceStep} = props;
  const setup = !state.game.gameStarted && !state.game.gameEnded;
  const locked = !setup && !orderEdit;
  const past = !!orderEdit?.past;
  // During a match, simple profile edits keep their existing immediate save.
  // Edits to a historical plate or an open formation draft stay provisional.
  const directInfo = !setup && !past && !draft;
  // A short screen can still be scrolled to the previous roster or score sheet.
  // Keep the team, the opening-order notice and the first slot visible on entry.
  useLayoutEffect(() => {
    if (!setup) window.scrollTo(0,0);
  }, [setup,locked,team]);
  const own = team === "own";
  const showSaves = setup && own && !practiceStep;
  const [savedStarters,setSavedStarters] = useState(() => showSaves ? readSavedStarters() : "");
  useEffect(() => {
    if (!showSaves) return;
    const refresh = () => setSavedStarters(readSavedStarters());
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [showSaves]);
  const club = own ? "自チーム" : "相手チーム";
  const currentRows = own ? state.ownOrder : state.opponentOrder;
  const {protectedIds} = props;
  const rows = directInfo ? currentRows : ensureVacantReserve(draft ?? currentRows,team,protectedIds);
  const live = setup ? undefined : currentDefense(draft ? {...state, [own ? "ownOrder" : "opponentOrder"]: rows} : state,team);
  const unlinked = new Map<string,string>();
  if (live) for (const [pos,p] of Object.entries(live.fielders)) {
    if (p && !live.battingOrders[pos]) unlinked.set(p.rowId,pos);
  }
  const [history,setHistory] = useState<Player[][]>([]);
  // Build each preview from the unchanged order. Only the final drop is staged.
  const [move,setMove] = useState<BattingMove>();
  const displayRows = move ? insertBattingSlot(rows,move.from,move.to) : rows;
  // Tapping only changes what is highlighted. Only a completed drag can move a player.
  const [previewSlot,setPreviewSlot] = useState<number | null>(null);
  const [previewPosition,setPreviewPosition] = useState("");
  const [previewReserve,setPreviewReserve] = useState("");
  const previewRow = useRef<HTMLDivElement>(null);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [editingReserve,setEditingReserve] = useState<number>();
  const [typing,setTyping] = useState<{index:number; value:string}>();
  const editing = useRef("");
  const benchEnd = useRef<HTMLInputElement>(null);
  const slots: Record<string,number> = {};
  const fielders: Record<string,Player> = {};
  const bench: Entry[] = [];
  const entered: Entry[] = [];
  const waiting: Entry[] = [];
  let spare = -1, duplicate = false;
  rows.forEach((p,i) => {
    if (i >= 9) {
      if (unlinked.has(p.rowId)) waiting.push({player:p,index:i});
      else if (protectedIds?.has(p.rowId)) entered.push({player:p,index:i});
      else if (nameOf(p)) bench.push({player:p,index:i});
      else if (spare < 0) spare = i;
    } else if (p.positionNumber) {
      if (fielders[p.positionNumber]) duplicate = true;
      else {
        slots[p.positionNumber] = i+1;
        fielders[p.positionNumber] = p;
      }
    }
  });
  const canAdd = hasRosterSpace(rows);
  const canRegister = canAdd && (!state.game.gameEnded || !!orderEdit);
  const canExpand = directInfo && props.onAddReserve && rows.length < maxLineupRows;
  const activeTitle = setup ? "スタメン" : state.game.gameEnded ? "終了時" : "出場中";
  const activeCount = starterCount(rows) + waiting.length;
  const vacant = rows.slice(0,9).findIndex(p => !occupied(p));
  const incomplete = rows.slice(0,9).findIndex(p => nameOf(p) && !p.positionNumber);
  const [list,setList] = useState<"bench"|"starters"|"former">(()=>
    bench.length && (setup || (orderEdit && vacant >= 0 && !waiting.length)) ? "bench" : "starters");
  const starters = list==="starters";
  const former = list==="former" && entered.length>0;
  useLayoutEffect(() => {
    if (starters && !practiceStep) previewRow.current?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [previewSlot,previewPosition,starters,practiceStep]);
  const displayOrders = move ? Object.fromEntries(displayRows.slice(0,9)
    .filter(p=>p.positionNumber).map(p=>[p.positionNumber,Number(p.battingOrder)])) : live?.battingOrders ?? slots;
  const highlighted = move?.to ?? previewSlot ?? -1;
  const highlightedPosition = highlighted<0 ? previewPosition : displayRows[highlighted].positionNumber;
  const nextSlot = setup ? (incomplete >= 0 ? incomplete : vacant) : -1;
  const cap = own ? 'var(--own-cap, url("assets/cap-red.svg"))' : 'var(--opponent-cap, url("assets/cap-blue.svg"))';
  const dup = getDuplicateValues(rows,"jerseyNumber");
  const invalid = duplicate || dup.size > 0;
  function clear() {
    setPreviewSlot(null); setPreviewPosition(""); setPreviewReserve("");
    setError(""); setNotice(""); editing.current = "";
  }
  function stage(next: Player[], field = "") {
    if (locked) return;
    if (next !== rows) {
      if (!field || editing.current !== field) setHistory(prev => [...prev,rows]);
      // Keep the editable empty row at the bottom even after a player moves up.
      // Preserve row order when composing a name or correcting a match with anonymous substitutes.
      const ready = field || orderEdit ? next : [...next.slice(0,9),...next.slice(9).filter(p=>nameOf(p)),
        ...next.slice(9).filter(p=>!nameOf(p))];
      onChange(team,ready);
    }
    if (!field) clear();
    else {
      editing.current = field;
      setError(""); setNotice("");
    }
  }
  function restore(all: boolean) {
    if (!history.length) return;
    if (orderEdit && (all || history.length === 1)) props.onClose();
    else onChange(team,history[all ? 0 : history.length-1]);
    setHistory(all ? [] : history.slice(0,-1));
    clear();
  }
  function save(kind: "roster" | "lineup") {
    clear();
    const roster = kind === "roster";
    const saved = roster ? saveRoster(state) : saveStartingOrder(state);
    const label = roster ? "名簿" : "オーダー";
    if (!saved) return setError(label+"を保存できませんでした");
    if (!roster) setSavedStarters(readSavedStarters());
    setNotice(!roster && hasUnsavedStarters(state)
      ? "オーダーを保存しました。名簿も保存してください"
      : label+"を保存しました");
  }
  function loadOrder() {
    const result = loadStartingOrder(state);
    clear();
    if (typeof result === "string") return setError(result);
    stage(result.rows);
    setNotice(result.missing ? "名簿にいない"+result.missing+"人分は空欄にしました" : "オーダーを読み込みました");
  }
  function confirm() {
    if (orderEdit) {
      const warning = orderEdit.apply(team,normalize(rows));
      if (warning) return setError(warning);
      props.onClose();
      clear(); setHistory([]);
      return;
    }
    clear(); setHistory([]);
    setNotice("オーダーを確定しました");
    if (practiceStep === "confirmOrder") props.onStep("opponent");
  }
  function insert(from:number,to:number) {
    if (practiceStep && (practiceStep!=="swap" || from+1!==practiceSwap.from || to+1!==practiceSwap.to)) return;
    stage(insertBattingSlot(rows,from,to));
    if (practiceStep==="swap") props.onStep("orderSecond");
  }

  function selectOrder(i:number) {
    if (practiceStep) return;
    clear();
    if (previewSlot===i) return;
    setPreviewSlot(i);
    setList(occupied(rows[i]) || !bench.length ? "starters" : "bench");
  }
  function inspectPosition(pos:string) {
    if (practiceStep) return;
    if (slots[pos]) return selectOrder(slots[pos]-1);
    clear();
    if (previewPosition===pos) return;
    setPreviewPosition(pos);
    if (live?.fielders[pos]) setList("starters");
    else if (bench.length) setList("bench");
  }

  // If the scorekeeper has already seen a fielder, drag that cap onto
  // the corresponding batter. Keep the prior substitutions linked by ID.
  function linkPosition(pos:string, i:number) {
    if (!rows[i] || i<0 || i>=9 || rows[i].positionNumber || slots[pos]) return;
    const player = live?.fielders[pos];
    let next = rows;
    if (player) {
      const index=rows.findIndex(p=>p.rowId===player.rowId);
      if (index>=9) next=exchangePlayers(rows,i,index);
      else if (player.jerseyNumber && !rows[i].jerseyNumber)
        next=rows.map((p,j)=>i===j ? {...p,jerseyNumber:player.jerseyNumber} : p);
      else if (player.jerseyNumber && player.jerseyNumber!==rows[i].jerseyNumber)
        return setError("背番号が一致しません。オーダーを確認してください");
    }
    stage(assignPosition(next,i,pos));
  }

  const drag=useCapDrag((source,target)=>{
    if (locked) return;
    if ("position" in source) {
      const pos=source.position;
      if (practiceStep && (practiceStep!=="orderSecond" || pos!=="4" || target!=="6")) return;
      const slot=(slots[pos] ?? 0)-1;
      if (target==="bench") {
        if (slot<0) return;
        const next=returnToBench(rows,slot,team,protectedIds);
        if (next===rows) return setError("控えの空き枠がありません");
        setList("bench");
        return stage(next);
      }
      if (target.startsWith("slot-")) {
        if (slot<0) linkPosition(pos,Number(target.slice(5))-1);
        return;
      }
      if (slot<0 || pos===target) return;
      if (!slots[target] && live?.fielders[target])
        return setNotice("先に打順未登録の選手を打順表にドラッグしてください");
      stage(assignPosition(rows,slot,target));
      if (practiceStep==="orderSecond") props.onStep("confirmOrder");
      return;
    }

    const {rowId}=source;
    if (practiceStep && !(practiceStep==="chooseFirst" && rowId===practiceNewPlayerId && target==="1") &&
        !(practiceStep==="chooseCenter" && rowId==="practice-10" && target==="8")) return;
    const entry=bench.find(p=>p.player.rowId===rowId);
    if (!entry) return;
    const assigned=slots[target];
    if (!assigned && live?.fielders[target])
      return setNotice("先に打順未登録の選手を打順表にドラッグしてください");
    // A reserve dropped on a fielder takes that slot. For a vacant position
    // use the announced order before play, and an explicit empty slot during play.
    const slot=assigned ? assigned-1 : setup ? vacant :
      highlighted>=0 && !occupied(rows[highlighted]) ? highlighted : -1;
    if (slot<0) return setNotice(vacant<0 ? "打順表の選手に守備位置の帽子をドラッグ" : "先に左の打順表で空いている打順をタップ");
    const next=assignPosition(exchangePlayers(rows,entry.index,slot),slot,target);
    stage(practiceStep==="chooseCenter" ? completePracticeLineup(next) : next);
    if (practiceStep==="chooseFirst") props.onStep("chooseCenter");
    if (practiceStep==="chooseCenter") props.onStep("swap");
  },{bench:true,canDrop(source,target) {
    if (!("position" in source)) return true;
    if (!target.startsWith("slot-")) return !!slots[source.position];
    const row=rows[Number(target.slice(5))-1];
    return !slots[source.position] && !row.positionNumber &&
      (!!live?.fielders[source.position] || occupied(row) || !bench.length);
  }});

  function editNumber(i:number, value:string) {
    const p = rows[i];
    if (value === p.jerseyNumber) return;
    if ((directInfo || i >= 9) && value && !nameOf(p) && !canAdd) {
      setError("名簿が満員です");
      return;
    }
    // A simple number edit must never silently exchange two people.
    if (directInfo) {
      if (value && rows.some((row,j)=>j!==i && row.jerseyNumber===value)) {
        setError("背番号 " + value + " は登録済みです");
        return;
      }
      return props.updateOrderValue(team,p.rowId,"jerseyNumber",value);
    }
    if (i < 9 && value && rows.some(row=>row.jerseyNumber===value && protectedIds?.has(row.rowId))) {
      setError("背番号 " + value + " は途中出場済みです");
      return;
    }
    const next = i < 9 ? enterStarterNumber(rows,i,value) :
      value && rows.some((row,j) => j !== i && row.jerseyNumber === value)
        ? "背番号 " + value + " は登録済みです"
        : rows.map((row,j) => i===j ? {...row,jerseyNumber:value} : row);
    if (typeof next === "string") {setError(next);return;}
    stage(next);
    if (i<9 && !next[i].positionNumber && nameOf(next[i])) setPreviewSlot(i);
  }
  function editName(i:number,name:string) {
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"name",name);
    const next = rows.map((p,j)=>j===i ? {...p,name} : p);
    stage(next,"name-"+i);
    if (i < 9 && !rows[i].positionNumber) setPreviewSlot(name.trim() || rows[i].jerseyNumber ? i : null);
  }
  function toggleSide(i:number) {
    const batterBox = rows[i].batterBox==="left" ? "right" : "left";
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"batterBox",batterBox);
    stage(rows.map((p,j)=>j===i ? {...p,batterBox} : p));
  }
  const trouble = duplicate ? "重複した守備位置を直してください" :
    dup.size ? "背番号 " + [...dup].join("・") + " が重複しています" : error;
  const destination=move
    ? [nameOf(rows[move.from]),(move.from+1)+"番 → "+(move.to+1)+"番"].filter(Boolean).join("　")
    : capTargetName(drag.over,live?.fielders ?? fielders);
  const hint = trouble || destination || notice || (
    locked ? (state.game.gameEnded ? "試合終了時のオーダー" : "試合中の選手交代は「スコア入力」から") :
    highlighted>=0 && highlightedPosition ? (highlighted+1)+"番　"+positionName(highlightedPosition)+"　帽子をドラッグで守備変更" :
    highlighted>=0 && (!bench.length || occupied(rows[highlighted])) ? "守備位置の帽子を左の"+(highlighted+1)+"番へドラッグ" :
    highlighted>=0 ? (highlighted+1)+"番　控えの帽子を守備位置へドラッグ" :
    previewPosition && live?.fielders[previewPosition] ? positionName(previewPosition)+"の帽子を左の打順表へドラッグ" :
    !setup && (vacant>=0 || incomplete>=0) ? "左の打順表で入力したい打順をタップ" :
    incomplete>=0 ? "守備位置の帽子を左の"+(incomplete+1)+"番へドラッグ" :
    vacant<0 ? "打順は行を、守備は帽子をドラッグ" :
    !bench.length ? "選手を追加するか、守備の帽子を左の打順表へ" :
    (vacant+1)+"番　控えの帽子を守備位置へドラッグ");
  const visibleBench = [...bench];
  const blank = editingReserve!==undefined && !nameOf(rows[editingReserve]) ? editingReserve : spare;
  if (canRegister && blank >= 0) {
    visibleBench.push({player:rows[blank],index:blank});
    if (editingReserve===blank) visibleBench.sort((a,b)=>a.index-b.index);
  }

  function addPlayer() {
    // Mount the bench input inside the tap so the phone can open its keyboard.
    flushSync(()=>{
      setList("bench");
      if (spare < 0 && canExpand) props.onAddReserve?.(team);
      if (practiceStep === "addPlayer") props.onStep("roster");
    });
    benchEnd.current?.focus();
  }
  function fields(p:Player,i:number) {
    const starter = i<9;
    const pos = unlinked.get(p.rowId);
    const played = protectedIds?.has(p.rowId);
    const label = starter ? (i+1)+"番" : pos ? positionName(pos) :
      played ? "交代済み "+(nameOf(p)||"未登録 "+(i-8))
      : nameOf(p) ? "控え "+nameOf(p) : "新しい控え";
    const pending = typing?.index === i;
    return <>
      <input className={"order-jersey"+(dup.has(p.jerseyNumber)?" is-invalid":"")} inputMode="numeric" data-long={p.jerseyNumber.length>=3||undefined}
        autoComplete="off" enterKeyHint="done" aria-label={label+"の背番号"} placeholder="#"
        disabled={(directInfo || !starter) && !canAdd && !nameOf(p)}
        ref={!starter && i===spare ? benchEnd : undefined}
        value={pending ? typing.value : p.jerseyNumber}
        onFocus={()=>{clear();setTyping({index:i,value:p.jerseyNumber});}}
        onChange={e=>{
          const value=e.target.value.normalize("NFKC").replace(/\D/g,"");
          setTyping({index:i,value});
          if (practiceStep==="lateEntry") props.updateOrderValue(team,p.rowId,"jerseyNumber",value);
          if (practiceStep==="roster") {
            // Validate the highlighted row immediately, including edits before blur.
            stage(rows.map((row,j)=>i===j ? {...row,jerseyNumber:value} : row),"number-"+i);
          }
        }}
        onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing)e.currentTarget.blur();}}
        onBlur={e=>{setTyping(undefined);editNumber(i,e.currentTarget.value);}}/>
      <input className="order-name" data-long={p.name.length>=4||undefined} autoComplete="off" aria-label={label+"の名前"} value={p.name}
        disabled={!canAdd && !nameOf(p)} placeholder="名前"
        onFocus={()=>{setNotice("");setPreviewSlot(null);if(!starter && !played && !pos)setEditingReserve(i);}}
        onChange={e=>editName(i,e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing)e.currentTarget.blur();}}
        onBlur={()=>{editing.current="";setEditingReserve(undefined);}}/>
      <button type="button" className="setup-box" data-box={p.batterBox}
        data-muted={!occupied(p) && p.batterBox==="right" || undefined}
        aria-label={label+"の打席　"+(p.batterBox==="left"?"左":"右")} onClick={()=>toggleSide(i)}>
        <span>{p.batterBox==="left" ? "左":"右"}</span>
      </button>
    </>;
  }
  return <section className={"order-team "+team+"-order"} role="tabpanel" aria-label={club+"オーダー"}>
    {drag.ghost}
    <header>
      {props.onColor ? <button type="button" className="team-color-button" aria-label={club+"の帽子の色を変更"}
        aria-haspopup="dialog" disabled={!!draft || past} onClick={()=>props.onColor?.(team)}/> :
        <span className="team-color-button" aria-hidden="true"/>}
      <input type="text" className="team-name-input" aria-label={club+"名"} placeholder={club+"名"}
        readOnly={!!draft || past} value={own ? state.ownTeam.name:state.opponentTeam.name}
        onChange={e=>{setNotice("");props.onName(team,e.target.value);}}/>
      <select className="batting-side-select" aria-label="先攻後攻" disabled={!setup}
        value={(state.ownTeam.battingSide==="top") === own ? "top" : "bottom"}
        onChange={e=>props.onSide((e.target.value==="top") === own ? "top" : "bottom")}>
        <option value="top">先攻</option><option value="bottom">後攻</option>
      </select>
    </header>
    {showSaves && (
      <div className="setup-saves" role="group" aria-label="オーダーの保存と読み込み">
        <button type="button" disabled={invalid || !activeCount || incomplete>=0} onClick={()=>save("lineup")}>オーダーを保存</button>
        <button type="button" disabled={invalid || !canLoadStartingOrder(state,savedStarters)} onClick={loadOrder}>オーダーを読み込み</button>
      </div>
    )}
    {orderEdit && <div className="opening-note" role="status">
      {past ? "この打席からのオーダーを直します。交代は記録されません。" :
        "オーダー画面での変更は、選手交代として記録されません。"}
    </div>}
    <div className="setup-board">
      <BattingStrip rows={displayRows} move={move} onPreview={setMove} selected={highlighted} target={nextSlot} allowEmpty={!setup}
        onPick={locked ? undefined : selectOrder} onInsert={locked ? undefined : insert} capTarget={drag.over}/>
      <div className="setup-field">
        <DefenseField compact fielders={live?.fielders ?? fielders} points={compactPoints} showVacant showOrders positionName={positionName}
          cap={cap} drag={locked ? undefined : drag}
          battingOrders={displayOrders} selected={highlightedPosition} onChoose={locked ? undefined : inspectPosition}/>
        <div className="setup-controls">
          {!locked && <PositionActions confirmLabel={past ? "反映" : "確定"}
            canCancel={!!history.length || !!previewPosition || !!previewReserve || previewSlot!==null} canUndo={history.length>0}
            canConfirm={(!!history.length || !!typing && typing.value !== rows[typing.index]?.jerseyNumber) && (!setup || incomplete<0) && !invalid && !error}
            onCancel={()=>history.length ? restore(true) : clear()} onUndo={()=>restore(false)} onConfirm={confirm}/>}
        </div>
      </div>
    </div>
    <div className="setup-hint" role={trouble ? "alert":"status"} data-destination={!!destination && !trouble || undefined}>
      <span>{hint}</span>
    </div>
    <div className="setup-bench-head">
      <div className="roster-switch" role="group" aria-label="選手情報の編集">
        <button type="button" aria-pressed={!starters && !former} data-cap-over={drag.over==="bench" || undefined} onClick={()=>{if(previewSlot===null || occupied(rows[previewSlot]))clear();setList("bench");}}>控え <small>{bench.length}</small></button>
        <button type="button" aria-pressed={starters} onClick={()=>{setPreviewReserve(""); setList("starters");}}>{activeTitle} <small>{activeCount}</small></button>
        {entered.length>0 && <button type="button" aria-pressed={former} onClick={()=>{clear();setList("former");}}>
          交代済み <small>{entered.length}</small></button>}
      </div>
      {showSaves && <button type="button" className="save-roster" disabled={invalid} onClick={()=>save("roster")}>名簿を保存</button>}
      {canRegister && (spare>=0 || canExpand) && <button type="button" aria-label="控え選手を追加" onClick={addPlayer}>＋ 追加</button>}
    </div>
    <section className="setup-bench" data-cap-over={drag.over==="bench" && !starters && !former || undefined} aria-label={former ? "交代済みの選手" : starters ? (!setup ? activeTitle+"の選手" : "スタメンの編集") : "控え選手"}>
      {starters && waiting.length>0 && <>
        <div className="entered-label">出場中（打順未登録）</div>
        {waiting.map(({player:p,index:i})=><div key={p.rowId} className="setup-reserve"
          data-order-row={p.rowId} data-order-team={team}
          ref={previewPosition===unlinked.get(p.rowId) ? previewRow : undefined}
          data-selected={previewPosition===unlinked.get(p.rowId) || undefined}>
          <button type="button" className="setup-slot" disabled={locked}
            onClick={()=>inspectPosition(unlinked.get(p.rowId)!)}><b>{positionName(unlinked.get(p.rowId)!)[0]}</b></button>
          {fields(p,i)}
        </div>)}
        <div className="entered-label">打順別</div>
      </>}
      {starters ? displayRows.slice(0,9).map((p,i)=>
        <div key={"starter-"+i} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          ref={previewSlot===i ? previewRow : undefined} data-selected={highlighted===i || undefined}>
          {locked || (setup && !p.positionNumber) ? <span className="setup-slot"><b>{i+1}</b></span> :
          <button type="button" className="setup-slot" aria-pressed={highlighted===i}
            aria-label={(i+1)+"番の守備を選択"} onClick={()=>selectOrder(i)}><b>{i+1}</b></button>}
          {setup && !occupied(p) ? <span className="setup-unassigned">未配置</span> : fields(p,i)}
        </div>) : former ? entered.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}>
          <span className="entered-mark">済</span>
          {fields(p,i)}
        </div>) : visibleBench.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          data-selected={previewReserve===p.rowId||undefined} data-empty={!nameOf(p)||undefined}>
          {locked ? <span/> : <button type="button" className="setup-assign" data-roster-id={p.rowId} aria-pressed={previewReserve===p.rowId}
            aria-label={(nameOf(p)||"未登録")+"を配置"} disabled={!nameOf(p)}
            {...(nameOf(p) ? drag.bind({rowId:p.rowId}) : {})}
            onClick={()=>{clear(); if(previewReserve!==p.rowId)setPreviewReserve(p.rowId);}}>
            {nameOf(p) && <BenchCap cap={cap}/>}
          </button>}
          {fields(p,i)}
        </div>)}
      {!starters && !former && !visibleBench.length && <span className="roster-empty">控え選手はいません</span>}
    </section>
    {setup && <div className="setup-foot">
      <span>{own ? (practiceStep ? "練習用の名簿は保存されません" : "次の試合では保存した名簿を自動で読み込みます") : "未登録のままでも試合を始められます"}</span>
      {own && !practiceStep && <button type="button" onClick={()=>{clear();setHistory([]);props.onClear();}}>選手をクリア</button>}
    </div>}
  </section>;
}
