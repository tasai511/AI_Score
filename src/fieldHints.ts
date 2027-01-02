import type { AdvanceReason } from "./types";

type Step = {
  kind: "base" | "position" | "foul";
  decision?: "safe" | "out" | "fly-out" | "error" | "home-run";
  advanceReason?: AdvanceReason;
  pickoff?: boolean;
  recoveredOwnError?: boolean;
  label?: string;
  suppressDecisionBubble?: boolean;
};

type HintContext = {
  cover?: "force" | "tag";
  standalonePickoff?: boolean;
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
  outfieldCircle: boolean;
  homeRunOffered: boolean;
  first?: Step;
  last?: Step;
  baseCalls: Step[];
};

function isOutfielder(fielder: Step) {
  return /^[789]$/.test(fielder.label ?? "");
}

function fielderActionHint(fielder: Step) {
  return isOutfielder(fielder) ? "どの塁に投げた？　中継なら誰？" : "どの塁でプレーした？　中継なら誰？";
}

// Read the live play and the calls actually shown on the field. No separate
// guide state to rewind when the scorer cancels or changes a decision.
export function fieldHint(c: HintContext): string {
  const { first, last } = c;
  if (c.homeRunAnimating || c.homeRun || c.pitchAdvancing) return "";
  if (c.cover) return c.cover === "force" ? "誰がベースに入った？" : "誰がタッチにいった？";
  if (c.pendingBunt) return "バントの打球は誰が拾った？";
  if (c.runnerDrag) return c.runnerDrag === "box" ? "バッターは一塁へ走った？" : "どの塁まで進んだ？";
  if (c.choosingAdvance) return "何がきっかけで進んだ？";
  if (c.droppedStrikeCall) return "振り逃げ、一塁ではどうなった？";
  if (c.deadBall) return "";

  if (c.awaitingPickup) {
    if (c.outfieldCircle) return c.homeRunOffered ? "ホームラン？　場内なら誰が捕った？" : "誰が捕った？";
    return "誰が拾った？";
  }
  if (last?.kind === "foul") return "ファウルフライ、誰か捕った？";
  if (c.thirdOut && !c.canRunOnThirdStrike) return "";
  if (first?.kind === "foul" && last?.decision === "fly-out") {
    return c.hasRunners ? "タッチアップした？" : "";
  }
  if (last?.kind === "position" && last !== first) return fielderActionHint(last);

  // Follow the current play, even when a previous out is still visible.
  if (c.standalonePickoff) return "けん制でセーフなら「キャンセル」";
  const call = last?.kind === "base" && c.baseCalls.includes(last)
    ? last
    : c.baseCalls[c.baseCalls.length - 1];
  if (call && (!call.decision || call.decision === "safe")) {
    if (call.pickoff) return "けん制でセーフならそのまま";
    if (call.advanceReason === "steal") return "盗塁成功ならそのまま";
    const base = call.label === "本塁" ? "ホーム" : call.label;
    return (base ? base + "で" : "") + "セーフならそのまま";
  }
  if (last?.decision === "error" && last.kind === "base") return "エラーでどこまで進んだ？";
  if (last?.kind === "base" && !last.decision && last.advanceReason === "steal") return "アウトやエラーなら誰が受けた？";
  if (last?.advanceReason === "runner-interference") return "";
  if (last?.kind === "base" && !last.decision && last.advanceReason) return "送球はあった？　どの塁へ？";
  if (c.baseCalls.length) return "ほかに送球や進塁はあった？";

  if (first?.decision === "fly-out") return c.hasRunners ? "タッチアップした？" : "";
  if (first?.decision === "error") {
    return first.recoveredOwnError ? fielderActionHint(first) : "こぼれたボールは誰が拾った？";
  }
  if (first?.kind === "position") {
    if (first.suppressDecisionBubble) return "どの塁に投げた？　中継なら誰？";
    if (c.outfieldCircle || isOutfielder(first)) return "ノーバウンドで捕った？";
    return fielderActionHint(first);
  }
  if (last?.advanceReason || last?.kind === "base") return "ほかに進んだランナーはいる？";
  if (c.canRunOnThirdStrike) return "振り逃げはあった？";
  if (c.needsPlateConfirm) return c.hasRunners ? "ランナーは走った？" : "";
  return c.hasRunners ? "どこに飛んだ？　けん制ならどの塁？" : "どこに飛んだ？";
}
