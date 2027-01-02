import { changeNotices, playerLabel } from "./changeNotices";
import type { AppState, BaseKey, PlateStep, RunnerDestination, RunnerState, ScoreCellMark, ScoreLogEntry } from "./types";
import type { GameRecord, StateSnapshot } from "./persistence";
import { restoreCorrectionPinchHitter } from "./correction";
import { afterDefense } from "./defenseRevision";
import { explainAtBat, getCurrentBatterRunner, getLatestScoreLogEntries, getRunnerScoreLogIndex,
  getPitcherChanges, getScoreLogKey, isErrorResult, multipleOutLabel, outSymbols } from "./scoreRules";

export type ReplayCell = { entry: ScoreLogEntry; marks: ScoreCellMark[] };
export type ReplayStep = {
  pitch: number;
  label: string;
  description?: string;
  announcements?: string[];
  state: AppState;
  marks: ScoreCellMark[];
  runners: Partial<Record<BaseKey, ReplayCell>>;
};
export type ReplayPlate = { index: number; entry: ScoreLogEntry; steps: ReplayStep[] };

const bases = ["first","second","third"] as const;
const baseName = { first:"一塁", second:"二塁", third:"三塁", home:"本塁" };
const symbolNames: Record<string,string> = { "●":"ボール", "✕":"見逃し", "◎":"空振り", "△":"ファウル" };
const runningPlays: Record<string,string> = { S:"盗塁", DS:"重盗", TS:"三重盗", WP:"暴投", P:"捕逸", BK:"ボーク" };
const rank = (area?: string) => ["", ...bases, "home"].indexOf(area ?? "");
type Place = RunnerDestination | "out" | "";
type Occupant = { start: BaseKey; runner: RunnerState; entry: ScoreLogEntry; key: string; place: Place; logIndex:number };

// An old log may have several versions of a cell. Use the same order and
// original snapshot indices as the score sheet and its correction dialog.
export function replayOrder(record: GameRecord): number[] {
  return getLatestScoreLogEntries(record.state.scoreLog)
    .filter(c => !c.entry.tieBreakBase && record.preAtBatSnapshots[c.index]).map(c => c.index);
}

function confirmations(entry: ScoreLogEntry, pitches: ScoreCellMark[]) {
  // Contact and hit-by-pitch add deliveries without a pitch symbol. A pickoff
  // and an intentional walk may instead produce a play without a delivery.
  const contact = entry.hitType || entry.marks.some(m => m.kind === "hitLocation" ||
    ((m.kind === "result" || m.kind === "fielderOut") && (m.area === "result" || m.area === "first") &&
      !/^(B|IB|K|SK|振逃|K 2-3)$/.test(m.text) && !m.pickoff));
  const foul = pitches[pitches.length-1]?.text === "△" && entry.marks.some(m => m.flyOut && m.text.startsWith("F"));
  const total = Math.max(pitches.length, entry.pitchOwners?.length ?? (pitches.length + Number(!!contact && !foul)));
  const result = { pitch:total };
  if (entry.steps) {
    const events: PlateStep[] = [];
    for (const step of [...entry.steps,result]) {
      // Some earlier records confirmed several pitch symbols at once.
      const previous = events[events.length-1]?.pitch ?? 0;
      for (let pitch=previous+1; pitch<step.pitch && pitch<=pitches.length; pitch++)
        events.push({ pitch,timing:pitches[pitch-1].timing });
      events.push(step);
    }
    return events;
  }

  // Before per-confirmation history, only numbered timing links specified
  // between-pitch actions. Never fabricate a pitch for such a link.
  const events: PlateStep[] = [];
  const between = entry.marks.filter(m => m.kind === "timing");
  for (let pitch=0; pitch<=total; pitch++) {
    if (pitch) events.push({ pitch, timing:pitches[pitch-1]?.timing });
    for (const m of between) if (m.pitchIndex === pitch)
      events.push({ pitch, timing:m.timing, between:true });
  }
  if (!events.length || entry.marks.some(m => m.kind === "result" && m.text === "IB")) events.push(result);
  return events;
}

