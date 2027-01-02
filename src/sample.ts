import { initialState } from "./data";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { AppState, BaseKey, PitchType, Player, TeamKey } from "./types";
import {
  addDelivery, advanceRunner, applyFieldOut, applyInitialFieldError,
  applyPitch, applyThrowError, assignPosition, buildScoreLogEntry, classifyCurrentPlay,
  confirmPlateAppearance, exchangePlayers, moveRunnerToDestination, refreshScoreLogWithRunners,
  selectBenchBatter, selectBenchRunner, updateLineup
} from "./scoreRules";

export const sampleId = "sample-20260604";
export const sampleEvent = "日本生命セ・パ交流戦　第2回戦";

// 2026-06-04, Koshien. Only players who appeared, in starting order then reserves.
// https://npb.jp/scores/2026/0604/t-l-02/roster.html
// https://npb.jp/scores/2026/0604/t-l-02/box.html
// https://npb.jp/scores/2026/0604/t-l-02/playbyplay.html
// https://baseball.yahoo.co.jp/npb/game/2021038961/text
// https://baseball.yahoo.co.jp/npb/game/2021038961/score?index=0110100
const lions = [
  ["カナリオ", "25", "9", "right"],
  ["滝澤 夏央", "62", "4", "left"],
  ["桑原 将志", "7", "7", "right"],
  ["ネビン", "26", "3", "right"],
  ["小島 大河", "10", "2", "left"],
  ["渡部 聖弥", "8", "5", "right"],
  ["西川 愛也", "51", "8", "left"],
  ["源田 壮亮", "6", "6", "left"],
  ["平良 海馬", "61", "1", "left"],
  ["長谷川 信哉", "63", "", "right"],
  ["篠原 響", "52", "", "right"],
  ["古賀 悠斗", "22", "", "right"],
  ["岩城 颯空", "20", "", "left"]
] as const;
const tigers = [
  ["立石 正広", "9", "5", "right"],
  ["中野 拓夢", "7", "4", "left"],
  ["森下 翔太", "1", "7", "right"],
  ["佐藤 輝明", "8", "9", "left"],
  ["大山 悠輔", "3", "3", "right"],
  ["髙寺 望夢", "67", "8", "left"],
  ["伏見 寅威", "17", "2", "right"],
  ["熊谷 敬宥", "4", "6", "right"],
  ["西 勇輝", "16", "1", "right"],
  ["木下 里都", "54", "", "right"],
  ["嶋村 麟士朗", "85", "", "left"],
  ["門別 啓人", "30", "", "left"],
  ["元山 飛優", "00", "", "left"],
  ["工藤 泰成", "49", "", "right"],
  ["及川 雅貴", "37", "", "left"],
  ["植田 海", "62", "", "right"], // Switch hitter, appeared only as a pinch runner.
  ["坂本 誠志郎", "12", "", "right"]
] as const;

function lineup(team: TeamKey, rows: typeof lions | typeof tigers): Player[] {
  return rows.map(([name, jerseyNumber, positionNumber, batterBox], i) => ({
    rowId: team + "-" + jerseyNumber, battingOrder: i < 9 ? String(i + 1) : "",
    name, jerseyNumber, positionNumber, batterBox
  }));
}

export const practiceId = "practice";
export const practiceMemo = "2球目はミットに当たって後ろへ。暴投とも捕逸とも取れる。";

// The learner adds #3, then places #3 and #5. Keep these fixtures independent
// of the default club, the saved roster and the finished sample game.
const practiceStarters = [
  ["5", "あおい", "8"], ["10", "ひなた", "3"], ["2", "ゆう", "2"],
  ["6", "かえで", "5"], ["1", "りく", "4"], ["9", "ひかる", "7"],
  ["4", "つばさ", "6"], ["14", "なぎ", "9"]
] as const;

// Reserve the first nine rows for batting slots. The last player stays on the bench.
export const practiceSubstitute = { rowId: `practice-${10 + practiceStarters.length}`, jerseyNumber: "15", name: "れん" } as const;
const practiceRoster = [...practiceStarters, [practiceSubstitute.jerseyNumber, practiceSubstitute.name]] as const;
export const practiceRosterSize = practiceRoster.length;
export const practiceSwap = { from: 4, to: 1 } as const;
export const practiceNewPlayerId = `practice-${10 + practiceRosterSize}`;

