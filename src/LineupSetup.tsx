import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DefenseField, PositionActions } from "./DefenseEditor";
import { getDuplicateValues, assignPosition, exchangePlayers } from "./scoreRules";
import {
  canLoadStartingOrder, enterStarterNumber, ensureVacantReserve, hasRosterSpace, hasUnsavedStarters,
  loadStartingOrder, readSavedStarters, saveRoster, saveStartingOrder
} from "./startingOrder";
import { BattingStrip, BenchMark, compactPoints, nameOf, occupied, positionName } from "./LineupBoard";
import { completePracticeLineup, practiceSwap } from "./sample";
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
export function swapBattingSlots(rows: Player[], a: number, b: number) {
  if (a < 0 || b < 0 || a >= 9 || b >= 9 || a === b) return rows;
  const next = [...rows];
  [next[a],next[b]] = [next[b],next[a]];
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
  const [openSlot,setOpenSlot] = useState<number | null>(null);
  const [history,setHistory] = useState<Player[][]>([]);
  const [position,setPosition] = useState("");
  const [person,setPerson] = useState<number | null>(null);
  // Inspecting a batter is independent of a pending defensive move.
  const [previewSlot,setPreviewSlot] = useState<number | null>(null);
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
  const current = position && slots[position] ? slots[position]-1 : -1;
  const [list,setList] = useState<"bench"|"starters"|"former">(()=>
    bench.length && (setup || (orderEdit && vacant >= 0 && !waiting.length)) ? "bench" : "starters");
  const starters = list==="starters";
  const former = list==="former" && entered.length>0;
  useLayoutEffect(() => {
    if (previewSlot !== null && starters && !practiceStep)
      previewRow.current?.scrollIntoView({block:"nearest",inline:"nearest"});
  }, [previewSlot,starters,practiceStep]);
  const selected = openSlot ?? (person !== null && person < 9 ? person : current);
  const highlighted = previewSlot ?? selected;
  const highlightedPosition = previewSlot === null ? position : rows[previewSlot].positionNumber;
  // Before play, the announcement determines the order. During a game
  // even the first empty row might belong to a player we haven't seen.
  const target = selected >= 0 ? selected : setup ? vacant : -1;
  const nextSlot = !setup ? -1 : person === null && !position && incomplete >= 0 ? incomplete : vacant;
  const dup = getDuplicateValues(rows,"jerseyNumber");
  const invalid = duplicate || dup.size > 0;
  function clear() {
    setPosition(""); setPerson(null); setPreviewSlot(null); setOpenSlot(null);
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
  function swap(a:number,b:number) {
    if (a === b) return clear();
    if (practiceStep && (practiceStep !== "swap" ||
        Math.min(a,b) + 1 !== practiceSwap.to || Math.max(a,b) + 1 !== practiceSwap.from)) return;
    stage(swapBattingSlots(rows,a,b));
    if (practiceStep === "swap") props.onStep("orderSecond");
  }
  function selectOrder(i:number) {
    if (!setup && (!occupied(rows[i]) || (position && current < 0 && !rows[i].positionNumber)))
      return chooseSlot(i);
    clear();
    if (occupied(rows[i]) && previewSlot !== i) {
      setList("starters");
      setPreviewSlot(i);
    }
  }
  function place(i:number,slot:number,pos:string) {
    if (setup && !pos) {setError("守備位置を選んでください");return;}
    if (slot < 0) {setError("入れ替える選手の守備位置を選んでください");return;}
    const next = assignPosition(exchangePlayers(rows,i,slot),slot,pos);
    stage(practiceStep === "centerField" ? completePracticeLineup(next) : next);
    if (practiceStep === "assignPitcher") props.onStep("chooseCenter");
    if (practiceStep === "centerField") props.onStep("swap");
  }
  // Collect the batting slot, position and reserve in any order. No changes
  // are made until we know the intended slot, even if only one is empty.
  function selectVacancy(slot:number|null, pos:string, reserve:number|null) {
    clear();
    if (slot !== null && pos) {
      if (reserve !== null) return place(reserve,slot,pos);
      if (!bench.length || live?.fielders[pos]) {
        setList("starters");
        return stage(assignPosition(rows,slot,pos));
      }
      setList("bench");
    }
    setOpenSlot(slot); setPosition(pos); setPerson(reserve);
  }
  function chooseHat(pos:string) {
    setNotice(""); setError("");
    setPreviewSlot(null);
    if (previewSlot !== null && !rows[previewSlot].positionNumber) {
      if (setup && slots[pos]) return setError("空いている守備位置を選んでください");
      return stage(assignPosition(rows,previewSlot,pos));
    }
    if (!setup && (person === null || person >= 9) && current < 0) {
      if (openSlot !== null && slots[pos]) {
        setError("空いている守備位置を選んでください");return;
      }
      if (!slots[pos] && (vacant >= 0 || incomplete >= 0 && person === null))
        return selectVacancy(openSlot,position === pos ? "" : pos,person);
    }
    if (person !== null) {
      // A batting-only entry from an older order cannot take another player's position.
      if (setup && person < 9 && !rows[person].positionNumber && slots[pos]) {
        setError("空いている守備位置を選んでください");
        return;
      }
      if (person < 9) return stage(assignPosition(rows,person,pos));
      return place(person,slots[pos] ? slots[pos]-1 : vacant,pos);
    }
    if (position === pos) return clear();
    if (current >= 0) {
      stage(assignPosition(rows,current,pos));
      if (practiceStep === "orderShort" && position === "4" && pos === "6") props.onStep("confirmOrder");
      return;
    }
    if (position && slots[pos]) return stage(assignPosition(rows,slots[pos]-1,position));
    if (setup && !slots[pos] && incomplete >= 0) return stage(assignPosition(rows,incomplete,pos));
    if (setup && !slots[pos] && !bench.length && vacant >= 0) {
      setList("starters");
      return stage(assignPosition(rows,vacant,pos));
    }
    if (!slots[pos] && bench.length) setList("bench");
    setPosition(pos);
    if (practiceStep === "orderSecond" && pos === "4") props.onStep("orderShort");
  }
  function chooseSlot(i:number) {
    if (setup && !rows[i].positionNumber) return;
    if (!setup && !occupied(rows[i])) {
      if (openSlot === i) return clear();
      return selectVacancy(i,current < 0 ? position : "",person !== null && person >= 9 ? person : null);
    }
    if (person !== null && person >= 9) {
      if (position && !rows[i].positionNumber) {
        setError("選手が登録済みです。空いている打順を選んでください");return;
      }
      return place(person,i,rows[i].positionNumber);
    }
    if (position && current !== i) return stage(assignPosition(rows,i,position));
    clear();
    if (selected !== i) {
      if (rows[i].positionNumber) setPosition(rows[i].positionNumber);
      else setPerson(i);
    }
  }
  function chooseBench(i:number) {
    if (position && target >= 0) return place(i,target,position);
    if (person !== null && person < 9) return place(i,person,rows[person].positionNumber);
    if (!setup && (openSlot !== null || position))
      return selectVacancy(openSlot,position,person === i ? null : i);
    clear();
    if (person !== i) setPerson(i);
    if (practiceStep === "chooseFirst") props.onStep("assignPitcher");
    if (practiceStep === "chooseCenter") props.onStep("centerField");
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
    if (i<9 && !next[i].positionNumber && nameOf(next[i])) setPerson(i);
  }
  function editName(i:number,name:string) {
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"name",name);
    const next = rows.map((p,j)=>j===i ? {...p,name} : p);
    stage(next,"name-"+i);
    if (i < 9 && !rows[i].positionNumber) setPerson(name.trim() || rows[i].jerseyNumber ? i : null);
  }
  function toggleSide(i:number) {
    const batterBox = rows[i].batterBox==="left" ? "right" : "left";
    if (directInfo) return props.updateOrderValue(team,rows[i].rowId,"batterBox",batterBox);
    stage(rows.map((p,j)=>j===i ? {...p,batterBox} : p));
  }
  const trouble = duplicate ? "重複した守備位置を直してください" :
    dup.size ? "背番号 " + [...dup].join("・") + " が重複しています" : error;
  const pickBench = <>控えの<BenchMark label="上向きマーク"/>をタップ</>;
  const hint = trouble || notice || (
    locked ? (state.game.gameEnded ? "試合終了時のオーダー" : "試合中の選手交代は「スコア入力」から") :
    previewSlot !== null ? highlightedPosition
      ? (previewSlot+1)+"番　"+positionName(highlightedPosition)+"　打順変更はドラッグで"
      : (previewSlot+1)+"番の守備位置をタップ" :
    openSlot !== null && !position ? (openSlot+1)+"番の守備位置をタップ" :
    !setup && position && current < 0 && openSlot === null ?
      "左の打順表で"+positionName(position)+"の打順をタップ" :
    person !== null ? person < 9 ? (person+1)+"番の守備位置をタップ" :
      !setup && vacant >= 0 ? "左の打順表で登録する打順をタップ" :
      (nameOf(rows[person])||"控え選手")+"の守備位置をタップ" :
    current >= 0 ? (current+1)+"番 "+positionName(position)+"　守備位置か控えを選択" :
    position && target >= 0 ? <>{target+1}番 {positionName(position)}　{starters || former ? "「控え」から選手を選択" : pickBench}</> :
    !setup && (vacant >= 0 || incomplete >= 0) ? "左の打順表で入力したい打順をタップ" :
    incomplete >= 0 ? (incomplete+1)+"番の守備位置をタップ" :
    vacant < 0 ? "打順表でタップして選手を確認、ドラッグで打順変更" :
    !bench.length ? (vacant+1)+"番の守備位置をタップ　選手情報は後からでもOK" :
    <>{vacant+1}番の守備位置を選んで、{pickBench}</>);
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
      <BattingStrip rows={rows} selected={highlighted} target={nextSlot} allowEmpty={!setup}
        onPick={locked ? undefined : selectOrder} onSwap={locked ? undefined : swap}/>
      <div className="setup-field">
        <DefenseField compact fielders={live?.fielders ?? fielders} points={compactPoints} showVacant showOrders positionName={positionName}
          cap={own ? 'var(--own-cap, url("assets/cap-red.svg"))' : 'var(--opponent-cap, url("assets/cap-blue.svg"))'}
          battingOrders={live?.battingOrders ?? slots} selected={highlightedPosition} onChoose={locked ? undefined : chooseHat}/>
        <div className="setup-controls">
          {!locked && <PositionActions confirmLabel={past ? "反映" : "確定"}
            canCancel={!!history.length || openSlot!==null || !!position || person!==null || previewSlot!==null} canUndo={history.length>0}
            canConfirm={(!!history.length || !!typing && typing.value !== rows[typing.index]?.jerseyNumber) && (!setup || incomplete<0) && !invalid && !error}
            onCancel={()=>history.length ? restore(true) : clear()} onUndo={()=>restore(false)} onConfirm={confirm}/>}
        </div>
      </div>
    </div>
    <div className="setup-hint" role={trouble ? "alert":"status"}>
      <span>{hint}</span>
      {selected >= 0 && occupied(rows[selected]) && <button type="button"
        onClick={()=>{
          const next = returnToBench(rows,selected,team,protectedIds);
          if (next === rows) {setError("控えの空き枠がありません"); return;}
          setList("bench");stage(next);
        }}>控えに戻す</button>}
      {openSlot!==null && person!==null && person>=9 && <button type="button"
        onClick={()=>place(person,openSlot,"")}>打順だけ登録</button>}
      {openSlot!==null && position && person===null && <button type="button"
        onClick={()=>{setList("starters");stage(assignPosition(rows,openSlot,position));}}>守備だけ登録</button>}
    </div>
    <div className="setup-bench-head">
      <div className="roster-switch" role="group" aria-label="選手情報の編集">
        <button type="button" aria-pressed={!starters && !former} onClick={()=>{setPreviewSlot(null); setList("bench");}}>控え <small>{bench.length}</small></button>
        <button type="button" aria-pressed={starters} onClick={()=>setList("starters")}>{activeTitle} <small>{activeCount}</small></button>
        {entered.length>0 && <button type="button" aria-pressed={former} onClick={()=>{clear();setList("former");}}>
          交代済み <small>{entered.length}</small></button>}
      </div>
      {showSaves && <button type="button" className="save-roster" disabled={invalid} onClick={()=>save("roster")}>名簿を保存</button>}
      {canRegister && (spare>=0 || canExpand) && <button type="button" aria-label="控え選手を追加" onClick={addPlayer}>＋ 追加</button>}
    </div>
    <section className="setup-bench" aria-label={former ? "交代済みの選手" : starters ? (!setup ? activeTitle+"の選手" : "スタメンの編集") : "控え選手"}>
      {starters && waiting.length>0 && <>
        <div className="entered-label">出場中（打順未登録）</div>
        {waiting.map(({player:p,index:i})=><div key={p.rowId} className="setup-reserve"
          data-order-row={p.rowId} data-order-team={team}>
          <span className="setup-slot"><b>{positionName(unlinked.get(p.rowId)!)[0]}</b></span>
          {fields(p,i)}
        </div>)}
        <div className="entered-label">打順別</div>
      </>}
      {starters ? rows.slice(0,9).map((p,i)=>
        <div key={"starter-"+i} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          ref={previewSlot===i ? previewRow : undefined} data-selected={highlighted===i || undefined}>
          {locked || (setup && !p.positionNumber) ? <span className="setup-slot"><b>{i+1}</b></span> :
          <button type="button" className="setup-slot" aria-pressed={highlighted===i}
            aria-label={(i+1)+"番の守備を選択"} onClick={()=>chooseSlot(i)}><b>{i+1}</b></button>}
          {setup && !occupied(p) ? <span className="setup-unassigned">未配置</span> : fields(p,i)}
        </div>) : former ? entered.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}>
          <span className="entered-mark">済</span>
          {fields(p,i)}
        </div>) : visibleBench.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          data-selected={person===i||undefined} data-empty={!nameOf(p)||undefined}>
          {locked ? <span/> : <button type="button" className="setup-assign" data-roster-id={p.rowId} aria-pressed={i===person}
            aria-label={(nameOf(p)||"未登録")+"を配置"} disabled={!nameOf(p)}
            onClick={()=>chooseBench(i)}>
            {nameOf(p) && <BenchMark selected={person===i}/>}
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
