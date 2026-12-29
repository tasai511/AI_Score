import { initialState } from "./data";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { PitchType } from "./types";
import {
  addDelivery, advanceRunner, applyFieldOut, applyHomeRun, applyInitialFieldError,
  applyPitch, applyThrowError, buildScoreLogEntry, classifyCurrentPlay,
  confirmPlateAppearance, moveRunnerToDestination, refreshScoreLogWithRunners,
  selectBenchBatter
} from "./scoreRules";

export const sampleId = "sample";
export const sampleEvent = "ドリームカップ　決勝戦";
// Starting nine, 2026-06-04 (no DH). Plays below are fictional.
// https://npb.jp/scores/2026/0604/t-l-02/box.html
// https://npb.jp/bis/teams/rst_l.html
const lions = [
  ["カナリオ", "25", "9", "right"],
  ["滝澤 夏央", "62", "4", "left"],
  ["桑原 将志", "7", "7", "right"],
  ["ネビン", "26", "3", "right"],
  ["小島 大河", "10", "2", "left"],
  ["渡部 聖弥", "8", "5", "right"],
  ["西川 愛也", "51", "8", "left"],
  ["源田 壮亮", "6", "6", "left"],
  ["平良 海馬", "61", "1", "left"]
] as const;
export const practiceId = "practice";

export function practiceState() {
  const s = structuredClone(initialState);
  s.game.inningPlateIndex = 0;
  s.opponentTeam.name = "青空スターズ";
  const names = ["青木 翼","森 颯太","大野 陸","林 悠","岡 空","木村 樹","南 蓮","和田 海","星 匠"];
  names.forEach((name,i) => Object.assign(s.opponentOrder[i], {
    name, battingOrder: String(i+1), jerseyNumber: String(i+1), positionNumber: "861253749"[i],
    batterBox: i%3 === 0 ? "left" : "right"
  }));
  s.game.currentOpponentPitcherJerseyNumber = "3";
  s.game.currentOpponentBatterJerseyNumber = "1";
  s.game.currentPitcherJerseyNumber = "10";
  return s;
}

