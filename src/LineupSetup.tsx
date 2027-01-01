import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DefenseField, PositionActions, PositionDialog } from "./DefenseEditor";
import { getDuplicateValues, assignPosition, exchangePlayers } from "./scoreRules";
import { enterStarterNumber, ensureVacantReserve, hasRosterSpace, saveStartingOrder } from "./startingOrder";
import { BattingStrip, BenchMark, compactPoints, nameOf, occupied, positionName } from "./LineupBoard";
import { completePracticeLineup } from "./sample";
import type { OrderLesson } from "./Lesson";
import { protectedSubstitutes } from "./starterCorrection";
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
  onColor: (team: TeamKey) => void;
  practiceStep?: OrderLesson;
  onStep: (step: OrderLesson) => void;
};

export function OrderTeamTabs({state,team,onChoose}: {state:AppState; team:TeamKey; onChoose:(team:TeamKey)=>void}) {
  return (
    <div role="tablist" aria-label="チーム切替" className="setup-tabs">
      {(["own","opponent"] as const).map(t => <button type="button" role="tab" key={t}
        className={t+"-order"} aria-selected={t===team} aria-label={t==="own" ? "自チーム" : "相手チーム"}
        onClick={()=>onChoose(t)}>
        <i aria-hidden="true"/>{t==="own" ? "自チーム" : "相手チーム"}
        <small>{starterCount(t==="own" ? state.ownOrder:state.opponentOrder)}/9</small>
      </button>)}
    </div>
  );
}

export function LineupSetup(props: ViewProps) {
  const [side, setSide] = useState<TeamKey>("own");
  const {state,practiceStep} = props;
  const team = practiceStep === "order" ? "opponent" : side;
  return <section className="view order-view lineup-setup">
    <OrderTeamTabs state={state} team={team} onChoose={next=>{
      setSide(next);
      if (practiceStep==="opponent" && next==="opponent") props.onStep("order");
    }}/>
    <OrderBoard key={team} team={team} state={state} onChange={props.onChange} setup={props}/>
  </section>;
}

export type StarterCorrection = {
  description: string;
  get: (team: TeamKey) => Player[];
  apply: (team: TeamKey, rows: Player[]) => string | undefined;
};

type CorrectionDraft = {
  rows: Player[];
  protectedIds: ReadonlySet<string>;
  onCancel: () => void;
  onApply: (rows: Player[]) => string | undefined;
};

// Correction owns a draft. Only the existing replay path may write to a running match.
export function StarterDialog({state, team, correction, onClose}: {
  state:AppState; team:TeamKey; correction:StarterCorrection; onClose:()=>void;
}) {
  const [rows,setRows] = useState(()=>correction.get(team));
  const [protectedIds] = useState(()=>protectedSubstitutes(state,team,rows));
  return <PositionDialog team={team} title={(team==="own" ? "自チーム" : "相手チーム")+"のスタメン訂正"} onClose={onClose}>
    <div className="lineup-setup lineup-modal">
      <p className="opening-note">{correction.description}</p>
      <OrderBoard state={state} team={team} onChange={(_,next)=>setRows(next)}
        correction={{rows,protectedIds,onCancel:onClose,onApply(next) {
          const error = correction.apply(team,normalize(next));
          if (!error) onClose();
          return error;
        }}}/>
    </div>
  </PositionDialog>;
}