// A cell is rewritten every time its runner moves. Keep the original mark
// objects for the score overlay, masking everything beyond the reached base.
function visible(entry: ScoreLogEntry, place: Place, ended: boolean) {
  return entry.marks.filter(m => {
    if (m.kind === "note" && m.text === "l") return ended;
    if (m.kind === "out" || m.kind === "fielderOut") return place === "out";
    if (m.kind === "score") return place === "home";
    if ((m.kind === "advance" || m.kind === "note") && rank(m.area) > 0)
      return place === "out" || rank(m.area) <= rank(place);
    return true;
  });
}

function finishPlace(entry: ScoreLogEntry, after: StateSnapshot, inningEnded: boolean, current: string, from: Place): Place {
  const key = getScoreLogKey(entry);
  if (!inningEnded) {
    const base = bases.find(base => {
      const r = after.game.runners[base];
      return r && (r.scoreLogKey ? r.scoreLogKey === key : r.teamKey === entry.teamKey && r.battingOrder === entry.battingOrder);
    });
    if (base) return base;
  }
  if (entry.marks.some(m => m.kind === "out")) return "out";
  if (entry.marks.some(m => m.kind === "score")) return "home";
  // A third out clears the next snapshot. Keep stranded players at their
  // actual last bases and do not put the next half's players on this field.
  let place = from;
  for (const m of entry.marks) {
    if (m.kind !== "advance" || !m.area || rank(m.area) <= rank(place) ||
        (m.arrow && !inningEnded && !String(m.playGroup).startsWith("play:" + current + ":"))) continue;
    if (m.area === "first" || m.area === "second" || m.area === "third") place = m.area;
  }
  return place;
}

function moveRunner(occupant: Occupant, event: PlateStep, group: string, timing?: number): Place {
  const { entry, key, place } = occupant;
  if (place === "out" || place === "home") return place;
  if (event.outs?.includes(key)) return "out";
  const path = event.moves?.find(m => m.key === key)?.path;
  if (path?.length) return path[path.length-1].destination;
  // A legacy runner may still have an explicit play or pitch link even
  // though the matching plate does not have a steps array.
  let to: Place = place;
  for (const m of entry.marks) {
    if (m.kind === "fielderOut" && timing && timing === m.timing) return "out";
    if (m.kind !== "advance" || !m.arrow || !m.area || rank(m.area) <= rank(to)) continue;
    // The numeric suffix is a confirmation index, not a pitch number.
    // Untimed forced advances on ball four belong to the final pitch.
    if (!entry.marks.some(n => n.kind === "note" && n.area === m.area &&
        (timing ? n.timing === timing : m.playGroup === group && runningPlays[n.text]))) continue;
    if (m.area === "first" || m.area === "second" || m.area === "third" || m.area === "home") to = m.area;
  }
  return to;
}

// A linked pair can store 6-4 and 6-4-3, or 6-4 and 4-3.
// Only join recorded touches; never guess a missing relay.
function doublePlayLabel(cells:ReplayCell[], group:ScoreCellMark["playGroup"]) {
  const outs = cells.flatMap(({marks})=>{
    const out = marks.find(m=>m.kind==="out" && m.playGroup===group);
    const code = marks.find(m=>m.kind==="fielderOut")?.text;
    return out && code ? [{order:outSymbols.indexOf(out.text),chain:code.match(/[1-9]/g) ?? []}] : [];
  }).sort((a,b)=>a.order-b.order);
  if (outs.length!==2) return "ダブルプレー";
  const [a,b] = outs.map(o=>o.chain);
  for (let n=Math.min(a.length,b.length); n>0; n--) {
    if (a.slice(-n).every((v,i)=>v===b[i]))
      return [...a,...b.slice(n)].join("-")+"のダブルプレー";
  }
  return "ダブルプレー";
}

