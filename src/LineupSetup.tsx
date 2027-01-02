import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DefenseField, LineupGuide, PositionActions } from "./DefenseEditor";
import { getDuplicateValues, exchangePlayers, boxLabel, nextBox } from "./scoreRules";
import {
  canLoadStartingOrder, enterStarterNumber, ensureVacantReserve, hasRosterSpace, hasUnsavedStarters,
  loadStartingOrder, readSavedStarters, saveRoster, saveStartingOrder
} from "./startingOrder";
import { type BattingMove, BattingStrip, compactPoints, nameOf, occupied, positionName } from "./LineupBoard";
import { canChoose, normalizeOrder as normalize, resolveLineup, rowOf, tapBoard, tapReserve,
  type Pick, type LineupConflict } from "./lineupTaps";
import { completePracticeLineup, practiceNewPlayerId, practiceSwap } from "./sample";
import type { OrderLesson } from "./Lesson";
import { currentDefense } from "./defense";
import { maxLineupRows } from "./data";
import { protectedSubstitutes, type PlayerInfoField } from "./starterCorrection";
import type { AppState, Player, TeamKey } from "./types";
import "./lineup-setup.css";

type Entry = {player: Player; index: number};
export const starterCount = (rows: Player[]) => rows.slice(0,9).filter(occupied).length;
// Move the player, including their position, to another batting slot.
export function insertBattingSlot(rows: Player[], a: number, b: number) {
  if (a < 0 || b < 0 || a >= 9 || b >= 9 || a === b) return rows;
  const next = [...rows];
  const [player] = next.splice(a,1);
  next.splice(b,0,player);
  return normalize(next);
}

