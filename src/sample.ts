import { initialState } from "./data";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { PitchType } from "./types";
import {
  addDelivery, advanceRunner, applyFieldOut, applyHomeRun, applyInitialFieldError,
  applyPitch, applyThrowError, buildScoreLogEntry, classifyCurrentPlay,
  confirmPlateAppearance, moveRunnerToDestination, refreshScoreLogWithRunners,
  selectBenchBatter, selectBenchRunner
} from "./scoreRules";

export const sampleId = "sample";
export const sampleEvent = "少年野球大会　決勝戦";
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
export const practiceMemo = "2球目はミットに当たって後ろへ。暴投か捕逸か迷った。";

// Keep examples independent of real player names, including bench players,
// substitutions, saved snapshots and the practice score sheet.
function exampleState(teamName: string) {
  const s = structuredClone(initialState);
  const { color, colorHex, battingSide } = s.ownTeam;
  s.ownTeam = { name: teamName, color, colorHex, battingSide };
  const names = ["山田", "鈴木", "田中", "佐藤", "高橋", "渡辺", "中村", "小林", "加藤", "吉田", "山本", "松本", "山口", "斎藤"];
  s.ownOrder.forEach((row, index) => { row.name = names[index] ?? `選手${index + 1}`; });
  return s;
}