export function practiceState() {
  const s = structuredClone(initialState);
  s.opponentOrder.forEach(player => { player.batterBox = "unknown"; });
  s.ownTeam = { name: "自チーム", color: "red", colorHex: "#ff4048", battingSide: "top" };
  s.ownOrder = s.opponentOrder.map((empty, i) => {
    const reserve = practiceRoster[i - 9];
    return { ...empty, rowId: `practice-${i+1}`, battingOrder: i < 9 ? String(i+1) : "",
      jerseyNumber: reserve?.[0] ?? "", name: reserve?.[1] ?? "" };
  });
  s.game.inningPlateIndex = 0;
  s.game.currentBatterJerseyNumber = "";
  return s;
}

// The opponent starts with an empty roster. Introduce a known reserve after the pinch runner.
export const practicePinchHitter = { rowId: initialState.opponentOrder[10].rowId, jerseyNumber: "11", name: "まこと" } as const;

export function preparePracticePinchHitter(state: AppState): AppState {
  return { ...state, opponentOrder: state.opponentOrder.map(player =>
    player.rowId === practicePinchHitter.rowId ? { ...player, ...practicePinchHitter } : player) };
}

export function completePracticeLineup(rows: Player[]) {
  // The first three batters were placed by the learner, each in a different order.
  return practiceStarters.slice(2).reduce((order, [number, , position], index) => {
    const bench = order.findIndex(p => p.jerseyNumber === number);
    const slot = index + 3;
    return assignPosition(exchangePlayers(order, bench, slot), slot, position);
  }, rows);
}

// The first nine roster IDs belong to the starters. The final batting slots
// include #12 and #11, so match the late roster by ID even for former players.
// The practice sheet is in opening batting order, before the pinch runner and hitter.
const opponentSheet = [
  ["8", "はる", "8"], ["2", "けい", "2"], ["6", "なお", "6"], ["3", "そうた", "3"], ["5", "りん", "5"],
  ["7", "ひろ", "7"], ["9", "たくみ", "9"], ["4", "あき", "4"], ["1", "みずき", "1"]
] as const;
export const practiceLeadoffNumber = opponentSheet[0][0];
export function completePracticeOpponent(starters: Player[], leadoffPosition: string): Player[] {
  return starters.map((p, i) => {
    const starter = opponentSheet[i];
    if (starter) return { ...p, jerseyNumber: p.jerseyNumber || starter[0],
      name: p.name.trim() ? p.name : starter[1], positionNumber: i === 0 ? leadoffPosition : starter[2] };
    const name = p.jerseyNumber === "12" ? "はやと" : p.jerseyNumber === practicePinchHitter.jerseyNumber ? practicePinchHitter.name : "";
    return name && !p.name.trim() ? { ...p, name } : p;
  });
}

// After the guided bunt, play out the tie before showing the end-of-inning controls.
export function finishPracticeSecondInning(state: AppState) {
  const snapshots: StateSnapshot[] = [];
  // Top: fly out with a runner on second. Bottom: three up, three down.
  for (const play of ["7", "6-3", "8", "4-3"]) {
    const { scoreLog, ...start } = state;
    snapshots.push(start);
    const fly = !play.includes("-");
    const out = applyFieldOut({ ...state, plate: addDelivery(state) }, "batter", play, fly ? undefined : "first", fly);
    const recorded = refreshScoreLogWithRunners(classifyCurrentPlay(out));
    state = confirmPlateAppearance({ ...recorded, scoreLog: [...recorded.scoreLog, buildScoreLogEntry(recorded)] });
  }
  return { state, snapshots };
}

