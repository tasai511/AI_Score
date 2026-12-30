import type { AdvanceReason } from "./types";

type Step = {
  kind: "base" | "position" | "foul";
  decision?: "safe" | "out" | "fly-out" | "error" | "home-run";
  advanceReason?: AdvanceReason;
  pickoff?: boolean;
  label?: string;
  suppressDecisionBubble?: boolean;
};

type HintContext = {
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

const fielderActionHint = "誰に投げた？　自分でベースを踏んだ？";

// Read the live play and the calls actually shown on the field. No separate
// guide state to rewind when the scorer cancels or changes a decision.
export function fieldHint(c: HintContext): string {
  const { first, last } = c;
  if (c.homeRunAnimating || c.homeRun) return "ホームラン！";
  if (c.pitchAdvancing) return "バッターは一塁へ";
  if (c.pendingBunt) return "バントの打球は誰が拾った？";
  if (c.runnerDrag) return c.runnerDrag === "box" ? "バッターは一塁へ走った？" : "どの塁まで進んだ？";
  if (c.choosingAdvance) return "何がきっかけで進んだ？";
  if (c.droppedStrikeCall) return "振り逃げ、一塁はセーフ？　アウト？";
  if (c.deadBall) return c.hasRunners ? "ランナーはどこまで進んだ？" : "バッターは一塁へ";

  if (c.awaitingPickup) return c.homeRunOffered ? "ホームラン？　場内なら誰が拾った？" : "誰が拾った？";
  if (last?.kind === "foul") return "ファウルフライ、誰か捕った？";
  if (c.thirdOut && !c.canRunOnThirdStrike) return "これで３アウト？";
  if (first?.kind === "foul" && last?.decision === "fly-out") {
    return c.hasRunners ? "タッチアップした？" : "地面に落ちる前に捕った？";
  }
  if (last?.kind === "position" && last !== first) return fielderActionHint;

  // Follow the current play, even when a previous out is still visible.
  const call = last?.kind === "base" && !last.decision && c.baseCalls.includes(last)
    ? last
    : c.baseCalls.find(node => !node.decision);
  if (call) {
    if (call.pickoff) return "けん制でランナーは戻れた？";
    if (call.advanceReason === "steal") return "盗塁は成功した？";
    const base = call.label === "本塁" ? "ホーム" : call.label;
    return base ? base + "はセーフ？　アウト？" : "セーフ？　アウト？";
  }
  if (last?.decision === "error" && last.kind === "base") return "エラーでどこまで進んだ？";
  if (c.baseCalls.length) return "ほかに送球や進塁はあった？";

  if (first?.decision === "fly-out") return c.hasRunners ? "タッチアップした？" : "フライアウトで合ってる？";
  if (first?.decision === "error") return "こぼれたボールは誰が拾った？";
  if (first?.kind === "position") {
    // A marked gap or landing spot already established that the ball dropped.
    if (first.suppressDecisionBubble) return "誰に投げた？";
    return fielderActionHint;
  }
  if (last?.advanceReason || last?.kind === "base") return "ほかに進んだランナーはいる？";
  if (c.canRunOnThirdStrike) return "振り逃げはあった？";
  if (c.needsPlateConfirm) return c.hasRunners ? "ランナーは走った？" : "今の１球はこれで合ってる？";
  return c.hasRunners ? "どこに飛んだ？　けん制ならどの塁？" : "どこに飛んだ？";
}