// Reuse live scoring and save the real pre-at-bat situations for corrections.
export function createSample(): GameRecord {
  let s = structuredClone(initialState);
  s.game.inningPlateIndex = 0;
  s.opponentTeam.name = "西武ライオンズ";
  lions.forEach(([name, jerseyNumber, positionNumber, batterBox], i) => {
    s.opponentOrder[i] = { ...s.opponentOrder[i], name, jerseyNumber, positionNumber, batterBox, battingOrder: String(i + 1) };
  });
  s.game.currentOpponentBatterJerseyNumber = s.opponentOrder[0].jerseyNumber;
  s.game.currentOpponentPitcherJerseyNumber = s.opponentOrder[8].jerseyNumber;
  const snapshots: StateSnapshot[] = [];
  function snapshot() {
    const { scoreLog, ...rest } = s;
    return structuredClone(rest);
  }
  function pitches(...types: PitchType[]) {
    for (const type of types) {
      s = applyPitch(s, type);
      if (!s.plate.result) s = confirmPlateAppearance(s);
    }
  }
  function contact() {
    s.plate = addDelivery(s);
  }
  function hit(location: string, bases = 1) {
    s = advanceRunner(s,"batter","hit",location);
    if (bases >= 2) s = moveRunnerToDestination(s,"batter","second","hit");
    if (bases === 3) s = moveRunnerToDestination(s,"second","third","hit");
  }
  function play(code: string) {
    switch (code) {
      case "PO":
        s = confirmPlateAppearance(applyFieldOut(s,"first","1-3 T.O","first",false,true));
        return;
      case "RI":
        s = confirmPlateAppearance(advanceRunner(s,"first","runner-interference"));
        return;
      case "S": case "DS": case "PB": case "BK": case "CS":
        if (code !== "BK") s = applyPitch(s, "ball");
        if (code === "DS") s = advanceRunner(s,"second","steal");
        if (code === "CS") s = applyFieldOut(s,"first","CS 2-6","second");
        else s = advanceRunner(s,code === "PB" ? "second" : "first",
          code === "PB" ? "passed-ball" : code === "BK" ? "balk" : "steal");
        s = confirmPlateAppearance(classifyCurrentPlay(s));
        return;
      case "K": case "SK":
        pitches("swinging","ball","foul","foul",code === "SK" ? "swinging" : "looking");
        break;
      case "B": pitches("ball","ball","looking","ball","ball"); break;
      case "HP": pitches("looking","dead"); break;
      case "CI": s = advanceRunner(s,"batter","catcher-interference"); break;
      case "K+": pitches("looking","foul"); s = advanceRunner(s,"batter","dropped-third-strike"); break;
      default:
        if (s.scoreLog.length%2) pitches("looking");
        if (s.scoreLog.length%3) pitches("ball");
        contact();
        if (code === "HR") s = applyHomeRun(s,"9+");
        else if (code === "2B") hit("7+",2);
        else if (code === "3B") hit("8+",3);
        else if (code === "E") s = applyInitialFieldError(s,"5");
        else if (code === "TE") s = applyThrowError(advanceRunner(s,"batter","hit","6"),"6-3E","first");
        else if (code === "DP") {
          s = applyFieldOut(s,"first","6-4","second");
          s = applyFieldOut(s,"batter","4-3","first");
        } else if (code === "FC") {
          s = applyFieldOut(advanceRunner(s,"batter","hit","6"),"second","6-4","second");
        } else if (code === "13") {
          s = moveRunnerToDestination(s,"first","third","hit");
          hit("9");
        } else if (/^[789]$/.test(code)) hit(code);
        else if (/^F[1-9]$/.test(code)) s = applyFieldOut(s,"batter",code[1],undefined,true);
        else if (/^[1-9]-3$/.test(code)) s = applyFieldOut(s,"batter",code,"first");
        else throw Error("Unknown sample play " + code);
    }
    s = refreshScoreLogWithRunners(classifyCurrentPlay(s));
    const entry = buildScoreLogEntry(s);
    s = confirmPlateAppearance({...s, scoreLog:[...s.scoreLog,entry]});
  }
  // Each item is one plate appearance. A slash joins a runner play to
  // the rest of that same appearance. The asterisk introduces a pinch hitter.
  const halves = [
    ["3B 7 S/8 9 F9 K 5-3", "B DP SK"],
    ["E 2B 7 8 F8 SK 4-3", "8 S/9 3B 5-3 K F9"],
    ["B DP F9", "TE BK/8 F6 6-3 SK"],
    ["K+ CS/7 FC SK", "7 8 DS/9 2B B 8 HR F8 K 4-3"],
    ["9 13 F8 6-3 K", "HP DP F7"],
    ["8 *S/PB/7 13 2B HP B HR F7 K 6-3", "CI PO/SK E RI/F4"],
    ["6-3 B 8 HR F7 SK", "2B F9 4-3 K"]
  ];
  for (const [i,pair] of halves.entries()) {
    s.game.currentPitcherJerseyNumber = i === 2 || i === 3 ? "5" : "10";
    // Exchange field positions when the starter moves out and returns.
    const relief = i === 2 || i === 3;
    s.ownOrder[1].positionNumber = relief ? "1" : "8";
    s.ownOrder[2].positionNumber = relief ? "8" : "1";
    for (const half of pair) {
      for (const atBat of half.split(" ")) {
        if (atBat.startsWith("*")) {
          const pos = s.ownOrder[s.game.battingOrder-1].positionNumber;
          s = selectBenchBatter(s,s.ownOrder[9].rowId);
          s.ownOrder[s.game.battingOrder-1].positionNumber = pos;
          s.ownOrder[9].positionNumber = "";
        }
        snapshots.push(snapshot());
        for (const code of atBat.replace("*","").split("/")) play(code);
      }
    }
  }
  return {
    state:s, preAtBatSnapshots:snapshots, currentAtBatStartSnapshot:snapshot(),
    notes:{
      date:"2026-06-04", event:sampleEvent, place:"青空グラウンド",
      "own-1":"1回、センターが日差しで打球を見失い、三塁打に。", "own-runs":"6回表に打者一巡。",
      memo:"1回裏は併殺、4回裏はダブルスチールと打者一巡。6回表は代打が登場し、打者一巡します。"
    }
  };
}