// Replay through the same rules as a live game so every cell remains editable.
export function createSample(): GameRecord {
  let s = structuredClone(initialState);
  s.ownTeam = { name: "埼玉西武ライオンズ", shortName: "西武", color: "blue", colorHex: "#255aaf", battingSide: "top" };
  s.opponentTeam = { name: "阪神タイガース", shortName: "阪神", color: "black", colorHex: "#394253" };
  s.ownOrder = lineup("own", lions);
  s.opponentOrder = lineup("opponent", tigers);
  const openingOrders = structuredClone({ ownOrder: s.ownOrder, opponentOrder: s.opponentOrder });
  Object.assign(s.game, {
    gameStarted: true, inningPlateIndex: 0,
    currentBatterJerseyNumber: "25", currentOpponentBatterJerseyNumber: "9",
    currentPitcherJerseyNumber: "61", currentOpponentPitcherJerseyNumber: "16"
  });
  const snapshots: StateSnapshot[] = [];
  function snapshot() {
    const { scoreLog, ...rest } = s;
    return structuredClone(rest);
  }

  // Apply double switches in one lineup update, without phantom position changes.
  function defense(team: TeamKey, changes: [slot: number, number: string][], swapBattery = false) {
    let rows = team === "own" ? s.ownOrder : s.opponentOrder;
    for (const [slot, number] of changes) {
      rows = exchangePlayers(rows, slot - 1, rows.findIndex(p => p.jerseyNumber === number));
    }
    if (swapBattery) rows = exchangePlayers(rows, rows.findIndex(p => p.positionNumber === "1"),
      rows.findIndex(p => p.positionNumber === "2"));
    s = updateLineup(s, team, rows);
  }

  // L/S = called/swinging strike, B = ball, F = foul, D = HBP.
  // The final ball in play is a delivery but has no separate pitch symbol.
  const pitches: Record<string, PitchType> = { L: "looking", S: "swinging", B: "ball", F: "foul", D: "dead" };
  function atBat(sequence: string, contact?: () => void, caughtStealingAt?: number) {
    snapshots.push(snapshot());
    for (const [i, symbol] of [...sequence].entries()) {
      s = applyPitch(s, pitches[symbol]);
      // The covering infielder is unconfirmed. Use the shortstop for this example.
      if (i + 1 === caughtStealingAt) s = applyFieldOut(s, "first", "CS 2-6", "second");
      if (!s.plate.result) s = confirmPlateAppearance(s);
    }
    if (contact) {
      s.plate = addDelivery(s);
      contact();
    }
    s = refreshScoreLogWithRunners(classifyCurrentPlay(s));
    const entry = buildScoreLogEntry(s);
    // Both 一ゴロ are known grounders, but the report does not say who covered first.
    const groundAtFirst = entry.marks.find(m => m.kind === "fielderOut" && m.text === "3" && m.flyOut === false);
    if (groundAtFirst) groundAtFirst.grounder = true;
    s = confirmPlateAppearance({ ...s, scoreLog: [...s.scoreLog, entry] });
  }
  function advance(base: BaseKey) {
    s = advanceRunner(s, base, "hit");
  }
  function hit(where: string, bases: 1 | 2 = 1) {
    s = advanceRunner(s, "batter", "hit", where);
    if (bases === 2) s = moveRunnerToDestination(s, "first", "second", "hit");
  }
  function ground(chain: string) {
    s = applyFieldOut(s, "batter", chain, "first", false);
  }
  function doublePlay(fielder: "5" | "6") {
    s = applyFieldOut(s, "first", fielder + "-4", "second");
    ground(fielder + "-4-3");
  }
  function fly(position: string) {
    s = applyFieldOut(s, "batter", position, undefined, true);
  }

  // 1st. Takizawa goes first to third on Kuwahara's single.
  atBat("LFFBFS");
  atBat("BLBLFBB");
  atBat("LFFBBB", () => { s = moveRunnerToDestination(s, "first", "third", "hit"); hit("7"); });
  atBat("BF", () => { fly("7"); advance("third"); });
  atBat("LFBB", () => fly("7"));

  atBat("BLB", () => fly("6"));
  atBat("BL", () => hit("9"));
  atBat("", () => doublePlay("5"));

  // 2nd
  atBat("BBBLFF", () => ground("1-3"));
  atBat("B", () => fly("9"));
  atBat("LFBFFFFBB", () => hit("4"));
  atBat("LSBFFL");

  atBat("LB", () => fly("8"));
  atBat("LFBBFFFFBB");
  atBat("", () => fly("9"));
  atBat("LBL", () => ground("6-3"));

  // 3rd. Takizawa is caught stealing on pitch two of Kuwahara's at-bat.
  atBat("SFFBBFL");
  atBat("LFD");
  atBat("LBBBL", () => ground("6-3"), 2);

  atBat("BFBFF", () => ground("5-3"));
  atBat("BBLL", () => fly("5"));
  atBat("BBFFS");

  // 4th. One RBI on Nishikawa's single despite two runs scoring.
  atBat("LBB", () => hit("7"));
  atBat("", () => fly("9"));
  atBat("B", () => hit("・7", 2));
  atBat("BB", () => {
    hit("9");
    advance("third");
    advance("second");
    s = moveRunnerToDestination(s, "third", "home", "error", undefined, "9E");
    s = moveRunnerToDestination(s, "first", "second", "error", undefined, "9E-2");
    s.plate.memo = "ライトが打球をこぼし、本塁への送球もそれた。2人が生還し、西川は二塁へ。打点は1。";
  });
  atBat("LBB", () => { fly("9"); advance("second"); });
  atBat("LBFF", () => ground("6-3"));

  atBat("LB", () => hit("7"));
  atBat("BLSFF", () => fly("9"));
  atBat("SBFS");
  atBat("BFLS");

  // 5th
  defense("opponent", [[9, "54"]]);
  atBat("BFBSS");
  atBat("LB", () => ground("5-3"));
  atBat("BLBBFFL");

  atBat("BBBLSF", () => hit("9"));
  atBat("LSFFFS");
  atBat("BLBFB", () => { advance("first"); ground("1-3"); });
  s = selectBenchBatter(s, "opponent-85");
  atBat("L", () => { s = moveRunnerToDestination(s, "second", "home", "hit"); hit("8"); });
  atBat("BBBL", () => fly("7"));

  // 6th. Shimamura stays at catcher; the pitcher moves into the seventh slot.
  defense("opponent", [[7, "30"]], true);
  atBat("LBFS");
  atBat("BS", () => hit("8"));
  atBat("BBF", () => { s = moveRunnerToDestination(s, "first", "home", "hit"); hit("7+", 2); });
  atBat("", () => { advance("second"); ground("4-3"); });
  atBat("B", () => ground("6-3"));

  atBat("L", () => { s = applyInitialFieldError(s, "3"); });
  atBat("BL", () => doublePlay("6"));
  atBat("SBB", () => ground("4-3"));

  // 7th
  atBat("BBSLL");
  atBat("BS", () => fly("4"));
  atBat("L", () => ground("6-3"));

  defense("own", [[1, "63"]]);
  atBat("B", () => ground("4-3"));
  atBat("L", () => ground("3"));
  s = selectBenchBatter(s, "opponent-00");
  atBat("BL", () => ground("6-3"));

  // 8th
  defense("opponent", [[7, "49"]]);
  atBat("BLB", () => fly("9"));
  atBat("FFB", () => ground("5-3"));
  atBat("FB", () => ground("6-3"));

  defense("own", [[5, "52"], [9, "22"]], true);
  atBat("LFS");
  atBat("BFLFS");
  atBat("BB", () => ground("6-3"));

  // 9th. The error on the throw to second loads the bases.
  defense("opponent", [[7, "37"]]);
  atBat("BLFBFBFFF", () => ground("6-3"));
  atBat("BBL", () => ground("6-3"));
  atBat("FFL");

  defense("own", [[5, "20"]]);
  atBat("BBBLB");
  atBat("B", () => fly("9"));
  atBat("SBBSBB");
  atBat("BFBFFFF", () => {
    hit("1");
    s = applyThrowError(s, "1-4E", "first");
  });
  s = selectBenchRunner(s, "first", "opponent-62");
  atBat("FBBFBFF", () => { advance("first"); ground("3"); });
  s = selectBenchBatter(s, "opponent-12");
  atBat("BFBSS");

  return {
    openingOrders, state: { ...s, game: { ...s.game, gameEnded: true } },
    preAtBatSnapshots: snapshots, currentAtBatStartSnapshot: snapshot(),
    notes: {
      date: "2026-06-04", time: "18:00", event: sampleEvent, place: "阪神甲子園球場",
      memo: "NPBの試合記録とスポーツナビの一球速報から再現。3回表の滝澤の盗塁死は、捕手から遊撃手への送球を仮定。\n勝利投手は平良、敗戦投手は西勇。セーブは岩城。"
    }
  };
}