function returnToBench(rows: Player[], i: number, team: TeamKey, protectedIds?:ReadonlySet<string>) {
  if (i>=9) return rows.map((p,j)=>i===j ? {...p,positionNumber:""} : p);
  const spare = rows.findIndex((p,j) => j >= 9 && !occupied(p) && !protectedIds?.has(p.rowId));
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
  focusSlot?: number;
  practiceNumber?: string;
  practiceReady?: (ready:boolean) => void;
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
  const directInfo = !setup && !past && !draft && props.focusSlot == null;
  // A short screen can still be scrolled to the previous roster or score sheet.
  // Keep the team, the opening-order notice and the first slot visible on entry.
  useLayoutEffect(() => {
    if (!setup && props.focusSlot == null) window.scrollTo(0,0);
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
  const {protectedIds, focusSlot} = props;
  const rows = focusSlot != null ? draft ?? currentRows : directInfo ? currentRows : ensureVacantReserve(draft ?? currentRows,team,protectedIds);
  const live = setup ? undefined : currentDefense(state,team,draft);
  const unlinked = new Map<string,string>();
  if (live) {
    for (const [pos,p] of Object.entries(live.fielders)) {
      if (p && !live.battingOrders[pos]) unlinked.set(p.rowId,pos);
    }
  } else {
    for (const p of rows.slice(9)) if (p.positionNumber) unlinked.set(p.rowId,p.positionNumber);
  }
  const [history,setHistory] = useState<Player[][]>([]);
  // Build each preview from the unchanged order. Only the final drop is staged.
  const [move,setMove] = useState<BattingMove>();
  const displayRows = move ? insertBattingSlot(rows,move.from,move.to) : rows;
  const [pick,setPick] = useState<Pick | undefined>(()=>props.focusSlot == null ? undefined : {slot:props.focusSlot});
  const [conflict,setConflict] = useState<LineupConflict>();
  const conflictBox=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    if (conflict && !conflictBox.current?.open) conflictBox.current?.showModal();
  },[conflict]);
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
    }
    if (p.positionNumber) {
      if (fielders[p.positionNumber]) duplicate = true;
      else {
        if (i<9) slots[p.positionNumber] = i+1;
        fielders[p.positionNumber] = p;
      }
    }
  });
  const canAdd = hasRosterSpace(rows);
  const canRegister = canAdd && (!state.game.gameEnded || !!orderEdit);
  const canExpand = directInfo && props.onAddReserve && rows.length < maxLineupRows;
  const activeTitle = setup ? "スタメン" : state.game.gameEnded ? "終了時" : "出場中";
  const onField=live?.fielders ?? fielders;
  const activeCount = starterCount(rows) + unlinked.size;
  const space=activeCount<9;
  const [list,setList] = useState<"bench"|"starters"|"former">(()=>
    props.focusSlot != null ? "starters" : setup || (bench.length && orderEdit && !practiceStep && space && !waiting.length) ? "bench" : "starters");
  const starters = list==="starters";
  const former = list==="former" && entered.length>0;
  const displayOrders = move ? Object.fromEntries(displayRows.slice(0,9)
    .filter(p=>p.positionNumber).map(p=>[p.positionNumber,Number(p.battingOrder)])) : live?.battingOrders ?? slots;
  const picked=pick && !pick.reserveId ? rowOf(rows,onField,pick) : -1;
  const player=rows[picked];
  const source = pick?.reserveId ? bench.find(e=>e.player.rowId===pick.reserveId) : undefined;
  function taken(pos:string) {
    return focusSlot != null && !!onField[pos] && onField[pos]?.rowId !== rows[focusSlot].rowId;
  }
  function isTarget(target:Pick) {
    if (focusSlot != null) return !!target.pos && !taken(target.pos) && target.pos !== rows[focusSlot].positionNumber;
    if (!pick || move || locked) return false;
    const result = tapBoard(rows,onField,pick,target,space);
    return !!(result.rows || result.conflict);
  }
  function chooseReserve(id:string) {
    if (locked || (practiceStep && (practiceStep !== "thirdPlayer" || id !== "practice-11"))) return;
    clear();
    if (pick?.reserveId !== id) setPick({reserveId:id});
    if (practiceStep === "thirdPlayer") props.onStep("thirdSlot");
  }
  const paired=player && !nameOf(player) && player.positionNumber && picked<9;
  const highlighted = move?.to ?? pick?.slot ?? (paired ? picked : -1);
  const highlightedPosition = focusSlot != null ? rows[focusSlot].positionNumber : move ? "" : pick?.pos || (paired ? player.positionNumber : "");
  const choosing=!locked && !starters && !former && canChoose(rows,onField,pick,space);
  const canRemove=pick && player && occupied(player) && !pick.continuing &&
    (pick.pos || paired || !player.positionNumber);
  const cap = own ? 'var(--own-cap, url("assets/cap-red.svg"))' : 'var(--opponent-cap, url("assets/cap-blue.svg"))';
  const dup = getDuplicateValues(rows,"jerseyNumber");
  const invalid = duplicate || dup.size > 0 || activeCount>9;
  function clear() {
    setPick(focusSlot == null ? undefined : {slot:focusSlot}); setConflict(undefined);
    setError(""); setNotice(""); editing.current = "";
  }
  function stage(next: Player[], field = "", grouped = false) {
    if (locked) return;
    if (next !== rows) {
      if (!grouped && (!field || editing.current !== field)) setHistory(prev => [...prev,rows]);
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
      // A registration popup may edit one profile only, never exchange roster IDs.
      const warning = orderEdit.apply(team,focusSlot == null ? normalize(rows) :
        currentRows.map((p,i) => i === focusSlot ? { ...rows[i], rowId:p.rowId } : p));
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

  function act(target:Pick|{reserve:Entry}) {
    if (locked) return;
    if (focusSlot != null) {
      if (!("pos" in target) || !target.pos || taken(target.pos)) return;
      const positionNumber = rows[focusSlot].positionNumber === target.pos ? "" : target.pos;
      stage(rows.map((p,i)=>i===focusSlot ? {...p,positionNumber} : p));
      return;
    }
    // The lesson uses the same controls and validation as a regular game.
    const practice = {
      chooseFirst: ["slot:0","firstPosition"], firstPosition: ["pos:1","firstPlayer"],
      firstPlayer: ["reserve:practice-10","centerSlot"],
      centerSlot: ["slot:1","chooseCenter"], chooseCenter: ["pos:8","centerPlaced"],
      centerPlayer: ["reserve:"+practiceNewPlayerId,"thirdPlayer"],
      thirdSlot: ["slot:2","thirdPosition"],
      thirdPosition: ["pos:3","starterTab"], orderSecond: ["pos:4","orderShort"], orderShort: ["pos:6","confirmOrder"],
      lateSlot: ["slot:0","lateCenter"], lateCenter: ["pos:8","confirmLate"]
    } as const;
    const lesson=practiceStep && practiceStep in practice ? practice[practiceStep as keyof typeof practice] : undefined;
    const key="reserve" in target ? "reserve:"+target.reserve.player.rowId
      : target.slot!=null ? "slot:"+target.slot : "pos:"+target.pos;
    if (practiceStep && lesson?.[0]!==key) return;
    let result;
    if ("reserve" in target) {
      if (!choosing || !pick) return;
      result=tapReserve(rows,onField,pick,target.reserve.index);
    } else result=tapBoard(rows,onField,pick,target,space);
    if (result.error) {setNotice(result.error);return;}
    if (result.conflict) return setConflict(result.conflict);
    if (result.rows) {
      const next=practiceStep==="thirdPosition" ? completePracticeLineup(result.rows) : result.rows;
      stage(next,"",!!pick?.continuing && !result.next);
    } else clear();
    setPick(result.next);
    setList(props.focusSlot != null || (!bench.length && !setup) ? "starters" : "bench");
    if (lesson) props.onStep(lesson[1]);
  }

  function removePlayer() {
    if (!canRemove || locked) return;
    const next=returnToBench(rows,picked,team,protectedIds);
    if (next===rows) return setError("控えの空き枠がありません");
    stage(next);
    setList("bench");
  }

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
    if (focusSlot != null) {
      if (i !== focusSlot) return;
      if (value && rows.some((row,j)=>j!==i && row.jerseyNumber===value))
        return setError("背番号 " + value + " は登録済みです");
      stage(rows.map((row,j)=>j===i ? {...row,jerseyNumber:value} : row),"number-"+i);
      return;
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
    stage(next,props.focusSlot === i ? "number-"+i : "");
  }
  function editName(i:number,name:string) {
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"name",name);
    const next = rows.map((p,j)=>j===i ? {...p,name} : p);
    stage(next,"name-"+i);
  }
  function toggleSide(i:number) {
    const batterBox = nextBox(rows[i].batterBox);
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"batterBox",batterBox);
    stage(rows.map((p,j)=>j===i ? {...p,batterBox} : p));
  }
  const trouble = duplicate ? "重複した守備位置を直してください" :
    dup.size ? "背番号 " + [...dup].join("・") + " が重複しています" :
    activeCount>9 ? "打順が未定の選手と打順表を結び付けてください" : error;
  const destination=move ? [nameOf(rows[move.from]),(move.from+1)+"番 → "+(move.to+1)+"番に挿入"].filter(Boolean).join("　") : "";
  function instruction() {
    if (locked) return state.game.gameEnded ? "試合終了時のオーダー" : "試合中の選手交代は「スコア入力」から";
    if (focusSlot != null) return (focusSlot+1)+"番の登録　守備は帽子をタップ";
    if (source) {
      const label = nameOf(source.player);
      return label + (space ? "　空いている打順か守備をタップ" :
        rows.slice(0,9).some(p=>p.positionNumber && !nameOf(p)) ? "　選手未定の打順か守備をタップ" : "　入れ替える守備をタップ");
    }
    if (!pick) {
      if (rows.slice(0,9).some(p=>occupied(p)&&(!p.name.trim()||!p.positionNumber))) return "オレンジの枠は未入力です";
      if (unlinked.size) return "打順が未定の選手は守備をタップ";
      return space ? (bench.length ? "打順・守備・控えの矢印から配置" : "打順か守備をタップして配置") : "打順はタップで交換、つまみで挿入";
    }
    if (paired) return (picked+1)+"番・"+positionName(player.positionNumber)+(bench.length ? "　選手を選ぶか次の配置へ" : "　選手は後で入力できます");
    const title=pick.slot!=null ? (pick.slot+1)+"番" : positionName(pick.pos!);
    if (pick.slot!=null && occupied(player)) {
      if (!player.positionNumber) return title+"　守備をタップ";
      if (!player.name.trim()) return title+"　名前は「"+activeTitle+"」で入力";
      return title+"　交換する打順をタップ";
    }
    if (pick.pos && onField[pick.pos])
      return title+(slots[pick.pos] ? "　別の守備か控えをタップ" : "　打順をタップ");
    return title+"　"+(pick.pos ? "打順":"守備")+(bench.length && space ? "か控えの選手":"")+"をタップ";
  }
  const hint=notice || instruction();
  const visibleBench = [...bench];
  const blank = editingReserve!==undefined && !nameOf(rows[editingReserve]) ? editingReserve : spare;
  if (canRegister && blank >= 0) {
    visibleBench.push({player:rows[blank],index:blank});
    if (editingReserve===blank) visibleBench.sort((a,b)=>a.index-b.index);
  }

  function addPlayer() {
    // Mount the bench input inside the tap so the phone can open its keyboard.
    flushSync(()=>{
      clear();setList("bench");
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
      <label className="jersey-field"><span aria-hidden="true">#</span><input className={"order-jersey"+(dup.has(p.jerseyNumber)?" is-invalid":"")} inputMode="numeric" data-long={p.jerseyNumber.length>=3||undefined}
        autoComplete="off" enterKeyHint="done" aria-label={label+"の背番号"}
        disabled={practiceStep==="completePlayer" || ((directInfo || !starter) && !canAdd && !nameOf(p))}
        ref={!starter && i===spare ? benchEnd : undefined}
        value={pending ? typing.value : p.jerseyNumber}
        onFocus={()=>{if (props.focusSlot == null) clear();setTyping({index:i,value:p.jerseyNumber});}}
        onChange={e=>{
          const value=e.target.value.normalize("NFKC").replace(/\D/g,"");
          setTyping({index:i,value});
          if (props.practiceNumber && i === props.focusSlot) {
            stage(rows.map((row,j)=>i===j ? {...row,jerseyNumber:value} : row),"number-"+i);
            if (value === props.practiceNumber) { const input=e.currentTarget; requestAnimationFrame(()=>input.blur()); }
            props.practiceReady?.(value === props.practiceNumber);
          }
          if (practiceStep==="lateEntry") props.updateOrderValue(team,p.rowId,"jerseyNumber",value);
          if (practiceStep==="roster") {
            // Validate the highlighted row immediately, including edits before blur.
            stage(rows.map((row,j)=>i===j ? {...row,jerseyNumber:value} : row),"number-"+i);
          }
        }}
        onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing)e.currentTarget.blur();}}
        onBlur={e=>{setTyping(undefined);editNumber(i,e.currentTarget.value);}}/></label>
      <input className="order-name" data-long={p.name.length>=4||undefined} autoComplete="off" aria-label={label+"の名前"} value={p.name}
        disabled={practiceStep==="roster" || (!canAdd && !nameOf(p))} placeholder="名前"
        onFocus={()=>{setNotice("");if(props.focusSlot == null)setPick(undefined);if(!starter && !played && !pos)setEditingReserve(i);}}
        onChange={e=>editName(i,e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing)e.currentTarget.blur();}}
        onBlur={()=>{editing.current="";setEditingReserve(undefined);}}/>
      <button type="button" className="setup-box" data-box={p.batterBox}
        data-muted={p.batterBox==="unknown" || undefined}
        aria-label={label+"の打席　"+boxLabel(p.batterBox)} onClick={()=>toggleSide(i)}>
        <span>{boxLabel(p.batterBox)}</span>
      </button>
    </>;
  }
  return <section className={"order-team "+team+"-order"} role="tabpanel" aria-label={club+"オーダー"}>
    {props.focusSlot == null && <header>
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
    </header>}
    {showSaves && (
      <div className="setup-saves" role="group" aria-label="オーダーの保存と読み込み">
        <button type="button" disabled={invalid || !activeCount} onClick={()=>save("lineup")}>次回用に保存</button>
        <button type="button" disabled={invalid || !canLoadStartingOrder(state,savedStarters)} onClick={loadOrder}>保存済みを読み込む</button>
      </div>
    )}
    {orderEdit && props.focusSlot == null && <div className="opening-note" role="status">
      {past ? "この打席からのオーダーを直します。交代は記録されません。" :
        "オーダー画面での変更は、選手交代として記録されません。"}
    </div>}
    <LineupGuide hint={hint} destination={destination} error={trouble}
      action={focusSlot == null && pick && !move && <button type="button" className="guide-release" onClick={clear}>{pick.continuing ? "あとで" : "解除"}</button>}/>
    <div className="setup-board">
      <BattingStrip showUnknown={!setup} rows={displayRows} move={move} onPreview={setMove} selected={highlighted} allowEmpty isTarget={i=>isTarget({slot:i})}
        onPick={locked || focusSlot != null ? undefined : i=>act({slot:i})} onInsert={locked || focusSlot != null ? undefined : insert}/>
      <div className="setup-field">
        <DefenseField compact fielders={onField} points={compactPoints} showVacant showOrders positionName={positionName}
          cap={cap}
          battingOrders={displayOrders} disabledPosition={taken} selected={highlightedPosition} isTarget={pos=>isTarget({pos})} onChoose={locked ? undefined : pos=>act({pos})}/>
        <div className="setup-controls">
          {!locked && <PositionActions cancelLabel="変更を破棄" confirmLabel={past ? "反映" : "確定"}
            canCancel={!!history.length} canUndo={history.length>0}
            canConfirm={(!!history.length || !!typing && typing.value !== rows[typing.index]?.jerseyNumber) && !invalid && !error}
            onCancel={()=>history.length ? restore(true) : clear()} onUndo={()=>restore(false)} onConfirm={confirm}/>}
        </div>
      </div>
    </div>
    {focusSlot != null ? <section className="setup-bench focused-batter" aria-label="選手情報の編集">
      <div className="setup-reserve" data-order-row={rows[focusSlot].rowId} data-order-team={team} data-selected="true">
        <span className="setup-slot"><b>{focusSlot+1}</b></span>
        {fields(rows[focusSlot],focusSlot)}
      </div>
    </section> : <>
    <div className="setup-bench-head">
      <div className="roster-switch" role="group" aria-label="選手情報の編集">
        <button type="button" aria-pressed={!starters && !former} onClick={()=>{if(props.focusSlot == null)clear();setList("bench");}}>控え <small>{bench.length}</small></button>
        <button type="button" aria-pressed={starters} onClick={()=>{
          if(props.focusSlot == null)clear(); setList("starters");
          if (practiceStep==="starterTab") props.onStep("completePlayer");
        }}>{activeTitle} <small>{activeCount}</small></button>
        {entered.length>0 && <button type="button" aria-pressed={former} onClick={()=>{clear();setList("former");}}>
          交代済み <small>{entered.length}</small></button>}
      </div>
      {showSaves && <button type="button" className="save-roster" disabled={invalid} onClick={()=>save("roster")}>名簿を保存</button>}
      {canRemove ? <button type="button" className="setup-takeout" onClick={removePlayer}>{nameOf(player) ? "控えに戻す" : "配置を外す"}</button> :
        canRegister && (spare>=0 || canExpand) && <button type="button" aria-label="控え選手を追加" onClick={addPlayer}>＋ 追加</button>}
    </div>
    <section className="setup-bench" aria-label={former ? "交代済みの選手" : starters ? (!setup ? activeTitle+"の選手" : "スタメンの編集") : "控え選手"}>
      {starters && waiting.length>0 && <>
        <div className="entered-label">出場中（打順未登録）</div>
        {waiting.map(({player:p,index:i})=><div key={p.rowId} className="setup-reserve"
          data-order-row={p.rowId} data-order-team={team}
          data-selected={pick?.pos===unlinked.get(p.rowId) || undefined}>
          <span className="setup-slot"><b>{positionName(unlinked.get(p.rowId)!)[0]}</b></span>
          {fields(p,i)}
        </div>)}
        <div className="entered-label">打順別</div>
      </>}
      {starters ? displayRows.slice(0,9).map((p,i)=>
        <div key={"starter-"+i} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          data-selected={highlighted===i || undefined}>
          <span className="setup-slot"><b>{i+1}</b></span>
          {setup && !occupied(p) ? <span className="setup-unassigned">未配置</span> : fields(p,i)}
        </div>) : former ? entered.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}>
          <span className="entered-mark">済</span>
          {fields(p,i)}
        </div>) : choosing && bench.length ? bench.map(entry=>
          <button type="button" className="setup-reserve reserve-choice" data-armed="true" key={entry.player.rowId}
            data-roster-id={entry.player.rowId} aria-label={nameOf(entry.player)+"を配置"} onClick={()=>act({reserve:entry})}>
            <span className="defense-jersey">{entry.player.jerseyNumber ? "#"+entry.player.jerseyNumber : ""}</span>
            <span className="defense-name">{entry.player.name}</span>
            <span className="defense-hand" data-box={entry.player.batterBox}>{boxLabel(entry.player.batterBox)}</span>
          </button>) : visibleBench.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve reserve-edit" data-order-row={p.rowId} data-order-team={team}
          data-empty={!nameOf(p)||undefined} data-selected={p.rowId===pick?.reserveId || undefined}>
          {!locked && nameOf(p) ?
            <button type="button" className="reserve-up" aria-pressed={p.rowId===pick?.reserveId}
              aria-label={nameOf(p)+"を選択して配置"} onClick={()=>chooseReserve(p.rowId)}>
              <ReserveArrow/>
            </button> : <span aria-hidden="true"/>}
          {fields(p,i)}
        </div>)}
      {!starters && !former && !visibleBench.length && <span className="roster-empty">控え選手はいません</span>}
    </section>
    </>}
    {conflict && <dialog ref={conflictBox} className="lineup-conflict" onCancel={()=>setConflict(undefined)}>
      <strong>{conflict.slot+1}番・{positionName(conflict.pos)}の選手を選択</strong>
      <p>もう一人は控えに戻ります。</p>
      {[conflict.slot,conflict.fielder].map(i=><button key={i} type="button"
        onClick={()=>stage(resolveLineup(rows,conflict,i===conflict.fielder))}>{nameOf(rows[i])}</button>)}
      <button type="button" onClick={()=>setConflict(undefined)}>キャンセル</button>
    </dialog>}
    {setup && <div className="setup-foot">
      <span>{own ? (practiceStep ? "練習用の名簿は保存されません" : "次の試合では保存した名簿を自動で読み込みます") : "未登録のままでも試合を始められます"}</span>
      {own && !practiceStep && <button type="button" onClick={()=>{clear();setHistory([]);props.onClear();}}>選手をクリア</button>}
    </div>}
  </section>;
}


export function ReserveArrow() {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true"
                stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12 7-7 7 7m-14 7 7-7 7 7"/>
              </svg>;
}

export function BatterOrder({state,team,slot,apply,practiceNumber,practiceReady}: {
  state:AppState; team:TeamKey; slot:number; apply:OrderEdit["apply"];
  practiceNumber?:string; practiceReady?:(ready:boolean)=>void;
}) {
  const [draft,setDraft] = useState<Player[]>();
  const rows = team === "own" ? state.ownOrder : state.opponentOrder;
  const noop = () => {};
  return <OrderBoard state={state} team={team} focusSlot={slot} draft={draft}
    protectedIds={protectedSubstitutes(state,team,rows)}
    practiceNumber={practiceNumber} practiceReady={practiceReady}
    orderEdit={{apply,onEditingChange:noop}} onChange={(_,next)=>setDraft(next)}
    onClose={()=>setDraft(undefined)} onName={noop} onSide={noop} onStep={noop}
    onClear={noop} updateOrderValue={noop}/>;
}