function resultLabel(entry: ScoreLogEntry, marks: ScoreCellMark[]) {
  const out = marks.find(m => m.kind === "out");
  const multiple = multipleOutLabel(out?.playGroup);
  if (multiple) return multiple === "DP" ? "ダブルプレー" : "トリプルプレー";
  if (entry.hitType) return { single:"ヒット", "two-base":"二塁打", "three-base":"三塁打", "home-run":"ホームラン" }[entry.hitType];
  const result = marks.find(m => m.kind === "result" || m.kind === "fielderOut");
  if (!result) return "";
  const names: Record<string,string> = { B:"四球", IB:"申告敬遠", HP:"死球", SK:"空振り三振",
    K:entry.calledStrikeout ? "見逃し三振" : "三振", "振逃":"振り逃げ", "K 2-3":"振り逃げアウト" };
  if (names[result.text]) return names[result.text];
  if (result.sacrificeFly) return "犠牲フライ";
  if (result.sacrificeBunt) return "犠牲バント";
  if (result.flyOut) return "フライアウト";
  if (result.grounder && out) return "ゴロアウト";
  if (isErrorResult(result.text)) return "エラー";
  return out ? "アウト" : "出塁";
}

function runnerAction(occupant: Occupant, from: Place) {
  const {entry, place} = occupant;
  const runner = baseName[from as BaseKey] + "走者";
  if (place === "out") {
    const out = entry.marks.find(m => m.kind === "fielderOut");
    const label = out?.text.startsWith("CS") ? "盗塁死" : out?.pickoff ? "牽制死" : "走者アウト";
    const base = out && out.area && rank(out.area) > 0 ? baseName[out.area as RunnerDestination] : "";
    return {label, text:runner + "が" + (base ? base + "で" : "") + (label === "走者アウト" ? "アウト" : label) + "。"};
  }
  const note = entry.marks.find(m => m.kind === "note" && m.area === place && runningPlays[m.text]);
  const reason = note && runningPlays[note.text];
  const action = place === "home" ? "生還" : baseName[place as BaseKey] + "へ進塁";
  return {label:reason || (place === "home" ? "得点" : "進塁"), text:runner + "が" + (reason ? reason + "で" : "") + action + "。"};
}