function OrderBoard({state,team,onChange,setup,correction}: {
  team:TeamKey; state:AppState; onChange:ViewProps["onChange"];
} & ({setup:ViewProps; correction?:never} | {setup?:never; correction:CorrectionDraft})) {
  const practiceStep = setup?.practiceStep;
  const protectedIds = correction?.protectedIds;
  const own = team === "own";
  const club = own ? "自チーム" : "相手チーム";
  const rows = ensureVacantReserve(correction?.rows ?? (own ? state.ownOrder : state.opponentOrder),team,protectedIds);
  const [list,setList] = useState<"bench"|"starters">(()=>
    !correction && rows.slice(9).some(p=>nameOf(p)) ? "bench" : "starters");
  const starters = list==="starters";
  const [history,setHistory] = useState<Player[][]>([]);
  const [position,setPosition] = useState("");
  const [person,setPerson] = useState<number | null>(null);
  const [order,setOrder] = useState<number | null>(null);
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
  let spare = -1, duplicate = false;
  rows.forEach((p,i) => {
    if (i >= 9) {
      if (protectedIds?.has(p.rowId)) entered.push({player:p,index:i});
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
  const vacant = rows.slice(0,9).findIndex(p => !occupied(p));
  const incomplete = rows.slice(0,9).findIndex(p => nameOf(p) && !p.positionNumber);
  const current = position && slots[position] ? slots[position]-1 : -1;
  const selected = person !== null && person < 9 ? person : current;
  const target = selected >= 0 ? selected : vacant;
  const dup = getDuplicateValues(rows,"jerseyNumber");
  const invalid = duplicate || dup.size > 0;
  function clear() {
    setPosition(""); setPerson(null); setOrder(null);
    setError(""); setNotice(""); editing.current = "";
  }
  function stage(next: Player[], field = "") {
    if (next !== rows) {
      if (!field || editing.current !== field) setHistory(prev => [...prev,rows]);
      // Keep the editable empty row at the bottom even after a player moves up.
      // Preserve row order when composing a name or correcting a match with anonymous substitutes.
      const ready = field || correction ? next : [...next.slice(0,9),...next.slice(9).filter(p=>nameOf(p)),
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
    onChange(team,history[all ? 0 : history.length-1]);
    setHistory(all ? [] : history.slice(0,-1));
    clear();
  }
  function confirm() {
    if (correction) {
      const warning = correction.onApply(rows);
      if (warning) setError(warning);
      return;
    }
    clear(); setHistory([]);
    setNotice("オーダーを確定しました");
    if (practiceStep === "confirmOrder") setup.onStep("reviewOrder");
  }
  function swap(a:number,b:number) {
    if (a === b) return clear();
    if (practiceStep && !(a===1 && b===0)) return;
    stage(swapBattingSlots(rows,a,b));
    if (practiceStep === "swap") setup?.onStep("confirmOrder");
  }
  function selectOrder(i:number) {
    if (order !== null) return swap(order,i);
    clear();
    if (occupied(rows[i])) setOrder(i);
  }
  function place(i:number,slot:number,pos:string) {
    if (slot < 0) {setError("入れ替える選手の帽子を選んでください");return;}
    const next = assignPosition(exchangePlayers(rows,i,slot),slot,pos);
    stage(practiceStep === "centerField" ? completePracticeLineup(next) : next);
    if (practiceStep === "firstBase") setup?.onStep("chooseCenter");
    if (practiceStep === "centerField") setup?.onStep("swap");
  }
  function chooseHat(pos:string) {
    setNotice(""); setError("");
    if (order !== null && slots[pos]) return swap(order,slots[pos]-1);
    setOrder(null);
    if (person !== null) {
      if (person < 9) return stage(assignPosition(rows,person,pos));
      return place(person,slots[pos] ? slots[pos]-1 : vacant,pos);
    }
    if (position === pos) return clear();
    if (current >= 0) return stage(assignPosition(rows,current,pos));
    if (position && slots[pos]) return stage(assignPosition(rows,slots[pos]-1,position));
    if (!slots[pos] && incomplete >= 0) return stage(assignPosition(rows,incomplete,pos));
    if (!slots[pos] && !bench.length && vacant >= 0) {
      setList("starters");
      return stage(assignPosition(rows,vacant,pos));
    }
    if (!slots[pos] && bench.length) setList("bench");
    setPosition(pos);
  }
  function chooseSlot(i:number) {
    if (order !== null) return swap(order,i);
    if (person !== null && person >= 9) return place(person,i,rows[i].positionNumber);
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
    clear();
    if (person !== i) setPerson(i);
    if (practiceStep === "chooseFirst") setup?.onStep("firstBase");
    if (practiceStep === "chooseCenter") setup?.onStep("centerField");
  }
  function editNumber(i:number, value:string) {
    const p = rows[i];
    if (value === p.jerseyNumber) return;
    if (i >= 9 && value && !nameOf(p) && !canAdd) {
      setError("名簿が満員です");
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
    stage(next);
    if (i<9 && !next[i].positionNumber && nameOf(next[i])) setPerson(i);
  }
  function editName(i:number,name:string) {
    const next = rows.map((p,j)=>j===i ? {...p,name} : p);
    stage(next,"name-"+i);
    if (i < 9 && !rows[i].positionNumber) setPerson(name.trim() || rows[i].jerseyNumber ? i : null);
  }
  function toggleSide(i:number) {
    stage(rows.map((p,j)=>j===i ? {...p,batterBox:p.batterBox==="left" ? "right":"left"} : p));
  }
  const trouble = duplicate ? "重複した守備位置を直してください" :
    dup.size ? "背番号 " + [...dup].join("・") + " が重複しています" : error;
  const pickBench = <>控えの<BenchMark label="上向きマーク"/>をタップ</>;
  const hint = trouble || notice || (
    order !== null ? (order+1)+"番と入れ替える打順をタップ" :
    person !== null ? person < 9 ? (person+1)+"番の帽子をタップ" : (nameOf(rows[person])||"控え選手")+"の守備位置をタップ" :
    current >= 0 ? (current+1)+"番 "+positionName(position)+"　帽子か控えと交換" :
    position && target >= 0 ? <>{target+1}番 {positionName(position)}　{pickBench}</> :
    incomplete >= 0 ? (incomplete+1)+"番の守備位置をタップ" :
    vacant < 0 ? "打順は左の行か帽子の黄色い数字をドラッグ" :
    !bench.length ? (vacant+1)+"番の帽子をタップ　選手情報は後からでもOK" :
    <>{vacant+1}番の帽子を選んで、{pickBench}</>);
  const visibleBench = [...bench];
  const blank = editingReserve!==undefined && !nameOf(rows[editingReserve]) ? editingReserve : spare;
  if (canAdd && blank >= 0) {
    visibleBench.push({player:rows[blank],index:blank});
    if (editingReserve===blank) visibleBench.sort((a,b)=>a.index-b.index);
  }

  function addPlayer() {
    // Mount the bench input inside the tap so the phone can open its keyboard.
    flushSync(()=>{
      setList("bench");
      if (practiceStep === "addPlayer") setup?.onStep("roster");
    });
    benchEnd.current?.focus();
  }
  function fields(p:Player,i:number) {
    const starter = i<9;
    const label = starter ? (i+1)+"番" : protectedIds?.has(p.rowId) ? "途中出場 "+(nameOf(p)||"未登録 "+(i-8))
      : nameOf(p) ? "控え "+nameOf(p) : "新しい控え";
    const pending = typing?.index === i;
    return <>
      <input className={"order-jersey"+(dup.has(p.jerseyNumber)?" is-invalid":"")} inputMode="numeric" data-long={p.jerseyNumber.length>=3||undefined}
        autoComplete="off" enterKeyHint="done" aria-label={label+"の背番号"} placeholder="#"
        disabled={!starter && !canAdd && !nameOf(p)}
        ref={!starter && i===spare ? benchEnd : undefined}
        value={pending ? typing.value : p.jerseyNumber}
        onFocus={()=>{clear();setTyping({index:i,value:p.jerseyNumber});}}
        onChange={e=>{
          const value=e.target.value.normalize("NFKC").replace(/\D/g,"");
          setTyping({index:i,value});
          if (practiceStep==="roster") {
            // Validate the highlighted row immediately, including edits before blur.
            stage(rows.map((row,j)=>i===j ? {...row,jerseyNumber:value} : row),"number-"+i);
          }
        }}
        onKeyDown={e=>{if(e.key==="Enter" && !e.nativeEvent.isComposing)e.currentTarget.blur();}}
        onBlur={e=>{setTyping(undefined);editNumber(i,e.currentTarget.value);}}/>
      <input className="order-name" data-long={p.name.length>=4||undefined} autoComplete="off" aria-label={label+"の名前"} value={p.name}
        disabled={!canAdd && !nameOf(p)} placeholder="名前"
        onFocus={()=>{setNotice("");setOrder(null);if(!starter && !protectedIds?.has(p.rowId))setEditingReserve(i);}}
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
    {setup && <header>
      <button type="button" className="team-color-button" aria-label={club+"の帽子の色を変更"}
        aria-haspopup="dialog" onClick={()=>setup.onColor(team)}/>
      <input type="text" className="team-name-input" aria-label={club+"名"} placeholder={club+"名"}
        value={own ? state.ownTeam.name:state.opponentTeam.name}
        onChange={e=>{setNotice("");setup.onName(team,e.target.value);}}/>
      <select className="batting-side-select" aria-label="先攻後攻"
        value={(state.ownTeam.battingSide==="top") === own ? "top" : "bottom"}
        onChange={e=>setup.onSide((e.target.value==="top") === own ? "top" : "bottom")}>
        <option value="top">先攻</option><option value="bottom">後攻</option>
      </select>
    </header>}
    <div className="setup-board">
      <BattingStrip rows={rows} order={order} selected={selected} target={target}
        onPick={selectOrder} onSwap={swap}/>
      <div className="setup-field">
        <DefenseField compact fielders={fielders} points={compactPoints} showVacant showOrders positionName={positionName}
          cap={own ? 'var(--own-cap, url("assets/cap-red.svg"))' : 'var(--opponent-cap, url("assets/cap-blue.svg"))'}
          battingOrders={slots} selected={position} onChoose={chooseHat}
          selectedOrder={order===null ? "" : rows[order].positionNumber}
          onSwapOrder={(a,b)=>swap(slots[a]-1,slots[b]-1)} onSelectOrder={pos=>selectOrder(slots[pos]-1)}/>
        <div className="setup-controls">
          <PositionActions canCancel={!!correction || !!history.length || !!position || person!==null || order!==null} canUndo={history.length>0}
            canConfirm={(!!history.length || !!typing && typing.value !== rows[typing.index]?.jerseyNumber) && !invalid && !error}
            onCancel={correction?.onCancel ?? (()=>history.length ? restore(true) : clear())} onUndo={()=>restore(false)} onConfirm={confirm}/>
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
      {person!==null && person>=9 && vacant>=0 && <button type="button"
        onClick={()=>place(person,vacant,"")}>打順だけ登録</button>}
    </div>
    <div className="setup-bench-head">
      <div className="roster-switch" role="group" aria-label="選手情報の編集">
        <button type="button" aria-pressed={!starters} onClick={()=>setList("bench")}>控え <small>{bench.length}</small></button>
        <button type="button" aria-pressed={starters} onClick={()=>setList("starters")}>スタメン <small>{starterCount(rows)}</small></button>
      </div>
      {setup && own && !practiceStep && <button type="button" className="save-starting-order" disabled={invalid}
        onClick={()=>{
          const saved=saveStartingOrder(state);
          clear();
          if (saved) {setHistory([]);setNotice("次の試合用に名簿を保存しました");}
          else setError("名簿を保存できませんでした");
        }}>名簿を保存</button>}
      {canAdd && spare>=0 && <button type="button" aria-label="控え選手を追加" onClick={addPlayer}>＋ 追加</button>}
    </div>
    <section className="setup-bench" aria-label={starters ? "スタメンの編集" : "控え選手"}>
      {starters ? rows.slice(0,9).map((p,i)=>
        <div key={"starter-"+i} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          data-selected={selected===i || order===i || undefined}>
          <button type="button" className="setup-slot" aria-pressed={selected===i}
            aria-label={(i+1)+"番の守備を選択"} onClick={()=>chooseSlot(i)}><b>{i+1}</b></button>
          {fields(p,i)}
        </div>) : visibleBench.map(({player:p,index:i})=>
        <div key={p.rowId} className="setup-reserve" data-order-row={p.rowId} data-order-team={team}
          data-selected={person===i||undefined} data-empty={!nameOf(p)||undefined}>
          <button type="button" className="setup-assign" data-roster-id={p.rowId} aria-pressed={i===person}
            aria-label={(nameOf(p)||"未登録")+"を配置"} disabled={!nameOf(p)}
            onClick={()=>chooseBench(i)}>
            {nameOf(p) && <BenchMark selected={person===i}/>}
          </button>
          {fields(p,i)}
        </div>)}
      {!starters && entered.length>0 && <>
        <div className="entered-label">途中出場済み（選手情報のみ編集可）</div>
        {entered.map(({player:p,index:i})=><div key={p.rowId} className="setup-reserve"
          data-order-row={p.rowId} data-order-team={team}>
          <span className="entered-mark" aria-label="途中出場済み">済</span>{fields(p,i)}
        </div>)}
      </>}
      {!starters && !visibleBench.length && !entered.length && <span className="roster-empty">控え選手はいません</span>}
    </section>
    {setup && <div className="setup-foot">
      <span>{own ? (practiceStep ? "練習用の名簿は保存されません" : "次の試合には自チームの名簿を引き継ぎます") : "未登録のままでも試合を始められます"}</span>
      {own && !practiceStep && <button type="button" onClick={()=>{clear();setHistory([]);setup.onClear();}}>選手をクリア</button>}
    </div>}
  </section>;
}