export function practiceState() {
  const s = exampleState("自チーム");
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
  let s = exampleState("若葉クラブ");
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
  function pitch(type: PitchType) {
    s = applyPitch(s, type);
    if (!s.plate.result) s = confirmPlateAppearance(s);
  }
  function contact() {
    s.plate = addDelivery(s);
  }
  function hit(location: string, bases = 1) {
    s = advanceRunner(s,"batter","hit",location);
    if (bases >= 2) s = moveRunnerToDestination(s,"batter","second","hit");
    if (bases === 3) s = moveRunnerToDestination(s,"second","third","hit");
  }
  function play(code: string, memo?: string) {
    switch (code) {
      case "PO":
        s = confirmPlateAppearance(applyFieldOut(s,"first","1-3 T.O","first",false,true));
        return;
      case "RI":
        s = confirmPlateAppearance(advanceRunner(s,"first","runner-interference"));
        return;
      case "S": case "DS": case "PB": case "WP": case "BK": case "CS":
        if (code !== "BK") s = applyPitch(s, "ball");
        if (code === "DS") s = advanceRunner(s,"second","steal");
        if (code === "CS") s = applyFieldOut(s,"first","CS 2-6","second");
        else s = advanceRunner(s,code === "PB" || code === "WP" ? "second" : "first",
          code === "WP" ? "wild-pitch" : code === "PB" ? "passed-ball" : code === "BK" ? "balk" : "steal");
        s = confirmPlateAppearance(classifyCurrentPlay(s));
        return;
      case "K": pitch("looking"); break;
      case "SK": pitch("swinging"); break;
      case "B": pitch("ball"); break;
      case "HP": pitch("dead"); break;
      case "CI": s = advanceRunner(s,"batter","catcher-interference"); break;
      case "K+": s = advanceRunner(s,"batter","dropped-third-strike"); break;
      default:
        contact();
        if (code === "BT") {
          s.plate.bunt = true;
          s = advanceRunner(s, "first", "hit");
          s = applyFieldOut(s, "batter", "5-3", "first");
        } else if (code === "SF7" || code === "SF9") {
          s = applyFieldOut(s, "batter", code[2], undefined, true);
          s = advanceRunner(s, "third", "hit");
        } else if (code === "HR") s = applyHomeRun(s,"9+");
        else if (code === "2B") hit("7+",2);
        else if (code === "3B") hit("8+",3);
        else if (code === "E") s = applyInitialFieldError(s,"5");
        else if (code === "TE") s = applyThrowError(advanceRunner(s,"batter","hit","6"),"6-3E","first");
        else if (code === "DP") {
          s = applyFieldOut(s,"first","6-4","second");
          s = applyFieldOut(s,"batter","6-4-3","first");
        } else if (code === "IP") {
          // A fair ball struck the runner before it reached the second baseman.
          // Credit the infield hit and record the runner's out without inventing a throw.
          s = advanceRunner(s, "batter", "hit", "4");
          s = applyFieldOut(s, "second", "アウト", "second");
        } else if (code === "13") {
          s = moveRunnerToDestination(s,"first","third","hit");
          hit("9");
        } else if (/^[789]H$/.test(code)) {
          s = moveRunnerToDestination(s, s.game.runners.third ? "third" : "second", "home", "hit");
          hit(code[0]);
        } else if (/^[56789]$/.test(code)) hit(code);
        else if (/^F[1-9]$/.test(code)) s = applyFieldOut(s,"batter",code[1],undefined,true);
        else if (/^[1-9]-3$/.test(code)) s = applyFieldOut(s,"batter",code,"first");
        else throw Error("Unknown sample play " + code);
    }
    if (memo) s.plate.memo = memo;
    s = refreshScoreLogWithRunners(classifyCurrentPlay(s));
    const entry = buildScoreLogEntry(s);
    s = confirmPlateAppearance({...s, scoreLog:[...s.scoreLog,entry]});
  }
  // Each tuple is one plate appearance. Pitch symbols precede the final play.
  // 13 sends the runner from first to third. A hit ending in H scores the lead runner.
  // S, DS, CS, PB and WP each include a ball. * = pinch hitter, R = pinch runner at third.
  type AtBat = [sequence: string, memo?: string];
  const halves: [AtBat[], AtBat[]][] = [
    [[
      ["3B"],
      ["✕ ● 5"], ["S ● 6"], ["✕ 9"],
      ["● F9"],
      ["◎ ● △ △ K"], ["● ✕ 5-3"]
    ], [
      ["● ● ✕ ● B"], ["● DP"], ["✕ △ ● SK"]
    ]],
    [[
      ["● ◎ E"], ["● BT"],
      ["✕ 6"], ["△ ● ● 8H"], ["F8"], ["● ✕ ● △ ● B"], ["◎ ● ◎ SK"]
    ], [
      ["✕ ● 8"], ["S △ 9"], ["● ● ✕ 3B"],
      ["● 5-3"], ["△ △ K"], ["✕ ● ● F9"]
    ]],
    [[
      ["● ● ● B"], ["△ DP"], ["✕ ◎ ● F9"]
    ], [
      ["● ✕ TE"],
      ["BK ✕ 8"], ["● F6"], ["● ◎ △ SK"], ["✕ ● △ F9"]
    ]],
    [[
      ["✕ △ K+"],
      ["CS ● 7"], ["✕ IP", "一塁走者に打球が当たり、守備妨害でアウト"], ["● ● ✕ ◎ SK"]
    ], [
      ["● ● 7"], ["✕ 8"], ["DS ✕ ● 9H"],
      ["△ 2B"], ["● ✕ ● ● B"], ["8"], ["✕ △ ● 3B"],
      ["● 5-3"], ["△ ● SF9"], ["✕ ● ● 6-3"]
    ]],
    [[
      ["✕ ● 9"], ["● 13"],
      ["△ F8"], ["✕ ● △ △ SK"], ["● ◎ 1-3"]
    ], [
      ["✕ HP"], ["● ● DP"], ["△ ● F7"]
    ]],
    [[
      ["✕ ● 8"],
      ["*S WP 7H", practiceMemo],
      ["● 13"], ["✕ △ ● K"], ["● ✕ ● ● B"],
      ["◎ ● ✕ △ △ 2B"],
      ["● 6"], ["✕ SF7"],
      ["● ● HR"],
      ["✕ ● ● △ K"]
    ], [
      ["CI"], ["PO ✕ △ SK"],
      ["● ✕ E"], ["RI ● F4"]
    ]],
    [[
      ["● ◎ ● 6-3"], ["● ● ✕ △ ● B"], ["✕ 8"],
      ["△ ● ◎ 3B"],
      ["R ● SF9"],
      ["◎ ✕ ● SK"]
    ], [
      ["✕ △ ● 2B"], ["● ● F9"], ["✕ 5-3"], ["△ ● △ △ ● ● K"]
    ]]
  ];
  const pitchTypes: Record<string, PitchType> = { "✕":"looking", "◎":"swinging", "●":"ball", "△":"foul" };
  for (const [i,pair] of halves.entries()) {
    // Exchange field positions when the starter moves out and returns.
    const relief = i === 2 || i === 3;
    s.game.currentPitcherJerseyNumber = relief ? "5" : "10";
    s.ownOrder[1].positionNumber = relief ? "1" : "8";
    s.ownOrder[2].positionNumber = relief ? "8" : "1";
    for (const half of pair) {
      for (const [atBat, memo] of half) {
        if (atBat.startsWith("R ")) {
          const slot = s.game.runners.third!.battingOrder - 1;
          const pos = s.ownOrder[slot].positionNumber;
          s = selectBenchRunner(s, "third", s.ownOrder[10].rowId);
          s.ownOrder[slot].positionNumber = pos;
          s.ownOrder[10].positionNumber = "";
        }
        if (atBat.startsWith("*")) {
          const pos = s.ownOrder[s.game.battingOrder-1].positionNumber;
          s = selectBenchBatter(s,s.ownOrder[9].rowId);
          s.ownOrder[s.game.battingOrder-1].positionNumber = pos;
          s.ownOrder[9].positionNumber = "";
        }
        snapshots.push(snapshot());
        const plays = atBat.replace(/^(?:R |\*)/, "").split(" ");
        const result = plays.pop()!;
        for (const code of plays) {
          if (pitchTypes[code]) pitch(pitchTypes[code]);
          else play(code);
        }
        play(result, memo);
      }
    }
  }
  return {
    state:{ ...s, game:{ ...s.game, gameEnded:true } }, preAtBatSnapshots:snapshots, currentAtBatStartSnapshot:snapshot(),
    notes:{
      date:"2026-06-04", event:sampleEvent, place:"青空グラウンド",
      memo:"ホームからライトへ強い風。\n4回裏終了後、給水で5分中断。"
    }
  };
}