export function replayPlate(record: GameRecord, index: number): ReplayPlate | undefined {
  const cells = getLatestScoreLogEntries(record.state.scoreLog);
  const at = cells.findIndex(c => c.index === index);
  const start = record.preAtBatSnapshots[index];
  if (at < 0 || !start || cells[at].entry.tieBreakBase) return;
  const { entry } = cells[at];
  const after = record.preAtBatSnapshots[cells[at+1]?.index] ?? record.currentAtBatStartSnapshot;
  const ended = entry.showInningEndSlash || after.game.half !== start.game.half || after.game.inning !== start.game.inning;
  const current = getScoreLogKey(entry);
  const own = entry.teamKey === "own";
  const symbols = entry.marks.filter(m => m.kind === "pitch");
  const events = confirmations(entry,symbols);
  let state: AppState = { ...start, scoreLog:cells.slice(0,at).map(c => c.entry) };
  const occupants: Occupant[] = [];
  for (const base of bases) {
    const runner = start.game.runners[base];
    if (!runner) continue;
    const logIndex = getRunnerScoreLogIndex(state,runner);
    const cell = state.scoreLog[logIndex];
    if (cell) occupants.push({ start:base, runner, entry:cell, key:getScoreLogKey(cell), place:base, logIndex });
  }
  const steps: ReplayStep[] = [];
  const timings = new Set<number>();
  let pitch = 0, balls = 0, strikes = 0;
  for (let i=-1; i<events.length; i++) {
    const event = events[i];
    const last = i === events.length-1;
    const symbol = event?.pitch > pitch ? symbols[event.pitch-1] : undefined;
    const actions: ReturnType<typeof runnerAction>[] = [];
    if (event) {
      state = afterDefense(state,record.state,index,pitch);
      state = restoreCorrectionPinchHitter(state,record.state,record.preAtBatSnapshots);
      pitch = event.pitch;
      const timing = event.timing ?? symbol?.timing;
      if (timing) timings.add(timing);
      if (symbol?.text === "●") balls++;
      else if (symbol && (strikes < 2 || symbol.text !== "△")) strikes++;
      for (const runner of occupants) {
        const from = runner.place;
        if (from === "out" || from === "home") continue;
        runner.place = last ? finishPlace(runner.entry,after,ended,current,from)
          : moveRunner(runner,event,"play:" + current + ":" + i,timing);
        if (runner.place !== from) actions.push(runnerAction(runner,from));
      }
    }
    const batter = last ? finishPlace(entry,after,ended,current,"") : "";
    let shown = 0;
    const marks = last ? visible(entry,batter,ended) : entry.marks.filter(m =>
      m.kind === "pitch" ? ++shown <= pitch : m.kind === "timing" && !!m.timing && timings.has(m.timing));
    const runners: ReplayStep["runners"] = {};
    const scoreLog = state.scoreLog.slice();
    const onBase: AppState["game"]["runners"] = { first:null, second:null, third:null };
    for (const r of occupants) {
      const marks = visible(r.entry,r.place,last && ended);
      runners[r.start] = { entry:r.entry, marks };
      scoreLog[r.logIndex] = { ...r.entry, marks };
      if (r.place && r.place !== "home" && r.place !== "out") onBase[r.place] = r.runner;
    }
    const count = (place:Place) => Number(batter === place) + occupants.filter(r => r.place === place).length;
    const game = { ...state.game, balls, strikes, runners:onBase, gameStarted:true, gameEnded:false,
      outs:last && ended ? 3 : Math.min(3,start.game.outs + count("out")),
      ownScore:start.game.ownScore + (own ? count("home") : 0),
      opponentScore:start.game.opponentScore + (own ? 0 : count("home")),
      hitType:last ? entry.hitType : start.game.hitType };
    const pitcher = own ? "currentOpponentPitcherJerseyNumber" : "currentPitcherJerseyNumber";
    if (pitch && entry.pitchOwners) game[pitcher] = entry.pitchOwners[pitch-1] ?? game[pitcher];
    const plate = { ...state.plate, pitches:symbols.slice(0,pitch).map(m => m.text),
      pitchOwners:entry.pitchOwners?.slice(0,pitch), confirmedPlayCount:Math.max(0,i+1),
      steps:entry.steps?.slice(0,i+1), outNumber:outSymbols.indexOf(marks.find(m=>m.kind==="out")?.text ?? ""),
      result:marks.find(m => m.kind === "result" || m.kind === "fielderOut")?.text ?? "" };
    state = { ...state, game, plate, scoreLog };
    if (batter && batter !== "out" && batter !== "home")
      onBase[batter] = getCurrentBatterRunner(state,entry.hitType ? "hit" : undefined,marks.find(m=>m.kind==="hitLocation")?.text);
    game.runnerFirst = !!onBase.first;
    const group = marks.find(m=>m.kind==="out")?.playGroup;
    const double = last && multipleOutLabel(group)==="DP";
    const label = double ? doublePlayLabel([{entry,marks},...Object.values(runners)],group)
      : last && resultLabel(entry,marks);
    const details = actions.filter(a=>!double || a.label!=="走者アウト").map(a => a.text);
    if (last && !double) {
      const records = [...Object.values(runners).map(c => ({ ...c.entry, marks:c.marks })), { ...entry, marks }];
      const { play } = explainAtBat({ ...entry,marks },0,records);
      // The sacrifice fly explanation already describes the runner scoring.
      if (marks.some(m => m.sacrificeFly) && details.length === 1 && count("home") === 1) details.length = 0;
      if (play) details.unshift(play);
    }
    steps.push({pitch, label:label || actions[0]?.label || (symbol && symbolNames[symbol.text]) ||
      (event ? "プレー" : "打席開始"), description:details.join("") || undefined, state, marks, runners});
  }
  const pitchers = getPitcherChanges(record.state,entry.teamKey).get(current);
  for (const {afterPitch,text} of changeNotices(record.state,index,pitchers)) {
    const step = afterPitch ? steps.find(s=>s.pitch>afterPitch) ?? steps[steps.length-1] : steps[0];
    (step.announcements ??= []).push(text);
  }
  if (!steps[0].announcements?.some(t=>t.startsWith("代打") || t.startsWith("打者変更")))
    (steps[0].announcements ??= []).push("バッター　"+entry.battingOrder+"番 "+playerLabel(entry.pinchHitFor ?? entry));
  return { index,entry,steps };
}
