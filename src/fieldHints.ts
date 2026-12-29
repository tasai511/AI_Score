import type { AdvanceReason } from "./types";

type Step = {
  kind: "base" | "position" | "foul";
  decision?: "safe" | "out" | "fly-out" | "error" | "home-run";
  advanceReason?: AdvanceReason;
  pickoff?: boolean;
};

type HintContext = {
  confirmLabel: string;
  needsPlateConfirm: boolean;
  hasRunners: boolean;
  thirdOut: boolean;
  runnerDrag?: "box" | "runner";
  choosingAdvance: boolean;
  pitchAdvancing: boolean;
  deadBall: boolean;
  canRunOnThirdStrike: boolean;
  droppedStrikeCall: boolean;
  homeRunAnimating: boolean;
  homeRun: boolean;
  pendingBunt: boolean;
  awaitingPickup: boolean;
  homeRunOffered: boolean;
  first?: Step;
  last?: Step;
  baseCalls: Step[];
};

// Read the live play and the calls actually shown on the field. No separate
// guide state to rewind when the scorer cancels or changes a decision.
export function fieldHint(c: HintContext): string {
  const { first, last, confirmLabel: done } = c;
  if (c.homeRunAnimating) return "ホームラン！　ホームへ走っています";
  if (c.homeRun) return "得点を確認して「" + done + "」";
  if (c.pitchAdvancing) return "バッターが一塁へ進んでいます";
  if (c.pendingBunt) return "バントを処理した野手の帽子をタップ";
  if (c.runnerDrag) return c.runnerDrag === "box" ? "一塁の上で指を離す" : "進んだベースの上で指を離す";
  if (c.choosingAdvance) return "進塁の理由を選んでください";
  if (c.droppedStrikeCall) return "一塁での判定を確認して「" + done + "」";
  if (c.deadBall) return "進塁を確認して「" + done + "」";

  if (c.awaitingPickup) {
    if (c.homeRunOffered) return "「ホームラン」か「" + done + "」　送球なら野手をタップ";
    return "そのまま「" + done + "」か、拾った野手の帽子をタップ";
  }
  if (last?.kind === "foul") return "ファウルなら「" + done + "」　捕ったら帽子をタップ";
  if (first?.kind === "foul" && last?.decision === "fly-out") return "捕球なら「" + done + "」　落としたら「ノーキャッチ」";
  if (c.thirdOut && !c.canRunOnThirdStrike) return "３アウトを確認して「" + done + "」";
  if (last?.kind === "position" && last !== first) return "判定するベースか、次の送球先の帽子をタップ";

  if (c.baseCalls.length > 1) return "各ランナーの判定を確認して「" + done + "」";
  const call = c.baseCalls[0];
  if (call) {
    if (call.pickoff) return "けん制の判定を確認して「" + done + "」";
    if (call.advanceReason === "steal") return "盗塁の判定を確認して「" + done + "」";
    if (call.advanceReason === "passed-ball") return "判定後は「" + done + "」　送球なら帽子をタップ";
    if (call.decision === "error") return "さらに進んだらランナーを動かして「" + done + "」";
    return "判定後は「" + done + "」　次の送球は帽子をタップ";
  }
  if (first?.decision === "fly-out") return c.hasRunners
    ? "タッチアップならランナーを動かすか、送球先をタップ"
    : "フライアウトを確認して「" + done + "」";
  if (first?.decision === "error") return "拾った野手か送球先をタップ　終了なら「" + done + "」";
  if (first?.kind === "position") return "送球なら帽子、自分で踏んだらベースをタップ";
  if (last?.advanceReason || last?.kind === "base") return "ランナーを確認して「" + done + "」";
  if (c.canRunOnThirdStrike) return "振り逃げならバッターを一塁へ　ほかは「" + done + "」";
  if (c.needsPlateConfirm) return c.hasRunners
    ? "進塁したらランナーを動かして「" + done + "」"
    : "投球を確認して「" + done + "」";
  return c.hasRunners
    ? "打球は帽子かマーク　けん制はベースをタップ"
    : "打球は帽子かマーク、投球はボタンをタップ";
}
