import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const modules = new Map();
async function importTypeScript(path) {
  const source = await readFile(path, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX
    },
    fileName: path
  });
  const linked = outputText.replace(/from "(\.\/\w+)"/g, (_, name) => 'from "' + modules.get(name) + '"');
  const encoded = Buffer.from(`${linked}\n//# sourceURL=${path}.js`).toString("base64");
  const url = `data:text/javascript;base64,${encoded}`;
  modules.set(path.replace("src/", "./").replace(".ts",""),url);
  return import(url);
}

const data = await importTypeScript("src/data.ts");
const rules = await importTypeScript("src/scoreRules.ts");
const fieldEditor = await importTypeScript("src/defense.ts");
const { defenseRevisions, restoreCorrectionDefense } = await importTypeScript("src/defenseRevision.ts");
const { correctOrderAt, reviseDefense } = await importTypeScript("src/orderCorrection.ts");
const geometry = await importTypeScript("src/scorebookGeometry.ts");
const { separateThrow } = await importTypeScript("src/fieldGeometry.ts");

// The red hit stays fixed and the return throw (including relays) stays straight.
for (const scale of [1, .65]) {
  const hit = { from: { x: 0, y: 300 }, to: { x: 0, y: 0 } };
  for (const x of [-1, 0, 1]) {
    const back = { from: { x, y: 18 }, to: { x, y: 282 } };
    const line = separateThrow(back, hit, scale);
    assert.equal(line.from.x, line.to.x);
    assert.equal(Math.abs(line.from.x), 12 * scale);
    assert.equal(line.from.x, back.from.x + line.offset.x);
    assert.equal(line.to.y, back.to.y);
  }
  for (const [start, end] of [[18, 120], [156, 282]]) {
    const relay = { from: { x: 0, y: start }, to: { x: 0, y: end } };
    assert.equal(separateThrow(relay, hit, scale).from.x, 12 * scale);
  }
  for (const pass of [
    { from: { x: -80, y: 120 }, to: { x: 80, y: 180 } },
    { from: { x: 1, y: 315 }, to: { x: 1, y: 400 } },
    { from: { x: 35, y: 50 }, to: { x: 35, y: 215 } },
    { from: { x: 0, y: 10 }, to: { x: 0, y: 35 }, short: true }
  ]) assert.equal(separateThrow(pass, hit, scale), pass);
}

function clone(value) {
  return structuredClone(value);
}

function makeRunner(id, battingOrder, scoreAdvances = [{ destination: "first", reason: "hit" }]) {
  return {
    id,
    teamKey: "own",
    battingOrder,
    jerseyNumber: String(battingOrder),
    name: `Runner ${battingOrder}`,
    scoreCard: {
      pitches: [],
      result: "B",
      outNumber: 0,
      hitType: ""
    },
    scoreAdvances,
    scoreNotes: []
  };
}

function applyPitches(state, pitches) {
  return pitches.reduce((current, pitch) => rules.applyPitch(current, pitch), state);
}

const baseAreas = new Set(["first", "second", "third", "home"]);

function visibleAdvanceMarks(marks) {
  return marks.filter((mark) => mark.kind === "advance" && baseAreas.has(mark.area));
}

function hasJapaneseScoreText(marks) {
  return marks.some((mark) => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(mark.text));
}

{
  const initial = clone(data.initialState);
  initial.game.hitType = "single";
  const state = applyPitches(initial, ["ball", "ball", "ball", "ball"]);
  assert.equal(state.plate.result, "B");
  assert.equal(state.game.hitType, "");
  assert.equal(state.game.runners.first?.scoreCard.result, "B");
  assert.equal(state.game.runners.first?.scoreCard.hitType, "");
  assert.deepEqual(state.game.runners.first?.scoreAdvances.at(-1), { destination: "first", reason: "walk" });
}

{
  const state = clone(data.initialState);
  state.game.runners = {
    first: makeRunner("r1", 8),
    second: makeRunner("r2", 7, [
      { destination: "first", reason: "hit" },
      { destination: "second", reason: "hit" }
    ]),
    third: makeRunner("r3", 6, [
      { destination: "first", reason: "hit" },
      { destination: "second", reason: "hit" },
      { destination: "third", reason: "hit" }
    ])
  };

  const next = applyPitches(state, ["ball", "ball", "ball", "ball"]);
  assert.equal(next.plate.result, "B");
  assert.equal(next.game.ownScore, 1);
  assert.equal(next.game.runners.first?.scoreAdvances.at(-1).reason, "walk");
  const currentMarks = rules.buildCurrentScoreCellMarks(next);
  const runnerMarks = rules.buildRunnerScoreCellMarks(next.game.runners.first, null, "first");
  assert.equal(currentMarks.filter((mark) => mark.kind === "result" && mark.text === "B").length, 1);
  assert.equal(currentMarks.some((mark) => mark.kind === "advance" && mark.area === "first"), true);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "result" && mark.text === "B").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.kind === "advance" && mark.area === "first"), true);
}

{
  const initial = clone(data.initialState);
  initial.game.hitType = "single";
  const state = rules.applyPitch(initial, "dead");
  assert.equal(state.plate.result, "HP");
  assert.equal(state.game.hitType, "");
  assert.equal(state.game.runners.first?.scoreCard.result, "HP");
  assert.equal(state.game.runners.first?.scoreCard.hitType, "");
  assert.deepEqual(state.game.runners.first?.scoreAdvances.at(-1), { destination: "first", reason: "dead-ball" });
  const currentMarks = rules.buildCurrentScoreCellMarks(state);
  const runnerMarks = rules.buildRunnerScoreCellMarks(state.game.runners.first, null, "first");
  assert.equal(currentMarks.some((mark) => mark.kind === "result" && mark.text === "HP"), true);
  assert.equal(currentMarks.some((mark) => mark.kind === "advance" && mark.area === "first"), true);
  assert.equal(runnerMarks.filter((mark) => mark.text === "HP").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.kind === "advance" && mark.area === "first"), true);
}

{
  let state = clone(data.initialState);
  state = applyPitches(state, ["ball", "ball", "ball", "ball"]);
  state = rules.confirmPlateAppearance(state);
  state = rules.applyPitch(state, "dead");

  const forcedRunner = state.game.runners.second;
  assert.equal(forcedRunner?.scoreCard.result, "B");
  assert.deepEqual(forcedRunner?.scoreAdvances, [
    { destination: "first", reason: "walk" },
    { destination: "second", reason: "dead-ball", laterPlay: true, byBattingOrder: 2, playGroup: "play:own-1-0-2:0" }
  ]);

  const runnerMarks = rules.buildRunnerScoreCellMarks(forcedRunner, null, "second");
  assert.equal(runnerMarks.filter((mark) => mark.kind === "result" && mark.text === "B").length, 1);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "HP" && mark.area === "second").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.kind === "advance" && mark.area === "second"), true);
}

{
  const state = rules.advanceRunner(clone(data.initialState), "batter", "hit", "9");
  const runner = state.game.runners.first;
  assert.equal(runner?.scoreCard.result, "");
  assert.equal(runner?.scoreCard.hitLocation, "9");
  assert.deepEqual(runner?.scoreAdvances, [{ destination: "first", reason: "hit" }]);
  assert.equal(runner?.scoreNotes.includes("安打"), true);

  const currentMarks = rules.buildCurrentScoreCellMarks(state);
  assert.equal(currentMarks.filter((mark) => mark.kind === "advance" && mark.area === "first").length, 1);
  assert.equal(currentMarks.filter((mark) => mark.kind === "note" && mark.text === "安打").length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "hitLocation" && mark.text === "9").length, 1);
  assert.equal(currentMarks.some((mark) => mark.text === "右安" || mark.text === "中安" || mark.text === "左安"), false);

  const runnerMarks = rules.buildRunnerScoreCellMarks(runner, null, "first");
  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "安打").length, 0);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "hitLocation" && mark.text === "9").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.text === "右安" || mark.text === "中安" || mark.text === "左安"), false);
}

{
  const state = clone(data.initialState);
  state.game.runners.first = makeRunner("r1", 8, [{ destination: "first", reason: "hit" }]);

  const withBatterAtFirst = rules.advanceRunner(state, "batter", "hit", "4");
  const currentPreviewMarks = rules.buildCurrentScoreCellMarks(withBatterAtFirst, [
    { source: "second", destination: "second", resultLabel: "4-6" }
  ]);
  assert.equal(currentPreviewMarks.filter((mark) => mark.kind === "result" && mark.text === "4-" && mark.area === "first").length, 1);
  assert.equal(visibleAdvanceMarks(currentPreviewMarks).length, 0);
  assert.equal(currentPreviewMarks.some((mark) => mark.kind === "hitLocation"), false);

  const forcedRunnerMarks = rules.buildRunnerScoreCellMarks(withBatterAtFirst.game.runners.second, {
    source: "second",
    destination: "second",
    resultLabel: "4-6",
    outNumber: 1
  });
  assert.equal(forcedRunnerMarks.filter((mark) => mark.kind === "advance" && mark.area === "second").length, 0);
  assert.equal(forcedRunnerMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "4-6" && mark.area === "second").length, 1);

  const next = rules.applyFieldOut(withBatterAtFirst, "second", "4-6");
  const batterRunner = next.game.runners.first;
  assert.equal(next.game.runners.second, null);
  assert.equal(batterRunner?.scoreCard.result, "4-");
  assert.equal(batterRunner?.scoreCard.hitType, "");
  assert.equal(batterRunner?.scoreCard.hitLocation, undefined);
  assert.deepEqual(batterRunner?.scoreAdvances, [{ destination: "first", reason: "fielder-choice" }]);

  const batterMarks = rules.buildRunnerScoreCellMarks(batterRunner, null, "first");
  assert.equal(batterMarks.filter((mark) => mark.kind === "result" && mark.text === "4-" && mark.area === "first").length, 1);
  assert.equal(batterMarks.filter((mark) => mark.kind === "advance" && mark.area === "first").length, 1);
  assert.equal(batterMarks.some((mark) => mark.kind === "hitLocation"), false);

  const advancedRunner = { ...batterRunner, scoreAdvances: [...batterRunner.scoreAdvances, { destination: "second", reason: "steal" }] };
  const advancedMarks = rules.buildRunnerScoreCellMarks(advancedRunner, null, "second");
  assert.equal(advancedMarks.filter((mark) => mark.kind === "result" && mark.text === "4-" && mark.area === "first").length, 1);
}

{
  const state = clone(data.initialState);
  state.game.runners.second = makeRunner("tag-out-runner", 8, [
    { destination: "first", reason: "hit" },
    { destination: "second", reason: "hit" }
  ]);

  const withBatterAtFirst = rules.advanceRunner(state, "batter", "hit", "6");
  const withRunnerAtThird = rules.moveRunnerToDestination(withBatterAtFirst, "second", "third", "hit");
  const currentPreviewMarks = rules.buildCurrentScoreCellMarks(withRunnerAtThird, [
    { source: "third", destination: "third", resultLabel: "6-5 T.O" }
  ]);
  const taggedRunnerMarks = rules.buildRunnerScoreCellMarks(withRunnerAtThird.game.runners.third, {
    source: "third",
    destination: "third",
    resultLabel: "6-5 T.O",
    outNumber: 1
  });

  assert.equal(currentPreviewMarks.filter((mark) => mark.kind === "result" && mark.text === "6-" && mark.area === "first").length, 1);
  assert.equal(taggedRunnerMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "6-5 T.O" && mark.area === "third").length, 1);
  assert.equal(taggedRunnerMarks.some((mark) => mark.kind === "advance" && mark.area === "third"), false);
}

{
  const state = rules.advanceRunner(clone(data.initialState), "batter", "hit", "4");
  const currentMarks = rules.buildCurrentScoreCellMarks(state);
  assert.equal(currentMarks.filter((mark) => mark.kind === "hitLocation" && mark.text === "4").length, 1);
  assert.equal(currentMarks.some((mark) => mark.text === "二安"), false);
}

{
  const state = clone(data.initialState);
  state.plate.result = "4-3";
  state.plate.outNumber = 1;
  state.game.outs = 1;
  const currentMarks = rules.buildCurrentScoreCellMarks(state);
  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "4-3" && mark.area === "first").length, 1);
  assert.equal(currentMarks.filter((mark) => mark.kind === "advance" && mark.area === "first").length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "out" && mark.text === "I").length, 1);
}

{
  const cover = rules.coverSequence;
  assert.deepEqual(cover(["3"], "3"), ["3"]);
  assert.deepEqual(cover(["3"], "1"), ["3", "1"]);
  assert.deepEqual(cover(cover(["6"], "4"), "3"), ["6","4","3"]);
  assert.deepEqual(cover([], "4", "1"), ["1","4"]);
  assert.deepEqual(cover([], "6", "2"), ["2","6"]);
  assert.deepEqual(cover(["2","4"], "6", "2"), ["2","4","6"]);
  assert.deepEqual(cover(["3"], "2"), ["3","2"]);
  const play = (positions, base, kind = "force") => rules.formatBasePlay([...positions],base,kind);
  assert.equal(play("3", "first"), "3A");
  assert.equal(play("31", "first"), "3-1A");
  assert.equal(play("34", "first"), "3-4A");
  assert.equal(play("63", "first"), "6-3");
  assert.equal(play("6", "second"), "6B");
  assert.equal(play("64", "second"), "6-4");
  assert.equal(play("46", "second"), "4-6");
  assert.equal(play("5", "third"), "5C");
  assert.equal(play("31", "home"), "3-1H");
  assert.equal(play("31", "home", "tag"), "3-1 T.O");
  assert.equal(play("643", "first"), "6-4-3");
  assert.equal(play("543", "first"), "5-4-3");
  assert.equal(play("942", "home", "tag"), "9-4-2 T.O");
  assert.equal(play("84", "second", "advance-out"), "8-4");
  assert.equal(play("84", "second", "error"), "8-4E");
  assert.equal(play("8", "second", "error"), "8E");
  assert.equal(rules.getForceOutCoveringPosition("second", "4"), "6");
  assert.equal(rules.getForceOutCoveringPosition("second", "6"), "4");
}

{
  assert.equal(rules.formatFlyOutResultLabel("9", false), "9");
  assert.equal(rules.formatFlyOutResultLabel("5", true), "F5");
  assert.equal(rules.formatFlyOutResultLabel("", false), "");
}

{
  const state = clone(data.initialState);
  state.plate.result = "3-3";
  state.plate.outNumber = 2;
  state.game.outs = 2;
  const currentMarks = rules.buildCurrentScoreCellMarks(state);

  assert.equal(currentMarks.some((mark) => mark.text === "3-3"), false);
  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "3A" && mark.area === "first").length, 1);
  assert.equal(currentMarks.filter((mark) => mark.kind === "out" && mark.text === "II").length, 1);
}

{
  const next = rules.applyFieldOut(clone(data.initialState), "batter", "3-3");
  assert.equal(next.plate.result, "3A");
  const currentMarks = rules.buildCurrentScoreCellMarks(next);

  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "3A" && mark.area === "first").length, 1);
}

{
  const next = rules.applyFieldOut(clone(data.initialState), "batter", "3-1");
  assert.equal(next.plate.result, "3-1A");
  const currentMarks = rules.buildCurrentScoreCellMarks(next);

  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "3-1A" && mark.area === "first").length, 1);
}

{
  const state = rules.advanceRunner(clone(data.initialState), "batter", "hit", "9");
  state.game.hitType = "single";
  const currentMarks = rules.buildCurrentScoreCellMarks(state, [{ source: "batter", resultLabel: "F1" }]);

  assert.equal(visibleAdvanceMarks(currentMarks).length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "hitLocation").length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "F1").length, 1);
  assert.equal(currentMarks.filter((mark) => mark.kind === "out" && mark.text === "I").length, 1);
  assert.equal(currentMarks.some((mark) => mark.kind === "result" && mark.text === "F1"), false);
}

{
  const state = rules.advanceRunner(clone(data.initialState), "batter", "hit", "9");
  state.game.hitType = "single";
  const next = rules.applyFieldOut(state, "batter", "F1");
  const currentMarks = rules.buildCurrentScoreCellMarks(next);

  assert.equal(next.game.hitType, "");
  assert.equal(next.game.runners.first, null);
  assert.equal(next.plate.result, "F1");
  assert.equal(visibleAdvanceMarks(currentMarks).length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "hitLocation").length, 0);
  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "F1").length, 1);
}

{
  const state = clone(data.initialState);
  state.game.strikes = 2;
  state.plate.pitches = ["\u2715", "\u2715"];
  const next = rules.applyPitch(state, "foul");
  assert.equal(next.game.strikes, 2);
  assert.equal(next.plate.pitches.at(-1), "\u25b3");
}

{
  const state = clone(data.initialState);
  state.game.strikes = 2;
  state.plate.pitches = ["\u2715", "\u25b3"];
  const next = rules.applyPitch(state, "strike");
  assert.equal(next.plate.result, "K");
  assert.equal(next.game.outs, 1);
  assert.equal(next.plate.outNumber, 1);
  const currentMarks = rules.buildCurrentScoreCellMarks(next);
  assert.equal(currentMarks.some((mark) => mark.kind === "result" && mark.text === "K"), false);
  assert.equal(currentMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "K" && mark.area === "first").length, 1);
  assert.equal(currentMarks.filter((mark) => mark.kind === "out" && mark.text === "I").length, 1);
}

{
  const state = clone(data.initialState);
  state.game.outs = 2;
  state.game.strikes = 2;
  state.plate.pitches = ["\u2715", "\u25b3"];
  const next = rules.applyPitch(state, "strike");

  assert.equal(next.plate.result, "K");
  assert.equal(next.plate.outNumber, 3);
  assert.equal(rules.shouldShowScorebookInningEndSlash(next), true);
}

{
  const state = clone(data.initialState);
  state.game.outs = 2;

  assert.equal(rules.shouldShowScorebookInningEndSlash(state, [{ source: "batter", resultLabel: "F9" }]), true);
  assert.equal(rules.shouldShowScorebookInningEndSlash(state, [{ source: "first", resultLabel: "2-6", destination: "second" }]), true);
}

{
  const runner = makeRunner("strikeout-runner", 1, []);
  runner.scoreCard.result = "K";
  runner.scoreCard.outNumber = 2;
  const runnerMarks = rules.buildRunnerScoreCellMarks(runner, null, "first");

  assert.equal(runnerMarks.some((mark) => mark.kind === "result" && mark.text === "K"), false);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "K" && mark.area === "first").length, 1);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "out" && mark.text === "II").length, 1);
}

for (const outResult of ["K", "SK", "\u30a2\u30a6\u30c8", "1", "F9", "4-3"]) {
  const state = clone(data.initialState);
  state.plate.result = outResult;
  state.plate.outNumber = 1;
  const currentMarks = rules.buildCurrentScoreCellMarks(state);

  assert.equal(currentMarks.some((mark) => mark.kind === "result" && mark.text === outResult), false);
}

{
  const state = clone(data.initialState);
  state.plate.result = "\u5b89\u6253";
  const currentMarks = rules.buildCurrentScoreCellMarks(state);

  assert.equal(hasJapaneseScoreText(currentMarks), false);
}

{
  const state = clone(data.initialState);
  state.game.strikes = 2;
  state.plate.pitches = ["\u2715", "\u2715"];
  const next = rules.moveRunnerToDestination(state, "batter", "first", "dropped-third-strike");
  const runner = next.game.runners.first;
  const currentMarks = rules.buildCurrentScoreCellMarks(next);
  const runnerMarks = rules.buildRunnerScoreCellMarks(runner, null, "first");

  assert.equal(next.plate.result, "\u632f\u308a\u9003\u3052");
  for (const marks of [currentMarks, runnerMarks]) {
    assert.equal(visibleAdvanceMarks(marks).length, 1);
    assert(visibleAdvanceMarks(marks)[0].nonHit);
    const reached = marks.find(m => m.kind === "result" && m.text === "振逃");
    assert(reached);
    assert.equal(geometry.getScoreMarkVisual(reached).lines[0].reversedK, true);
    assert(!marks.some(m => m.kind === "out" || m.text === "K 2-3"));
  }
  const preview = rules.buildScoreLogEntry(next, [{source:"batter",destination:"first",resultLabel:"2-3"}]);
  const retired = rules.applyFieldOut(next,"batter","2-3","first");
  assert.deepEqual(preview.marks, rules.buildCurrentScoreCellMarks(retired));
  assert.equal(visibleAdvanceMarks(preview.marks).length,0);
  assert(preview.marks.some(m=>m.kind==="fielderOut" && m.text==="K 2-3"));
  assert.match(rules.explainAtBat(preview).play,/振り逃げ.*一塁に送球.*アウト/);
  assert.equal(retired.game.runners.first,null);
  const recorded = confirmLoggedPlate(retired);
  assert.equal(recorded.game.outs,1);
  const totals = rules.pitchingTotals(recorded,"own").sum;
  assert.deepEqual([totals.strikeouts,totals.hits,totals.outs],[1,0,1]);
  const thrown = rules.buildCurrentScoreCellMarks(next, [{source:"batter", destination:"first", resultLabel:"2-3"}]);
  assert(thrown.some(m => m.text === "K 2-3"));
  assert.equal(visibleAdvanceMarks(thrown).length, 0);
  assert(!currentMarks.some(m => m.text === "K"));
  assert(!runnerMarks.some(m => m.text === "K"));
}

{
  const next = rules.advanceRunner(clone(data.initialState), "batter", "catcher-interference");
  assert.equal(rules.advanceReasonLabels["catcher-interference"], "打撃妨害");
  assert.equal(next.plate.result, "打撃妨害");
  const currentMarks = rules.buildCurrentScoreCellMarks(next);
  const runnerMarks = rules.buildRunnerScoreCellMarks(next.game.runners.first, null, "first");

  for (const previousLabel of ["捕手妨害", "CI"]) {
    const oldGame = clone(next);
    oldGame.plate.result = oldGame.game.runners.first.scoreCard.result = previousLabel;
    assert.deepEqual(rules.buildCurrentScoreCellMarks(oldGame), currentMarks);
    assert.deepEqual(rules.buildRunnerScoreCellMarks(oldGame.game.runners.first, null, "first"), runnerMarks);
  }
  assert.equal(currentMarks.filter((mark) => mark.kind === "result" && mark.text === "IF").length, 1);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "result" && mark.text === "IF").length, 1);
  assert.equal(hasJapaneseScoreText(currentMarks), false);
  assert.equal(hasJapaneseScoreText(runnerMarks), false);
}

{
  const state = clone(data.initialState);
  state.game.runners.first = makeRunner("obstruction-runner", 1, []);
  const next = rules.moveRunnerToDestination(state, "first", "second", "runner-interference");
  const runnerMarks = rules.buildRunnerScoreCellMarks(next.game.runners.second, null, "second");

  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "OB").length > 0, true);
  assert.equal(hasJapaneseScoreText(runnerMarks), false);
}

{
  const runner = makeRunner("pending-out-runner", 1, []);
  const runnerMarks = rules.buildRunnerScoreCellMarks(runner, { source: "first", resultLabel: "\u8d70\u6b7b", outNumber: 1 }, "first");

  assert.equal(runnerMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "T.O").length, 1);
  assert.equal(hasJapaneseScoreText(runnerMarks), false);
}

{
  const runner = makeRunner("left-on-base-runner", 1, []);
  const runnerMarks = rules.buildRunnerScoreCellMarks(runner, { source: "first", leftOnBase: true }, "first");

  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "l" && mark.area === "center").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.kind === "fielderOut" && mark.text === "T.O"), false);
}

{
  const state = clone(data.initialState);
  state.game.runners.first = makeRunner("steal-runner", 1);
  const next = rules.moveRunnerToDestination(state, "first", "second", "steal");
  assert.equal(next.game.runners.first, null);
  assert.equal(next.game.runners.second?.id, "steal-runner");
  assert.deepEqual(next.game.runners.second?.scoreAdvances.at(-1), { destination: "second", reason: "steal" });
  const runnerMarks = rules.buildRunnerScoreCellMarks(next.game.runners.second, null, "second");
  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "S").length, 1);
  assert.equal(runnerMarks.some((mark) => mark.kind === "advance" && mark.area === "second"), true);
}

{
  const state = clone(data.initialState);
  state.game.outs = 2;
  state.game.runners.first = makeRunner("caught-steal-runner", 1);
  const next = rules.moveRunnerToDestination(state, "first", "second", "steal");
  const runnerMarks = rules.buildRunnerScoreCellMarks(
    next.game.runners.second,
    { source: "second", destination: "second", resultLabel: "2-6", outNumber: 3 },
    "second"
  );

  assert.equal(runnerMarks.filter((mark) => mark.kind === "fielderOut" && mark.text === "2-6" && mark.area === "second").length, 1);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "out" && mark.text === "III").length, 1);
}

{
  const state = clone(data.initialState);
  state.game.runners.first = makeRunner("passed-ball-runner", 1);
  const next = rules.moveRunnerToDestination(state, "first", "second", "passed-ball");
  const runnerMarks = rules.buildRunnerScoreCellMarks(next.game.runners.second, null, "second");

  assert.equal(runnerMarks.some((mark) => mark.text === "PB"), false);
  assert.equal(runnerMarks.filter((mark) => mark.kind === "note" && mark.text === "P").length > 0, true);
}

{
  const state = clone(data.initialState);
  state.game.runners.third = makeRunner("balk-runner", 1, [
    { destination: "first", reason: "hit" },
    { destination: "second", reason: "hit" },
    { destination: "third", reason: "hit" }
  ]);
  const next = rules.moveRunnerToDestination(state, "third", "home", "balk");
  assert.equal(next.game.ownScore, 1);
  assert.equal(next.game.runners.third, null);
}

{
  const state = clone(data.initialState);
  state.game.runners = {
    first: makeRunner("r1", 8),
    second: makeRunner("r2", 7, [
      { destination: "first", reason: "hit" },
      { destination: "second", reason: "hit" }
    ]),
    third: makeRunner("r3", 6, [
      { destination: "first", reason: "hit" },
      { destination: "second", reason: "hit" },
      { destination: "third", reason: "hit" }
    ])
  };

  const next = rules.applyHomeRun(state);
  assert.equal(next.plate.result, "本");
  assert.equal(next.game.hitType, "home-run");
  assert.equal(next.game.ownScore, 4);
  assert.equal(hasJapaneseScoreText(rules.buildCurrentScoreCellMarks(next)), false);
  assert.deepEqual(next.game.runners, { first: null, second: null, third: null });
}


// Scorebook regressions: a full turn of the lineup is not keyed by inning/order alone.
function snapshotState(state) {
  const { scoreLog, ...snapshot } = clone(state);
  return snapshot;
}

function confirmLoggedPlate(state) {
  const withRunners = rules.refreshScoreLogWithRunners(state);
  const entry = rules.buildScoreLogEntry(state);
  return rules.confirmPlateAppearance({ ...withRunners, scoreLog: [...withRunners.scoreLog, entry] });
}

{
  const start = clone(data.initialState);
  const single = (s, loc) => rules.advanceRunner({...s,plate:rules.addDelivery(s)}, "batter","hit",loc);
  start.plate.memo = "記録を確認";
  for (const [loc,name] of Object.entries({"5・6":"三遊間","6・4":"二遊間","4・3":"一二塁間","7・8":"左中間","8・9":"右中間","・7":"レフト線","9・":"ライト線"})) {
    const next = confirmLoggedPlate(single(start,loc));
    const e = next.scoreLog[0];
    assert.equal(next.plate.memo, undefined);
    assert.equal(e.marks.find(m=>m.kind==="hitLocation").text,loc);
    assert.equal(e.hitType,"single");
    assert.ok(rules.explainAtBat(e).play.includes(name));
    assert.equal(rules.formatPlateMemo(e),"1回: 記録を確認");
    assert.equal(rules.formatPlateMemo({...e,inningPlateIndex:9}),"1回（2巡目）: 記録を確認");
    const nextEntry = confirmLoggedPlate(single(next,"8")).scoreLog[0];
    assert.equal(nextEntry.memo, e.memo);
    assert.equal(nextEntry.marks.find(m=>m.kind==="hitLocation").text,loc);
  }
  const error = rules.applyInitialFieldError(single(confirmLoggedPlate(single(start,"8")),"4"),"4");
  const saved = confirmLoggedPlate(rules.applyFieldOut(error,"second","4-9-4","second"));
  assert.equal(saved.scoreLog[1].marks.find(m=>m.kind==="result").text,"4E");
  assert.equal(saved.scoreLog[0].marks.find(m=>m.kind==="fielderOut").text,"4-9-4");
  assert.match(rules.explainAtBat(saved.scoreLog[0]).moves.at(-1),/セカンドが後逸.*ライトがセカンドに送球.*二塁でアウト/);
}

function makeWalkGame(count, startOrder = 1) {
  let state = clone(data.initialState);
  state.game.inningPlateIndex = 0;
  state.game.ownBattingOrder = startOrder;
  state.game.battingOrder = startOrder;
  const preAtBatSnapshots = [];
  for (let i = 0; i < count; i += 1) {
    preAtBatSnapshots.push(snapshotState(state));
    state = confirmLoggedPlate(applyPitches(state, ["ball", "ball", "ball", "ball"]));
  }
  return { state, preAtBatSnapshots, currentAtBatStartSnapshot: snapshotState(state) };
}

// Advance prompts belong to one runner and one unconfirmed play.
{
  const choices = (state, from, to, flags = {}) => rules.runnerAdvanceReasons(state, from, to,
    { livePitch: false, pickoff: false, errorAtBase: false, ...flags });
  const initial = makeWalkGame(1).state;
  const beforePitch = ["steal", "balk", "runner-interference"];
  const afterPitch = ["steal", "passed-ball", "runner-interference"];
  const live = { livePitch: true };
  assert.deepEqual(choices(initial, "first", "second"), beforePitch);
  assert.deepEqual(choices(initial, "first", "third"), ["runner-interference"]);
  assert.deepEqual(choices(initial, "first", "second", { pickoff:true }), ["steal","runner-interference"]);
  assert.deepEqual(choices(initial, "first", "second", { ...live, pickoff:true }), ["steal","runner-interference"]);
  for (const type of ["looking", "swinging", "ball"]) {
    const liveState = rules.applyPitch(initial, type);
    assert.deepEqual(choices(liveState, "first", "second", live), afterPitch);
    assert.deepEqual(choices(liveState, "first", "third", live), ["passed-ball","runner-interference"]);
    assert.deepEqual(choices(rules.confirmPlateAppearance(liveState), "first", "second"), beforePitch);
  }
  const pitched = rules.applyPitch(initial, "looking");
  const steal = rules.advanceRunner(pitched, "first", "steal");
  assert.deepEqual(choices(steal, "second", "third", live), ["error","runner-interference"]);
  assert.deepEqual(choices(steal, "second", "third", { errorAtBase:true }), ["error"]);
  assert.deepEqual(choices(rules.confirmPlateAppearance(steal), "second", "third"), beforePitch);
  const pb = rules.advanceRunner(pitched, "first", "passed-ball");
  assert.deepEqual(choices(pb, "second", "third", live), ["passed-ball","error","runner-interference"]);
  assert.deepEqual(choices(pb, "second", "third", { ...live, throwAtBase:true }), ["error","runner-interference"]);
  assert.deepEqual(choices(pb, "second", "third"), ["error","runner-interference"]);
  const wp = rules.advanceRunner(pitched, "first", "wild-pitch");
  assert.deepEqual(choices(wp, "second", "third", live), choices(pb, "second", "third", live));
  assert.deepEqual(choices(rules.confirmPlateAppearance(wp), "second", "third"), beforePitch);
  const pbError = rules.applyThrowError(pb,"2-6E","second",pb.game.runners.second.id);
  assert.deepEqual(choices(pbError, "second", "third", live), ["error"]);
  const lead = rules.advanceRunner(makeWalkGame(2).state, "second", "steal");
  assert.deepEqual(choices(lead, "first", "second"), ["steal","runner-interference"]);
  assert.deepEqual(choices(lead, "first", "second", live), afterPitch);
  assert.deepEqual(choices(lead, "first", "second", { otherError:true }), ["steal","error","runner-interference"]);
  assert.deepEqual(choices(lead, "first", "second", { ...live, otherError:true }), ["steal","passed-ball","error","runner-interference"]);
  assert.deepEqual(choices(lead, "third", "home", { errorAtBase:true }), ["error"]);
  const balk = rules.advanceRunner(makeWalkGame(2).state, "second", "balk");
  assert.deepEqual(choices(balk, "third", "home"), []);
  assert.deepEqual(choices(balk, "second", "third"), []);
  assert.equal(balk.game.runners.first, null);
  assert.equal(balk.game.runners.second.battingOrder, 2);
  assert.equal(balk.game.runners.third.battingOrder, 1);
  assert.equal(rules.advanceRunner(balk, "second", "balk"), balk);
  const again = rules.advanceRunner(rules.confirmPlateAppearance(balk), "second", "balk");
  assert.equal(again.game.ownScore, 1);
  assert.equal(again.game.runners.third.battingOrder, 2);
  assert.equal(again.plate.pitches.length, 0);
}

// A throw error amends the incoming runner's arrival, with no extra base or run.
{
  for (const [count, from, to, label] of [[0,null,"first","6-3E"], [1,"first","second","6-4E"],
    [2,"second","third","6-5E"], [3,"third","home","6-2E"]]) {
    const start = makeWalkGame(count).state;
    const safe = rules.advanceRunner(start, "batter", "hit", "6");
    const id = from ? start.game.runners[from].id : undefined;
    const error = rules.applyThrowError(safe, label, to, id);
    const positions = s => Object.values(s.game.runners).map(r => r?.id);
    assert.deepEqual(positions(error), positions(safe));
    assert.equal(error.game.ownScore, safe.game.ownScore);
    assert.equal(error.game.outs, 0);
    const arrival = to === "home" ? error.plate.scoringRunners.find(r => r.id === id) : error.game.runners[to];
    assert.equal(arrival.scoreAdvances.at(-1).reason, "error");
  }
}

// Only the last throw is judged, even on a relay. Never assign an error to
// a different position or convert the result into a hit or an out.
{
  for (const [positions, destination, thrown, missed] of [
    [["6","3"], "first", "6E-3", "6-3E"], [["8","6","2"], "home", "8-6E-2", "8-6-2E"],
    [["1","3"], "first", "1E-3", "1-3E"]
  ]) {
    assert.equal(rules.formatBasePlay(positions,destination,"throw-error"),thrown);
    assert.equal(rules.formatBasePlay(positions,destination,"error"),missed);
    for (const code of [thrown,missed]) {
      assert.ok(rules.isErrorResult(code));
      if (destination === "first") {
        const s = rules.advanceRunner(makeWalkGame(0).state,"batter","hit",positions[0]);
        const saved = confirmLoggedPlate(rules.applyThrowError(s,code));
        const entry = saved.scoreLog[0];
        assert.equal(entry.marks.find(m=>m.kind==="result").text,code);
        assert.match(rules.explainAtBat(entry).play,code === thrown ? /悪送球/ : /ファーストの捕球エラー/);
        assert.equal(rules.battingTotals(saved.scoreLog).hits,0);
        assert.equal(saved.game.earnedRunState.outs,1);
        assert.equal(saved.game.outs,0);
      } else {
        const start = makeWalkGame(3).state;
        const home = rules.moveRunnerToDestination(start,"third","home","hit");
        const saved = rules.applyThrowError(home,code,"home",start.game.runners.third.id);
        const marks = geometry.scoreDisplayMarks(saved.scoreLog[0].marks);
        assert.deepEqual(marks.filter(m=>m.kind==="note" && m.area==="home").map(m=>m.text),[code]);
        assert.match(rules.explainAtBat(saved.scoreLog[0]).moves.at(-1),
          code === thrown ? /ショート.*キャッチャー.*悪送球/ : /キャッチャーの捕球エラー/);
      }
    }
  }
  assert.equal(rules.formatBasePlay(["5"],"first","error"),"5E");
  assert.ok(!rules.isErrorResult("6E-3E"));
}

// A pickoff error supplies a reason for a drag, even with only one runner.
{
  const context = { livePitch: false, pickoff: true, errorAtBase: true };
  for (const count of [1, 2, 3]) {
    const start = makeWalkGame(count).state;
    const before = clone(start.game);
    for (const [from, to] of [["first", "second"], ["second", "third"], ["third", "home"]].slice(0, count)) {
      assert.deepEqual(rules.runnerAdvanceReasons(start, from, to, context), ["error"]);
    }
    const held = rules.confirmPlateAppearance(start, true);
    assert.deepEqual(held.game.runners, before.runners);
    assert.equal(held.game.ownScore, before.ownScore);
    assert.equal(held.game.outs, before.outs);
    assert.equal(held.game.battingOrder, before.battingOrder);
  }
  for (const label of ["1E-3","1-3E"]) {
    const start = rules.applyPitch(makeWalkGame(1).state,"ball");
    const error = rules.moveRunnerToDestination(start,"first","second","error",undefined,label);
    const saved = rules.confirmPlateAppearance(error,true);
    assert.equal(saved.plate.steps.at(-1).between,true);
    assert.equal(saved.plate.steps.at(-1).moves[0].path[0].errorLabel,label);
    assert.ok(saved.scoreLog[0].marks.some(m => m.area === "second" && m.text === label && m.timing === 1));
  }
  const loaded = rules.refreshScoreLogWithRunners(makeWalkGame(3).state);
  const { first, second, third } = loaded.game.runners;
  const home = rules.moveRunnerToDestination(loaded, "third", "home", "error", undefined, "1-3E");
  const tag = rules.formatBasePlay(["3", "2"], "home", "tag");
  const out = rules.applyHomeRunnerOut(home, "third", tag, third.id);
  for (const [play, isOut] of [[home, false], [out, true]]) {
    const after = rules.confirmPlateAppearance(play, true);
    assert.equal(after.game.ownScore, isOut ? 0 : 1);
    assert.equal(after.game.outs, isOut ? 1 : 0);
    assert.equal(after.game.battingOrder, loaded.game.battingOrder);
    assert.deepEqual(after.plate.pitches, loaded.plate.pitches);
    assert.deepEqual(after.game.runners, {first, second, third: null});
    assert.deepEqual(after.scoreLog.slice(1).map(e => e.marks), loaded.scoreLog.slice(1).map(e => e.marks));
    const marks = after.scoreLog[0].marks;
    assert.ok(marks.some(m => m.area === "home" && m.text === (isOut ? "3-2 T.O" : "1-3E")));
    assert.equal(marks.some(m => m.kind === "score"), !isOut);
    assert.equal(marks.some(m => m.kind === "out"), isOut);
  }
}

// One steal, then an error on the same play. The timing stays on S even
// when the runner is tagged attempting the extra base.
{
  for (const [count, from, bag, extra] of [[1,"first","second","third"],[2,"second","third","home"]]) {
    const before = rules.applyPitch(makeWalkGame(count).state, "looking");
    const id = before.game.runners[from].id;
    const stolen = rules.advanceRunner(before,from,"steal");
    for (const label of ["E", bag === "second" ? "2-6E" : "2-5E"]) {
      const safe = rules.moveRunnerToDestination(stolen, bag, extra, "error", undefined, label);
      const out = extra === "home" ? rules.applyHomeRunnerOut(safe,bag,"T.O",id)
        : rules.applyFieldOut(safe,extra,"T.O",extra,false,false);
      for (const [play, outs] of [[safe,0],[out,1]]) {
        const saved = JSON.parse(JSON.stringify(rules.confirmPlateAppearance(play, true)));
        const entry = saved.scoreLog[0];
        const notes = geometry.scoreDisplayMarks(entry.marks).filter(m =>
          (m.kind === "note" || m.kind === "fielderOut") && [bag,extra].includes(m.area));
        assert.deepEqual(notes.map(m=>[m.text,m.area,m.timing]), [["S",bag,1],[outs ? "T.O" : label,extra,undefined]]);
        assert.equal(saved.plate.steps[0].timing,1);
        assert.equal(saved.plate.steps[0].pitch,1);
        assert.equal(saved.game.outs,outs);
        assert.equal(saved.game.ownScore,Number(extra === "home" && !outs));
        assert.equal(rules.battingTotals(saved.scoreLog).steals,1);
        assert.equal(rules.battingTotals(saved.scoreLog).rbi,0);
        const moves = rules.explainAtBat(entry).moves.slice(-2);
        assert.match(moves[0], /盗塁/);
        assert.match(moves[1], outs ? /タッチアウト/ : /エラー/);
      }
      if (extra === "third") {
        const home = rules.moveRunnerToDestination(safe,"third","home","error");
        const direct = rules.moveRunnerToDestination(stolen,"second","home","error",undefined,label);
        for (const play of [home,direct]) {
          const notes = play.scoreLog[0].marks.filter(m => m.kind === "note");
          assert.equal(notes.filter(m => m.text.endsWith("E")).length,1);
          assert.equal(notes.filter(m => m.timing).length,1);
        }
      }
    }
  }
}

// The shared first choice branches to PB or WP. A subsequent throw can
// change the provisional call, but only one mark links back to the pitch.
for (const [reason, marker, word] of [["passed-ball", "P", /捕逸/], ["wild-pitch", "WP", /暴投/]]) {
  assert.equal(rules.advanceReasonLabels["passed-ball"], "捕逸・暴投");
  for (const [count, from, to, chain] of [[1,"first","second","2-6"], [2,"second","third","2-5"], [3,"third","home","2-1"]]) {
    const before = rules.applyPitch(makeWalkGame(count).state, "ball");
    const id = before.game.runners[from].id;
    const safe = rules.moveRunnerToDestination(before, from, to, reason);
    assert.match(rules.explainAtBat(safe.scoreLog[0]).moves.at(-1),word);
    const label = reason === "wild-pitch" ? chain.replace("-", "E-") : chain + "E";
    const error = rules.applyThrowError(safe, label, to, id);
    const out = to === "home" ? rules.applyHomeRunnerOut(safe, from, chain + " T.O", id)
      : rules.applyFieldOut(safe, to, chain + " T.O", to, false, false);
    for (const [play, code, outs] of [[safe,marker,0], [error,label,0], [out,chain + " T.O",1]]) {
      const saved = rules.confirmPlateAppearance(play);
      const marks = geometry.scoreDisplayMarks(saved.scoreLog[0].marks);
      const linked = marks.filter(m => m.timing);
      assert.deepEqual(linked.map(m => [m.text,m.area,m.timing]), [[code,to,1]]);
      assert.equal(geometry.getScoreMarkVisual(linked[0]).lines.map(l => l.text).join(""), code === "P" ? "PB" : code.replace(" T.O","TO"));
      assert.equal(saved.game.outs, outs);
      assert.equal(saved.game.ownScore, Number(!outs && to === "home"));
      assert.equal(saved.plate.steps[0].timing, 1);
      assert.equal(saved.plate.steps[0].pitch, 1);
      assert.equal(rules.battingTotals(saved.scoreLog).steals,0);
      assert.equal(rules.battingTotals(saved.scoreLog).rbi,0);
      if (to === "home" && !outs) {
        assert.equal(rules.pitchingTotals(saved,"own").sum.earned, Number(play === safe && marker === "WP"));
      }
    }
    if (to !== "home") {
      const extra = to === "second" ? "third" : "home";
      const advanced = rules.moveRunnerToDestination(error, to, extra, "error", undefined, label);
      const saved = rules.confirmPlateAppearance(advanced);
      const marks = geometry.scoreDisplayMarks(saved.scoreLog[0].marks);
      assert.deepEqual(marks.filter(m => m.kind === "note" && (m.area === to || m.area === extra)).map(m => [m.text,m.area,m.timing]),
        [[marker,to,1],[label,extra,undefined]]);
      assert.equal(saved.game.ownScore, Number(extra === "home"));
    }
  }
}

// Keep the result code for stats, and the cause for the reversed K in every
// rendering, including when a later play rebuilds the runner's scorecard.
{
  const strike = applyPitches(clone(data.initialState), ["looking","swinging","swinging"]);
  const pending = rules.moveRunnerToDestination(strike, "batter", "first", "dropped-third-strike");
  assert.equal(pending.game.runners.first.scoreCard.droppedStrikeCause, undefined);
  const undecided = rules.buildCurrentScoreCellMarks(pending).find(m => m.text === "振逃");
  assert.equal(undecided.droppedStrikeCause, undefined);
  assert.equal(geometry.getScoreMarkVisual(undecided).lines.length, 1);
  const safe = rules.setDroppedStrikeCause(pending, "PB");
  const error = rules.setDroppedStrikeError(safe,true);
  const reset = rules.setDroppedStrikeError(error,false);
  const out = rules.applyFieldOut(error,"batter","2-3","first");
  const wp = rules.setDroppedStrikeCause(safe,"WP");
  const thrown = rules.setDroppedStrikeCause(wp,"2E-3");
  for (const [play, cause, word] of [[safe,"PB",/捕逸/], [error,"2-3E",/捕球エラー/], [reset,"PB",/捕逸/],
      [wp,"WP",/暴投/], [thrown,"2E-3",/悪送球/], [out,undefined,/アウト/]]) {
    const saved = JSON.parse(JSON.stringify(confirmLoggedPlate(play)));
    const card = saved.scoreLog[0];
    const mark = card.marks.find(m => m.text === "振逃" || m.text === "K 2-3");
    assert.equal(mark.droppedStrikeCause,cause);
    assert.match(rules.explainAtBat(card).play,word);
    assert.equal(saved.game.earnedRunState.outs, Number(cause !== "WP"));
    const lines = geometry.getScoreMarkVisual(mark).lines;
    assert.equal(Boolean(lines[0].reversedK),Boolean(cause));
    assert.equal(lines[1].text,cause || "2-3");
    assert.equal(rules.battingTotals(saved.scoreLog).strikeouts,1);
    assert.equal(rules.battingTotals(saved.scoreLog).hits,0);
    assert.equal(rules.pitchingTotals(saved,"own").sum.strikeouts,1);
    assert.equal(saved.game.outs, Number(!cause));
    if (cause) {
      const later = rules.advanceRunner(saved,"first","steal");
      assert.equal(later.scoreLog[0].marks.find(m => m.text === "振逃").droppedStrikeCause,cause);
    }
  }
}

// A choice is provisional until all throws, errors and outs have been judged.
{
  function contact({ bunt = false, fielder = "5", leadSafe = false, runners = 1, outs = 0 } = {}) {
    const state = makeWalkGame(runners).state;
    state.game.outs = outs;
    state.plate = { ...rules.addDelivery(state), bunt, ...(leadSafe && { leadSafeFielder: fielder }) };
    return rules.advanceRunner(state, "batter", "hit", fielder);
  }
  const result = e => e.marks.find(m => m.kind === "result" || m.kind === "fielderOut" || m.kind === "hitLocation");
  const display = e => geometry.getScoreMarkVisual(result(e));
  const stats = e => {
    const { appearances, atBats, hits, sacrificeBunts } = rules.battingTotals([e]);
    return [appearances, atBats, hits, sacrificeBunts];
  };
  const atFirst = { source:"batter", destination:"first", resultLabel:"5-3", flyOut:false };
  const atSecond = { source:"second", destination:"second", resultLabel:"5-4" };
  for (const bunt of [false, true]) {
    const play = contact({ bunt, leadSafe:true });
    const entry = rules.buildScoreLogEntry(play);
    assert.equal(result(entry).text,"5FC");
    assert.equal(entry.hitType,"");
    assert.deepEqual(stats(entry), [1,1,0,0]);
    assert.match(rules.explainAtBat(entry).play, /野手選択/);
    assert.equal(play.game.runners.first.scoreCard.hitLocation,"5");
    const saved = confirmLoggedPlate(rules.classifyCurrentPlay(play));
    assert.equal(saved.game.runners.first.scoreCard.result,"5FC");
    const later = rules.advanceRunner(saved, "first", "steal");
    const laterEntry = rules.refreshScoreLogWithRunners(later).scoreLog[1];
    assert.equal(result(laterEntry).text, "5FC");
    assert.deepEqual(stats(laterEntry), [1,1,0,0]);
    assert(!rules.buildScoreLogEntry(play, [], true).marks.some(m => m.text.endsWith("FC")));
    const relay = rules.formatBasePlay(["5","4","3"],"first","force");
    const out = rules.buildScoreLogEntry(play, [{...atFirst,resultLabel:relay}]);
    assert.equal(result(out).text,"5-4-3");
    assert.equal(Boolean(result(out).sacrificeBunt),bunt);
    const failed = rules.buildScoreLogEntry(play, [atSecond]);
    assert.equal(result(failed).text,"5-");
    assert.deepEqual(stats(failed), [1,1,0,0]);
    if (bunt) assert.deepEqual(display(failed).lines.map(l => l.text),["BH","5-"]);
    const logged = confirmLoggedPlate(rules.applyFieldOut(play,"second","5-4","second"));
    assert.equal(logged.game.runners.first.scoreCard.result,"5-");
    assert.equal(result(logged.scoreLog[1]).text,"5-");
    const hit = rules.buildScoreLogEntry(contact({bunt}));
    assert.deepEqual(stats(hit), [1,1,1,0]);
    assert.equal(display(hit).decoration,"infield");
    if (bunt) assert.match(rules.explainAtBat(hit).play, /バントヒット/);
  }
  const bunt = contact({bunt:true});
  const sac = rules.buildScoreLogEntry(bunt, [atFirst]);
  assert.deepEqual(stats(sac), [1,0,0,1]);
  assert.equal(display(sac).decoration, "sacrificeBunt");
  assert.equal(result(sac).text, "5-3");
  const error = rules.applyThrowError(bunt,"5-3E","first");
  const saved = confirmLoggedPlate(error);
  assert.equal(display(saved.scoreLog[1]).decoration, "sacrificeBunt");
  assert.equal(saved.game.runners.first.scoreCard.sacrificeBunt,true);
  const early = makeWalkGame(1).state;
  early.plate.bunt = true;
  for (const hit of [early,bunt]) {
    const e = rules.buildScoreLogEntry(rules.applyInitialFieldError(hit,"5"),[],true);
    assert.equal(display(e).decoration, "sacrificeBunt");
    assert.equal(result(e).text,"5E");
  }
  const caught = rules.buildScoreLogEntry(bunt,[{ source:"batter", resultLabel:"5", flyOut:true }]);
  assert.deepEqual(display(caught).lines.map(l => l.text),["BH","5"]);
  assert.equal(display(caught).decoration,"buntFly");
  for (const params of [{outs:2},{runners:0}]) {
    const ordinary = rules.buildScoreLogEntry(contact({bunt:true,...params}), [atFirst]);
    assert.deepEqual(stats(ordinary), [1,1,0,0]);
  }
  const squeeze = contact({bunt:true,leadSafe:true,fielder:"3",runners:3});
  const squeezeSaved = confirmLoggedPlate(rules.classifyCurrentPlay(squeeze));
  const squeezeEntry = squeezeSaved.scoreLog[3];
  assert.equal(result(squeezeEntry).text, "3FC");
  assert.equal(display(squeezeEntry).decoration, "sacrificeBunt");
  assert.equal(rules.battingTotals(squeezeSaved.scoreLog).rbi, 1);
  assert.deepEqual(stats(squeezeEntry), [1,0,0,1]);
  const infield = contact({fielder:"6"});
  const third = rules.moveRunnerToDestination(infield, "second", "third", "hit");
  const thirdTag = { source:"third", destination:"third", resultLabel:"6-5 T.O" };
  assert.deepEqual(stats(rules.buildScoreLogEntry(third, [thirdTag])), [1,1,1,0]);
  assert.equal(rules.applyFieldOut(third,"third","6-5 T.O","third").game.runners.first.scoreCard.hitLocation,"6");
  for (const fielder of ["8","8+","6・4","7・8"]) {
    const play = contact({fielder,leadSafe:true});
    play.plate.leadSafeFielder = "4";
    assert.deepEqual(stats(rules.buildScoreLogEntry(play)), [1,1,1,0]);
    const forced = rules.buildScoreLogEntry(play,[{ ...atSecond, resultLabel:"8-4" }]);
    assert.deepEqual(stats(forced), [1,1,0,0]);
    assert.equal(result(forced).text,"8-");
    assert.equal(rules.applyFieldOut(play,"second","8-4","second").game.runners.first.scoreCard.result, "8-");
    const extra = rules.moveRunnerToDestination(play,"second","third","hit");
    const tag = {source:"third", destination:"third", resultLabel:"8-5 T.O"};
    assert.deepEqual(stats(rules.buildScoreLogEntry(extra,[tag])), [1,1,1,0]);
    const retired = rules.applyFieldOut(extra,"third","8-5 T.O","third");
    assert.equal(retired.game.runners.first.scoreCard.hitLocation,fielder);
  }
}

// A declared walk is a first-base award, not a fourth ball or a pitch.
{
  const declare = s => rules.moveRunnerToDestination(s, "batter", "first", "intentional-walk");
  const initial = clone(data.initialState);
  initial.game.currentOpponentPitcherJerseyNumber = "11";
  for (const pitches of [[], ["ball", "swinging"], ["ball", "ball", "ball", "looking", "foul"]]) {
    const before = pitches.reduce((s, type) => rules.confirmPlateAppearance(rules.applyPitch(s, type)), initial);
    const pending = declare(before);
    assert.deepEqual([pending.plate.result, pending.game.balls, pending.game.strikes], ["IB", 0, 0]);
    assert.deepEqual(pending.plate.pitches, before.plate.pitches);
    assert.equal(pending.game.runners.first.scoreCard.result, "IB");
    assert.equal(declare(pending), pending);
    const saved = JSON.parse(JSON.stringify(confirmLoggedPlate(pending)));
    const entry = saved.scoreLog[0];
    assert.equal(entry.pitchOwners.length, pitches.length);
    assert.equal(entry.marks.filter(m => m.kind === "pitch").length, pitches.length);
    assert(entry.marks.some(m => m.kind === "result" && m.text === "IB" && m.area === "first"));
    assert(entry.marks.some(m => m.kind === "advance" && m.area === "first" && m.nonHit));
    assert.match(rules.explainAtBat(entry).play, /申告敬遠/);
    const stats = rules.pitchingTotals(saved, "own");
    assert.equal(stats.estimated, false);
    const pitcher = stats.rows.get("11");
    assert.deepEqual([pitcher.total, pitcher.batters, pitcher.walks], [pitches.length, 1, 1]);
  }
  const loaded = confirmLoggedPlate(declare(makeWalkGame(3).state));
  assert.deepEqual([loaded.game.ownScore, rules.battingTotals(loaded.scoreLog).rbi,
    rules.pitchingTotals(loaded,"own").sum.earned], [1, 1, 1]);
  assert.match(rules.explainAtBat(loaded.scoreLog[0], 0, loaded.scoreLog).moves.at(-1), /申告敬遠.*押し出し/);
  for (const runner of loaded.scoreLog.slice(0, 3)) {
    assert(!geometry.scoreDisplayMarks(runner.marks).some(m => m.text === "IB"));
  }
  // A pitching change immediately before the declaration adds no pitch.
  for (const balls of [1, 2]) {
    const first = applyPitches(initial, Array(balls).fill("ball"));
    first.game.currentOpponentPitcherJerseyNumber = "22";
    const saved = confirmLoggedPlate(declare(first));
    const stats = rules.pitchingTotals(saved, "own");
    assert.equal(stats.sum.total, balls);
    assert.equal(stats.rows.get(balls === 2 ? "11" : "22").walks, 1);
    assert.equal(rules.getPitcherChanges(saved, "own").get(rules.getScoreLogKey(saved.scoreLog[0]))[0].afterPitch, balls);
  }
}

{
  const { state, preAtBatSnapshots } = makeWalkGame(12);
  assert.equal(state.game.ownScore, 9);
  assert.equal(state.game.inningPlateIndex, 12);
  assert.equal(state.scoreLog.length, 12);
  assert.equal(new Set(state.scoreLog.map(rules.getScoreLogKey)).size, 12);
  assert.equal(rules.getLatestScoreLogEntries(state.scoreLog).length, 12);
  assert.equal(rules.recountScoresFromLog(state.scoreLog).own, 9);
  assert.deepEqual(rules.getScorebookColumns(state.scoreLog, 9).slice(0, 3), [
    { inning: 1, column: 0 }, { inning: 1, column: 1 }, { inning: 2, column: 0 }
  ]);
  assert.deepEqual(state.scoreLog.slice(9).map((entry) => entry.inningPlateIndex), [9, 10, 11]);

  const originalFirst = state.scoreLog[0];

  // A correction appended for the first appearance must not receive a later runner's run.
  const olderCorrection = { ...clone(state), scoreLog: [...state.scoreLog, clone(originalFirst)] };
  assert.equal(olderCorrection.game.runners.third.battingOrder, 1);
  const withRun = rules.moveRunnerToDestination(olderCorrection, "third", "home", "steal");
  assert.equal(withRun.game.ownScore, 10);
  assert.equal(rules.recountScoresFromLog(withRun.scoreLog).own, 10);
  assert.deepEqual(withRun.scoreLog[12], originalFirst);
  assert.equal(withRun.scoreLog[9].marks.some((mark) => mark.kind === "score"), true);
}

{
  // Redo the first batter's second appearance, as correction mode does.
  // Home runs isolate cell replacement from the existing runner-replay limitation.
  let state = clone(data.initialState);
  state.game.inningPlateIndex = 0;
  const preAtBatSnapshots = [];
  for (let i = 0; i < 10; i += 1) {
    preAtBatSnapshots.push(snapshotState(state));
    state = confirmLoggedPlate(rules.applyHomeRun(state));
  }
  const originalFirst = state.scoreLog[0];
  const originalSecond = state.scoreLog[9];
  const correctionState = { ...clone(preAtBatSnapshots[9]), scoreLog: clone(state.scoreLog) };
  assert.equal(rules.getCurrentScoreLogKey(correctionState), rules.getScoreLogKey(originalSecond));
  const revised = confirmLoggedPlate(applyPitches(correctionState, ["strike", "strike", "strike"]));
  const latest = rules.getLatestScoreLogEntries(revised.scoreLog);
  assert.equal(latest.length, 10);
  assert.equal(latest.find(({ entry }) => rules.getScoreLogKey(entry) === rules.getScoreLogKey(originalFirst)).index, 0);
  assert.equal(latest.find(({ entry }) => rules.getScoreLogKey(entry) === rules.getScoreLogKey(originalSecond)).index, 10);
  assert.equal(rules.recountScoresFromLog(revised.scoreLog).own, 9);
}

{
  // If this inning starts with the 7th batter, wrapping 9 -> 1 is still the first column.
  const { state } = makeWalkGame(10, 7);
  assert.deepEqual(state.scoreLog.slice(0, 9).map((entry) => entry.battingOrder), [7, 8, 9, 1, 2, 3, 4, 5, 6]);
  assert.equal(rules.getScorebookColumn(state.scoreLog[3].inningPlateIndex), 0);
  assert.equal(rules.getScorebookColumn(state.scoreLog[9].inningPlateIndex), 1);
  let next = state;
  for (let i = 0; i < 3; i += 1) next = confirmLoggedPlate(applyPitches(next, ["strike", "strike", "strike"]));
  assert.equal(next.game.half, "裏");
  assert.equal(next.game.inningPlateIndex, 0);
  assert.equal(rules.recountScoresFromLog(next.scoreLog).own, 7);
  // An ordinary pitch/confirm does not consume an appearance.
  next = rules.confirmPlateAppearance(rules.applyPitch(next, "ball"));
  assert.equal(next.game.inningPlateIndex, 0);
}

{
  // Migrate an old (pre-index) save without losing either of the same-inning turns.
  const record = makeWalkGame(12);
  record.state.scoreLog.push(clone(record.state.scoreLog[0]));
  record.preAtBatSnapshots.push(clone(record.preAtBatSnapshots[0]));
  const legacy = JSON.parse(JSON.stringify(record, (key, value) =>
    key === "inningPlateIndex" || key === "scoreLogKey" ? undefined : value
  ));
  const upgraded = rules.upgradeLegacyScoreLogRecord(legacy);
  assert.equal(upgraded.state.scoreLog.length, 13);
  assert.equal(rules.getLatestScoreLogEntries(upgraded.state.scoreLog).length, 12);
  assert.equal(upgraded.state.scoreLog[12].inningPlateIndex, 0);
  assert.equal(upgraded.state.game.inningPlateIndex, 12);
  assert.equal(upgraded.currentAtBatStartSnapshot.game.inningPlateIndex, 12);
  assert.equal(upgraded.preAtBatSnapshots[9].game.inningPlateIndex, 9);
  assert.equal(rules.recountScoresFromLog(upgraded.state.scoreLog).own, 9);
  assert.equal(upgraded.state.game.runners.third.scoreLogKey, rules.getScoreLogKey(upgraded.state.scoreLog[9]));
  assert.equal(rules.upgradeLegacyScoreLogRecord(upgraded), upgraded);
  assert.equal(legacy.state.game.inningPlateIndex, undefined);
}


// v165 keeps the semantic codes for old games and statistics, but updates the ink.
{
  const glyph = (text, kind = "result", extra = {}) => geometry.getScoreMarkVisual({ kind, text, area: "first", ...extra });
  const ink = (...args) => glyph(...args).lines.map(l => l.text);
  assert.deepEqual(ink("HP"), ["DB"]);
  assert.deepEqual(ink("IF"), ["IF2"]);
  assert.deepEqual(ink("P","note"), ["PB"]);
  for (const chain of ["1-6", "2-6", "2-4", "1-4", "1-3-6", "2-4-6-5"]) {
    assert.deepEqual(ink("CS "+chain,"fielderOut"), ["ST", chain+" T.O."]);
  }
  assert.deepEqual(ink("CS","fielderOut"), ["ST"]);
  assert.equal(glyph("SK","fielderOut").decoration,"swing");
  assert.equal(glyph("K","fielderOut").decoration,undefined);
  assert.equal(glyph("振逃").lines[0].reversedK,true);
  assert.deepEqual(ink("K 2-3","fielderOut"), ["K","2-3"]);
  assert(!glyph("K 2-3","fielderOut").lines[0].reversedK);
  assert.equal(glyph("6-3","fielderOut",{grounder:true}).decoration,"ground");
  assert.deepEqual(ink("9","fielderOut",{flyOut:true,flyThrow:true}),["9-"]);
  assert.deepEqual(ink("9-2 T.O","fielderOut",{flyThrow:true}),["9-2"]);
  assert.deepEqual(ink("9-2 T.O","fielderOut"),["9-2","TO"]);
  assert.deepEqual(ink("1-3 T.O","fielderOut",{pickoff:true}),["1-3","TO"]);
  assert.deepEqual(ink("2-6 T.O","fielderOut",{timing:1}),["2-6","TO"]);
  for (const [area,dest,chain] of [["first","second","1-3"],["second","third","1-4"],
      ["second","third","1-6"],["third","home","1-5"]]) {
    const out = {kind:"fielderOut",text:chain+" T.O",area,pickoff:true,timing:2};
    const shown = geometry.scoreDisplayMarks([out])[0];
    assert.deepEqual(shown,{...out,area:dest});
    const [placed] = geometry.layoutScoreMarks([shown], "", [], []);
    assert.deepEqual(placed.lines.map(line=>line.text), [chain,"TO"]);
    assert(placed.timing.y < placed.lines[0].y && placed.lines[0].y < placed.lines[1].y);
    assert.equal(out.area,area);
    assert.equal(geometry.scoreDisplayMarks([{...out,pickoff:false}])[0].area,area);
  }
  const notes = (area,...labels) => geometry.scoreDisplayMarks(labels.map(text=>({kind:"note",area,text}))).map(m=>m.text);
  for (const code of ["B","HP","IF"]) {
    assert.deepEqual(notes("second",code,"(2)"),["(2)"]);
    assert.deepEqual(notes("home",code,"④"),["④"]);
  }
  for (const code of ["S","DS","TS","P","BK"]) assert.deepEqual(notes("second",code,"(3)"),[code]);
  for (const code of ["振逃","B","HP","IF","6E","6-3E","6-"]) {
    assert(geometry.isNonHitAdvance({kind:"advance",text:"",area:"first"},[{kind:"result",text:code}]));
  }
  assert.deepEqual(geometry.FIRST_BASE_LINE,{x1:856, y1:834, x2:1180, y2:510});
}

// Later-play progress geometry: the batting order is a display annotation, not a play ID.
function laterAdvanceMarks(marks) {
  return marks.filter((mark) => mark.kind === "advance" && mark.arrow);
}

function laterAdvancePath(marks) {
  return geometry.buildLaterAdvancePathD(laterAdvanceMarks(marks).map((mark) => ({
    area: mark.area, group: mark.playGroup
  })));
}

function countPathCommand(path, command) {
  return path.split(" ").filter((token) => token === command).length;
}

{
  let { state } = makeWalkGame(1);
  const firstSteal = rules.moveRunnerToDestination(state, "first", "second", "steal");
  const firstAdvance = firstSteal.game.runners.second.scoreAdvances.at(-1);
  assert.equal(laterAdvancePath(firstSteal.scoreLog[0].marks), "");
  assert.equal(firstAdvance.byBattingOrder, 2);

  // The first steal is confirmed, and another play happens with the same batter.
  state = rules.confirmPlateAppearance(rules.refreshScoreLogWithRunners(firstSteal));
  assert.equal(state.game.battingOrder, 2);
  assert.equal(state.plate.confirmedPlayCount, 1);
  const secondSteal = rules.moveRunnerToDestination(state, "second", "third", "steal");
  const runner = secondSteal.game.runners.third;
  const secondAdvance = runner.scoreAdvances.at(-1);
  assert.equal(secondAdvance.byBattingOrder, 2);
  assert.notEqual(secondAdvance.playGroup, firstAdvance.playGroup);

  const liveMarks = rules.buildRunnerScoreCellMarks(runner, null, "third");
  const logMarks = secondSteal.scoreLog[0].marks;
  assert.deepEqual(laterAdvanceMarks(logMarks), laterAdvanceMarks(liveMarks));
  assert.deepEqual(liveMarks.filter((mark) => mark.kind === "note" && mark.text === "(2)").map((mark) => mark.area), ["second", "third"]);
  const path = laterAdvancePath(liveMarks);
  assert.equal(path, "");
  assert.equal(countPathCommand(path, "M"), 0);
  assert.equal(countPathCommand(path, "Q"), 0);
  assert.equal(laterAdvancePath(logMarks), path);

  // Saved/resumed state must keep the same play identity: a third confirmed advance
  // to home remains separate without adding a stroke.
  const resumed = JSON.parse(JSON.stringify(rules.confirmPlateAppearance(secondSteal)));
  assert.equal(resumed.plate.confirmedPlayCount, 2);
  const scored = rules.moveRunnerToDestination(resumed, "third", "home", "steal");
  const scoredMarks = scored.scoreLog[0].marks;
  assert.equal(scored.game.ownScore, 1);
  assert.equal(new Set(laterAdvanceMarks(scoredMarks).map((mark) => mark.playGroup)).size, 3);
  assert.equal(countPathCommand(laterAdvancePath(scoredMarks), "M"), 0);
  assert.equal(countPathCommand(laterAdvancePath(scoredMarks), "Q"), 0);
  assert.equal(scoredMarks.filter((mark) => mark.kind === "note" && mark.text === "(2)" && mark.area === "home").length, 0);
}

{
  const { state } = makeWalkGame(1);
  // One play moving two bases: one continuous bent line, with one origin annotation.
  const jumped = rules.moveRunnerToDestination(state, "first", "third", "hit");
  const firstMove = rules.moveRunnerToDestination(state, "first", "second", "hit");
  const twoMovesBeforeConfirm = rules.moveRunnerToDestination(firstMove, "second", "third", "hit");
  for (const next of [jumped, twoMovesBeforeConfirm]) {
    const marks = rules.buildRunnerScoreCellMarks(next.game.runners.third, null, "third");
    assert.equal(new Set(laterAdvanceMarks(marks).map((mark) => mark.playGroup)).size, 1);
    assert.equal(laterAdvancePath(marks), "M 1180 476 V 214 Q 1180 134 1100 134 H 820");
    assert.equal(laterAdvancePath(next.scoreLog[0].marks), laterAdvancePath(marks));
    assert.equal(countPathCommand(laterAdvancePath(marks), "M"), 1);
    assert.equal(countPathCommand(laterAdvancePath(marks), "Q"), 1);
    assert.deepEqual(marks.filter((mark) => mark.kind === "note" && mark.text === "(2)").map((mark) => mark.area), ["third"]);
  }
  // A two-base play followed by a confirmed, separate move home leaves just the first bend.
  const scored = rules.moveRunnerToDestination(rules.confirmPlateAppearance(jumped), "third", "home", "steal");
  assert.equal(countPathCommand(laterAdvancePath(scored.scoreLog[0].marks), "M"), 1);
  assert.equal(countPathCommand(laterAdvancePath(scored.scoreLog[0].marks), "Q"), 1);
}

{
  const { state } = makeWalkGame(1);
  const firstSteal = rules.moveRunnerToDestination(state, "first", "second", "steal");
  // Same at-bat after a confirmed pitch: a new play, same printed batting order.
  const pitchConfirmed = rules.confirmPlateAppearance(rules.applyPitch(rules.confirmPlateAppearance(firstSteal), "ball"));
  const next = rules.moveRunnerToDestination(pitchConfirmed, "second", "third", "steal");
  assert.equal(pitchConfirmed.plate.confirmedPlayCount, 2);
  assert.equal(new Set(laterAdvanceMarks(next.scoreLog[0].marks).map((mark) => mark.playGroup)).size, 2);

  // A rewind restores the pre-input group as well as the runner; it does not create
  // a phantom third group if the user repeats the canceled play.
  const rewound = clone(pitchConfirmed);
  const replay = rules.moveRunnerToDestination(rewound, "second", "third", "steal");
  assert.deepEqual(laterAdvanceMarks(replay.scoreLog[0].marks), laterAdvanceMarks(next.scoreLog[0].marks));
}

{
  // When the next batter comes up, the per-at-bat counter resets; the identity still
  // changes, so adjacent previous-batter and next-batter moves are not joined.
  let { state } = makeWalkGame(1);
  state = rules.confirmPlateAppearance(rules.moveRunnerToDestination(state, "first", "second", "steal"));
  const firstGroup = state.game.runners.second.scoreAdvances.at(-1).playGroup;
  state = confirmLoggedPlate(applyPitches(state, ["strike", "strike", "strike"]));
  assert.equal(state.game.battingOrder, 3);
  assert.equal(state.plate.confirmedPlayCount ?? 0, 0);
  const next = rules.moveRunnerToDestination(state, "second", "third", "steal");
  assert.notEqual(next.game.runners.third.scoreAdvances.at(-1).playGroup, firstGroup);
  assert.equal(countPathCommand(laterAdvancePath(next.scoreLog[0].marks), "M"), 0);
}

{
  // Legacy saves only include the batter order. Keep their prior grouping and labels,
  // rather than inventing event boundaries that cannot be recovered.
  const runner = makeRunner("legacy", 1, [
    { destination: "first", reason: "walk" },
    { destination: "second", reason: "steal", laterPlay: true, byBattingOrder: 2 },
    { destination: "third", reason: "steal", laterPlay: true, byBattingOrder: 2 }
  ]);
  const marks = rules.buildRunnerScoreCellMarks(runner, null, "third");
  assert.deepEqual(laterAdvanceMarks(marks).map((mark) => mark.playGroup), [2, 2]);
  assert.equal(countPathCommand(laterAdvancePath(marks), "M"), 1);
  assert.equal(countPathCommand(laterAdvancePath(marks), "Q"), 1);
  assert.deepEqual(marks.filter((mark) => mark.kind === "note" && mark.text === "(2)").map((mark) => mark.area), ["third"]);

  // New play IDs never accidentally join old numeric groups under the same batter.
  const mixed = clone(runner);
  mixed.scoreAdvances[2].playGroup = "play:own-1-0-2:1";
  const mixedMarks = rules.buildRunnerScoreCellMarks(mixed, null, "third");
  assert.equal(countPathCommand(laterAdvancePath(mixedMarks), "M"), 0);
  assert.equal(countPathCommand(laterAdvancePath(mixedMarks), "Q"), 0);
}

{
  // Only passed bases receive a rounded bend. The home arrow stops before the RBI.
  const g = "play:test:0";
  assert.equal(countPathCommand(geometry.buildLaterAdvancePathD([{area:"third", group:g},{area:"home", group:g}]), "Q"), 1);
  assert.equal(geometry.buildLaterAdvancePathD([{area:"second"},{area:"third"}]), "");
  assert.equal(geometry.buildLaterAdvancePathD([{area: "third", group: g}]),
    "");
  assert.equal(geometry.buildLaterAdvancePathD([{area: "home", group: g}]),
    "");
  assert.equal(geometry.buildLaterAdvancePathD([{area: "second", group: g}, {area: "third", group: g}, {area: "home", group: g}]),
    "M 1180 476 V 214 Q 1180 134 1100 134 H 612 Q 532 134 532 214 V 542 m -34 -36 l 34 36 34 -36");

  const { state } = makeWalkGame(1);
  const scored = rules.moveRunnerToDestination(state, "first", "home", "hit");
  assert.equal(laterAdvanceMarks(scored.scoreLog[0].marks).length, 3);
  assert.equal(laterAdvancePath(scored.scoreLog[0].marks),
    "M 1180 476 V 214 Q 1180 134 1100 134 H 612 Q 532 134 532 214 V 542 m -34 -36 l 34 36 34 -36");
}

// A steal explicitly marked out must not be displayed or counted as a success.
{
  assert.equal(rules.runnerThrowOrigin(false, "steal", "2"), "2");
  assert.equal(rules.runnerThrowOrigin(true, "steal", "1"), "1");
  assert.equal(rules.runnerThrowOrigin(false, "passed-ball"), "2");
  for (const [pitched, receiver, chain] of [[false,"6","1-6"],[false,"4","1-4"],[true,"6","2-6"],[true,"4","2-4"]]) {
    const start = rules.runnerThrowOrigin(pitched, "steal");
    const label = rules.formatCaughtStealingResultLabel(rules.coverSequence([], receiver, start));
    assert.equal(label, "CS "+chain);
    const onFirst = makeWalkGame(1).state;
    const play = rules.moveRunnerToDestination(pitched ? rules.applyPitch(onFirst,"ball") : onFirst,"first","second","steal");
    const saved = rules.confirmPlateAppearance(rules.applyFieldOut(play, "second", label, "second"));
    const marks = saved.scoreLog[0].marks.filter(mark => mark.area === "second");
    assert.equal(marks.length,1);
    assert.equal(marks[0].kind,"fielderOut");
    assert.equal(marks[0].text,label);
    assert.equal(saved.game.outs,1);
    assert.equal(saved.game.balls,pitched ? 1 : 0);
    const [placed] = geometry.layoutScoreMarks(marks,"",[],[]);
    assert.equal(placed.area,"second");
    assert.deepEqual(placed.lines.map(l=>l.text), ["ST",chain+" T.O."]);
    assert(placed.lines[0].y < placed.lines[1].y);
  }
  assert.equal(rules.formatCaughtStealingResultLabel(), "CS");
  assert.equal(rules.formatCaughtStealingResultLabel(["2"]), "CS");
  assert.equal(rules.formatCaughtStealingResultLabel(["2", "6"]), "CS 2-6");
  assert.equal(rules.formatCaughtStealingResultLabel(["2", "?"]), "CS");
  const { state } = makeWalkGame(1);
  const moved = rules.moveRunnerToDestination(state, "first", "second", "steal");
  const runner = moved.game.runners.second;
  const preview = rules.buildRunnerScoreCellMarks(runner, {
    source: "second", destination: "second", outNumber: 1, resultLabel: "CS 2-6"
  }, "second", moved);
  assert(preview.some((mark) => mark.kind === "fielderOut" && mark.area === "second" && mark.text === "CS 2-6"));
  assert(preview.some((mark) => mark.kind === "out" && mark.text === "I"));
  assert(!preview.some((mark) => mark.area === "second" && (mark.kind === "advance" || mark.kind === "note")));
  assert(preview.some((mark) => mark.kind === "advance" && mark.area === "first"));
  const next = rules.applyFieldOut(moved, "second", "CS 2-6", "second");
  assert.equal(next.game.runners.second, null);
  assert.equal(next.game.outs, 1);
  assert.deepEqual(next.scoreLog[0].marks, preview);
  assert(!rules.isCurrentBatterPlateAppearanceComplete(next));

  // A successful prior steal remains S; a subsequent failed steal is CS.
  const confirmed = rules.confirmPlateAppearance(moved);
  const thirdAttempt = rules.moveRunnerToDestination(confirmed, "second", "third", "steal");
  const thirdOut = rules.applyFieldOut(thirdAttempt, "third", "CS", "third");
  const marks = thirdOut.scoreLog[0].marks;
  assert(marks.some((mark) => mark.kind === "note" && mark.area === "second" && mark.text === "S"));
  assert(marks.some((mark) => mark.kind === "advance" && mark.area === "second"));
  assert(marks.some((mark) => mark.kind === "fielderOut" && mark.area === "third" && mark.text === "CS"));
  assert(!marks.some((mark) => mark.area === "third" && (mark.kind === "advance" || mark.kind === "note")));

  // A runner tagged out after a confirmed steal is not relabelled CS.
  const tagOut = rules.applyFieldOut(confirmed, "second", "6 T.O", "second");
  assert(tagOut.scoreLog[0].marks.some((mark) => mark.kind === "note" && mark.area === "second" && mark.text === "S"));
  assert(!tagOut.scoreLog[0].marks.some((mark) => mark.text.startsWith("CS")));
}

{
  // When the app tentatively writes a run at home, a later OUT verdict must also
  // remove the run from the scorebook, including when the saved score is recounted.
  const { state } = makeWalkGame(1);
  const third = rules.confirmPlateAppearance(rules.moveRunnerToDestination(state, "first", "third", "hit"));
  const runner = third.game.runners.third;
  const home = rules.moveRunnerToDestination(third, "third", "home", "steal");
  assert.equal(home.game.ownScore, 1);
  assert.equal(rules.recountScoresFromLog(home.scoreLog).own, 1);
  assert.equal(home.scoreLog[0].runnerId, runner.id);
  const preview = rules.buildHomeRunnerOutMarks(home.scoreLog[0].marks, "CS", 1, home);
  const caught = rules.applyHomeRunnerOut(home, "third", "CS", runner.id);
  assert.equal(caught.game.ownScore, 0);
  assert.equal(caught.game.outs, 1);
  assert.equal(rules.recountScoresFromLog(caught.scoreLog).own, 0);
  assert.deepEqual(caught.scoreLog[0].marks, preview);
  assert(caught.scoreLog[0].marks.some((mark) => mark.kind === "fielderOut" && mark.area === "home" && mark.text === "CS"));
  assert(!caught.scoreLog[0].marks.some((mark) => mark.kind === "score" || (mark.area === "home" && mark.kind === "advance")));
  assert(caught.scoreLog[0].marks.some((mark) => mark.kind === "advance" && mark.area === "third"));
  assert.equal(rules.recountScoresFromLog(home.scoreLog).own, 1, "Safe / undo snapshot remains unmodified");
}

// Classify only distinct runners stealing one base each in the same confirmed play.
{
  const stealNotes = (entry) => entry.marks.filter((mark) => mark.kind === "note" && ["S", "DS", "TS"].includes(mark.text));
  const { state } = makeWalkGame(2);
  const double = rules.moveRunnerToDestination(state, "first", "second", "steal");
  const raw = clone(double);
  const classified = rules.classifyCurrentPlaySteals(double);
  assert.deepEqual(double, raw, "Live preview must not mutate the original state");
  assert.equal(classified.scoreLog.length, 2);
  assert.equal(rules.battingTotals(classified.scoreLog).steals, 2);
  assert.deepEqual(classified.scoreLog.map(stealNotes).map((notes) => notes.map((mark) => [mark.text, mark.area])), [
    [["DS", "third"]], [["DS", "second"]]
  ]);
  for (const base of ["second", "third"]) {
    const runner = classified.game.runners[base];
    assert.equal(runner.scoreAdvances.at(-1).reason, "steal");
    assert.equal(runner.scoreAdvances.at(-1).stealLabel, "DS");
    assert(rules.buildRunnerScoreCellMarks(runner, null, base).some((mark) => mark.kind === "note" && mark.text === "DS"));
  }
  assert.deepEqual(rules.refreshScoreLogWithRunners(classified).scoreLog, classified.scoreLog);
  assert.equal(rules.classifyCurrentPlaySteals(classified), classified, "Do not relabel an already classified play");

  // Later movement and serialization must retain the already confirmed DS on both cells.
  const saved = JSON.parse(JSON.stringify(rules.confirmPlateAppearance(classified)));
  const later = rules.moveRunnerToDestination(saved, "third", "home", "steal");
  assert.deepEqual(stealNotes(later.scoreLog[0]).map((mark) => mark.text), ["DS", "S"]);
  assert.deepEqual(stealNotes(later.scoreLog[1]).map((mark) => mark.text), ["DS"]);
  assert.equal(rules.recountScoresFromLog(later.scoreLog).own, 1);

  // Separate confirmations during one at-bat are independent steals, not DS.
  const lead = rules.moveRunnerToDestination(state, "second", "third", "steal");
  const leadConfirmed = rules.confirmPlateAppearance(rules.classifyCurrentPlaySteals(lead));
  const trail = rules.moveRunnerToDestination(leadConfirmed, "first", "second", "steal");
  assert.equal(rules.classifyCurrentPlaySteals(trail), trail);
  assert.deepEqual(trail.scoreLog.map(stealNotes).map((notes) => notes.map((mark) => mark.text)), [["S"], ["S"]]);

  // Two separately dragged runners before the same confirmation still qualify.
  const together = rules.moveRunnerToDestination(lead, "first", "second", "steal");
  assert.deepEqual(rules.classifyCurrentPlaySteals(together).scoreLog.map(stealNotes).map((notes) => notes[0].text), ["DS","DS"]);

  // Mixed advances and multi-base movement are ambiguous. A caught
  // stealing on this same play cancels the other runner's steal credit.
  const mixed = rules.moveRunnerToDestination(lead, "first", "second", "passed-ball");
  assert.equal(rules.classifyCurrentPlaySteals(mixed), mixed);
  const pending = [{ source: "third", runnerId: double.game.runners.third.id, destination: "third", resultLabel: "CS" }];
  const unsuccessful = rules.classifyCurrentPlaySteals(double, pending);
  assert.equal(unsuccessful.game.runners.second.scoreAdvances.at(-1).stealLabel, "FC");
  assert.equal(rules.classifyCurrentPlaySteals(double, [], true), double);
  const failed = rules.applyFieldOut(unsuccessful, "third", "CS", "third");
  assert.equal(stealNotes(failed.scoreLog[0]).length, 0);
  assert.equal(rules.battingTotals(failed.scoreLog).steals, 0);
  assert.ok(failed.scoreLog[1].marks.some(m=>m.kind==="note" && m.text==="FC" && m.area==="second"));
  const k = applyPitches(state, ["looking", "looking", "swinging"]);
  const strikeAndRun = rules.classifyCurrentPlay(rules.moveRunnerToDestination(k, "first", "second", "steal"));
  assert.deepEqual(strikeAndRun.scoreLog.map(e=>stealNotes(e)[0].text), ["DS","DS"]);
  assert.equal(rules.battingTotals(confirmLoggedPlate(strikeAndRun).scoreLog).steals, 2);
  const jump = rules.moveRunnerToDestination(state, "first", "third", "steal");
  assert.equal(rules.classifyCurrentPlaySteals(jump), jump);
}

{
  const { state } = makeWalkGame(3);
  const moved = rules.moveRunnerToDestination(state, "first", "second", "steal");
  assert.equal(moved.game.ownScore, 1);
  const triple = rules.classifyCurrentPlaySteals(moved);
  assert.deepEqual(triple.scoreLog.map((entry) => entry.marks.filter((mark) => mark.kind === "note" && mark.text === "TS").map((mark) => mark.area)),
    [["home"], ["third"], ["second"]]);
  assert.equal(rules.battingTotals(triple.scoreLog).steals, 3);
  assert.equal(rules.battingTotals(triple.scoreLog).rbi, 0);
  assert.equal(rules.recountScoresFromLog(triple.scoreLog).own, 1);
  assert.equal(triple.scoreLog[0].marks.filter((mark) => mark.kind === "score").length, 1);
  assert.deepEqual(rules.refreshScoreLogWithRunners(triple).scoreLog, triple.scoreLog);
  const pendingHomeOut = [{ source: "third", runnerId: moved.scoreLog[0].runnerId, destination: "home", resultLabel: "CS" }];
  const attempt = rules.classifyCurrentPlaySteals(moved, pendingHomeOut);
  const out = rules.applyHomeRunnerOut(attempt, "third", "CS", moved.scoreLog[0].runnerId);
  assert.equal(rules.battingTotals(out.scoreLog).steals, 0);
  assert.equal(out.game.ownScore, 0);
  assert.ok(out.scoreLog.slice(1).every(e=>e.marks.some(m=>m.kind==="note" && m.text==="FC")));
  const trail = [{ source:"second", runnerId:moved.game.runners.second.id, destination:"second", resultLabel:"CS 2-4" }];
  const other = rules.classifyCurrentPlay(moved, trail);
  const saved = rules.confirmPlateAppearance(rules.applyFieldOut(other, "second", "CS 2-4", "second"));
  assert.equal(saved.game.ownScore, 1);
  assert.equal(rules.battingTotals(saved.scoreLog).steals, 0);
  assert.ok(saved.scoreLog[0].marks.some(m=>m.kind==="note" && m.area==="home" && m.text==="FC"));
}

// A runner home before a non-force third out can earn a run. A reverse
// force double play allows that run but does not credit the batter an RBI.
{
  const contact = s => ({ ...s, plate: rules.addDelivery(s) });
  const fly = s => confirmLoggedPlate(rules.applyFieldOut(contact(s),"batter","8",undefined,true));
  let s = fly(fly(makeWalkGame(2).state));
  s = rules.confirmPlateAppearance(rules.classifyCurrentPlay(rules.moveRunnerToDestination(s,"first","second","steal")));
  s = rules.advanceRunner(contact(s),"batter","hit","8");
  s = rules.moveRunnerToDestination(s,"third","home","hit");
  s = rules.moveRunnerToDestination(s,"second","home","hit");
  const out = {source:"batter", destination:"second", resultLabel:"8-4 T.O"};
  const finish = (state,outs) => {
    const play = outs.reduce((cur,o)=>rules.applyFieldOut(cur,o.source,o.resultLabel,o.destination),
      rules.classifyCurrentPlay(state,outs));
    const record = rules.refreshScoreLogWithRunners(play);
    record.scoreLog.push(rules.buildScoreLogEntry(state,outs));
    const saved = rules.confirmPlateAppearance(record);
    const pitching = rules.pitchingTotals(saved,"own").sum;
    return [saved.game.ownScore, rules.battingTotals(saved.scoreLog).rbi, pitching.earned];
  };
  assert.deepEqual(finish(s,[out]),[2,2,2]);
  const loaded = fly(makeWalkGame(3).state);
  const runnerId = loaded.game.runners.first.id;
  const ground = rules.advanceRunner(contact(loaded),"batter","hit","6");
  assert.deepEqual(finish(ground,[
    {source:"batter",destination:"first",resultLabel:"6-3"},
    {source:"second",runnerId,destination:"second",resultLabel:"6-3-4 T.O"}
  ]),[1,0,1]);
}

// Fly arcs use the explicit catch decision for new records and retain the
// same interpretation of legacy numeric/F-prefixed catch labels.
{
  for (const [result, flyOut] of [["8", true], ["F5", true], ["6", false], ["6-3", false], ["3A", false]]) {
    const state = clone(data.initialState);
    const pending = [{ source: "batter", resultLabel: result, flyOut }];
    const preview = rules.buildCurrentScoreCellMarks(state, pending);
    const logged = rules.buildScoreLogEntry(state, pending);
    const resolved = rules.applyFieldOut(state, "batter", result, undefined, flyOut);
    const finalized = rules.buildCurrentScoreCellMarks(resolved);
    for (const marks of [preview, logged.marks, finalized]) {
      const mark = marks.find((mark) => mark.kind === "fielderOut" && mark.text === result);
      assert(mark, result);
      assert.equal(Boolean(geometry.getFlyOutArcPath(mark)), flyOut, result);
      assert(marks.some((mark) => mark.kind === "out" && mark.text === "I"));
      assert.equal(marks.filter((mark) => mark.kind === "advance" && mark.area !== "pitch").length, 0);
    }
    assert.deepEqual(finalized, preview);
    assert.deepEqual(JSON.parse(JSON.stringify(logged)).marks, logged.marks);
  }
  assert.equal(geometry.getFlyOutArcPath({ kind: "fielderOut", text: "8" }), "M -76 -96 Q 0 -218 76 -96");
  assert.equal(geometry.getFlyOutArcPath({ kind: "fielderOut", text: "F5" }), "M -118 -96 Q 0 -218 118 -96");
  for (const mark of [
    { kind: "fielderOut", text: "8", flyOut: false },
    { kind: "hitLocation", text: "8" },
    ...["K", "6-3", "CS", "6-5 T.O", "3A", "F"].map((text) => ({ kind: "fielderOut", text, flyOut: true }))
  ]) assert.equal(geometry.getFlyOutArcPath(mark), undefined);
  const runnerMarks = rules.buildRunnerScoreCellMarks(makeRunner("r", 1), {
    source: "first", destination: "second", resultLabel: "4", outNumber: 1
  }, "first");
  assert.equal(geometry.getFlyOutArcPath(runnerMarks.find((mark) => mark.kind === "fielderOut")), undefined);
}

// Hit location and RBI drawing data: existing field taps are enough for the
// ordinary/over/infield patterns; never invent a home-run direction.
{
  for (const [location, decoration] of [["4", "infield"], ["7", "front"], ["8+", "over"]]) {
    let state = rules.advanceRunner(clone(data.initialState), "batter", "hit", location);
    state = rules.moveRunnerToDestination(state, "first", "third", "hit");
    const marks = rules.buildCurrentScoreCellMarks(state);
    const hit = marks.find((mark) => mark.kind === "hitLocation");
    assert.equal(geometry.getHitLocationDecoration(hit), decoration);
    assert.deepEqual(visibleAdvanceMarks(marks).map((mark) => mark.area), ["first", "second", "third"]);
    assert(visibleAdvanceMarks(marks).every((mark) => !geometry.isNonHitAdvance(mark, marks)));
    assert.equal(geometry.getHitLocationDecoration(rules.buildRunnerScoreCellMarks(state.game.runners.third).find((mark) => mark.kind === "hitLocation")), decoration);
    const logged = confirmLoggedPlate(state);
    assert.equal(geometry.getHitLocationDecoration(logged.scoreLog[0].marks.find((mark) => mark.kind === "hitLocation")), decoration);
  }
  for (const location of ["7+", "8+", "9+"]) {
    const fromTap = rules.advanceRunner(clone(data.initialState), "batter", "hit", location);
    const homers = [rules.applyHomeRun(fromTap), rules.applyHomeRun(clone(data.initialState), location)];
    for (const homer of homers) {
      assert.equal(homer.game.ownScore, 1);
      const marks = rules.buildScoreLogEntry(homer).marks;
      const hit = marks.find((mark) => mark.kind === "hitLocation");
      assert.equal(hit.text, location[0]);
      assert.equal(geometry.getHitLocationDecoration(hit, homer.game.hitType), "home-run");
      assert.equal(geometry.getRbiNumber(marks.find((mark) => mark.kind === "note" && mark.area === "home")), 1);
    }
  }
  assert.equal(geometry.getHitLocationDecoration({ kind: "hitLocation", text: "8" }), undefined, "no old landing-point detail");
  const unknown = rules.applyHomeRun(clone(data.initialState));
  assert.equal(rules.buildCurrentScoreCellMarks(unknown).some((mark) => mark.kind === "hitLocation"), false);
  assert.equal(geometry.getRbiNumber({ kind: "note", text: "③", area: "home" }), 3);
  assert.equal(geometry.getRbiNumber({ kind: "note", text: "⑳", area: "home" }), 20);
  assert.equal(geometry.getRbiNumber({ kind: "note", text: "3", area: "home" }), undefined);
  assert.equal(geometry.getRbiNumber({ kind: "note", text: "③", area: "third" }), undefined);
  assert.equal(geometry.getRbiNumber({ kind: "result", text: "③", area: "home" }), undefined);

  const walk = applyPitches(clone(data.initialState), ["ball", "ball", "ball", "ball"]);
  const deadBall = rules.applyPitch(clone(data.initialState), "dead");
  const error = rules.moveRunnerToDestination(clone(data.initialState), "batter", "first", "error", undefined, "6E");
  for (const reached of [walk, deadBall, error]) {
    const marks = rules.buildCurrentScoreCellMarks(reached);
    const advance = visibleAdvanceMarks(marks)[0];
    assert(advance, "non-hit reach has an advance path");
    assert.equal(geometry.isNonHitAdvance(advance, marks), true);
    assert.equal(geometry.isNonHitAdvance({ kind: "advance", text: "", area: "first" }, marks), true, "unambiguous legacy result");
    assert.equal(reached.game.runners.first?.scoreAdvances[0].reason === "hit", false);
  }
  assert.equal(geometry.isNonHitAdvance({ kind: "advance", text: "", area: "first" }, []), false, "unknown legacy advance");
}
// Shared visual layout: symbols never leave their semantic area, and their
// design bounds clear the green axes, outer border, advance lines and neighbors.
{
  const note = (text, area) => ({ kind: "note", text, area });
  const hit = (text, over) => ({ kind: "hitLocation", text, over });
  const fielder = (text, area, flyOut = false) => ({ kind: "fielderOut", text, area, flyOut });
  const outSizes = ["I", "II", "III"].map((text) => {
    const [placement] = geometry.layoutScoreMarks([{ kind: "out", text, area: "center" }], "", [], []);
    return placement.lines[0].fontSize * placement.scale;
  });
  assert.equal(outSizes[0], outSizes[1]);
  assert.equal(outSizes[1], outSizes[2]);
  // Pickoff throws share the base with the earlier safe result. Prioritize
  // the fielding numbers while keeping both labels clear of lines and edges.
  const pickoffs = [hit("8", false), ...["B", "HP", "IF"].map(text => ({ kind: "result", text, area: "first" }))]
    .map(reach => ({ marks: [reach, fielder("1-3 T.O", "first")], own: ["first"] }));
  for (const { marks, own } of pickoffs) {
    const label = geometry.layoutScoreMarks(marks, "", own, []).find(p => p.mark.kind === "fielderOut");
    assert.deepEqual(label.lines.map(l => l.text), ["1-3", "TO"]);
    assert(label.lines[0].fontSize * label.scale > 115);
  }
  const cases = [
    ...pickoffs,
    { marks: [hit("8", false), fielder("1-3 T.O", "first")], own: ["first"], slash: true },
    { marks: [note("S", "second"), note("(2)", "second"), fielder("1-6 T.O", "second")], later: ["second"] },
    { marks: [fielder("1-5 T.O", "third")], own: ["third"] },
    { marks: [{ kind: "result", text: "HP", area: "first" }], own: ["first"] },
    { marks: [hit("7", false)], own: ["first"] },
    { marks: [hit("8", true)], own: ["first", "second", "third"] },
    ...["1","2","3","4","5","6"].map(n => ({ marks: [hit(n, false)], own: ["first"] })),
    { marks: [hit("6", false)], own: ["first"], slash: true },
    ...["1","2","3","4","5","6"].flatMap(n => [false, true].map(slash => ({
      marks: [hit(n, false), fielder("T.O", "first")], own: ["first"], slash
    }))),
    { marks: [hit("6", false), fielder("1-3 T.O", "first")], own: ["first"] },
    { marks: [hit("6", false), fielder("1-3 T.O", "first")], own: ["first"], slash: true },
    { marks: [hit("9", true), note("①", "home"), { kind: "score", text: "E", area: "center" }], type: "home-run", own: ["first", "second", "third", "home"] },
    { marks: [fielder("F5", "first", true), { kind: "out", text: "III", area: "center" }], slash: true },
    { marks: [fielder("K 2-3", "first")], slash: true },
    { marks: [fielder("6-5 T.O", "home"), note("(8)", "home")], later: ["home"] },
    { marks: [fielder("CS 2-4-6-5", "second")], later: ["second"] },
    { marks: [note("B", "home"), note("③", "home")], later: ["home"] },
    { marks: [note("DS", "second"), note("(2)", "second"), note("TS", "third"), note("(4)", "third"), hit("7", false), note("E", "first")], own: ["first"], later: ["second", "third"] },
    { marks: [note("S", "first"), note("HP", "first"), fielder("6-3", "first"), note("E", "first"), hit("9", false)], own: ["first"], slash: true },
    { marks: [note("l", "center"), { kind: "out", text: "II", area: "center" }] },
    { marks: [hit("9", true), note("E", "first"), note("(8)", "first")], own: ["first"] }
  ];
  for (const { marks, type = "", own = [], later = [], slash = false } of cases) {
    const placed = geometry.layoutScoreMarks(marks, type, own, later, slash);
    assert.equal(placed.length, marks.length);
    assert.deepEqual(placed, geometry.layoutScoreMarks(marks, type, own, later, slash));
    for (const item of placed) {
      const { x, y, scale, width, height, area } = item;
      assert(scale > 0 && scale <= 1 && Number.isFinite(x) && Number.isFinite(y));
      const halfW = width * scale / 2, halfH = height * scale / 2;
      if (area === "center") {
        assert(Math.abs(x - 856) + Math.abs(y - 510) + halfW + halfH <= 215.01);
        continue;
      }
      const right = area === "first" || area === "second";
      const bottom = area === "first" || area === "home";
      const u = (right ? 1 : -1) * (x - 856), v = (bottom ? 1 : -1) * (y - 510);
      assert(u - halfW >= 37.99 && v - halfH >= 37.99);
      if (item.mark.kind === "hitLocation" && /^[1-6]$/.test(item.mark.text)) {
        assert.equal(item.decoration, "infield");
        assert.equal(area, "first");
        // The loop meets the advance line intentionally. Test its two
        // endpoints after translation and scaling, including crowded cells.
        const { x1, x2, y1, y2 } = geometry.FIRST_BASE_LINE;
        const [ax, ay, rx, ry, rotation, large, sweep, bx, by] = geometry.INFIELD_ARC
          .replace(/[MA]/g, "").trim().split(/\s+/).map(Number);
        assert.deepEqual([rx, rotation, large, sweep], [ry, 0, 1, 0]);
        for (const [a,b] of [[ax,ay],[bx,by]]) {
          const along = (x + a*scale - x1) / (x2 - x1);
          assert(along > 0 && along < 1);
          assert(Math.abs(y + b*scale - (y1 + along*(y2 - y1))) < 0.01);
          assert(Math.abs(Math.hypot(a,b) - rx) < 0.01);
        }
        assert(x + halfW < 1340 && y + halfH < 984);
        if (slash) assert(u + v + Math.SQRT2 * halfW < 750);
        continue;
      }
      assert(u + halfW <= (later.includes(area) ? right ? 371 : 363 : right ? 458 : 453) + 0.01);
      assert(v + halfH <= (later.includes(area) ? bottom ? 407 : 387 : 445) + 0.01);
      assert(own.includes(area) ? u - halfW + v - halfH >= 361.99 : u - halfW + v - halfH >= 288.99);
      if (area === "first" && slash) assert(u + halfW + v + halfH <= 750.01);
    }
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i], b = placed[j];
      if (a.area !== b.area) continue;
      if (a.decoration === "infield" && b.mark.kind === "fielderOut" && b.mark.text.endsWith("T.O")) {
        // Only the red rim may overlap the tag. Preserve the size of both
        // black labels, including the throw on a pickoff.
        const digit = a.lines[0], tag = b.lines[0];
        const digitBottom = a.y + (digit.y + digit.fontSize * 0.41) * a.scale;
        assert(digitBottom < b.y - b.height * b.scale / 2);
        if (b.mark.text === "T.O") {
          assert(digit.fontSize * a.scale >= (slash ? 135 : 155));
          assert(tag.fontSize * b.scale >= (slash ? 75 : 120));
          const tagY = b.y + tag.y * b.scale;
          const halfInk = tag.fontSize * b.scale * 0.41;
          assert(tagY - halfInk >= a.y + a.height * a.scale / 2 - (slash ? 16 : 6));
          assert(tagY + halfInk < 965, "keep T.O clear of the bottom rule");
          if (slash) {
            // "TO" uses two half-width Yomogi glyphs at 1.13x ink scale.
            const rightEdge = b.x + (1.0 * tag.fontSize * 1.13 + tag.strokeWidth) * b.scale / 2;
            assert(rightEdge + tagY + halfInk < 856 + 510 + 750);
          }
        } else {
          assert(a.y + a.height * a.scale / 2 < b.y - b.height * b.scale / 2);
          assert(digit.fontSize * a.scale >= 120);
          assert(tag.fontSize * b.scale >= (slash ? 100 : 135));
        }
        continue;
      }
      const separatedX = Math.abs(b.x - a.x) >= (a.width * a.scale + b.width * b.scale) / 2;
      const separatedY = Math.abs(b.y - a.y) >= (a.height * a.scale + b.height * b.scale) / 2;
      assert(separatedX || separatedY, "labels in the same area never overlap");
    }
  }
}
// Position changes do not move the batting order. Substitutes take one slot.
{
  const state = clone(data.initialState);
  state.game.gameStarted = true;
  const original = state.ownOrder;
  const field = rules.updateLineup(state, "own", rules.exchangePlayers(original, 1, 2));
  assert.equal(field.game.currentPitcherJerseyNumber, "5");
  assert.deepEqual(field.ownOrder.map(p => p.rowId), original.map(p => p.rowId));
  assert.equal(field.ownOrder[2].positionNumber, "8");
  const relief = rules.updateLineup(field, "own", rules.changePitcher(field.ownOrder, 9));
  assert.equal(relief.game.currentPitcherJerseyNumber, "11");
  assert.equal(relief.ownOrder[1].jerseyNumber, "11");
  assert.equal(relief.ownOrder[9].jerseyNumber, "5");
  assert.equal(relief.ownOrder[9].positionNumber, "");
  assert.equal(relief.ownOrder[9].battingOrder, "");
  assert.deepEqual(relief.ownOrder.slice(0,9).map(p => p.positionNumber).sort().join(""), "123456789");
  const history = rules.getBatterHistory([], "own", 2, relief.lineupChanges);
  assert.deepEqual(history.players.map(p => [p.jerseyNumber, ...p.positions]), [["5","8","1"],["11","1"]]);
  assert.deepEqual(rules.exchangePlayers(original, 9, 0), rules.exchangePlayers(original, 0, 9));
  assert.equal(original[2].positionNumber, "1");
  assert.ok(state.opponentOrder.every(p => !p.positionNumber));
  const opponent = state.opponentOrder.map((p,i) => ({...p,positionNumber: i<9 ? String(i+1) : ""}));
  assert.ok(opponent.slice(9).every(p => !p.positionNumber));
  const swapped = rules.exchangePlayers(opponent, 0, 5);
  assert.equal(swapped.slice(0,9).map(p => p.positionNumber).join(""), "623451789");
  assert.deepEqual(swapped.map(p => p.rowId), opponent.map(p => p.rowId));
  // Newly created games start with empty fielding slots.
  const first = rules.assignPosition(state.opponentOrder, 0, "6");
  const second = rules.assignPosition(first, 1, "6");
  assert.deepEqual(second.slice(0,2).map(p => p.positionNumber), ["","6"]);
  const pinch = rules.selectBenchBatter(state, original[9].rowId);
  assert.equal(pinch.ownOrder[0].positionNumber, "3");
  assert.equal(pinch.ownOrder[9].positionNumber, "");
  assert.deepEqual(rules.selectBenchBatter(pinch, original[0].rowId).ownOrder, original);
}

// An opponent pinch hitter replaces the current player, not their number.
for (const slot of [0, 2]) {
  const s = clone(data.initialState);
  s.ownTeam.battingSide = "bottom";
  s.game.battingOrder = s.game.opponentBattingOrder = slot + 1;
  s.opponentOrder[0].jerseyNumber = "1";
  s.opponentOrder[2].jerseyNumber = "3";
  s.opponentOrder[9].jerseyNumber = "11";
  const starter = s.opponentOrder[slot];
  for (const i of [9,10]) {
    const sub = rules.selectBenchBatter(s, s.opponentOrder[i].rowId, "17");
    const jersey = i === 9 ? "11" : "17";
    assert.equal(sub.opponentOrder[slot].jerseyNumber, jersey);
    assert.equal(sub.game.currentOpponentBatterJerseyNumber, jersey);
    assert.equal(sub.opponentOrder[i].rowId, starter.rowId);
    assert.equal(sub.opponentOrder[i].jerseyNumber, starter.jerseyNumber);
    assert.equal(sub.opponentOrder[slot].positionNumber, starter.positionNumber);
    if (slot) assert.deepEqual(sub.opponentOrder[0].jerseyNumber, "1");
    assert.deepEqual(sub.ownOrder,s.ownOrder);
    const entry = rules.buildScoreLogEntry(sub);
    assert.equal(entry.pinchHitFor.jerseyNumber, starter.jerseyNumber);
    const history = rules.getBatterHistory([entry],"opponent",slot+1);
    assert.deepEqual(history.players.map(row => row.jerseyNumber),[starter.jerseyNumber,jersey]);
    assert.deepEqual(history.players[1].positions,["H"]);
    const restored = rules.selectBenchBatter(sub, starter.rowId);
    assert.equal(restored.plate.pinchHit,undefined);
    assert.equal(restored.opponentOrder[slot].jerseyNumber,starter.jerseyNumber);
  }
}

// Bench substitutions and historical changes are separate signals.
{
  const state = clone(data.initialState);
  const [starter] = state.ownOrder;
  const bench = state.ownOrder[9];
  const selected = rules.selectBenchBatter(state, bench.rowId);
  const first = rules.buildScoreLogEntry(JSON.parse(JSON.stringify(selected)));
  assert.equal(first.pinchHitFor.jerseyNumber, starter.jerseyNumber);
  assert.equal(first.jerseyNumber, bench.jerseyNumber);
  assert.equal(state.ownOrder[0].rowId, starter.rowId);
  const cancelled = rules.selectBenchBatter(selected, starter.rowId);
  assert.equal(rules.buildScoreLogEntry(cancelled).pinchHitFor, undefined);
  const switchAgain = rules.selectBenchBatter(selected, state.ownOrder[10].rowId);
  assert.equal(rules.buildScoreLogEntry(switchAgain).pinchHitFor.jerseyNumber, starter.jerseyNumber);
  const next = rules.confirmPlateAppearance(rules.applyHomeRun(selected));
  assert.equal(next.plate.pinchHit, undefined);
  const history = rules.getBatterHistory([first], "own", 1);
  assert.deepEqual(history.players.map(row => row.jerseyNumber), [starter.jerseyNumber, bench.jerseyNumber]);
  assert.deepEqual(history.players[1].positions, ["H"]);
  assert(history.changes.has(rules.getScoreLogKey(first)));
  const old = rules.buildScoreLogEntry(state);
  const changed = { ...old, inningPlateIndex: 9, jerseyNumber: "25", playerName: "Test" };
  const later = { ...changed, inning: 2, inningPlateIndex: 0, positionNumber: "5" };
  const mixed = [old, { ...old, teamKey: "opponent" }, { ...old, battingOrder: 2 }, changed, later];
  const inferred = rules.getBatterHistory(mixed, "own", 1);
  assert.deepEqual([...inferred.changes], [rules.getScoreLogKey(changed)]);
  assert(!inferred.players[1].positions.includes("H"));
  assert.equal(rules.getBatterHistory([...mixed, { ...changed, ...old, inningPlateIndex: 9 }, { ...old, inning: 2 }], "own", 1).changes.size, 0);
  assert.equal(rules.getBatterHistory([old, { ...changed, jerseyNumber: "?", playerName: "" }, later], "own", 1).changes.size, 0);
  assert.equal(rules.getBatterHistory([old, changed].map(entry => ({ ...entry, teamKey: "opponent" })), "opponent", 1).changes.size, 1);

  // A correction between appearances suppresses only the next inferred wave.
  const edit = {team:"own", at:1, slots:[1], pitch:0};
  const live = {...state, orderCorrections:[edit]};
  const back = {...later, jerseyNumber:old.jerseyNumber};
  const wave = rules.getBatterHistory([...mixed.slice(0,-1), back], "own", 1, [], live);
  assert.deepEqual([...wave.changes], [rules.getScoreLogKey(back)]);
  assert.deepEqual(wave.players.map(p => p.jerseyNumber), [old.jerseyNumber,"25"]);
  for (const other of [{...edit,slots:[2]}, {...edit,team:"opponent"}, {...edit,at:4}]) {
    assert.deepEqual(rules.getBatterHistory(mixed,"own",1,[],{...state,orderCorrections:[other]}).changes, inferred.changes);
  }
  const pinch = {...first,inning:2};
  assert.equal(rules.getBatterHistory([old,pinch],"own",1,[],live).changes.size, 1);
  const sub = {team:"own",slot:1,at:1,before:rules.batterRecord(starter),after:rules.batterRecord(bench)};
  assert.equal(rules.getBatterHistory([old,{...pinch,pinchHitFor:undefined}],"own",1,[sub],live).changes.size, 1);

  // Pitching may resume after the correcting team has completed its own half.
  const game = {...state, scoreLog:[
    {...old,pitchOwners:["11"]}, {...old,teamKey:"opponent"}, {...later,pitchOwners:["22","33","44","55"]}
  ]};
  const boundary = {...edit,team:"opponent",slots:[],pitcher:true};
  const mid = {...boundary,at:2,pitch:2};
  const waves = overrides => rules.getPitcherChanges({...game,...overrides},"own")
    .get(rules.getScoreLogKey(later)).map(c => c.afterPitch);
  assert.deepEqual(waves({}), [0,1,2,3]);
  assert.deepEqual(waves({orderCorrections:[mid,boundary]}), [1,3]);
  assert.deepEqual(waves({orderCorrections:[{...boundary,team:"own"},{...mid,pitcher:false}]}), [0,1,2,3]);
  const relief = {...sub,team:"opponent",at:2,defense:{inning:2,outs:0,pitch:2},
    after:{...sub.after,positionNumber:"1",jerseyNumber:"44"}};
  assert.deepEqual(waves({orderCorrections:[mid,boundary],lineupChanges:[relief]}), [1,2,3]);

  const { isGameRecord } = await importTypeScript("src/validateGameRecord.ts");
  const { scoreLog, ...snapshot } = live;
  const record = {state:live, preAtBatSnapshots:[], currentAtBatStartSnapshot:snapshot};
  assert.ok(isGameRecord(JSON.parse(JSON.stringify(record))));
  assert.equal(isGameRecord({...record,state:{...live,orderCorrections:[{...edit,slots:[0]}]}}),false);
  assert.equal(isGameRecord({...record,state:{...live,orderCorrections:[{...edit,pitch:-1}]}}),false);
}

// Team earned runs and scorebook marks use the same confirmed play as the UI.
{
  const start = () => clone(data.initialState);
  const out = s => confirmLoggedPlate(rules.applyFieldOut(s, "batter", "6-3"));
  const error = s => confirmLoggedPlate(rules.applyThrowError(rules.advanceRunner(s, "batter", "hit", "6"), "6-3E"));
  const homer = s => confirmLoggedPlate(rules.applyHomeRun(s, "8"));
  const hit = (s, to = "first") => confirmLoggedPlate(rules.moveRunnerToDestination(s, "batter", to, "hit", "8"));
  const scores = s => s.scoreLog.flatMap(e => e.marks.filter(m => m.kind === "score").map(m => m.text));
  const two = out(out(start()));
  const missedThird = error(two);
  const [label] = geometry.layoutScoreMarks(missedThird.scoreLog[2].marks.filter(m => m.text === "6-3E"), "", ["first"], []);
  assert(label.lines[0].fontSize * label.scale >= 145);
  assert.deepEqual(scores(homer(missedThird)), ["", ""]);
  assert.deepEqual(scores(homer(error(start()))), ["", "E"]);
  assert.deepEqual(scores(homer(out(error(start())))), ["", "E"]);
  assert.deepEqual(scores(homer(out(out(error(start()))))), ["", ""]);
  const caught = rules.confirmPlateAppearance(rules.applyFieldOut(error(start()), "first", "CS 2-4", "second"));
  assert.deepEqual(scores(homer(out(caught))), ["E"], "do not erase a runner twice");
  const interference = confirmLoggedPlate(rules.advanceRunner(two, "batter", "catcher-interference"));
  assert.deepEqual(scores(homer(interference)), ["", "E"]);
  const passed = rules.confirmPlateAppearance(rules.advanceRunner(hit(start(), "third"), "third", "passed-ball"));
  assert.deepEqual(scores(passed), [""]);
  const resumed = JSON.parse(JSON.stringify(passed));
  assert.deepEqual(scores(hit(resumed)), ["E"]);
  assert.deepEqual(scores(homer(resumed)), ["E", "E"]);
  assert.deepEqual(scores(homer(out(out(out(resumed))))), ["", "E"]);
  assert.deepEqual(scores(passed), [""], "old snapshot is immutable");
  const extra = rules.confirmPlateAppearance(rules.advanceRunner(hit(start()), "first", "error"));
  assert.deepEqual(scores(homer(extra)), ["E", "E"]);
  const stolen = rules.confirmPlateAppearance(rules.advanceRunner(hit(start(), "third"), "third", "steal"));
  assert.deepEqual(scores(stolen), ["E"]);
  const dead = s => confirmLoggedPlate(rules.applyPitch(s, "dead"));
  const loaded = dead(dead(dead(start())));
  const forcedOnError = error(loaded);
  assert.deepEqual(scores(forcedOnError), [""]);
  assert.deepEqual(scores(homer(forcedOnError)), ["E", "E", "E", "", "E"]);
  const afterError = rules.applyHomeRun(missedThird);
  assert.equal(rules.buildCurrentScoreCellMarks(afterError).find(m => m.kind === "score").text, "");
  const forced = confirmLoggedPlate(rules.applyPitch(loaded, "dead"));
  assert.deepEqual(scores(forced), ["E"]);
  assert.deepEqual(rules.recountScoresFromLog(homer(missedThird).scoreLog), {own: 2, opponent: 0});
}

// A sacrifice fly needs an explicit outfield catch and a surviving run.
{
  const start = confirmLoggedPlate(rules.moveRunnerToDestination(clone(data.initialState), "batter", "third", "hit", "8"));
  const home = (s, reason = "hit") => rules.advanceRunner(s, "third", reason);
  const catchFly = {source:"batter", resultLabel:"9", flyOut:true};
  const atHome = {source:"third", runnerId:start.game.runners.third.id, destination:"home", resultLabel:"9-2 T.O"};
  const mark = marks => marks.find(m => m.kind === "fielderOut" && m.area === "first");
  const preview = (s, outs = [catchFly], error = false) => mark(rules.buildCurrentScoreCellMarks(s,outs,error));
  for (const outs of [0,1]) for (const fielder of ["7","8","9"]) {
    const before = clone(start);
    before.game.outs = outs;
    const run = home(before);
    const decision = [{...catchFly,resultLabel:fielder}];
    const shown = preview(run,decision);
    assert.equal(shown.sacrificeFly,true);
    assert.equal(geometry.getScoreMarkVisual(shown).decoration,"sacrificeFly");
    const entry = rules.buildScoreLogEntry(run,decision);
    assert.deepEqual(mark(entry.marks),shown);
    const saved = confirmLoggedPlate(rules.applyFieldOut(run,"batter",fielder,undefined,true));
    assert.deepEqual(mark(saved.scoreLog[1].marks),shown);
    const totals = rules.battingTotals(saved.scoreLog);
    assert.deepEqual([totals.appearances,totals.atBats,totals.sacrificeFlies,totals.rbi], [2,1,1,1]);
    assert.match(rules.explainAtBat(entry).play,/犠牲フライ/);
  }
  const run = home(start);
  const thirdOut = clone(run);
  thirdOut.game.outs = 2;
  assert(!preview(thirdOut).sacrificeFly);
  assert(!preview(start).sacrificeFly);
  assert(!preview(home(start,"steal")).sacrificeFly);
  assert(!preview(home(start,"error")).sacrificeFly);
  assert(!preview(run,[{...catchFly,resultLabel:"6"}]).sacrificeFly);
  assert(!preview(run,[{...catchFly,flyOut:false}]).sacrificeFly);
  assert(!preview(run,[catchFly],true).sacrificeFly);
  assert(!mark(rules.buildScoreLogEntry(run,[catchFly],true).marks).sacrificeFly);
  assert(!preview(run,[catchFly,atHome]).sacrificeFly);
  const caught = rules.applyFieldOut(run,"batter","9",undefined,true);
  const tagged = confirmLoggedPlate(rules.applyHomeRunnerOut(caught,"third",atHome.resultLabel,atHome.runnerId));
  assert(!mark(tagged.scoreLog[1].marks).sacrificeFly);
  const totals = rules.battingTotals(tagged.scoreLog);
  assert.deepEqual([totals.atBats,totals.sacrificeFlies,totals.rbi], [2,0,0]);
  const runners = confirmLoggedPlate(rules.moveRunnerToDestination(start,"batter","second","hit","7"));
  const atThird = {source:"second",runnerId:runners.game.runners.second.id,destination:"third",resultLabel:"9-5 T.O"};
  const onThrow = preview(home(runners), [catchFly,atThird]);
  assert(onThrow.sacrificeFly && onThrow.flyThrow);
  assert.equal(geometry.getScoreMarkVisual(onThrow).lines[0].text, "9-");
  const doubled = confirmLoggedPlate(rules.applyFieldOut(
    rules.applyFieldOut(home(runners),"batter","9",undefined,true),"second",atThird.resultLabel,"third"));
  assert(mark(doubled.scoreLog[2].marks).sacrificeFly);
  assert.equal(doubled.game.ownScore,1);
}

// Rule 9.04: runner moves are provisional until field decisions are known.
{
  const third = confirmLoggedPlate(rules.moveRunnerToDestination(clone(data.initialState), "batter", "third", "hit", "8"));
  const home = (s, reason = "hit") => rules.advanceRunner(s, "third", reason);
  const number = (s, i = 0) => s.scoreLog[i].marks.find(m => m.kind === "note" && m.area === "home" && /^[1-9①-⑨]$/.test(m.text))?.text;
  const ground = {source: "batter", destination: "first", resultLabel: "4-3", flyOut: false};
  const fly = {source: "batter", resultLabel: "8", flyOut: true};
  const force = {source: "first", destination: "second", resultLabel: "6-4"};
  const tag = {...force, resultLabel: "6-4 T.O"};
  for (const verdict of [fly, ground]) {
    const preview = rules.classifyCurrentPlay(home(third), [verdict]);
    const settled = confirmLoggedPlate(rules.applyFieldOut(preview, "batter", verdict.resultLabel, verdict.destination, verdict.flyOut));
    assert.equal(number(settled), "②");
    assert.match(rules.explainAtBat(settled.scoreLog[0], 0, settled.scoreLog).moves.at(-1),
      verdict.flyOut ? /フライをセンターが捕ったあと/ : /ゴロをセカンドが処理する間/);
    assert.equal(rules.battingTotals(settled.scoreLog).rbi, 1);
  }
  for (const reason of ["steal", "passed-ball", "balk", "error", "runner-interference"]) {
    assert.equal(number(rules.classifyCurrentPlay(home(third, reason))), "2");
  }
  const corners = confirmLoggedPlate(rules.advanceRunner(third, "batter", "hit", "7"));
  const run = home(corners);
  assert.equal(number(rules.classifyCurrentPlay(run, [force, ground])), "3");
  assert.equal(number(rules.classifyCurrentPlay(run, [ground, force])), "3");
  assert.equal(number(rules.classifyCurrentPlay(run, [fly, tag])), "③");
  assert.equal(number(rules.classifyCurrentPlay(run, [force])), "③");
  assert.equal(number(rules.classifyCurrentPlay(rules.applyInitialFieldError(run, "6"))), "3");
  assert.equal(number(run), "③", "changing the preview must not mutate the original");
  const loaded = confirmLoggedPlate(rules.applyPitch(corners, "dead"));
  const forced = rules.classifyCurrentPlay(rules.applyPitch(loaded, "dead"));
  assert.equal(number(forced), "④");
  const two = rules.moveRunnerToDestination(home(loaded), "second", "home", "hit");
  const reviewed = rules.classifyCurrentPlay(two, [], [{homeRunnerId: two.plate.scoringRunners[1].id}]);
  assert.equal(number(reviewed), "④");
  assert.equal(number(reviewed, 1), "4");
  assert.equal(reviewed.plate.scoringRunners[1].scoreAdvances.at(-1).reason, "error");
  assert.equal(two.plate.scoringRunners[1].scoreAdvances.at(-1).reason, "hit");
  const sameBatter = rules.confirmPlateAppearance(home(third, "passed-ball"));
  assert.equal(number(rules.classifyCurrentPlay(rules.applyHomeRun(sameBatter))), "2");
}

// DP and TP links are per confirmed play, independent of scorebook row order.
{
  const parts = s => [...rules.getDoublePlayParts(s.scoreLog).values()];
  const linked = e => rules.multipleOutLabel(e.marks.find(m => m.kind === "out")?.playGroup);
  const force = s => rules.applyFieldOut(s, "first", "6-4", "second");
  const ground = s => rules.applyFieldOut(s, "batter", "4-3", "first", false);
  const one = makeWalkGame(1).state;
  const pair = confirmLoggedPlate(ground(force(one)));
  assert.deepEqual(parts(JSON.parse(JSON.stringify(pair))), ["top", "bottom"]);
  assert.deepEqual(pair.scoreLog.map(linked), ["DP", "DP"]);
  assert.deepEqual(pair.scoreLog.map(e => e.marks.find(m => m.kind === "out").text), ["I", "II"]);
  assert.deepEqual(parts(one), []);
  const replay = {...pair.scoreLog[1], marks: [{kind:"out", area:"center", text:"II"}]};
  assert.equal(rules.getDoublePlayParts([...pair.scoreLog, replay]).size, 0);
  const separate = rules.confirmPlateAppearance(force(one));
  assert.deepEqual(parts(confirmLoggedPlate(ground(separate))), []);
  const misplay = ground(force(one));
  assert.deepEqual(parts(rules.confirmPlateAppearance({...misplay, scoreLog:[...misplay.scoreLog, rules.buildScoreLogEntry(misplay)]}, true)), []);
  const wrap = confirmLoggedPlate(ground(force(makeWalkGame(1, 9).state)));
  assert.deepEqual(parts(wrap), ["split", "split"]);
  const strike = applyPitches(one, ["strike","strike","strike"]);
  assert.deepEqual(parts(confirmLoggedPlate(rules.applyFieldOut(strike, "first", "CS 2-4", "second"))), ["top", "bottom"]);
  const two = makeWalkGame(2).state;
  const fly = rules.applyFieldOut(two, "batter", "8", undefined, true);
  const doubled = confirmLoggedPlate(rules.applyFieldOut(fly, "second", "8-4 T.O", "second"));
  assert.deepEqual(parts(doubled), ["top","end","middle"]);
  const runners = rules.applyFieldOut(force(two), "second", "5-6", "third");
  assert.deepEqual(parts(rules.confirmPlateAppearance(runners)), ["top","bottom"]);
  const triple = JSON.parse(JSON.stringify(confirmLoggedPlate(ground(runners))));
  const tripleParts = rules.getDoublePlayParts(triple.scoreLog);
  assert.deepEqual(triple.scoreLog.map(e=>tripleParts.get(rules.getScoreLogKey(e))), ["top", "middle", "end"]);
  assert.deepEqual(triple.scoreLog.map(linked), ["TP", "TP", "TP"]);
  assert.deepEqual(triple.scoreLog.map(e=>e.marks.find(m=>m.kind==="out").text), ["II", "I", "III"]);
  for (const e of triple.scoreLog) assert.match(rules.explainAtBat(e).finish, /トリプルプレーで3人/);
  assert.equal(triple.game.half, "裏");
  assert.equal(triple.scoreLog[2].showInningEndSlash, true);
  assert.equal(rules.pitchingTotals(triple,"own").sum.outs, 3);
  assert.equal(rules.getDoublePlayParts([...triple.scoreLog, replay]).size, 0, "partial TP cannot turn into a DP");
  const t = ground(runners);
  assert.deepEqual(parts(rules.confirmPlateAppearance({...t, scoreLog:[...t.scoreLog, rules.buildScoreLogEntry(t)]}, true)), []);
  for (const start of [8, 9]) {
    const twoWalks = makeWalkGame(2, start).state;
    const wrapped = confirmLoggedPlate(ground(force(rules.applyFieldOut(twoWalks,"second","5C","third"))));
    assert.deepEqual(parts(wrapped), ["split", "split", "split"]);
    assert.deepEqual(wrapped.scoreLog.map(linked), ["TP", "TP", "TP"]);
  }
  const afterOne = confirmLoggedPlate(ground(clone(data.initialState)));
  const walk = confirmLoggedPlate(applyPitches(afterOne, ["ball","ball","ball","ball"]));
  const ended = confirmLoggedPlate(ground(force(walk)));
  assert.deepEqual(parts(ended), ["top","bottom"]);
  assert.equal(ended.game.outs, 0);
  assert.equal(ended.scoreLog.at(-1).showInningEndSlash, true);
  const lead = confirmLoggedPlate(rules.moveRunnerToDestination(clone(data.initialState), "batter", "third", "hit", "7"));
  const atHome = rules.advanceRunner(lead, "third", "hit");
  const caught = rules.applyHomeRunnerOut(atHome, "third", "5-2", lead.game.runners.third.id);
  assert.deepEqual(parts(confirmLoggedPlate(ground(caught))), ["top","bottom"]);
}

// v166: preserve the hit and account for the extra bases independently.
{
  const hit = (pos = "8") => rules.advanceRunner(clone(data.initialState), "batter", "hit", pos);
  const move = (s, base) => rules.moveRunnerToDestination(s, "batter", base, "hit");
  const entry = s => JSON.parse(JSON.stringify(confirmLoggedPlate(s))).scoreLog[0];
  const errors = e => e.marks.filter(m => (m.kind === "result" || m.kind === "note") && m.text.endsWith("E"));
  const onError = (s, pos = "8") => rules.applyInitialFieldError(s, pos);
  // The circle identifies the hit, even when a different fielder makes the error.
  for (const [loc,pos] of [["7・8","8"],["8・9","9"],["・7","7"],["9・","9"],["8+","7"]]) {
    for (const initial of [onError(hit(loc), pos), rules.applyInitialFieldError(clone(data.initialState), pos, loc)]) {
      assert.equal(entry(initial).hitType, "");
      assert.deepEqual(errors(entry(initial)).map(m=>m.text), [pos+"E"]);
      const more = entry(move(initial, "second"));
      assert.equal(more.hitType, "single");
      const mark = more.marks.find(m=>m.kind==="hitLocation");
      assert.equal(mark.text, loc.replace("+",""));
      assert.equal(!!mark.over, loc.endsWith("+"));
      assert.deepEqual(errors(more).map(m=>[m.area,m.text]), [["second",pos+"E"]]);
    }
  }
  const legacy = onError(hit("8+"));
  delete legacy.plate.outfieldError.position;
  assert.deepEqual(errors(entry(move(legacy,"second"))).map(m=>m.text), ["8E"]);
  const verdict = { source:"batter", destination:"second", resultLabel:"8-4", flyOut:false };
  for (const state of [hit(), onError(hit()), move(hit(),"second"), move(onError(hit()),"second")]) {
    for (const e of [rules.buildScoreLogEntry(state,[verdict]), entry(rules.applyFieldOut(state,"batter","8-4","second",false))]) {
      assert.equal(e.hitType,"single");
      assert.equal(rules.battingTotals([e]).hits,1);
      assert.ok(e.marks.some(m => m.kind === "out" && m.text === "I"));
      assert.ok(e.marks.some(m => m.kind === "fielderOut" && m.text === "8-4" && m.area === "second"));
      assert.equal(errors(e).length,0);
      assert.match(geometry.buildBatterAdvancePathD(e.marks),/ V 384/);
    }
  }
  const thrown = entry(rules.applyThrowError(move(hit(),"second"),"8-4E","second"));
  assert.equal(thrown.hitType,"single");
  assert.deepEqual(errors(thrown).map(m=>m.text),["8-4E"]);
  assert.ok(!thrown.marks.some(m => m.kind === "out"));
  assert.ok(geometry.buildBatterAdvancePathD(thrown.marks));
  for (const pos of ["7","8","9"]) {
    const initial = onError(hit(pos),pos);
    const first = entry(initial);
    assert.equal(first.hitType,"");
    assert.equal(rules.battingTotals([first]).hits,0);
    assert.deepEqual(errors(first).map(m=>m.text),[pos+"E"]);
    for (const e of [entry(move(initial,"second")),entry(onError(move(hit(pos),"second"),pos))]) {
      assert.equal(e.hitType,"single");
      assert.deepEqual(errors(e).map(m=>[m.area,m.text]),[["second",pos+"E"]]);
      assert.ok(e.marks.some(m => m.kind === "hitLocation" && m.text === pos));
      assert.ok(geometry.buildBatterAdvancePathD(e.marks));
    }
    const early = move(initial,"home");
    const late = move(onError(move(hit(pos),"second"),pos),"home");
    for (const [s,type] of [[early,"single"],[late,"two-base"]]) {
      const e = entry(s);
      assert.equal(e.hitType,type);
      assert.equal(rules.battingTotals([e]).runs,1);
      assert.equal(rules.battingTotals([e]).rbi,0);
      assert.deepEqual(errors(e).map(m=>[m.area,m.text]),[["home",pos+"E"]]);
      assert.equal(e.marks.find(m=>m.kind==="score").text,"");
      assert.match(geometry.buildBatterAdvancePathD(e.marks),/ Q /);
      assert.equal(rules.pitchingTotals(confirmLoggedPlate(s),"own").sum.homeRuns,0);
    }
  }
  assert.equal(entry(move(onError(hit("6"),"6"),"second")).hitType,"");
  const later = rules.advanceRunner(confirmLoggedPlate(hit()),"first","steal");
  assert.equal(geometry.buildBatterAdvancePathD(later.scoreLog[0].marks),"");
  for (const homer of [entry(move(hit(),"home")), entry(rules.applyHomeRun(hit(),"8"))]) {
    assert.equal(homer.hitType,"home-run");
    assert.equal(geometry.buildBatterAdvancePathD(homer.marks),"");
    assert.equal(geometry.scoreDisplayMarks(homer.marks,homer.hitType).some(m=>geometry.getRbiNumber(m)),false);
    assert.equal(rules.battingTotals([homer]).rbi,1);
  }
  const walk = makeWalkGame(1).state;
  const pick = rules.moveRunnerToDestination(walk,"first","second","error",undefined,"1-3E");
  const picked = rules.confirmPlateAppearance(pick,true);
  assert.equal(picked.game.battingOrder,2);
  assert.equal(picked.plate.pitches.length,0);
  assert.ok(picked.game.runners.second);
  assert.ok(rules.buildCurrentScoreCellMarks(picked).some(m=>m.kind==="timing" && m.timing===1));
  const notes = geometry.scoreDisplayMarks(picked.scoreLog[0].marks).filter(m=>m.kind==="note" && m.area==="second");
  assert.deepEqual(notes.map(m=>[m.text,m.timing]),[["1-3E",1]]);
  const second = rules.advanceRunner(walk,"batter","hit","8");
  const amended = rules.applyThrowError(second,"8-4E","second",walk.game.runners.first.id);
  assert.deepEqual(errors(amended.scoreLog[0]).map(m=>m.text),["8-4E"]);
  assert.equal(rules.buildScoreLogEntry(amended).hitType,"single");
}

// Extra-base hits use only the batter's own uninterrupted hit path.
{
  const start = () => rules.advanceRunner(clone(data.initialState), "batter", "hit", "8+");
  const double = rules.moveRunnerToDestination(start(), "batter", "second", "hit");
  const triple = rules.moveRunnerToDestination(double, "second", "third", "hit");
  const reds = e => visibleAdvanceMarks(e.marks).filter(m => !m.arrow && !m.nonHit).map(m => m.area);
  for (const [s, base, kind, areas] of [
    [double, "second", "two-base", ["first", "second"]],
    [triple, "third", "three-base", ["first", "second", "third"]]
  ]) {
    assert.equal(s.game.runners[base].scoreCard.hitType, kind);
    const saved = JSON.parse(JSON.stringify(confirmLoggedPlate(s)));
    const entry = saved.scoreLog[0];
    assert.equal(entry.hitType, kind);
    assert.deepEqual(reds(entry), areas);
    assert(entry.marks.some(m => m.kind === "hitLocation" && m.text === "8" && m.over));
    const scored = rules.moveRunnerToDestination(saved, base, "home", "hit");
    assert.equal(scored.scoreLog[0].hitType, kind);
    assert.deepEqual(reds(scored.scoreLog[0]), areas);
    assert(scored.scoreLog[0].marks.some(m => m.area === "home" && m.arrow));
  }
  const later = rules.advanceRunner(confirmLoggedPlate(double), "second", "steal");
  assert.equal(later.scoreLog[0].hitType, "two-base");
  assert.deepEqual(reds(later.scoreLog[0]), ["first", "second"]);
  const separate = rules.moveRunnerToDestination(confirmLoggedPlate(start()), "first", "third", "hit");
  assert.equal(separate.scoreLog[0].hitType, "single");
  const extra = rules.buildScoreLogEntry(rules.applyThrowError(triple, "8-5E", "third"));
  assert.equal(extra.hitType, "two-base");
  assert.deepEqual(reds(extra), ["first", "second"]);
  assert(extra.marks.some(m => m.text === "8-5E" && m.area === "third"));
  const single = rules.moveRunnerToDestination(start(), "batter", "second", "error", undefined, "8-4E");
  assert.equal(rules.buildScoreLogEntry(single).hitType, "single");
  assert.equal(rules.buildScoreLogEntry(rules.applyInitialFieldError(triple, "8")).hitType, "two-base");
  const out = rules.buildScoreLogEntry(triple, [{source:"batter", destination:"third", resultLabel:"5", flyOut:false}]);
  assert.equal(out.hitType, "two-base");
  assert.deepEqual(reds(out), ["first", "second"]);
  assert(out.marks.some(m => m.kind === "fielderOut" && m.area === "third" && m.flyOut === false));
  assert.equal(rules.buildScoreLogEntry(triple, [{source:"batter", destination:"first", resultLabel:"6-3"}]).hitType, "");
  const home = rules.moveRunnerToDestination(triple, "batter", "home", "error");
  assert.equal(rules.buildScoreLogEntry(home).hitType, "three-base");
  assert.equal(rules.buildScoreLogEntry(rules.applyHomeRun(triple, "8")).hitType, "home-run");
  // Four uninterrupted bases on the same hit, without the HR shortcut.
  const inside = rules.moveRunnerToDestination(triple,"third","home","hit");
  assert.ok(rules.shouldResetPlateAfterConfirm(inside));
  const game = confirmLoggedPlate(inside);
  assert.equal(game.game.battingOrder,2);
  assert.equal(game.scoreLog[0].hitType,"home-run");
  assert.equal(rules.battingTotals(game.scoreLog).rbi,1);
  assert.equal(rules.pitchingTotals(game,"own").sum.homeRuns,1);
  const tag = rules.buildScoreLogEntry(inside,[{source:"batter",destination:"home",resultLabel:"8-2 T.O"}]);
  assert.equal(tag.hitType,"three-base");
  assert.equal(rules.battingTotals([tag]).runs,0);
  assert.equal(rules.battingTotals([tag]).rbi,0);
  assert.equal(confirmLoggedPlate(home).game.battingOrder,2);
  assert.equal(rules.battingTotals([rules.buildScoreLogEntry(home)]).rbi,0);
}

// End-of-inning review: preserve the out on the correct player, leave
// stranded runners, and reverse only invalid provisional runs.
{
  const {state} = makeWalkGame(4);
  state.game.outs = 2;
  const ball = rules.advanceRunner(state, "batter", "hit", "6");
  assert.equal(ball.game.ownScore, 2);
  for (const [source, destination, resultLabel] of [["batter","first","6-3"], ["second","second","6-4"]]) {
    const resolved = rules.applyFieldOut(ball, source, resultLabel, destination, false);
    const refreshed = rules.refreshScoreLogWithRunners(resolved);
    const entry = rules.buildScoreLogEntry(ball, [{source, destination, resultLabel, flyOut:false}]);
    const done = rules.confirmPlateAppearance({...refreshed, scoreLog:[...refreshed.scoreLog, entry]});
    assert.equal(done.game.ownScore, 1);
    assert.equal(rules.recountScoresFromLog(done.scoreLog).own, 1);
    assert.equal(done.game.half, "裏");
    assert.equal(entry.showInningEndSlash, true);
    assert.equal(done.scoreLog.flatMap(e => e.marks).filter(m => m.text === "III").length, 1);
    assert.equal(done.scoreLog.flatMap(e => e.marks).filter(m => m.text === "l").length, 3);
    assert.equal(entry.marks.some(m => m.text === "III"), source === "batter");
    assert(!done.scoreLog[1].marks.some(m => m.kind === "score" || m.area === "home"));
  }
  assert.equal(rules.applyFieldOut(ball, "second", "6-4 T.O", "second").game.ownScore, 2);
  assert.equal(rules.applyFieldOut(ball, "batter", "5", "third").game.ownScore, 2);
  assert.equal(ball.game.ownScore, 2);
}
{
  const pitches = applyPitches(clone(data.initialState), ["foul", "strike", "strike"]);
  const dropped = rules.moveRunnerToDestination(pitches, "batter", "first", "dropped-third-strike");
  assert.equal(dropped.plate.pitches.length, 3);
  assert.equal(dropped.game.outs, 0);
  assert.equal(dropped.plate.pitchOwners.length, 3);
  const logged = confirmLoggedPlate(dropped);
  assert.equal(rules.battingTotals(logged.scoreLog).strikeouts, 1);
  assert.equal(rules.pitchingTotals(logged,"own").sum.strikeouts, 1);
  assert.equal(rules.battingTotals(logged.scoreLog).hits, 0);
  const stolen = rules.advanceRunner(confirmLoggedPlate(dropped), "first", "steal");
  const marks = stolen.scoreLog[0].marks;
  assert.equal(marks.filter(m => m.kind === "pitch").length, 3);
  assert.deepEqual(visibleAdvanceMarks(marks).map(m => m.area), ["first","second"]);
  assert(marks.some(m => m.text === "S"));
  assert(!marks.some(m => m.kind === "out" || m.text === "K 2-3"));
  const first = makeWalkGame(1).state;
  first.game.outs = 1;
  assert.equal(rules.canUseDroppedThirdStrike(applyPitches(first, ["strike","strike","strike"])), false);
  first.game.outs = 2;
  const rescued = rules.moveRunnerToDestination(applyPitches(first, ["strike","strike","strike"]), "batter","first","dropped-third-strike");
  assert.equal(rescued.game.outs,2);
  assert.equal(rescued.game.runners.second.id,first.game.runners.first.id);
  assert(!rescued.scoreLog[0].marks.some(m=>m.text==="振逃"));
  assert(!rules.shouldShowScorebookInningEndSlash(rescued));
  assert.equal(rules.canUseDroppedThirdStrike(applyPitches(first, ["strike","strike","strike"])), true);
}

// A return out must not remove the original hit or a previously confirmed steal.
{
  const single = confirmLoggedPlate(rules.advanceRunner(clone(data.initialState), "batter", "hit", "9"));
  const picked = rules.applyFieldOut(single, "first", "1-3 T.O", "first");
  assert.equal(visibleAdvanceMarks(picked.scoreLog[0].marks).length, 1);
  const stolen = rules.confirmPlateAppearance(rules.advanceRunner(single, "first", "steal"));
  const returned = rules.applyFieldOut(stolen, "second", "8-4 T.O", "second");
  assert(returned.scoreLog[0].marks.some(m => m.text === "S"));
  assert.equal(visibleAdvanceMarks(returned.scoreLog[0].marks).length, 2);
  const forced = rules.applyFieldOut(rules.advanceRunner(single, "batter", "hit", "6"), "second", "6-4", "second");
  assert(!forced.scoreLog[0].marks.some(m => m.area === "second" && m.kind === "note"));
}

// Count deliveries by the actual pitcher, not by the pitcher who ended the plate.
{
  let s = clone(data.initialState);
  s.ownTeam.battingSide = "top";
  s.game.currentOpponentPitcherJerseyNumber = "11";
  const pitch = type => { s = rules.applyPitch(s, type); };
  pitch("strike");
  pitch("foul");
  pitch("foul");
  s.game.currentOpponentPitcherJerseyNumber = "33";
  pitch("ball");
  pitch("dead");
  const entry = rules.buildScoreLogEntry(s);
  assert.deepEqual(entry.pitchOwners, ["11", "11", "11", "33", "33"]);
  assert.equal(rules.battingTotals([entry]).hbp, 1);
  assert.equal(rules.pitchingTotals(s, "own").rows.get("11").total, 3);
  s = rules.confirmPlateAppearance({ ...s, scoreLog: [entry] });
  assert.equal(rules.pitchingTotals(s, "own").rows.get("33").total, 2);
  assert.equal(rules.pitchingTotals(s, "opponent").rows.size, 0);
  const corrected = { ...entry, pitchOwners: ["11"] };
  const next = { ...entry, inning: 2, pitchOwners: ["11","33"] };
  s.scoreLog = [entry, corrected, next];
  const totals = rules.pitchingTotals(s, "own");
  assert.equal(totals.rows.get("11").total, 2);
  assert.deepEqual(totals.rows.get("33").innings, { 2: 1 });
  s.scoreLog = [{ ...entry, pitchOwners: undefined }];
  const old = rules.pitchingTotals(s, "own");
  assert.equal(old.estimated, true);
  assert.equal(old.rows.get("").total, 5);
  s.scoreLog = [{...entry, pitchOwners: [], marks: []}];
  assert.equal(rules.pitchingTotals(s, "own").rows.size, 0);
  assert.equal(rules.battingTotals(s.scoreLog).appearances, 0);
}
{
  let s = clone(data.initialState);
  for (let i = 0; i < 3; i++) s = rules.applyPitch(s, "strike");
  assert.equal(rules.battingTotals([rules.buildScoreLogEntry(s)]).strikeouts, 1);
  assert.equal(rules.advanceRunner(s, "batter", "dropped-third-strike").plate.pitchOwners.length, 3);
}
// Mid-count walk, inherited runner and a two-run homer by the next batter.
{
  let s = clone(data.initialState);
  s.game.currentOpponentPitcherJerseyNumber = "11";
  s = applyPitches(s, ["ball", "strike", "ball"]);
  s.game.currentOpponentPitcherJerseyNumber = "22";
  s = confirmLoggedPlate(applyPitches(s, ["ball", "ball"]));
  const walked = clone(s);
  s.plate = rules.addDelivery(s);
  s = confirmLoggedPlate(rules.applyHomeRun(s, "8"));
  s = confirmLoggedPlate(applyPitches(s, ["strike", "strike", "strike"]));
  const {rows, sum} = rules.pitchingTotals(s, "own");
  const starter = rows.get("11"), relief = rows.get("22");
  assert.deepEqual([starter.total, starter.walks, starter.runs, starter.earned], [3,1,1,1]);
  assert.deepEqual([relief.total, relief.batters, relief.hits, relief.homeRuns, relief.runs,
    relief.earned, relief.strikeouts, relief.outs], [6,2,1,1,1,1,1,1]);
  assert.deepEqual([sum.total, sum.runs, sum.earned], [9,2,2]);
  walked.plate = rules.addDelivery(walked);
  const dp = confirmLoggedPlate(rules.applyFieldOut(rules.applyFieldOut(walked, "first", "6-4", "second"),
    "batter", "4-3", "first", false));
  assert.equal(rules.pitchingTotals(dp, "own").rows.get("22").outs, 2);
  assert.deepEqual([1,2,3,5].map(rules.formatInnings), ["0 1/3","0 2/3","1","1 2/3"]);
  const picked = rules.confirmPlateAppearance(rules.applyFieldOut(
    {...walked,plate:{pitches:[],result:"",outNumber:0}}, "first", "1-3 T.O", "first"));
  const pick = rules.pitchingTotals(picked, "own");
  assert.equal(pick.rows.get("22").outs, 1);
  assert.equal(pick.sum.batters, 1);
}
{
  const loaded = makeWalkGame(12).state;
  const slam = confirmLoggedPlate(rules.applyHomeRun(loaded, "8"));
  const credits = rules.runsBattedIn(slam.scoreLog);
  assert.equal(rules.battingTotals(slam.scoreLog).rbi, 13);
  assert.equal(rules.battingTotals([slam.scoreLog[3]], credits).rbi, 1);
  assert.equal(rules.battingTotals([slam.scoreLog[12]], credits).rbi, 4);
  const caught = rules.applyFieldOut(makeWalkGame(1).state, "first", "CS 2-4", "second");
  assert.equal(rules.battingTotals(caught.scoreLog).steals, 0);
}
{
  const { explainAtBat, applyFieldOut, advanceRunner } = rules;
  const single = confirmLoggedPlate(advanceRunner(clone(data.initialState), "batter", "hit", "8"));
  const stolen = rules.confirmPlateAppearance(advanceRunner(single, "first", "steal"));
  const scored = rules.moveRunnerToDestination(stolen, "second", "home", "hit");
  const description = explainAtBat(scored.scoreLog[0]);
  assert.equal(description.play, "センターにヒットを打ちました。");
  assert.deepEqual(description.moves, ["盗塁で二塁に進みました。", "2番の打席でホームに帰りました。"]);
  const picked = explainAtBat(applyFieldOut(single, "first", "1-3 T.O", "first").scoreLog[0]);
  assert.equal(picked.play, "センターにヒットを打ちました。");
  assert.equal(picked.moves[0], "ピッチャーからファーストへの送球で、一塁ランナーが牽制死しました。");
  // The same T.O notation can be a pickoff, a tag on an advance or a
  // return after contact. Keep the original notation even across a reload.
  const tag = (s, from, to, label, pickoff) => {
    const entry = applyFieldOut(s, from, label, to, false, pickoff).scoreLog[0];
    return explainAtBat(JSON.parse(JSON.stringify(entry))).moves.at(-1);
  };
  const infield = confirmLoggedPlate(advanceRunner(clone(data.initialState), "batter", "hit", "5"));
  assert.equal(tag(infield, "first", "first", "走死"), "一塁に戻りきれず、牽制死しました。");
  assert.match(tag(infield, "first", "first", "2-3 T.O", true), /キャッチャーからファースト.*牽制死/);
  assert.match(tag(stolen, "second", "second", "1-6 T.O", true), /二塁ランナーが牽制死/);
  const third = rules.confirmPlateAppearance(advanceRunner(stolen, "second", "steal"));
  assert.match(tag(third, "third", "third", "1-5 T.O", true), /三塁ランナーが牽制死/);
  assert.equal(tag(infield, "first", "first", "走死", false), "一塁でタッチアウトになりました。");
  assert.match(tag(single, "first", "first", "1-3 T.O", false), /一塁でタッチアウト/);
  assert.equal(tag(single, "first", "second", "走死"), "二塁でタッチアウトになりました。");
  assert.match(tag(single, "first", "second", "2-4 T.O"), /二塁でタッチアウト/);
  assert.match(tag(stolen, "second", "second", "8-4 T.O"), /二塁でタッチアウト/);
  assert.match(tag(third, "third", "home", "3-2 T.O"), /本塁でタッチアウト/);
  const lineDrive = applyFieldOut(single, "batter", "1", undefined, true);
  const doubled = confirmLoggedPlate(applyFieldOut(lineDrive, "first", "1-3 T.O", "first"));
  assert.match(explainAtBat(doubled.scoreLog[0]).moves[0], /一塁に戻りきれずアウト/);
  const walk = makeWalkGame(1).state;
  assert.equal(explainAtBat(walk.scoreLog[0]).play, "四球で一塁に出ました。");
  assert.match(explainAtBat(applyFieldOut(walk, "first", "CS 2-4", "second").scoreLog[0]).moves[0], /盗塁を試みましたが、キャッチャーがセカンドに送球し、二塁でタッチアウト/);
  const homer = rules.buildScoreLogEntry(rules.applyHomeRun(walk, "7"));
  assert.equal(explainAtBat(homer,2).play, "レフトの頭上を越えるホームランを打ちました。この打席で2打点を挙げました。");
  const strikeout = rules.buildScoreLogEntry(applyPitches(clone(data.initialState), ["strike","foul","strike"]));
  assert.equal(explainAtBat(strikeout).play, "三振しました。");
  assert.doesNotMatch(JSON.stringify(explainAtBat(strikeout)), /ストライク|ファウル|→/);
  const ground = rules.buildScoreLogEntry(applyFieldOut(clone(data.initialState),"batter","6-3","first"));
  assert.equal(explainAtBat(ground).play, "ショートがファーストに送球し、バッターは一塁でアウトになりました。");
}
{
  const explainRun = (state, index) => rules.explainAtBat(state.scoreLog[index], 0, state.scoreLog).moves.at(-1);
  const loaded = makeWalkGame(3).state;
  const run = rules.moveRunnerToDestination(loaded, "third", "home", "hit");
  const hit = confirmLoggedPlate(rules.advanceRunner(run, "batter", "hit", "8"));
  assert.equal(explainRun(hit,0), "4番のバッターがセンターにヒットを打ち、ホームに帰りました。");
  const walk = makeWalkGame(4).state;
  assert.match(explainRun(walk,0), /4番のバッターが四球を選び、押し出し/);
  const error = rules.moveRunnerToDestination(loaded, "third", "home", "error");
  assert.match(explainRun(error,0), /エラーでホーム/);
  const steal = rules.moveRunnerToDestination(loaded, "third", "home", "steal");
  assert.match(explainRun(steal,0), /盗塁でホーム/);
  const twice = confirmLoggedPlate(rules.applyHomeRun(makeWalkGame(12).state,"9"));
  assert.match(explainRun(twice,0), /四球/);
  assert.match(explainRun(twice,9), /4番のバッターがライトの頭上を越えるホームラン/);
}
// Follow the lesson from a dummy bench through the second-inning sacrifice bunt.
{
  const { practiceState, practiceNewPlayerId, practiceSubstitute, practiceSwap, completePracticeLineup,
    preparePracticePinchHitter, practicePinchHitter, completePracticeOpponent, finishPracticeSecondInning, practiceMemo } = await importTypeScript("src/sample.ts");
  const {advanceRunner, applyPitch, applyFieldOut, confirmPlateAppearance} = rules;
  const initial = practiceState();
  const blank = p => !p.name && !p.jerseyNumber && !p.positionNumber;
  for (const [rows,prefix] of [[initial.ownOrder,"practice"], [initial.opponentOrder,"opponent"]]) {
    assert.equal(rows.length, 21);
    assert.ok(rows.every((p,i) => p.rowId === prefix + "-" + (i+1)));
  }
  assert.ok(initial.ownOrder.slice(0,9).every(blank));
  assert.ok(initial.ownOrder.slice(9,18).every(p => p.name && p.jerseyNumber && !p.positionNumber));
  assert.equal(initial.ownOrder[9].jerseyNumber, "5");
  const reserve = initial.ownOrder[17];
  assert.deepEqual([reserve.rowId, reserve.jerseyNumber, reserve.name], [practiceSubstitute.rowId, "15", "れん"]);
  assert.ok(initial.ownOrder.slice(18).every(blank));
  assert.ok(initial.opponentOrder.every(blank));
  assert.deepEqual([initial.game.currentBatterJerseyNumber, initial.game.currentPitcherJerseyNumber,
    initial.game.currentOpponentBatterJerseyNumber, initial.game.currentOpponentPitcherJerseyNumber], ["","","",""]);

  // Try each two-part assignment and complete the same three players as the lesson.
  const { tapBoard, tapReserve } = await importTypeScript("src/lineupTaps.ts");
  const rows = clone(initial.ownOrder);
  const newSlot = rows.findIndex((p,i) => i >= 9 && blank(p));
  assert.equal(rows[newSlot].rowId, practiceNewPlayerId);
  rows[newSlot].jerseyNumber = "3";
  function practiceOrder(info) {
    let draft = clone(rows), pick;
    Object.assign(draft[newSlot],info);
    const tap = target => {
      const field = Object.fromEntries(draft.filter(p => p.positionNumber).map(p => [p.positionNumber,p]));
      const result = typeof target === "string"
        ? tapReserve(draft,field,pick,draft.findIndex(p => p.rowId === target))
        : tapBoard(draft,field,pick,target,true);
      assert.ok(!result.error && !result.conflict);
      draft = result.rows ?? draft;
      pick = result.next;
    };
    tap({slot:0}); tap({pos:"1"});
    assert.ok(!draft[0].name && !draft[0].jerseyNumber && draft[0].positionNumber === "1");
    tap({pos:"8"}); tap("practice-10");
    assert.ok(draft.slice(9).some(p => p.positionNumber === "8" && p.name === "あおい"));
    tap({slot:1}); tap({slot:0}); tap(practiceNewPlayerId);
    assert.equal(draft[0].rowId,practiceNewPlayerId);
    pick = {reserveId:"practice-11"}; tap({slot:2});
    assert.equal(draft[2].positionNumber,"");
    tap({pos:"3"});
    const ready = completePracticeLineup(draft);
    assert.deepEqual(ready.slice(0,3),draft.slice(0,3));
    ready[0] = {...ready[0], jerseyNumber:"3", name:"そら"};
    return ready;
  }
  const filled = practiceOrder({jerseyNumber:"3"});
  assert.deepEqual(practiceOrder({jerseyNumber:"", name:"そら"}),filled);
  assert.deepEqual(practiceOrder({jerseyNumber:"3", name:"そら"}),filled);
  assert.deepEqual(filled.slice(0,3).map(p => [p.jerseyNumber, p.positionNumber]),
    [["3","1"],["5","8"],["10","3"]]);
  assert.deepEqual(filled.slice(0,9).map(p => p.positionNumber).sort().join(""), "123456789");
  assert.deepEqual(filled.slice(0,9).map(p => p.rowId).sort(), rows.slice(9).filter(p => !blank(p) && p.rowId !== reserve.rowId).map(p => p.rowId).sort());
  assert.equal(new Set(filled.map(p => p.rowId)).size, 21);
  const bench = filled.slice(9).filter(p => !blank(p));
  assert.deepEqual(bench, [reserve]);
  // Insert the fourth batter before the first, shifting all three batters down.
  const battingOrder = [...filled];
  const [moved] = battingOrder.splice(practiceSwap.from - 1, 1);
  battingOrder.splice(practiceSwap.to - 1, 0, moved);
  const reordered = rules.updateLineup(initial, "own", battingOrder);
  // Swapping second base and shortstop leaves the batting order and bench intact.
  const switched = rules.assignPosition(reordered.ownOrder, 5, "6");
  let s = rules.updateLineup(reordered, "own", switched);
  assert.deepEqual(s.ownOrder.map(p => [p.rowId,p.battingOrder]), reordered.ownOrder.map(p => [p.rowId,p.battingOrder]));
  assert.deepEqual([s.ownOrder[5],s.ownOrder[7]].map(p => [p.name,p.positionNumber]), [["りく","6"],["つばさ","4"]]);
  assert.deepEqual(s.ownOrder.slice(9), reordered.ownOrder.slice(9));
  assert.deepEqual(s.ownOrder.slice(0,4).map(p => [p.battingOrder,p.name,p.jerseyNumber,p.positionNumber]),
    [["1","ゆう","2","2"],["2","そら","3","1"],["3","あおい","5","8"],["4","ひなた","10","3"]]);
  assert.equal(s.game.currentBatterJerseyNumber, "2");
  assert.equal(s.game.currentPitcherJerseyNumber, "3");
  assert.ok(s.opponentOrder.every(blank));
  assert.ok(!s.lineupChanges?.length);
  s.game.gameStarted = true;
  const openingOrders = clone({ ownOrder: s.ownOrder, opponentOrder: s.opponentOrder });
  const firstInning = [snapshotState(s)];

  // The second batter's memo survives confirmation of the wild pitch.
  s = confirmLoggedPlate(advanceRunner(applyPitches(s,["looking","foul"]), "batter","hit","8"));
  firstInning.push(snapshotState(s));
  s = confirmPlateAppearance(advanceRunner(applyPitch(s,"ball"),"first","steal"));
  s = advanceRunner(applyPitch(s,"ball"),"second","wild-pitch");
  s.plate.memo = practiceMemo;
  s = confirmPlateAppearance(s);
  assert.equal(s.plate.confirmedPlayCount, 2);
  s = confirmLoggedPlate(applyFieldOut(s,"batter","6-3","first"));
  const [runner, batter] = s.scoreLog;
  assert.ok(runner.marks.some(m => m.area === "second" && m.text === "S"));
  assert.ok(runner.marks.some(m => m.area === "third" && m.text === "WP"));
  assert.equal(rules.formatPlateMemo(runner), "");
  assert.equal(rules.formatPlateMemo(batter), "1回: 2球目はミットに当たって後ろへ。暴投とも捕逸とも取れる。");
  assert.equal(s.plate.memo, undefined);
  assert.deepEqual([runner.jerseyNumber, batter.playerName], ["2","そら"]);
  firstInning.push(snapshotState(s));
  const ground = applyFieldOut(s, "batter", "3A", "first");
  s = confirmLoggedPlate(applyFieldOut(ground, "third", "3-2 T.O", "home"));
  assert.equal(s.game.half, "裏");
  // Swap two fielders and bring in a reserve at left, all in a single confirmation.
  const swap = {position:"1",swap:"8"};
  const firstMove = fieldEditor.previewDefense(s, [swap]);
  assert.equal(firstMove.fielders["7"].name, "ひかる");
  assert.ok(firstMove.reserves.some(p => p.rowId === bench[0].rowId));
  const changes = fieldEditor.previewDefense(s, [swap, {position:"7",rowId:bench[0].rowId}]);
  assert.equal(changes.error, "");
  assert.equal(changes.fielders["7"].name, "れん");
  assert.equal(changes.battingOrders["7"], 7);
  assert.equal(changes.fielders["9"].name, "なぎ");
  assert.equal(s.ownOrder[6].name, "ひかる");
  s = changes.next;
  assert.equal(s.game.currentPitcherJerseyNumber, "5");
  assert.deepEqual(s.ownOrder.slice(0,4).map(p => [p.jerseyNumber, p.positionNumber]),
    [["2","2"],["3","8"],["5","1"],["10","3"]]);
  assert.deepEqual(s.ownOrder.slice(6,9).map(p => [p.jerseyNumber,p.positionNumber]),
    [["15","7"],["4","4"],["14","9"]]);
  assert.deepEqual(fieldEditor.availableBench(s,"own").filter(p => !blank(p)).map(p => p.name), ["ひかる"]);
  assert.deepEqual(s.lineupChanges.map(c => [c.slot,c.before.jerseyNumber,c.after.jerseyNumber,c.defense.pitch]),
    [[2,"3","3",0],[3,"5","5",0],[7,"9","15",0]]);

  // The unknown leadoff hitter doubles to right, then tries to score on a single.
  firstInning.push(snapshotState(s));
  const right = advanceRunner({ ...s, plate: rules.addDelivery(s) }, "batter", "hit", "9");
  s = confirmLoggedPlate(rules.moveRunnerToDestination(right, "first", "second", "hit"));
  assert.equal(s.scoreLog[3].unregisteredId, "opponent-1");
  assert.equal(s.scoreLog[3].hitType, "two-base");
  assert.equal(s.game.runners.second.battingOrder, 1);
  assert.ok(s.opponentOrder.every(blank));
  s = rules.updateLineup(s, "opponent", s.opponentOrder.map((p,i) =>
    i === 1 ? {...p, jerseyNumber:"2", batterBox:"left"} : p), false);
  firstInning.push(snapshotState(s));
  const gap = advanceRunner({ ...s, plate: rules.addDelivery(s) }, "batter", "hit", "5・6");
  const run = rules.moveRunnerToDestination(gap, "second", "home", "hit");
  assert.equal(run.game.opponentScore, 1);
  const tag = rules.formatBasePlay(["7", "6", "2"], "home", "tag");
  s = confirmLoggedPlate(rules.applyHomeRunnerOut(run, "second", tag, s.game.runners.second.id));
  assert.deepEqual([s.game.outs, s.game.opponentScore, s.game.runners.first.jerseyNumber], [1, 0, "2"]);
  assert.ok(s.scoreLog[3].marks.some(m => m.area === "home" && m.text === "7-6-2 T.O"));
  assert.ok(!s.scoreLog[3].marks.some(m => m.kind === "score"));
  assert.equal(s.scoreLog[4].hitType, "single");

  // The pinch runner stays on first through the pinch hitter's fly, then is picked off.
  const openRow = state => fieldEditor.availableBench(state,"opponent").find(blank).rowId;
  assert.equal(openRow(s), "opponent-10");
  s = rules.selectBenchRunner(s, "first", openRow(s), "12");
  assert.equal(s.game.runners.first.jerseyNumber, "12");
  assert.equal(s.lineupChanges.at(-1).pinchRun.scoreLogKey, rules.getScoreLogKey(s.scoreLog[4]));
  assert.equal(openRow(s), "opponent-11");
  const withReserve = preparePracticePinchHitter(s);
  assert.equal(openRow(s), "opponent-11");
  const hitter = fieldEditor.availableBench(withReserve, "opponent").find(p => p.rowId === practicePinchHitter.rowId);
  assert.deepEqual([hitter.jerseyNumber, hitter.name], ["11", "まこと"]);
  s = rules.selectBenchBatter(withReserve, hitter.rowId);
  assert.equal(s.opponentOrder[2].rowId, hitter.rowId);
  assert.equal(s.opponentOrder.filter(p => p.jerseyNumber === "11").length, 1);
  firstInning.push(snapshotState(s));
  s = confirmLoggedPlate(applyFieldOut(s, "batter", "7", undefined, true));
  assert.deepEqual([s.game.outs, s.game.runners.first.jerseyNumber], [2, "12"]);
  firstInning.push(snapshotState(s));
  const start = confirmLoggedPlate(applyFieldOut(s, "first", "1-3 T.O", "first", false, true));
  assert.deepEqual([start.scoreLog[4].jerseyNumber, start.scoreLog[4].hitType], ["2","single"]);
  assert.ok(start.scoreLog[4].marks.some(m => m.pickoff && m.area === "first" && m.text === "1-3 T.O"));
  assert.equal(start.scoreLog[5].pinchHitFor.unregisteredId, "opponent-3");
  assert.deepEqual([start.scoreLog[5].jerseyNumber, start.scoreLog[5].playerName], ["11", "まこと"]);
  assert.deepEqual(practiceState(), initial);

  // The third-out pickoff gets a separate score cell. Play the next inning from the fourth batter.
  assert.equal(start.scoreLog.length, 7);
  assert.deepEqual([start.game.inning, start.game.half, start.game.outs, start.game.battingOrder], [2, "表", 0, 4]);
  assert.equal(start.game.currentBatterJerseyNumber, "10");
  assert.deepEqual(rules.getBatterHistory(start.scoreLog, "own", 7, start.lineupChanges, start).players
    .map(p => [p.playerName,p.positions]), [["ひかる",["7"]],["れん",["7"]]]);
  const foul = confirmLoggedPlate(applyFieldOut(applyPitch(start, "foul"), "batter", "F3", undefined, true));
  assert.deepEqual([foul.game.outs, foul.game.battingOrder], [1, 5]);
  assert.ok(foul.scoreLog.at(-1).marks.some(m => m.flyOut && m.text === "F3"));

  // The right fielder picks up the ball in right-center and throws to first.
  // Only an out or error sends that throw from the field UI to the scorebook.
  const contact = advanceRunner({ ...foul, plate: rules.addDelivery(foul) }, "batter", "hit", "8・9");
  const shortcut = rules.buildScoreLogEntry(contact);
  const toFirst = rules.formatBasePlay(rules.coverSequence(["9"], "3"), "first", "force");
  const outPreview = rules.buildScoreLogEntry(contact, [
    { source:"batter", destination:"first", resultLabel:toFirst }
  ]);
  assert.ok(outPreview.marks.some(m => m.kind === "fielderOut" && m.text === "9-3"));
  const single = confirmLoggedPlate(rules.classifyCurrentPlay(contact, [], []));
  const savedHit = single.scoreLog.at(-1);
  assert.deepEqual(savedHit.marks, shortcut.marks);
  assert.deepEqual(rules.explainAtBat(savedHit), rules.explainAtBat(shortcut));
  assert.match(rules.explainAtBat(savedHit).play, /右中間/);
  assert.doesNotMatch(rules.explainAtBat(savedHit).play, /送球|アウト|エラー/);
  assert.equal(single.game.outs, 1);
  assert.equal(single.game.runners.first.battingOrder, 5);
  assert.equal(savedHit.hitType, "single");
  assert.ok(savedHit.marks.some(m => m.kind === "hitLocation" && m.text === "8・9"));
  const bunt = advanceRunner({ ...single, plate: { ...rules.addDelivery(single), bunt: true } }, "batter", "hit", "5");
  const end = confirmLoggedPlate(applyFieldOut(bunt, "batter", "5-3", "first"));
  assert.deepEqual([end.game.outs, end.game.ownScore, end.game.opponentScore], [2, 0, 0]);
  assert.equal(end.game.runners.second.id, single.game.runners.first.id);
  assert.ok(end.scoreLog.at(-1).marks.some(m => m.text === "5-3" && m.sacrificeBunt));

  // A tied game only offers the tie-break before the next inning starts.
  assert.equal(rules.canStartTieBreak(end), false);
  const { state: tied, snapshots } = finishPracticeSecondInning(end);
  assert.deepEqual(snapshots.map(({game:g}) => [g.inning, g.half, g.outs, g.battingOrder]),
    [[2,"表",2,7], [2,"裏",0,4], [2,"裏",1,5], [2,"裏",2,6]]);
  assert.equal(tied.scoreLog.length, 14);
  assert.equal(tied.scoreLog[10].playerName, "れん");
  assert.ok(tied.scoreLog[9].marks.some(m => m.sacrificeBunt));
  assert.equal(rules.formatPlateMemo(tied.scoreLog[1]), rules.formatPlateMemo(batter));
  assert.deepEqual([tied.game.inning, tied.game.half, tied.game.battingOrder, tied.game.outs,
    tied.game.ownScore, tied.game.opponentScore], [3,"表",8,0,0,0]);
  assert.ok(rules.canStartTieBreak(tied));
  assert.ok(tied.scoreLog.every(entry => entry.inning <= 2 && !entry.tieBreakBase));

  // Enter Haru after the game, then complete the opening sheet and carry it
  // through both substitutions without recording a new change.
  const { getStarters, editPlayerInfo, correctStarters } = await importTypeScript("src/starterCorrection.ts");
  const ended = {
    openingOrders,
    state: { ...tied, game: { ...tied.game, gameEnded: true } },
    preAtBatSnapshots: [...firstInning, ...[start, foul, single].map(snapshotState), ...snapshots],
    currentAtBatStartSnapshot: snapshotState(tied)
  };
  const leadoff = ended.state.opponentOrder[0];
  assert.ok(blank(leadoff));
  const numbered = editPlayerInfo(ended, "opponent", leadoff.rowId, "jerseyNumber", "8");
  const named = editPlayerInfo(numbered.record, "opponent", leadoff.rowId, "name", "はる");
  const visitors = named.record.state.opponentOrder;
  assert.deepEqual(visitors.slice(0,3).map(p => p.jerseyNumber), ["8","12","11"]);
  const preview = rules.assignPosition(visitors, 0, "8");
  const filledStarters = completePracticeOpponent(getStarters(named.record,"opponent"), preview[0].positionNumber);
  const projected = correctStarters(named.record,"opponent",filledStarters);
  assert.ok(projected.record, projected.conflict);
  const game = projected.record;
  const { scoreLog, lineupChanges, opponentOrder } = game.state;
  const slots = order => order.map(p => [p.rowId,p.battingOrder,p.batterBox]);
  assert.deepEqual(slots(opponentOrder), slots(ended.state.opponentOrder));
  assert.equal(lineupChanges.length, tied.lineupChanges.length);
  const completed = getStarters(game, "opponent");
  assert.deepEqual(completed[0], preview[0]);
  assert.deepEqual(completePracticeOpponent(completed,"8"),completed);
  for (const lineup of [completed, opponentOrder, ...game.preAtBatSnapshots.map(s => s.opponentOrder)]) {
    assert.deepEqual(lineup.slice(0,9).map(p => p.positionNumber), ["8","2","6","3","5","7","9","4","1"]);
    assert.ok(lineup.slice(9).every(p => !p.positionNumber));
  }
  assert.ok(completed.slice(0,11).every(p => p.name && p.jerseyNumber));
  assert.ok(completed.slice(11).every(blank));
  assert.deepEqual(completed.slice(0,9).map(p => p.jerseyNumber), ["8","2","6","3","5","7","9","4","1"]);
  assert.deepEqual(completed.slice(9,11).map(p => [p.jerseyNumber,p.name]), [["12","はやと"],["11","まこと"]]);
  assert.deepEqual([scoreLog[3].playerName, scoreLog[3].jerseyNumber, scoreLog[3].unregisteredId],
    ["はる","8",undefined]);
  assert.equal(game.preAtBatSnapshots[4].game.runners.second.name, "はる");
  assert.deepEqual([scoreLog[4].jerseyNumber, scoreLog[4].batterBox], ["2","left"]);
  const pr = lineupChanges.find(c => c.pinchRun);
  assert.deepEqual(pr.pinchRun, tied.lineupChanges.at(-1).pinchRun);
  assert.deepEqual(pr.before, rules.batterRecord(completed[1]));
  assert.deepEqual(pr.after, { ...rules.batterRecord(completed[9]), positionNumber: "2" });
  assert.deepEqual(scoreLog[5].pinchHitFor, rules.batterRecord(completed[2]));
  assert.deepEqual([scoreLog[5].playerRowId, scoreLog[5].jerseyNumber, scoreLog[5].playerName],
    [completed[10].rowId,"11",completed[10].name]);
  assert.deepEqual(opponentOrder.slice(1,3).map(p => p.rowId), [completed[9].rowId,completed[10].rowId]);
  assert.equal(scoreLog[1].memo, practiceMemo);
  // The newly identified pitcher owns the previously unattributed outs.
  assert.equal(game.state.game.currentOpponentPitcherJerseyNumber, "1");
  assert.deepEqual(scoreLog.map(e => e.marks), tied.scoreLog.map(e => e.marks.map(m =>
    e.teamKey === "own" && m.outPitcher === "" ? { ...m, outPitcher: "1" } : m)));

  // Correct only the fifth batter's hit direction on the completed score sheet.
  const { startCorrection, mergeCorrection } = await importTypeScript("src/correction.ts");
  const edit = startCorrection(game, 8);
  assert.deepEqual([edit.state.game.inning, edit.state.game.half, edit.state.game.battingOrder], [2, "表", 5]);
  const corrected = confirmLoggedPlate(advanceRunner({ ...edit.state, plate: rules.addDelivery(edit.state) },
    "batter", "hit", "7・8"));
  const result = mergeCorrection(game, corrected, [...edit.starts, snapshotState(edit.state)], undefined, 8);
  assert.ok(result.record, result.conflict);
  const { state: revised, preAtBatSnapshots: starts } = result.record;
  assert.deepEqual([revised.game.gameEnded, revised.game.ownScore, revised.game.opponentScore], [true, 0, 0]);
  assert.equal(revised.scoreLog[8].hitType, "single");
  assert.deepEqual(revised.scoreLog[8].marks.filter(m => m.kind === "hitLocation").map(m => m.text), ["7・8"]);
  assert.match(rules.explainAtBat(revised.scoreLog[8]).play, /左中間/);
  assert.doesNotMatch(rules.explainAtBat(revised.scoreLog[8]).play, /右中間|送球/);
  assert.equal(starts[9].game.runners.first.battingOrder, 5);
  assert.equal(starts[10].game.runners.second.battingOrder, 5);
  assert.deepEqual(revised.scoreLog.slice(0,8), scoreLog.slice(0,8));
  assert.deepEqual(revised.scoreLog.slice(9), scoreLog.slice(9));
  assert.deepEqual(revised.lineupChanges, lineupChanges);
  assert.deepEqual(revised.opponentOrder, opponentOrder);
  assert.deepEqual(getStarters(result.record, "opponent"), completed);
}
// A bunt followed by a relay home on a second hit to the same gap.
{
  const { advanceRunner, addDelivery, applyFieldOut, moveRunnerToDestination, applyHomeRunnerOut } = rules;
  const single = state => advanceRunner({ ...state, plate: addDelivery(state) }, "batter", "hit", "5・6");
  const first = confirmLoggedPlate(single(clone(data.initialState)));
  const lead = first.game.runners.first.id;
  // Moving the runner up on a slow roller alone does not make it a bunt.
  for (const [fielder, bunt] of [["2", false], ["1", false], ["5", true]]) {
    const contact = { ...first, plate: { ...addDelivery(first), bunt } };
    const play = advanceRunner(contact, "batter", "hit", fielder);
    const saved = confirmLoggedPlate(applyFieldOut(play, "batter", fielder + "-3", "first"));
    assert.equal(saved.game.runners.second.id, lead);
    assert.equal(rules.battingTotals(saved.scoreLog).sacrificeBunts, bunt ? 1 : 0);
    if (!bunt) continue;
    const attempt = moveRunnerToDestination(single(saved), "second", "home", "hit");
    const tag = rules.formatBasePlay(["7", "6", "2"], "home", "tag");
    const end = confirmLoggedPlate(applyHomeRunnerOut(attempt, "second", tag, lead));
    assert.deepEqual([end.game.outs, end.game.ownScore], [2, 0]);
    assert.ok(end.scoreLog[0].marks.some(m => m.area === "home" && m.text === "7-6-2 T.O"));
    assert.equal(end.scoreLog[2].hitType, "single");
    assert.equal(end.game.runners.first.scoreCard.hitLocation, "5・6");
  }
}
// A runner steals, advances on a throw, and scores on a separate 3A.
{
  const {advanceRunner, applyPitch, applyFieldOut, moveRunnerToDestination, confirmPlateAppearance} = rules;
  let s = confirmLoggedPlate(advanceRunner(applyPitches(clone(data.initialState),["strike","foul"]), "batter","hit","8"));
  s = confirmPlateAppearance(advanceRunner(applyPitch(s,"ball"),"first","steal"));
  const bunt = { ...s, plate: { ...rules.addDelivery(s), bunt: true } };
  const sacrifice = confirmLoggedPlate(applyFieldOut(moveRunnerToDestination(bunt,"second","third","hit"),"batter","5-3","first"));
  assert.deepEqual(rules.explainAtBat(sacrifice.scoreLog[0],0,sacrifice.scoreLog).moves, [
    "盗塁で二塁に進みました。", "2番の犠牲バントで三塁に進みました。"
  ]);
  s = confirmLoggedPlate(applyFieldOut(moveRunnerToDestination(s,"second","third","hit"),"batter","6-3","first"));
  s = confirmLoggedPlate(applyFieldOut(moveRunnerToDestination(s,"third","home","hit"),"batter","3A","first"));
  assert.equal(s.game.ownScore,1);
  assert.equal(s.game.outs,2);
  const {moves} = rules.explainAtBat(s.scoreLog[0],0,s.scoreLog);
  assert.equal(moves[0],"盗塁で二塁に進みました。");
  assert.match(moves[1],/ショートがファーストに送球する間に三塁/);
  assert.match(moves[2],/3番.*ファースト.*ホーム/);
}
// v166 retains the call on every pitch, including a swing before two strikes.
for (const [first, second, symbols] of [
  ["swinging","looking",["◎","✕"]],
  ["looking","swinging",["✕","◎"]],
  ["swinging","swinging",["◎","◎"]]
]) {
  const start = rules.confirmPlateAppearance(rules.applyPitch(clone(data.initialState), first));
  assert.deepEqual([start.game.strikes, start.game.outs, start.plate.pitches[0]], [1, 0, symbols[0]]);
  const two = rules.confirmPlateAppearance(rules.applyPitch(start, second));
  assert.equal(two.game.strikes, 2);
  assert(rules.canUseDroppedThirdStrike(two));
  assert.deepEqual(rules.buildCurrentScoreCellMarks(two).filter(m=>m.kind==="pitch").map(m=>m.text), symbols);
  const direct = rules.moveRunnerToDestination(two,"batter","first","dropped-third-strike");
  assert.deepEqual(direct.plate.pitches,[...symbols,"◎"]);
  assert.equal(direct.plate.pitchOwners.length,3);
  const walk = confirmLoggedPlate(applyPitches(two, ["foul","ball","ball","ball","ball"]));
  assert.deepEqual(walk.game.runners.first.scoreCard.pitches, [...symbols,"△","●","●","●","●"]);
  assert.equal(rules.pitchingTotals(walk,"own").sum.total, 7);
}

// Both third-strike calls can become a dropped third strike. Never charge
// another delivery, or retain a called strikeout after a safe advance.
for (const [call, code, description] of [["swinging","SK",/空振り三振/], ["looking","K",/見逃し三振/]]) {
  const strikeout = s => applyPitches(s, ["strike","foul","foul",call]);
  const result = strikeout(clone(data.initialState));
  const log = confirmLoggedPlate(result);
  const entry = log.scoreLog[0];
  assert.equal(entry.marks.find(m=>m.kind==="fielderOut").text,code);
  assert.match(rules.explainAtBat(entry).play,description);
  assert.equal(Boolean(entry.calledStrikeout),call==="looking");
  for (const outs of [0,1,2]) {
    const first = makeWalkGame(1).state;
    first.game.outs = outs;
    assert.equal(rules.canUseDroppedThirdStrike(strikeout(first)),outs===2);
  }
  const drop = rules.moveRunnerToDestination(result,"batter","first","dropped-third-strike");
  const safe = confirmLoggedPlate(drop);
  const thrown = confirmLoggedPlate(rules.applyFieldOut(drop,"batter","2-3","first"));
  assert.match(rules.explainAtBat(safe.scoreLog[0]).play,/振り逃げ.*一塁に出ました/);
  assert.match(rules.explainAtBat(thrown.scoreLog[0]).play,/振り逃げ.*アウト/);
  for (const [record,outs] of [[log,1],[safe,0],[thrown,1]]) {
    const saved = JSON.parse(JSON.stringify(record));
    const cell = saved.scoreLog[0];
    assert.equal(cell.pitchOwners.length,4);
    assert.deepEqual(cell.marks.filter(m=>m.kind==="pitch").map(m=>m.text),["✕","△","△",call==="swinging" ? "◎" : "✕"]);
    if (record!==log) assert(!cell.calledStrikeout && !cell.marks.some(m=>rules.isStrikeout(m.text)));
    assert.equal(rules.battingTotals(saved.scoreLog).strikeouts,1);
    const pitching = rules.pitchingTotals(saved,"own").sum;
    assert.deepEqual([pitching.total,pitching.strikeouts,pitching.hits,pitching.outs],[4,1,0,outs]);
    delete cell.pitchOwners;
    assert.equal(rules.pitchingTotals(saved,"own").sum.total,4);
  }
}

// The example must be an editable game, not a detached score sheet.
{
  const sample = await importTypeScript("src/sample.ts");
  const storage = await importTypeScript("src/persistence.ts");
  const map = new Map();
  globalThis.window = {localStorage:{
    getItem:k => map.get(k) ?? null, setItem:(k,v) => map.set(k,v), removeItem:k => map.delete(k)
  }};
  try {
    assert.equal(storage.loadGameIndex().length,1);
    const game = storage.loadGame(sample.sampleId);
    for (const frame of [game.state, game.currentAtBatStartSnapshot, ...game.preAtBatSnapshots]) {
      assert.deepEqual([frame.ownTeam.color, frame.ownTeam.colorHex], ["blue", "#255aaf"]);
      assert.deepEqual([frame.opponentTeam.color, frame.opponentTeam.colorHex], ["black", "#394253"]);
    }
    assert.equal(storage.loadGameIndex()[0].gameEnded, true);
    assert.equal(game.state.game.gameEnded, true);
    assert.equal(game.state.game.gameStarted, true);
    assert(!game.preAtBatSnapshots.some(snapshot => snapshot.game.gameEnded));
    assert(!sample.practiceState().game.gameEnded);
    const {state,preAtBatSnapshots} = game;
    const log = state.scoreLog;
    const roster = data.initialState.ownOrder;
    assert.ok(roster.every(p=>p.name && !/\s/.test(p.name)));
    assert.deepEqual(roster.slice(8).map(p=>[p.name,p.jerseyNumber,p.battingOrder,p.positionNumber]),[
      ["植原","14","9","9"], ["平木","11","",""], ["橋本","8","",""], ["浅井","12","",""], ["望月","7","",""], ["伊藤","13","",""]
    ]);
    assert.equal(roster[8].batterBox,"left");
    assert.equal(roster.at(-1).batterBox,"left");
    assert.equal(new Set(roster.map(p => p.jerseyNumber)).size, roster.length);
    const practice = sample.practiceState();
    assert.equal(practice.ownTeam.name,"自チーム");
    assert.equal(state.ownTeam.name,"埼玉西武ライオンズ");
    assert.doesNotMatch(JSON.stringify([practice, game]) + await readFile("src/Lesson.tsx", "utf8"),
      /ドリーム|東村山|higashimurayama-dream/);
    assert.deepEqual(game.openingOrders.ownOrder, preAtBatSnapshots[0].ownOrder);
    assert.deepEqual(game.openingOrders.opponentOrder, preAtBatSnapshots[0].opponentOrder);
    const reserves = practice.ownOrder.filter(data.hasPlayerInfo);
    assert.equal(new Set(reserves.map(p=>p.name)).size, 9);
    assert.equal(new Set(reserves.map(p=>p.jerseyNumber)).size, 9);
    const examples = JSON.stringify([practice, game]) + await readFile("src/ScoreLegend.tsx", "utf8") +
      await readFile("src/scoreLegendData.ts", "utf8") + await readFile("src/Lesson.tsx", "utf8");
    for (const player of roster) assert.ok(!examples.includes(player.name), "real name in example: " + player.name);
    assert.deepEqual([game.notes.date, game.notes.time, game.notes.place], ["2026-06-04", "18:00", "阪神甲子園球場"]);
    assert.equal(storage.loadGameIndex()[0].opponentTeamName, "阪神タイガース");
    const {ownOrder,opponentOrder} = game.openingOrders;
    assert.deepEqual(ownOrder.slice(0,9).map(p=>p.jerseyNumber), ["25","62","7","26","10","8","51","6","61"]);
    assert.deepEqual(opponentOrder.slice(0,9).map(p=>p.jerseyNumber), ["9","7","1","8","3","67","17","4","16"]);
    assert.equal(ownOrder.map(p=>p.positionNumber).join(""), "947325861");
    assert.equal(opponentOrder.map(p=>p.positionNumber).join(""), "547938261");
    assert.equal(log.length,69);
    assert.equal(preAtBatSnapshots.length,log.length);
    assert.equal(new Set(log.map(rules.getScoreLogKey)).size,69);
    for (const [i,entry] of log.entries()) {
      const snap = preAtBatSnapshots[i];
      assert.equal(rules.getCurrentScoreLogKey(snap), rules.getScoreLogKey(entry));
      const own = entry.teamKey === "own";
      const player = (own ? snap.ownOrder : snap.opponentOrder)[entry.battingOrder - 1];
      assert.deepEqual([entry.playerName,entry.jerseyNumber,entry.batterBox], [player.name,player.jerseyNumber,player.batterBox]);
      assert.deepEqual([...new Set(entry.pitchOwners)], [own ? snap.game.currentOpponentPitcherJerseyNumber : snap.game.currentPitcherJerseyNumber]);
    }
    assert.deepEqual(rules.recountScoresFromLog(log), {own:4,opponent:2});
    assert.equal(rules.getDoublePlayParts(log).size,4);
    assert.ok(log[3].marks.some(m=>m.sacrificeFly));
    assert.ok(log[17].marks.some(m=>m.text==="CS 2-6" && m.timing===1));
    assert.equal(log[18].steps[1].timing,1);
    assert.deepEqual(log.filter(e=>e.pinchHitFor).map(e=>e.jerseyNumber),["85","00","12"]);
    assert.ok(state.lineupChanges.some(c => c.pinchRun?.base==="first" && c.after.jerseyNumber==="62"));
    assert.deepEqual(log.filter(e=>e.memo),[log[25]]);
    assert.match(log[25].memo,/打点は1/);
    assert.equal(rules.formatPlateMemo(log[25]), "4回: " + log[25].memo);
    assert.ok(preAtBatSnapshots.every(s=>!s.plate.memo));
    for (const [i,code] of [[7,"5-4-3"],[24,"9E"],[25,"9E-2"],[45,"3E"],[46,"6-4-3"],[66,"1-4E"]])
      assert.ok(log[i].marks.some(m=>m.text===code),code);
    assert.match(rules.explainAtBat(log[67]).play,/ファーストへのゴロ/);
    const rbi = rules.runsBattedIn(log);
    assert.deepEqual(log.flatMap((e,i)=>rbi.get(rules.getScoreLogKey(e)) ? [i] : []), [3,25,38,42,67]);
    // Box score by batting side. Each row lists the opposing pitcher, pitches,
    // outs, batters, hits, strikeouts, walks, hit batters, runs and earned runs.
    for (const [team,innings,batting,pitchers] of [
      ["own",[1,0,0,2,0,1,0,0,0],[35,32,4,7,3,8,1,1,1],[
        ["16",88,12,18,5,3,1,1,3,2],["54",15,3,3,0,2,0,0,0,0],["30",24,6,8,2,2,0,0,1,1],
        ["49",11,3,3,0,0,0,0,0,0],["37",17,3,3,0,1,0,0,0,0]]],
      ["opponent",[0,0,0,0,1,0,0,0,1],[34,31,2,4,2,7,3,0,0],[
        ["61",101,21,25,4,4,1,0,1,1],["52",11,3,3,0,2,0,0,0,0],["20",34,3,6,0,1,2,0,1,0]]]
    ]) {
      const entries = log.filter(e=>e.teamKey===team);
      assert.equal(entries.filter(e=>e.showInningEndSlash).length,9);
      assert.deepEqual(innings.map((_,i)=>entries.filter(e=>e.inning===i+1 && e.marks.some(m=>m.kind==="score")).length),innings);
      const b = rules.battingTotals(entries);
      assert.deepEqual([b.appearances,b.atBats,b.runs,b.hits,b.rbi,b.strikeouts,b.walks,b.hbp,b.sacrificeFlies],batting);
      const totals = rules.pitchingTotals(state,team);
      assert.equal(totals.sum.outs,27);
      assert.deepEqual([...totals.rows].map(([n,p])=>[n,p.total,p.outs,p.batters,p.hits,p.strikeouts,p.walks,p.hbp,p.runs,p.earned]),pitchers);
    }
    assert.equal(map.size,0);
    assert.equal(storage.saveGame(sample.practiceId,game),false);
    assert.equal(map.size,0);
    const fresh = sample.practiceState();
    storage.saveGame("real",{state:fresh,preAtBatSnapshots:[],currentAtBatStartSnapshot:storage.stripScoreLog(fresh)});
    const before = map.get("aiscore.game.real");
    assert.match(game.notes.memo, /NPB/);
    const old = makeWalkGame(1);
    old.notes = {event:"少年野球大会　決勝戦",memo:"追記"};
    old.state.ownOrder[4].name = "編集済み";
    assert.ok(storage.saveGame("sample",old));
    const previous = map.get("aiscore.game.sample");
    const legacy = storage.loadGame("sample");
    assert.equal(legacy.notes.memo,"追記");
    assert.equal(legacy.state.ownOrder[4].name,"編集済み");
    assert.doesNotMatch(JSON.stringify(legacy), /東村山|ドリーム/);
    assert.match(storage.loadGameIndex().find(g=>g.id==="sample").event,/旧サンプル/);
    assert.equal(map.get("aiscore.game.sample"),previous);
    storage.deleteGame("sample");
    assert.equal(storage.loadGame(sample.sampleId).state.scoreLog.length,69);
    game.notes.memo = "西武の先発メンバーは6月4日の阪神戦と同じです。試合内容は架空です。\nマスをタップすると打席の解説が読めます。\n追加した試合メモ";
    storage.saveGame(sample.sampleId,game);
    assert.equal(storage.loadGame(sample.sampleId).notes.memo,"追加した試合メモ");
    game.notes.memo = "手入力のメモ";
    delete game.state.game.gameEnded; // A saved sample from before v194.
    storage.saveGame(sample.sampleId,game);
    assert.equal(storage.loadGame(sample.sampleId).state.game.gameEnded, true);
    assert.equal(storage.loadGameIndex().find(g => g.id === sample.sampleId).gameEnded, true);
    assert(!storage.loadGameIndex().find(g => g.id === "real").gameEnded);
    assert.equal(storage.loadGame(sample.sampleId).notes.memo,game.notes.memo);
    storage.deleteGame(sample.sampleId);
    assert.equal(storage.loadGame(sample.sampleId),null);
    assert.deepEqual(storage.loadGameIndex().map(g=>g.id),["real"]);
    assert.equal(map.get("aiscore.game.real"),before);
  } finally { delete globalThis.window; }
}
// A transfer contains one editable game. Previewing a file never changes storage.
{
  const { sampleId } = await importTypeScript("src/sample.ts");
  const storage = await importTypeScript("src/persistence.ts");
  await importTypeScript("src/validateGameRecord.ts");
  const { exportGame, parseGameFile, importGame } = await importTypeScript("src/gameTransfer.ts");
  const files = new Map();
  let failOn;
  globalThis.window = { localStorage: {
    getItem: k => files.get(k) ?? null,
    removeItem: k => files.delete(k),
    setItem(k, v) {
      if (failOn && k.startsWith(failOn)) throw new Error("Storage full");
      files.set(k, v);
    }
  } };
  try {
    const live = makeWalkGame(2);
    live.state = rules.confirmPlateAppearance(rules.applyPitch(live.state, "looking"));
    live.notes = { event: "交流戦", memo: "給水で中断" };
    assert.ok(storage.saveGame("live", live));
    const original = new Map(files);
    const { text } = exportGame("live");
    const preview = parseGameFile(text);
    assert.deepEqual(preview, storage.loadGame("live"));
    const envelope = JSON.parse(text);
    assert.equal(envelope.format, "dream-score");
    assert.equal(envelope.version, 1);
    for (const bad of ["{", "null", JSON.stringify(live), JSON.stringify({...envelope, format:"other"}),
      JSON.stringify({...envelope, version:2})]) assert.throws(() => parseGameFile(bad));
    for (const damage of [
      r => { r.state.game.runners.first = {}; },
      r => { r.state.scoreLog[0].marks = null; },
      r => { r.preAtBatSnapshots[0].game = null; },
      r => { r.currentAtBatStartSnapshot.ownOrder = []; }
    ]) {
      const broken = clone(envelope);
      damage(broken.record);
      assert.throws(() => parseGameFile(JSON.stringify(broken)));
    }
    assert.deepEqual(files, original);
    // If the index write fails, the new record must not remain as an orphan.
    for (failOn of ["aiscore.game.", "aiscore.gameIndex"]) {
      assert.throws(() => importGame(preview));
      assert.deepEqual(files, original);
    }
    failOn = undefined;
    const copies = [importGame(preview), importGame(parseGameFile(text))];
    assert.equal(new Set(["live", ...copies]).size, 3);
    assert.equal(files.get("aiscore.game.live"), original.get("aiscore.game.live"));
    for (const id of copies) assert.deepEqual(storage.loadGame(id), preview);
    const sampleCopy = importGame(parseGameFile(exportGame(sampleId).text));
    assert.deepEqual(storage.loadGame(sampleCopy), JSON.parse(JSON.stringify(storage.loadGame(sampleId))));
    assert.deepEqual(new Set(storage.loadGameIndex().map(g => g.id)), new Set(["live", sampleId, sampleCopy, ...copies]));
    const ended = clone(live);
    ended.openingOrders = { ownOrder: ended.state.ownOrder, opponentOrder: ended.state.opponentOrder };
    ended.state.game.gameEnded = true;
    assert.ok(storage.saveGame("closed", ended));
    const savedEnd = parseGameFile(exportGame("closed").text);
    const endedId = importGame(savedEnd);
    assert.equal(storage.loadGameIndex().find(row=>row.id === endedId).gameEnded, true);
    assert.deepEqual(storage.loadGame(endedId), savedEnd);
    assert.deepEqual(savedEnd.openingOrders, ended.openingOrders);
    assert.equal(savedEnd.state.game.gameEnded, true);
    assert.equal(storage.loadGame("live").state.game.gameEnded, undefined);

    // Check both the confirmed marks and a pitch in the next plate.
    for (const cause of ["PB","WP","2E-3","2-3E"]) {
      const game = makeWalkGame(0);
      game.notes = {};
      const strike = applyPitches(game.state, ["looking","swinging","swinging"]);
      const safe = rules.moveRunnerToDestination(strike,"batter","first","dropped-third-strike");
      const reached = confirmLoggedPlate(rules.setDroppedStrikeCause(safe,cause));
      game.preAtBatSnapshots.push(game.currentAtBatStartSnapshot);
      game.currentAtBatStartSnapshot = snapshotState(reached);
      const wp = rules.advanceRunner(rules.applyPitch(reached,"ball"),"first","wild-pitch");
      game.state = rules.confirmPlateAppearance(rules.applyThrowError(wp,"2E-6","second",wp.game.runners.second.id));
      assert.ok(storage.saveGame("dropped",game));
      const copy = storage.loadGame(importGame(parseGameFile(exportGame("dropped").text)));
      assert.deepEqual(copy,JSON.parse(JSON.stringify(game)));
      assert.equal(copy.state.game.runners.second.scoreCard.droppedStrikeCause,cause);
      assert.equal(copy.state.plate.steps[0].moves[0].path[0].errorLabel,"2E-6");
    }
  } finally { delete globalThis.window; }
}

// Only the roster carries over automatically, including pre-v220 preferences.
// A saved starting order is a separate, manual choice for the current roster.
{
  const {
    addOwnReserve, blankOwnOrder, newGameWithStarters, ownTeamWithName, saveRoster, prepareForPlay,
    enterStarterNumber, saveStartingOrder, canLoadStartingOrder, loadStartingOrder
  } = await importTypeScript("src/startingOrder.ts");
  // Direct entry edits a batting slot, but a roster match must move the real
  // person into it. Neither a successful edit nor a rejected edit mutates its input.
  function enter(rows, slot, number, rejected = false) {
    const prior = clone(rows);
    const result = enterStarterNumber(rows, slot, number);
    assert.deepEqual(rows, prior);
    if (rejected) {
      assert.equal(typeof result, "string");
      assert.ok(result.trim());
      return;
    }
    assert.ok(Array.isArray(result), String(result));
    assert.deepEqual(result.map(p => p.rowId).sort(), prior.map(p => p.rowId).sort());
    const normalized = number.normalize("NFKC");
    assert.equal(result[slot].jerseyNumber, normalized);
    assert.equal(result[slot].positionNumber, prior[slot].positionNumber);
    assert.equal(result.filter(p => p.jerseyNumber === normalized).length, 1);
    return result;
  }
  for (const team of ["own", "opponent"]) {
    const key = team + "Order";
    const initial = newGameWithStarters();
    const rows = team === "own" ? blankOwnOrder() : initial.opponentOrder;
    Object.assign(rows[9], { name: "田中", jerseyNumber: "1" });
    Object.assign(rows[10], { name: "佐藤", jerseyNumber: "10", batterBox: "left" });
    for (const [name, positionNumber] of [["", ""], ["", "1"], ["佐藤", "1"]]) {
      const draft = clone(rows);
      Object.assign(draft[4], { name, positionNumber });
      const chosen = enter(draft, 4, positionNumber ? "10" : "１０");
      assert.equal(chosen[4].rowId, rows[10].rowId);
      assert.equal(chosen[4].name, "佐藤");
      assert.equal(chosen[4].batterBox, "left");
      assert.equal(chosen.filter(data.hasPlayerInfo).length, 2);
      assert.ok(chosen.slice(9).some(p => p.rowId === rows[9].rowId && p.jerseyNumber === "1"));
      const committed = rules.updateLineup(initial, team, chosen, false);
      assert.equal(committed[key][4].battingOrder, "5");
      assert.equal(committed.game[team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber"],
        positionNumber ? "10" : "");
      assert.ok(!committed.lineupChanges?.length);
      assert.equal(prepareForPlay(committed[key], team)[4].rowId, rows[10].rowId);
      enter(chosen, 4, "10"); // Re-entering the same number is harmless.
      enter(chosen, 1, "10", true); // Already starting in the fifth slot.
      enter(chosen, 4, "1", true); // Different player on the bench.
    }
    rows[2].name = "鈴木";
    enter(rows, 2, "10", true);
    const manual = enter(rows, 2, "0");
    assert.equal(manual[2].rowId, rows[2].rowId);
    assert.equal(manual[2].name, "鈴木");
    const added = enter(manual, 8, "27");
    assert.equal(added[8].rowId, rows[8].rowId);
    assert.equal(added.filter(data.hasPlayerInfo).length, 4);
  }
  const files = new Map();
  let full = false;
  globalThis.window = { localStorage: {
    getItem: k => files.get(k) ?? null,
    setItem(k, v) {
      if (full) throw new Error("Storage full");
      files.set(k, v);
    }
  } };
  try {
    const first = newGameWithStarters();
    const fresh = clone(first);
    const empty = p => !p.positionNumber && !p.battingOrder && !p.name && !p.jerseyNumber;
    const roster = rows => rows.filter(data.hasPlayerInfo).map(p => ({ ...p, positionNumber:"", battingOrder:"" }));
    assert.ok(first.ownOrder.slice(0,9).every(empty));
    assert.ok(first.opponentOrder.every(empty));
    assert.deepEqual(first.ownOrder.slice(9,23), roster(data.initialState.ownOrder));
    assert.equal(first.game.currentBatterJerseyNumber, "");
    assert.equal(first.game.currentPitcherJerseyNumber, "");
    assert.equal(prepareForPlay(first.opponentOrder).length, 21);
    assert.equal(prepareForPlay(data.initialState.ownOrder).length, 21);
    assert.equal(prepareForPlay(first.ownOrder).length, 30);
    first.opponentTeam.name = "相手の名前";
    first.opponentOrder[0].jerseyNumber = "22";
    first.ownTeam.battingSide = "bottom";
    assert.deepEqual(newGameWithStarters(), fresh);
    assert.equal(files.size, 0);
    first.ownTeam = ownTeamWithName(first.ownTeam, "若葉クラブ");
    assert.equal(first.ownTeam.shortName, undefined);
    let rows = blankOwnOrder();
    assert.ok(rows.every(empty));
    Object.assign(rows[0], { jerseyNumber: "0", name: "山田", batterBox: "left" });
    Object.assign(rows[2], { jerseyNumber: "17", name: "田中" });
    Object.assign(rows[9], { jerseyNumber: "21", name: "青木" });
    rows = rules.assignPosition(rows, 2, "1");
    for (let i = rows.length; i < data.maxLineupRows; i++) rows = addOwnReserve(rows);
    assert.equal(new Set(rows.map(p => p.rowId)).size, data.maxLineupRows);
    assert.equal(addOwnReserve(rows), rows);
    const edited = rules.updateLineup(first, "own", rows);
    assert.deepEqual(newGameWithStarters(), fresh);
    assert.equal(saveRoster(edited), true);
    assert.equal(files.size, 1);
    assert.ok(!files.get("aiscore.startingOrder.v1").includes("相手の名前"));
    const second = newGameWithStarters();
    assert.equal(second.ownTeam.name, "若葉クラブ");
    assert.equal(second.ownTeam.battingSide, "top");
    assert.ok(second.ownOrder.slice(0,9).every(empty));
    assert.deepEqual(second.ownOrder.slice(9,12), roster(edited.ownOrder));
    assert.equal(new Set(second.ownOrder.map(p => p.rowId)).size, second.ownOrder.length);
    assert.deepEqual(second.opponentTeam, data.initialState.opponentTeam);
    assert.deepEqual(second.opponentOrder, fresh.opponentOrder);
    assert.equal(second.game.currentBatterJerseyNumber, "");
    assert.equal(second.game.currentPitcherJerseyNumber, "");
    assert.equal(second.game.gameStarted, false);
    assert.deepEqual(second.scoreLog, []);
    const sub = rules.selectBenchBatter(second, second.ownOrder[11].rowId);
    assert.equal(sub.ownOrder[0].name, "青木");
    assert.equal(saveRoster(sub), false);
    const played = rules.applyPitch(second, "ball");
    const swapped = rules.updateLineup(played, "own", rules.exchangePlayers(played.ownOrder, 0, 9));
    assert.equal(saveRoster(swapped), false);
    assert.deepEqual(newGameWithStarters(), second);
    full = true;
    assert.equal(saveRoster(first), false);
    assert.deepEqual(newGameWithStarters(), second);
    full = false;
    const revised = structuredClone(second);
    revised.ownOrder[9].name = "佐藤";
    assert.deepEqual(newGameWithStarters(), second);
    assert.equal(saveRoster(revised), true);
    assert.equal(newGameWithStarters().ownOrder[9].name, "佐藤");
    assert.equal(saveRoster({ ...first, ownOrder: [] }), false);
    assert.equal(newGameWithStarters().ownOrder[9].name, "佐藤");
    const key = files.keys().next().value;
    files.set(key,JSON.stringify({name:"旧名簿", rows:data.initialState.ownOrder}));
    const legacy = newGameWithStarters();
    assert.equal(legacy.ownTeam.name, "旧名簿");
    assert.deepEqual(legacy.ownOrder, fresh.ownOrder);
    const limit = rows.map((p,i) => ({ ...p, name:i < 9 ? "" : "選手" + i, jerseyNumber:i < 9 ? "" : String(i), positionNumber:"" }));
    assert.equal(saveRoster({...fresh,ownOrder:limit}), true);
    const complete = newGameWithStarters();
    assert.deepEqual(complete.ownOrder.slice(9), limit.slice(9));
    assert.equal(data.hasRosterSpace(complete.ownOrder), false);
    assert.equal(addOwnReserve(complete.ownOrder), complete.ownOrder);
    const fullRoster = rules.assignPosition(complete.ownOrder, 8, "6");
    enter(fullRoster, 8, "99", true);
    const last = enter(fullRoster, 8, fullRoster.at(-1).jerseyNumber);
    assert.equal(last[8].rowId, fullRoster.at(-1).rowId);
    assert.equal(last.filter(data.hasPlayerInfo).length, data.maxRosterPlayers);
    enter(last, 0, "99", true);
    const cleared = enterStarterNumber(last, 8, "");
    assert.deepEqual(cleared[8], { ...last[8], jerseyNumber: "" });
    assert.equal(enter(cleared, 8, "99")[8].rowId, last[8].rowId);
    const assigned = rules.assignPosition(rules.exchangePlayers(complete.ownOrder, 0, 9), 0, "8");
    const live = prepareForPlay(assigned);
    assert.equal(live.length, 29);
    assert.equal(live[0].jerseyNumber, "9");
    assert.equal(fieldEditor.availableBench({...complete,ownOrder:live},"own").length,20);
    complete.ownOrder[0].name = "定員超過";
    assert.equal(saveRoster(complete),false);
    for (const invalid of ["{", "{}", JSON.stringify({ name:"x", rows: rows.slice(0,8) }),
      JSON.stringify({ name:"x", rows: [...rows.slice(1), rows[1]] }),
      JSON.stringify({ name:"x", rows:complete.ownOrder })]) {
      files.set(key, invalid);
      assert.deepEqual(newGameWithStarters(), fresh);
    }

    // Saving a lineup does not save the roster or alter another game.
    files.clear();
    const lineupKey = "aiscore.savedLineup.v1";
    const archived = JSON.stringify(played);
    files.set("aiscore.game.previous", archived);
    assert.equal(canLoadStartingOrder(edited), false);
    assert.equal(typeof loadStartingOrder(edited), "string");
    // A batting-only order can be saved and completed later. Keep old arrays readable too.
    assert.equal(saveStartingOrder(edited), true);
    assert.equal(loadStartingOrder(edited).rows[0].positionNumber, "");
    files.set(lineupKey, JSON.stringify(edited.ownOrder.slice(0,9)));
    const legacyRows = loadStartingOrder(edited).rows;
    assert.equal(legacyRows[0].name, "山田");
    assert.equal(legacyRows[0].positionNumber, "");
    const paired = {...edited, ownOrder:rules.assignPosition(legacyRows, 0, "3")};
    assert.equal(saveStartingOrder(paired), true);
    assert.equal(canLoadStartingOrder(edited), true);
    const saved = files.get(lineupKey);
    assert.deepEqual(JSON.parse(saved), paired.ownOrder.slice(0,9));
    assert.equal(files.has(key), false);
    assert.deepEqual(newGameWithStarters(), fresh);
    assert.equal(saveRoster(edited), true);
    assert.deepEqual(newGameWithStarters(), second);
    assert.equal(files.get(lineupKey), saved);
    assert.equal(canLoadStartingOrder(newGameWithStarters()), true);

    // Restore slots with current player details. Other starters return to the bench.
    const current = clone(second);
    current.ownOrder[9].name = "佐藤";
    current.ownOrder[9].batterBox = "right";
    current.ownOrder[10].jerseyNumber = "18";
    Object.assign(current.ownOrder[12], {name:"新入部員",jerseyNumber:"25"});
    current.ownOrder = rules.exchangePlayers(current.ownOrder, 0, 11);
    const before = clone(current);
    const loaded = loadStartingOrder(current);
    assert.deepEqual(current, before);
    assert.equal(loaded.missing, 0);
    assert.deepEqual(loaded.rows[0], {...current.ownOrder[9], battingOrder:"1", positionNumber:"3"});
    assert.deepEqual(loaded.rows[2], {...current.ownOrder[10], battingOrder:"3", positionNumber:"1"});
    assert.deepEqual(roster(loaded.rows.slice(9)).map(p=>p.name).sort(), ["新入部員","青木"].sort());
    assert.equal(new Set(loaded.rows.map(p=>p.rowId)).size, loaded.rows.length);
    current.ownOrder[10].name = "別の選手";
    const partial = loadStartingOrder(current);
    assert.equal(canLoadStartingOrder(current), true);
    assert.equal(partial.missing, 1);
    assert.ok(!data.hasPlayerInfo(partial.rows[2]) && !partial.rows[2].positionNumber);
    assert.ok(partial.rows.slice(9).some(p => p.name === "別の選手"));
    const unrelated = second.ownOrder.map(p => ({...p, rowId:"other-" + p.rowId}));
    assert.equal(canLoadStartingOrder({...second,ownOrder:unrelated}), false);
    assert.equal(typeof loadStartingOrder({...second,ownOrder:unrelated}), "string");

    const ended = {...paired,game:{...paired.game,gameEnded:true}};
    for (const game of [swapped, ended]) {
      assert.equal(canLoadStartingOrder(game), false);
      assert.equal(saveStartingOrder(game), false);
      assert.equal(typeof loadStartingOrder(game), "string");
    }
    assert.equal(saveStartingOrder(second), false);
    const invalid = [{jerseyNumber:"17"}, {jerseyNumber:"ab"}, {positionNumber:"1"}, {positionNumber:"10"},
      {rowId:rows[2].rowId}, {name:null}].map(patch =>
        paired.ownOrder.slice(0,9).map((p,i) => i === 0 ? {...p,...patch} : p));
    for (const ownOrder of invalid) assert.equal(saveStartingOrder({...paired,ownOrder}), false);
    full = true;
    assert.equal(saveStartingOrder({...fresh,ownOrder:assigned}), false);
    full = false;
    assert.equal(files.get(lineupKey), saved);
    for (const bad of ["{", "{}", "[]", "null", ...invalid.map(list => JSON.stringify(list))]) {
      files.set(lineupKey,bad);
      assert.equal(canLoadStartingOrder(second), false);
      assert.equal(typeof loadStartingOrder(second), "string");
    }
    assert.equal(saveStartingOrder({...second,ownOrder:rules.assignPosition(second.ownOrder,4,"7")}), true);
    const unknown = loadStartingOrder(second);
    assert.equal(canLoadStartingOrder(second), true);
    assert.equal(unknown.missing, 0);
    assert.equal(unknown.rows[4].positionNumber, "7");
    assert.ok(!data.hasPlayerInfo(unknown.rows[4]));
    assert.equal(saveStartingOrder({...fresh,ownOrder:assigned}), true);
    const filled = loadStartingOrder({...fresh,ownOrder:limit});
    assert.equal(filled.rows[0].rowId, assigned[0].rowId);
    assert.equal(filled.rows.filter(data.hasPlayerInfo).length, data.maxRosterPlayers);
    assert.deepEqual(newGameWithStarters(), second);
    assert.equal(files.get("aiscore.game.previous"), archived);
  } finally { delete globalThis.window; }

  // Announcing a pitcher before the batting order is known must not fill
  // the leadoff slot. The first actual change is off the bench at pitch one.
  for (const team of ["own","opponent"]) {
    const s = newGameWithStarters();
    const key = team === "own" ? "ownOrder" : "opponentOrder";
    s.game.gameStarted = true;
    s.ownTeam.battingSide = team === "own" ? "bottom" : "top";
    s[key] = prepareForPlay(s[key],team);
    Object.assign(s[key][9], {name:"先発", jerseyNumber:"54"});
    Object.assign(s[key][10], {name:"救援", jerseyNumber:"55"});
    const named = fieldEditor.observeUnlinkedPitcher(s,team,"54");
    const preview = fieldEditor.previewDefense(named,[]);
    assert.equal(preview.next,named);
    assert.equal(preview.fielders["1"].name,"先発");
    assert.deepEqual(preview.battingOrders,{});
    assert.ok(!named.lineupChanges?.length);
    assert.ok(!named[key][0].jerseyNumber);
    assert.ok(!preview.reserves.some(p=>p.jerseyNumber==="54"));
    assert.ok(!fieldEditor.availableBench(named, team).some(p=>p.jerseyNumber==="54"));
    const moved = fieldEditor.previewDefense(named,[{position:"1",swap:"7"}]);
    assert.equal(moved.fielders["7"].name,"先発");
    assert.deepEqual(moved.battingOrders,{});
    assert.ok(moved.next.lineupChanges.every(c=>!c.before.playerRowId && !c.after.playerRowId));
    const pitched = rules.confirmPlateAppearance(rules.applyPitch(named,"looking"));
    const changed = fieldEditor.observeUnlinkedPitcher(pitched,team,"55");
    assert.equal(changed.lineupChanges.length,1);
    const change = changed.lineupChanges[0];
    assert.equal(change.slot,0);
    assert.equal(change.before.jerseyNumber,"54");
    assert.equal(change.after.jerseyNumber,"55");
    assert.equal(change.defense.pitch,1);
    assert.deepEqual(rules.addDelivery(changed).pitchOwners,["54","55"]);
    assert.deepEqual(fieldEditor.previewDefense(changed,[]).battingOrders,{});
  }
  const defense = clone(data.initialState);
  defense.game.gameStarted = true;
  defense.ownTeam.battingSide = "bottom";
  const before = fieldEditor.previewDefense(defense,[]);
  assert.equal(before.battingOrders[1],3);
  assert.equal(before.battingOrders[8],2);
  const after = fieldEditor.previewDefense(defense,[{position:"1",swap:"8"},{position:"8",rowId:"own-11"}]);
  assert.equal(after.battingOrders[1],2);
  assert.equal(after.battingOrders[8],3);
  assert.equal(after.fielders[8].jerseyNumber,"11");
}

{
  const { createSample } = await importTypeScript("src/sample.ts");
  const { startCorrection, mergeCorrection, restoreCorrectionLineup } = await importTypeScript("src/correction.ts");
  // Keep substitutions made in the final corrected plate, without rewriting
  // later players or silently discarding a subsequent lineup change.
  const changeInCorrection = (game, i, change, partial = false) => {
    const {state, starts} = startCorrection(game, i);
    const swapped = change(state);
    const completed = partial ? rules.confirmPlateAppearance(rules.applyPitch(swapped, "ball")) :
      confirmLoggedPlate(applyPitches(swapped, ["ball","ball","ball","ball"]));
    return mergeCorrection(game, completed, partial ? starts : [...starts, snapshotState(swapped)],
      partial ? snapshotState(swapped) : undefined, i);
  };
  const pinch = s => rules.selectBenchBatter(s, s.ownOrder[9].rowId);
  const relief = s => {
    const rows = s.opponentOrder.map((p,i) => i === 1 ? {...p, jerseyNumber:"56"} : p);
    return rules.updateLineup(s, "opponent", rules.changePitcher(rows,1));
  };
  // Memos belong to plate appearances, including replay, edits and clearing.
  const annotated = makeWalkGame(2);
  annotated.state.scoreLog[0].memo = "変更前";
  annotated.state.scoreLog[1].memo = "次の打席";
  const editedMemo = changeInCorrection(annotated, 0, s => {
    assert.equal(s.plate.memo, "変更前");
    s.plate.memo = "変更後";
    return s;
  }).record;
  assert.equal(editedMemo.state.scoreLog[0].memo, "変更後");
  assert.equal(editedMemo.state.scoreLog[1].memo, "次の打席");
  const clearedMemo = changeInCorrection(editedMemo, 0, s => {
    s.plate.memo = "";
    return s;
  }).record;
  assert.equal(rules.formatPlateMemo(clearedMemo.state.scoreLog[0]), "");
  assert.equal(startCorrection(clearedMemo,0).state.plate.memo ?? "", "");
  const last = makeWalkGame(2);
  const pinchGame = changeInCorrection(last,1,pinch).record;
  assert.equal(pinchGame.state.ownOrder[1].rowId, last.state.ownOrder[9].rowId);
  assert.equal(pinchGame.state.ownOrder[9].rowId, last.state.ownOrder[1].rowId);
  assert.equal(pinchGame.state.scoreLog[1].jerseyNumber, last.state.ownOrder[9].jerseyNumber);
  assert.equal(pinchGame.state.game.runners.first.jerseyNumber, last.state.ownOrder[9].jerseyNumber);
  assert.equal(startCorrection(pinchGame,1).state.ownOrder[1].rowId, last.state.ownOrder[9].rowId);
  const reliefGame = changeInCorrection(last,1,relief).record;
  assert.equal(reliefGame.state.game.currentOpponentPitcherJerseyNumber, "56");
  assert.equal(reliefGame.state.opponentOrder[1].positionNumber,"1");
  assert.equal(reliefGame.currentAtBatStartSnapshot.opponentOrder[1].positionNumber,"1");
  assert.equal(rules.pitchingTotals(reliefGame.state,"own").rows.get("56").total,4);
  assert.equal(reliefGame.state.lineupChanges.at(-1).at,1);
  assert.ok(changeInCorrection(last,0,pinch).conflict);
  assert.ok(changeInCorrection(last,1,pinch,true).conflict);
  const prepared = {...last, state:relief(last.state)};
  const both = changeInCorrection(prepared,1,pinch).record;
  assert.equal(both.state.game.currentOpponentPitcherJerseyNumber,"56");
  assert.equal(both.state.ownOrder[1].rowId,last.state.ownOrder[9].rowId);
  assert.deepEqual(both.state.lineupChanges,prepared.state.lineupChanges);
  assert.ok(changeInCorrection({...last, state:pinch(last.state)},1,pinch).conflict);
  const livePitch = {...last,state:rules.confirmPlateAppearance(rules.applyPitch(last.state,"strike"))};
  assert.ok(changeInCorrection(livePitch,1,pinch).conflict);

  // "Next" restores the original pinch hitter and relief pitcher. Re-entering
  // that plate, or saving before another pitch, must not count as a new change.
  const twoPlates = makeWalkGame(1);
  const substituted = relief(pinch(twoPlates.state));
  const kept = confirmLoggedPlate(applyPitches(substituted,["ball","ball","ball","ball"]));
  const withSubs = {state:kept, preAtBatSnapshots:[...twoPlates.preAtBatSnapshots, snapshotState(substituted)],
    currentAtBatStartSnapshot:snapshotState(kept)};
  const opening = startCorrection(withSubs,0);
  const corrected = confirmLoggedPlate(rules.advanceRunner({...opening.state, plate:rules.addDelivery(opening.state)}, "batter","hit","9"));
  const restoredSubs = restoreCorrectionLineup(corrected, kept, withSubs.preAtBatSnapshots);
  assert.equal(restoredSubs.ownOrder[1].rowId, substituted.ownOrder[1].rowId);
  assert.equal(restoredSubs.plate.pinchHit.incomingId, substituted.ownOrder[1].rowId);
  assert.equal(restoredSubs.game.currentOpponentPitcherJerseyNumber,"56");
  assert.equal(restoredSubs.game.runners.first.scoreCard.hitLocation,"9");
  const saveBeforePitch = mergeCorrection(withSubs, restoredSubs,[snapshotState(opening.state)],undefined,0);
  assert.equal(saveBeforePitch.conflict,undefined);
  const again = confirmLoggedPlate(applyPitches(restoredSubs,["ball","ball","ball","ball"]));
  const fixedSubs = mergeCorrection(withSubs,again,[snapshotState(opening.state),snapshotState(restoredSubs)],undefined,0);
  assert.equal(fixedSubs.conflict,undefined);
  assert.deepEqual(fixedSubs.record.state.scoreLog[1],kept.scoreLog[1]);
  assert.deepEqual(fixedSubs.record.state.lineupChanges,kept.lineupChanges);
  const afterChange = rules.selectBenchBatter(corrected,corrected.ownOrder[10].rowId);
  const explicitSub = restoreCorrectionLineup(afterChange,kept,withSubs.preAtBatSnapshots);
  assert.equal(explicitSub.ownOrder[1].rowId,corrected.ownOrder[10].rowId);
  assert.equal(explicitSub.game.currentOpponentPitcherJerseyNumber,"56");
  const different = structuredClone(corrected);
  different.game.inning++;
  assert.equal(restoreCorrectionLineup(different,kept,withSubs.preAtBatSnapshots),different);

  const hit = (state, dir) => rules.advanceRunner({...state, plate:rules.addDelivery(state)}, "batter", "hit", dir);
  const revise = (game, i, play) => {
    const edit = startCorrection(game, i);
    return mergeCorrection(game, confirmLoggedPlate(play(edit.state)), [...edit.starts, snapshotState(edit.state)]);
  };
  // Change the lead-off result, then compare with a fresh scoring of all
  // three batters. A conflict is safer than inventing later runner movements.
  const plays = {
    single:s=>hit(s,"7"),
    strikeout:s=>applyPitches(s,["strike","strike","strike"]),
    homer:s=>rules.applyHomeRun({...s,plate:rules.addDelivery(s)},"9+"),
    walk:s=>applyPitches(s,Array(4).fill("ball")),
    error:s=>rules.applyInitialFieldError({...s,plate:rules.addDelivery(s)},"5"),
    dead:s=>rules.applyPitch(s,"dead"),
    interference:s=>rules.moveRunnerToDestination(s,"batter","first","catcher-interference")
  };
  function sequence(...actions) {
    let state = clone(data.initialState);
    const preAtBatSnapshots = [];
    for (const action of actions) {
      preAtBatSnapshots.push(snapshotState(state));
      state = confirmLoggedPlate(rules.classifyCurrentPlay(action(state)));
    }
    return {state,preAtBatSnapshots,currentAtBatStartSnapshot:snapshotState(state)};
  }
  function summary({state}) {
    return {
      batting:rules.battingTotals(state.scoreLog),
      pitching:rules.pitchingTotals(state,"own").sum,
      score:state.game.ownScore, outs:state.game.outs,
      runners:Object.values(state.game.runners).map(r=>r?.scoreLogKey),
      cells:state.scoreLog.map(e=>[e.hitType,e.marks.map(m=>
        [m.kind,m.area==="result"?"first":m.area,m.text,m.playGroup].join("/")).sort()])
    };
  }
  let accepted = 0, rejected = 0;
  const outcomes = Object.keys(plays);
  for (const b of outcomes) for (const c of outcomes) {
    const games = new Map(outcomes.map(a=>[a,sequence(plays[a],plays[b],plays[c])]));
    for (const a of outcomes) for (const replacement of outcomes) {
      if (a===replacement) continue;
      const revised = revise(games.get(a),0,plays[replacement]);
      if (revised.conflict) {
        rejected++;
        continue;
      }
      accepted++;
      assert.deepEqual(summary(revised.record),summary(games.get(replacement)),[a,replacement,b,c].join("/"));
    }
  }
  assert.equal(accepted+rejected,2058);
  assert(accepted>=1086);
  assert.match(revise(sequence(plays.strikeout,plays.homer),0,plays.single).conflict,/生還/);
  console.log("Three-batter corrections:",accepted,"accepted,",rejected,"conflicts");
  // The interfering pitch counts even without a prior count symbol. A runner
  // forced home on interference gets a run and RBI, but no earned run.
  const forced = sequence(plays.dead,plays.dead,plays.dead,s=>plays.interference(rules.applyPitch(s,"strike")),
    plays.strikeout,plays.strikeout,plays.strikeout);
  const forcedStats = rules.pitchingTotals(forced.state,"own").sum;
  assert.deepEqual([forcedStats.total,forcedStats.runs,forcedStats.earned],[14,1,0]);
  assert.equal(rules.battingTotals(forced.state.scoreLog).rbi,1);
  assert.match(rules.explainAtBat(forced.state.scoreLog[3]).play,/打撃妨害/);
  assert.equal(rules.pitchingTotals(revise(forced,0,plays.walk).record.state,"own").sum.earned,0);
  const repeatWalk = sequence(plays.walk,plays.single,plays.walk);
  assert.ok(repeatWalk.state.scoreLog[0].marks.some(m=>m.kind==="note" && m.area==="third" && m.text==="B"));
  const declare = s => rules.moveRunnerToDestination(s,"batter","first","intentional-walk");
  const withIB = sequence(declare,plays.single,declare);
  assert.deepEqual(summary(revise(sequence(plays.walk,plays.single,declare),0,declare).record),summary(withIB));
  assert.deepEqual(summary(revise(withIB,2,plays.walk).record),summary(sequence(declare,plays.single,plays.walk)));
  // Exercise editing a real completed sample through all later substitutions.
  const example = createSample();
  const editedExample = revise(example, 2, s => hit(rules.moveRunnerToDestination(s,"first","third","hit"),"8"));
  assert.equal(editedExample.conflict,undefined);
  assert.deepEqual(rules.recountScoresFromLog(editedExample.record.state.scoreLog),{own:4,opponent:2});
  assert.deepEqual(editedExample.record.state.scoreLog.slice(3),example.state.scoreLog.slice(3));

  // An independent inning with a steal, a three-base hit and a double play.
  const takePitch = (s,type) => rules.confirmPlateAppearance(rules.applyPitch(s,type));
  const original = sequence(
    s=>rules.moveRunnerToDestination(rules.moveRunnerToDestination(hit(s,"8+"),"batter","second","hit"),"second","third","hit"),
    s=>hit(takePitch(takePitch(s,"looking"),"ball"),"5"),
    s=>hit(rules.applyPitch(rules.confirmPlateAppearance(rules.classifyCurrentPlay(
      rules.advanceRunner(rules.applyPitch(s,"ball"),"first","steal"))),"ball"),"6"),
    s=>hit(rules.applyPitch(s,"looking"),"9"),
    s=>rules.applyFieldOut(s,"batter","9",undefined,true),
    plays.strikeout, plays.strikeout,
    plays.walk,
    s=>rules.applyFieldOut(rules.applyFieldOut(s,"first","6-4","second"),"batter","6-4-3","first"),
    plays.strikeout
  );
  original.state.game.gameEnded = true;
  const saved = clone(original);
  // Change the opening triple to a double and steal third on the next
  // batter's first strike, then retain his original ball, hit and RBI.
  const firstEdit = startCorrection(original, 0);
  const double = confirmLoggedPlate(rules.moveRunnerToDestination(hit(firstEdit.state,"7"),"batter","second","hit"));
  const afterSteal = pitch => rules.confirmPlateAppearance(rules.refreshScoreLogWithRunners(
    rules.classifyCurrentPlay(rules.advanceRunner(rules.applyPitch(double,pitch),"second","steal"))));
  const complete = state => mergeCorrection(original, state, [snapshotState(firstEdit.state)], snapshotState(double));
  assert.match(complete(rules.confirmPlateAppearance(rules.applyPitch(double,"strike"))).conflict,/走者/);
  assert.match(complete(afterSteal("ball")).conflict,/投球/);
  const partial = complete(afterSteal("strike"));
  assert.equal(partial.conflict, undefined);
  const fixed = partial.record;
  assert.equal(fixed.state.scoreLog[0].hitType, "two-base");
  const paths = fixed.state.scoreLog[0].marks.filter(m => m.kind === "advance");
  assert.deepEqual(paths.map(m=>m.area),["first","second","third","home"]);
  assert.notEqual(paths[2].playGroup,paths[3].playGroup);
  const amended = clone(original.state.scoreLog.slice(1));
  amended[0].steps[0].moves = [{key:"own-1-0-1",path:[{destination:"third",reason:"steal",timing:1}]}];
  // The replacement steal is first, the saved steal on the next batter is second.
  amended[0].steps[0].timing = amended[0].marks[0].timing = 1;
  amended[0].marks.find(m => m.text === "S").timing = 2;
  amended[1].steps[0].timing = amended[1].marks[0].timing = amended[1].steps[0].moves[0].path[0].timing = 2;
  assert.deepEqual(fixed.state.scoreLog.slice(1),amended);
  const resumedAfterSteals = startCorrection(JSON.parse(JSON.stringify(fixed)), 3).state;
  assert.deepEqual(resumedAfterSteals.scoreLog[1].marks.filter(m => m.timing).map(m => m.timing), [1,2]);
  assert.deepEqual(rules.pitchingTotals(fixed.state,"own"),rules.pitchingTotals(original.state,"own"));
  const stats = rules.battingTotals(original.state.scoreLog);
  assert.deepEqual(rules.battingTotals(fixed.state.scoreLog),{...stats,steals:stats.steals+1});
  const reopened = startCorrection(fixed,1).state;
  assert.ok(reopened.game.runners.second);
  assert.equal(reopened.game.runners.third,null);
  assert.deepEqual(reopened.plate.pitches,[]);
  assert.equal(reopened.scoreLog[0].marks.some(m=>m.text==="S"),false);
  assert.deepEqual(original,saved);
  // Correct a prefix ending on any pitch. Compare the preserved remainder
  // with entering the entire game from scratch, then edit the same cell again.
  const checkpoint = (s, type, move = x => x) => rules.confirmPlateAppearance(
    rules.refreshScoreLogWithRunners(rules.classifyCurrentPlay(move(type ? rules.applyPitch(s,type) : s))));
  const adjust = (game, i, fn) => {
    const open = startCorrection(game, i);
    return mergeCorrection(game, fn(open.state), open.starts, snapshotState(open.state), i);
  };
  const asDouble = s => rules.moveRunnerToDestination(hit(s,"7"),"batter","second","hit");
  const toThird = reason => s => rules.advanceRunner(s,"second",reason);
  const steal3 = s => checkpoint(s,"strike",toThird("steal"));
  const passed3 = s => checkpoint(s,"strike",toThird("passed-ball"));
  const beforeSingle = s => hit(rules.advanceRunner(s,"third","hit"),"8");
  for (const oldSave of [false,true]) {
    for (const at of [1,2,3,4,5]) {
      const input = (s, action, n = 5) => {
        for (let j = 1; j <= n; ++j) {
          s = checkpoint(s, ["ball","strike","ball","strike","foul"][j-1], j === at ? toThird(action) : undefined);
        }
        return s;
      };
      const record = reason => sequence(asDouble,s => beforeSingle(input(s,reason)),plays.strikeout);
      const game = record("steal");
      if (oldSave) game.state.scoreLog.forEach(e => delete e.steps);
      const source = clone(game);
      if (at>1) assert.equal(adjust(game,1,s=>input(s,"steal",at-1)).conflict,undefined);
      const changed = adjust(game,1,s=>input(s,"passed-ball",at));
      assert.equal(changed.conflict,undefined);
      assert.deepEqual(summary(changed.record),summary(record("passed-ball")));
      assert.equal(rules.pitchingTotals(changed.record.state,"own").sum.earned,0);
      assert.equal(rules.battingTotals(changed.record.state.scoreLog).rbi,1);
      const reopen = adjust(JSON.parse(JSON.stringify(changed.record)),1,s=>input(s,"steal",at));
      assert.deepEqual(summary(reopen.record),summary(game));
      assert.deepEqual(game,source);
    }
  }
  const stolen = sequence(asDouble,s=>beforeSingle(steal3(s)));
  assert.match(adjust(stolen,1,s=>checkpoint(s,"strike")).conflict,/走者/);
  assert.match(adjust(stolen,1,s=>checkpoint(s,"ball",toThird("steal"))).conflict,/カウント/);
  // Correcting a previous triple to double + steal is itself re-editable.
  const reviseThird = adjust(fixed,1,passed3);
  assert.equal(reviseThird.conflict,undefined);
  assert.deepEqual(summary(adjust(reviseThird.record,1,steal3).record),summary(fixed));
  // Swapping two pitches can match at the second, but never at the first.
  const bs = s => checkpoint(checkpoint(s,"ball"),"strike");
  const sb = s => checkpoint(checkpoint(s,"strike"),"ball");
  // Reordering pitches must preserve the recorded call. A full correction
  // can change the call without changing the next batter or pitch totals.
  for (const call of ["swinging","looking"]) {
    const finish = (s,type) => rules.applyPitch(checkpoint(s,"foul"),type);
    const strikeouts = sequence(s=>finish(bs(s),call),plays.single);
    const corrected = adjust(strikeouts,0,sb).record;
    assert.deepEqual(corrected.state.scoreLog,sequence(s=>finish(sb(s),call),plays.single).state.scoreLog);
    const other = call==="looking" ? "swinging" : "looking";
    const replaced = revise(corrected,0,s=>finish(sb(s),other)).record;
    assert.deepEqual(replaced.state.scoreLog,sequence(s=>finish(sb(s),other),plays.single).state.scoreLog);
    assert.deepEqual(rules.pitchingTotals(replaced.state,"own").sum,rules.pitchingTotals(strikeouts.state,"own").sum);
  }
  const batting = sequence(s=>hit(bs(s),"8"),plays.strikeout);
  assert.match(adjust(batting,0,s=>checkpoint(s,"strike")).conflict,/投球/);
  const swapped = adjust(batting,0,sb).record;
  assert.deepEqual(summary(swapped),summary(sequence(s=>hit(sb(s),"8"),plays.strikeout)));
  for (const snap of [swapped.state,swapped.preAtBatSnapshots[1],swapped.currentAtBatStartSnapshot]) {
    assert.deepEqual(snap.game.runners.first.scoreCard.pitches,["✕","●"]);
  }
  const running = rules.advanceRunner(swapped.state,"first","steal");
  assert.deepEqual(running.scoreLog[0].marks.filter(m=>m.kind==="pitch").map(m=>m.text),["✕","●"]);
  const sameCount = adjust(batting,0,s=>checkpoint(checkpoint(s,"ball"),"foul"));
  assert.deepEqual(sameCount.record.state.game.runners.first.scoreCard.pitches,["●","△"]);
  const changedCall = adjust(batting,0,s=>checkpoint(checkpoint(s,"ball"),"swinging"));
  assert.deepEqual(changedCall.record.state.game.runners.first.scoreCard.pitches,["●","◎"]);
  assert.deepEqual(changedCall.record.state.scoreLog[0].marks.filter(m=>m.kind==="pitch").map(m=>m.text),["●","◎"]);
  assert.deepEqual(rules.pitchingTotals(changedCall.record.state,"own").sum, rules.pitchingTotals(batting.state,"own").sum);
  const foulGame = sequence(s=>hit(checkpoint(checkpoint(checkpoint(s,"strike"),"strike"),"foul"),"9"));
  assert.match(adjust(foulGame,0,s=>checkpoint(checkpoint(checkpoint(s,"strike"),"foul"),"ball")).conflict,/カウント/);
  assert.equal(adjust(foulGame,0,s=>checkpoint(checkpoint(checkpoint(s,"foul"),"strike"),"foul")).conflict,undefined);
  // A run, pickoff or double steal may happen before this batter finishes.
  const scoreEarly = reason => s => checkpoint(s,"ball",x=>rules.advanceRunner(x,"third",reason));
  const asTriple = s=>rules.advanceRunner(asDouble(s),"second","hit");
  const home = sequence(asTriple,s=>hit(scoreEarly("steal")(s),"8"));
  assert.match(adjust(home,1,s=>checkpoint(s,"ball")).conflict,/得点/);
  assert.deepEqual(summary(adjust(home,1,scoreEarly("passed-ball")).record),
    summary(sequence(asTriple,s=>hit(scoreEarly("passed-ball")(s),"8"))));
  // A corrected WP counts in the earned-run reconstruction, but a PB does not.
  const earlyRun = reason => sequence(asTriple,s=>plays.strikeout(scoreEarly(reason)(s)));
  const dropped = cause => s => rules.setDroppedStrikeCause(
    rules.moveRunnerToDestination(plays.strikeout(s),"batter","first","dropped-third-strike"),cause);
  for (const [from,to] of [["wild-pitch","passed-ball"],["passed-ball","wild-pitch"]]) {
    const fixed = adjust(earlyRun(from),1,scoreEarly(to)).record;
    assert.deepEqual(summary(fixed),summary(earlyRun(to)));
    assert.equal(rules.pitchingTotals(fixed.state,"own").sum.earned, Number(to === "wild-pitch"));
  }
  for (const cause of ["PB","WP","2-3E","2E-3"]) {
    const previous = sequence(dropped(cause === "WP" ? "PB" : "WP"),plays.homer);
    const fixed = revise(previous,0,dropped(cause)).record;
    assert.deepEqual(summary(fixed),summary(sequence(dropped(cause),plays.homer)));
    assert.equal(fixed.state.scoreLog[0].marks.find(m=>m.kind==="result").droppedStrikeCause,cause);
    assert.equal(rules.pitchingTotals(fixed.state,"own").sum.earned, cause === "WP" ? 2 : 1);
  }
  const pick = label => s => checkpoint(s,null,x=>rules.applyFieldOut(x,"first",label,"first"));
  const picked = sequence(plays.single,s=>hit(checkpoint(pick("1-3 T.O")(s),"ball"),"8"));
  assert.match(adjust(picked,1,s=>checkpoint(s,"ball")).conflict,/アウト/);
  assert.deepEqual(summary(adjust(picked,1,pick("2-3 T.O")).record),
    summary(sequence(plays.single,s=>hit(checkpoint(pick("2-3 T.O")(s),"ball"),"8"))));
  const advanceBoth = reason => s => checkpoint(s,"ball",x=>rules.advanceRunner(toThird(reason)(x),"first",reason));
  const ds = sequence(plays.single,plays.single,s=>hit(advanceBoth("steal")(s),"9"));
  assert.deepEqual(summary(adjust(ds,2,advanceBoth("passed-ball")).record),
    summary(sequence(plays.single,plays.single,s=>hit(advanceBoth("passed-ball")(s),"9"))));
  // Two confirms (pitch, then a runner-only play) can replace one, and vice versa.
  const split = s => checkpoint(checkpoint(s,"strike"),null,toThird("passed-ball"));
  const splitGame = adjust(stolen,1,split).record;
  assert.deepEqual(summary(splitGame),summary(sequence(asDouble,s=>beforeSingle(split(s)))));
  assert.deepEqual(summary(adjust(splitGame,1,steal3).record),summary(stolen));
  const twoMoves = (first,second) => s=>checkpoint(checkpoint(s,"ball",x=>rules.advanceRunner(x,"first",first)),"strike",toThird(second));
  const consecutive = (a,b) => sequence(plays.single,s=>beforeSingle(twoMoves(a,b)(s)));
  const keepNext = adjust(consecutive("steal","steal"),1,s=>checkpoint(s,"ball",x=>rules.advanceRunner(x,"first","passed-ball"))).record;
  assert.deepEqual(summary(keepNext),summary(consecutive("passed-ball","steal")));
  assert.deepEqual(summary(adjust(keepNext,1,twoMoves("passed-ball","passed-ball")).record),
    summary(consecutive("passed-ball","passed-ball")));
  // Continuous editing can reach an unfinished plate. Keep its remaining
  // pitch without logging an extra batter, then complete that plate normally.
  const activeGame = sequence(asDouble);
  activeGame.state = checkpoint(steal3(activeGame.state),"ball");
  const activeEdit = startCorrection(activeGame,0);
  const newDouble = confirmLoggedPlate(asDouble(activeEdit.state));
  const activeFix = mergeCorrection(activeGame, passed3(newDouble), [snapshotState(activeEdit.state)],
    snapshotState(newDouble),0).record;
  assert.deepEqual(activeFix.state.plate.pitches,["✕","●"]);
  assert.equal(activeFix.state.scoreLog.length,1);
  assert.equal(activeFix.state.game.runners.third.scoreAdvances.at(-1).reason,"passed-ball");
  assert.equal(activeFix.state.plate.steps[0].moves[0].path[0].reason,"passed-ball");
  assert.ok(activeFix.currentAtBatStartSnapshot.game.runners.second);
  const completed = confirmLoggedPlate(beforeSingle(activeFix.state));
  assert.deepEqual(summary({state:completed}),summary(sequence(asDouble,s=>beforeSingle(checkpoint(passed3(s),"ball")))));
  console.log("Pitch-by-pitch corrections passed");
  const changed = revise(original, 1, s => hit(s,"9")).record;
  const marks = (game,i) => game.state.scoreLog[i].marks.map(m => m.text);
  assert.deepEqual(marks(changed,1), ["","9","","S","","(3)","(4)","l"]);
  assert.deepEqual(changed.state.scoreLog.slice(2), original.state.scoreLog.slice(2));
  assert.deepEqual(changed.state.scoreLog[0],original.state.scoreLog[0]);
  assert.equal(changed.state.game.ownScore,1);
  const second = revise(changed, 2, s => {
    s = rules.advanceRunner(rules.applyPitch(s,"ball"), "first","passed-ball");
    return hit(rules.confirmPlateAppearance(rules.classifyCurrentPlay(s)),"8");
  }).record;
  assert.deepEqual(marks(second,1), ["","9","","P","(3)","","(4)","l"]);
  assert.equal(second.preAtBatSnapshots[3].game.runners.second.scoreAdvances[1].reason,"passed-ball");
  const dp = revise(original,7,s => hit(s,"8")).record;
  assert.equal(rules.getDoublePlayParts(dp.state.scoreLog).get(rules.getScoreLogKey(dp.state.scoreLog[7])), "top");
  assert(marks(dp,7).includes("6-4"));
  assert(!marks(dp,7).includes("B"));
  assert.match(revise(original,1,s=>rules.moveRunnerToDestination(hit(s,"9"),"batter","second","hit")).conflict,/3番の打席/);
  assert.deepEqual(original,saved);
  // Re-enter two consecutive plates and keep a partially recorded live plate.
  const live = makeWalkGame(3);
  live.state = rules.confirmPlateAppearance(rules.applyPitch(live.state, "strike"));
  const edit = startCorrection(live, 0);
  const one = confirmLoggedPlate(hit(edit.state,"8"));
  const two = confirmLoggedPlate(hit(one,"9"));
  const merged = mergeCorrection(live, two, [snapshotState(edit.state), snapshotState(one)]).record;
  assert.deepEqual(merged.state.plate,live.state.plate);
  assert.equal(merged.state.game.runners.third.scoreCard.hitLocation,"8");
  assert.equal(merged.currentAtBatStartSnapshot.game.runners.second.scoreCard.hitLocation,"9");
  assert.equal(merged.preAtBatSnapshots.length,3);
  assert.deepEqual(merged.state.scoreLog[2],live.state.scoreLog[2]);
  const walks = makeWalkGame(12);
  const first = revise(walks,0,s=>hit(s,"7")).record;
  assert.deepEqual(first.state.scoreLog[9],walks.state.scoreLog[9]);
  assert.equal(first.state.game.ownScore,9);
  const error = revise(walks,0,s=>rules.applyInitialFieldError({...s,plate:rules.addDelivery(s)},"5")).record;
  assert.equal(error.state.scoreLog[0].marks.find(m=>m.kind==="score").text,"");
  assert.equal(error.state.game.ownScore,9);
  assert.equal(error.state.game.earnedRunState.outs,1);
  const restored = revise(error,0,s=>hit(s,"8")).record;
  assert.equal(restored.state.scoreLog[0].marks.find(m=>m.kind==="score").text,"E");
}
// Play from empty bases into each situation, with both teams batting.
// Compare the saved cells against base occupancy and counts computed separately.
{
  const bases = ["first", "second", "third"];
  const pitch = (s, type) => rules.applyPitch(s, type);
  const contact = s => ({...s, plate: rules.addDelivery(s)});
  const commit = (s, outs = []) => {
    let next = rules.classifyCurrentPlay(s, outs);
    for (const o of outs) next = rules.applyFieldOut(next, o.source, o.resultLabel, o.destination, o.flyOut);
    next = rules.refreshScoreLogWithRunners(next);
    if (rules.shouldResetPlateAfterConfirm(next)) next.scoreLog.push(rules.buildScoreLogEntry(s, outs));
    return rules.confirmPlateAppearance(next);
  };
  const out = (s, label, flyOut = false) => commit(contact(s), [{source:"batter", resultLabel:label, destination:"first", flyOut}]);
  function hit(s, length) {
    let next = contact(s);
    // A clean long hit. Advance the lead runners first, then the batter.
    for (let i = 2; i >= 0; i--) if (s.game.runners[bases[i]]) {
      next = rules.moveRunnerToDestination(next, bases[i], bases[i+length] ?? "home", "hit");
    }
    return commit(rules.moveRunnerToDestination(next, "batter", bases[length-1], "hit", "8"));
  }
  let checked = 0;
  for (const team of ["own","opponent"]) for (let outs = 0; outs <= 2; outs++) for (let mask = 0; mask < 8; mask++) {
    let s = clone(data.initialState);
    if (team === "opponent") s.ownTeam.battingSide = "bottom";
    for (let i = 0; i < outs; i++) s = out(s,"6-3");
    const start = [null,null,null];
    for (let i = 2; i >= 0; i--) if (mask & (1 << i)) {
      start[i] = s.game.battingOrder;
      s = commit(rules.moveRunnerToDestination(contact(s),"batter",bases[i],"hit","9"));
    }
    const order = s.game.battingOrder;
    const count = order-1;
    const runners = start.filter(Boolean).length;
    const full = Number(mask === 7);
    const pushed = [...start];
    let player = order;
    for (let i=0; i<3 && player; i++) [pushed[i],player] = [player,pushed[i]];
    function verify(name, next, expected, runs, pitches, extras = {}) {
      const label = [team,outs,mask,name].join("/");
      const {hits=0, k=0, bb=0, hp=0, retired=0, steals=0, rbi=runs, pa=1} = extras;
      const end = outs + retired === 3;
      const saved = JSON.parse(JSON.stringify(next));
      const g = saved.game;
      const log = saved.scoreLog;
      const pitching = rules.pitchingTotals(saved,team).sum;
      assert.equal(rules.pitchingTotals(saved,team).estimated,false,label+" pitch owner");
      const batting = rules.battingTotals(log);
      assert.deepEqual(bases.map(b=>g.runners[b]?.battingOrder ?? null), end ? [null,null,null] : expected, label + " bases");
      assert.deepEqual([g.half,g.outs,g[team+"Score"],g[team+"BattingOrder"]],
        [end?"裏":"表",end?0:outs+retired,runs,order+pa],label + " game");
      assert.deepEqual([batting.appearances,batting.hits,batting.runs,batting.rbi,batting.walks,batting.hbp,batting.strikeouts,batting.steals],
        [count+pa,runners+hits,runs,rbi,bb,hp,k,steals],label+" batting");
      assert.deepEqual([pitching.total,pitching.batters,pitching.outs,pitching.runs,pitching.hits,pitching.strikeouts,pitching.walks,pitching.hbp],
        [count+pitches,count+pa,outs+retired,runs,runners+hits,k,bb,hp],label+" pitching");
      assert.equal(log.filter(e=>e.showInningEndSlash).length,Number(end),label+" end");
      assert.equal(log.filter(e=>e.marks.some(m=>m.text==="l")).length,end?expected.filter(Boolean).length:0,label+" stranded");
      for (const e of log) {
        const text = rules.explainAtBat(e,0,log);
        assert(!JSON.stringify(text).includes("undefined"),label);
        assert(!e.marks.some(m=>m.kind==="score") || !e.marks.some(m=>m.kind==="out"),label);
      }
      checked++;
    }
    verify("walk",commit(applyPitches(s,Array(4).fill("ball"))),pushed,full,4,{bb:1});
    verify("IB",commit(rules.moveRunnerToDestination(s,"batter","first","intentional-walk")),pushed,full,0,{bb:1});
    verify("HBP",commit(pitch(s,"dead")),pushed,full,1,{hp:1});
    verify("HR",commit(rules.applyHomeRun(contact(s),"8+")),[null,null,null],runners+1,1,{hits:1});
    for (let n=1;n<=3;n++) {
      const advanced = [...Array(n-1).fill(null),order,...start];
      verify("hit"+n,hit(s,n),advanced.slice(0,3),advanced.slice(3).filter(Boolean).length,1,{hits:1});
    }
    verify("catch",out(s,"8",true),start,0,1,{retired:1});
    const foul = applyPitches(s,["foul","foul","foul"]);
    verify("foul fly",commit(foul,[{source:"batter", resultLabel:"F5", flyOut:true}]),start,0,3,{retired:1});
    const strikeout = pitch(foul,"strike");
    verify("K",commit(strikeout),start,0,4,{retired:1,k:1});
    assert.equal(rules.canUseDroppedThirdStrike(strikeout),!start[0] || outs===2);
    if (!start[0] || outs===2) {
      verify("dropped third",commit(rules.moveRunnerToDestination(strikeout,"batter","first","dropped-third-strike")),pushed,full,4,{k:1,rbi:0});
    }
    verify("interference",commit(rules.moveRunnerToDestination(s,"batter","first","catcher-interference")),pushed,full,1);
    verify("error",commit(rules.applyInitialFieldError(contact(s),"5")),pushed,full,1,{rbi:0});
    for (let i=0;i<3;i++) if (start[i]) {
      const move = rules.moveRunnerToDestination(s, bases[i], bases[i+1] ?? "home", "balk");
      const next = commit(move);
      verify("balk"+i,next,[null,start[0],start[1]],Number(!!start[2]),0,{pa:0,rbi:0});
      const notes = next.scoreLog.flatMap(e => e.marks.filter(m => m.kind==="note" && m.text==="BK"));
      assert.equal(notes.length, runners);
      assert.ok(notes.every(m => m.timing === 1));
    }
    for (let i=0;i<3;i++) if (start[i] && !start[i+1]) {
      const advanced = [...start];
      advanced[i] = null;
      if(i<2) advanced[i+1] = start[i];
      for (const reason of ["steal","passed-ball","runner-interference"]) {
        const pitched = reason==="steal" || reason==="passed-ball";
        const move = rules.advanceRunner(pitched ? pitch(s,"ball") : s,bases[i],reason);
        verify(reason+i,commit(move),advanced,Number(i===2),Number(pitched),{pa:0,rbi:0,steals:Number(reason==="steal")});
      }
      const remaining = [...start]; remaining[i]=null;
      const caught = commit(pitch(s,"strike"),[{source:bases[i],resultLabel:"CS 2-6",destination:bases[i+1]??"home"}]);
      verify("caught"+i,caught,remaining,0,1,{retired:1,pa:0});
    }
  }
  console.log("Game situation checks passed:", checked);
}

console.log("scoreRules covered tests passed");

const cacheVersion = (await readFile("public/sw.js", "utf8")).match(/ai-score-(v\d+)/)[1];
assert.ok((await readFile("src/App.tsx", "utf8")).includes('className="app-version">' + cacheVersion + '</small>'),
  "Update the game list version when changing the offline cache");

// v165: ground-ball arcs and the two cells of a catch followed by a throw.
{
  const initial = clone(data.initialState);
  const retired = marks => marks.find(m => m.kind === "fielderOut");
  const preview = (...outs) => retired(rules.buildCurrentScoreCellMarks(initial, outs));
  for (const resultLabel of ["6-3", "3A", "3-1A", "3-4A"]) {
    const verdict = {source:"batter", destination:"first", flyOut:false, resultLabel};
    assert.equal(preview(verdict).grounder, true, resultLabel);
    assert.equal(geometry.getScoreMarkVisual(preview(verdict)).decoration, "ground");
    assert.equal(retired(rules.buildScoreLogEntry(rules.applyFieldOut(initial, "batter", resultLabel, "first", false)).marks).grounder, true);
  }
  const short = rules.advanceRunner(makeWalkGame(1).state, "batter", "hit", "6");
  const force = {source:"second", destination:"second", resultLabel:"6-4"};
  assert(rules.buildCurrentScoreCellMarks(short, [force]).some(m => m.text === "6-" && m.grounder));
  const reached = rules.applyFieldOut(short, "second", "6-4", "second").game.runners.first;
  assert(rules.buildRunnerScoreCellMarks(reached).some(m => m.text === "6-" && m.grounder));
  assert(!rules.buildCurrentScoreCellMarks(short, [{...force, resultLabel:"6-4 T.O"}]).some(m => m.grounder));
  assert(!rules.buildCurrentScoreCellMarks(rules.applyInitialFieldError(short, "6")).some(m => m.grounder));
  assert(!preview(force, {source:"batter", destination:"first", resultLabel:"4-3"}).grounder);

  const fly = {source:"batter", flyOut:true, resultLabel:"9"};
  const tag = {source:"third", destination:"home", resultLabel:"9-2 T.O"};
  assert.equal(rules.getFlyThrowOut([fly, tag]), tag);
  assert.deepEqual(preview(fly, tag), {kind:"fielderOut", area:"first", text:"9", flyOut:true, flyThrow:true});
  assert(!preview(fly).flyThrow);
  const safe = rules.buildScoreLogEntry(initial, [{...fly, flyThrow:true}]);
  assert.equal(retired(safe.marks).flyThrow, true, "an explicit throw to a safe runner leaves the dash on the catch");
  assert.equal(retired(safe.marks).text, "9");
  for (const extra of [{pickoff:true}, {source:"batter"}, {resultLabel:"T.O"}, {resultLabel:"9-9 T.O"}, {resultLabel:"7-2 T.O"}]) {
    assert(!preview(fly, {...tag, ...extra}).flyThrow);
  }
  assert(!preview({...fly, flyOut:false}, tag).flyThrow);
  const third = confirmLoggedPlate(rules.moveRunnerToDestination(initial, "batter", "third", "hit", "7"));
  const caught = s => rules.applyFieldOut(s, "batter", "9", undefined, true);
  const home = rules.advanceRunner(third, "third", "hit");
  for (const play of [
    rules.applyFieldOut(caught(third), "third", tag.resultLabel, "home"),
    rules.applyHomeRunnerOut(caught(home), "third", tag.resultLabel, third.game.runners.third.id)
  ]) {
    const saved = JSON.parse(JSON.stringify(confirmLoggedPlate(play)));
    const [runner, batter] = saved.scoreLog;
    assert.equal(retired(batter.marks).flyThrow, true);
    assert.match(rules.explainAtBat(batter, 0, saved.scoreLog).play, /ほかのランナーを狙って送球/);
    assert.equal(retired(runner.marks).flyThrow, true);
    assert.equal(retired(runner.marks).text, "9-2 T.O");
    assert.match(rules.explainAtBat(runner, 0, saved.scoreLog).moves.at(-1), /本塁でタッチアウト/);
    assert.equal(saved.game.ownScore, 0);
    assert.equal(saved.game.outs, 2);
    assert.equal(rules.getDoublePlayParts(saved.scoreLog).size, 2);
  }
  const ordinary = rules.applyFieldOut(third, "third", tag.resultLabel, "home");
  assert(!retired(ordinary.scoreLog[0].marks).flyThrow);
  const visible = mark => geometry.getScoreMarkVisual(mark).lines.map(l => l.text);
  assert.deepEqual(visible(preview(fly)), ["9"]);
  assert.deepEqual(visible(preview(fly, tag)), ["9-"]);
  assert.deepEqual(visible(retired(ordinary.scoreLog[0].marks)), ["9-2", "TO"]);
  assert.deepEqual(visible(retired(rules.buildHomeRunnerOutMarks([], tag.resultLabel, 2, third, true))), ["9-2"]);
}

// v166: a throw to third after a catch retires the current occupant, even
// when that is now the original second-base runner. A home throw is distinct.
{
  const lead = confirmLoggedPlate(rules.moveRunnerToDestination(clone(data.initialState), "batter", "third", "hit", "8"));
  const both = confirmLoggedPlate(rules.moveRunnerToDestination(lead, "batter", "second", "hit", "7"));
  const move = rules.moveRunnerToDestination(both, "second", "third", "hit");
  assert.equal(move.game.runners.third.id, both.game.runners.second.id);
  assert.equal(move.plate.scoringRunners[0].id, both.game.runners.third.id);
  const fly = s => rules.applyFieldOut(s, "batter", "9", undefined, true);
  const atThird = s => confirmLoggedPlate(rules.applyFieldOut(fly(s), "third", "9-5 T.O", "third", false, false));
  const returned = atThird(both);
  const advanced = atThird(move);
  const atHome = confirmLoggedPlate(rules.applyHomeRunnerOut(fly(move), "third", "9-2 T.O", both.game.runners.third.id));
  for (const [s, i, area, score] of [[returned, 0, "third", 0], [advanced, 1, "third", 1], [atHome, 0, "home", 0]]) {
    assert.equal(s.game.ownScore, score);
    assert.equal(rules.recountScoresFromLog(s.scoreLog).own, score);
    assert.equal(s.game.outs, 2);
    assert(s.scoreLog[2].marks.some(m => m.kind === "out" && m.text === "I"));
    assert(s.scoreLog[i].marks.some(m => m.kind === "out" && m.text === "II"));
    assert(s.scoreLog[i].marks.some(m => m.kind === "fielderOut" && m.area === area && m.flyThrow));
    assert(!s.scoreLog[1-i].marks.some(m => m.kind === "out"));
  }
  assert.equal(returned.game.runners.second.id, both.game.runners.second.id);
  assert.equal(atHome.game.runners.third.id, both.game.runners.second.id);
  assert.match(rules.explainAtBat(returned.scoreLog[0]).moves.at(-1), /三塁に戻りきれずアウト/);
  assert.match(rules.explainAtBat(advanced.scoreLog[1]).moves.at(-1), /三塁でタッチアウト/);

  const loaded = makeWalkGame(3).state.game.runners;
  // A first-base award only moves runners who have someone behind them.
  for (const [mask, expected] of [[], ["first"], [], ["first","second"], [], ["first"], [], ["first","second","third"]].entries()) {
    const runners = {
      first: mask & 1 ? loaded.first : null,
      second: mask & 2 ? loaded.second : null,
      third: mask & 4 ? loaded.third : null
    };
    assert.deepEqual(rules.forcedRunnerBases(runners), expected);
  }
  const force = rules.getForcedRunnerBase;
  assert.equal(force(loaded, "home", loaded.third.id), "third");
  assert.equal(force(loaded, "third", loaded.second.id), "second");
  assert.equal(force(loaded, "second", loaded.first.id, [loaded.second.id]), "first");
  assert.equal(force(loaded, "third", loaded.second.id, [loaded.first.id]), null);
  assert.equal(force(loaded, "third", loaded.third.id), null);
  assert.equal(force(both.game.runners, "third", both.game.runners.second.id), null);
}

// Reserve space beside the first line for each set of timing primes, including
// when a runner rounds second or third on the same play.
{
  for (const timing of [1, 2, 3]) {
    for (const area of ["second", "third"]) {
      for (const text of ["S", "P", "BK", "CS 2-6"]) {
        const mark = { kind: text.startsWith("CS") ? "fielderOut" : "note", text, area, timing };
        const [placed] = geometry.layoutScoreMarks([mark], "", [], ["second", "third", "home"]);
        const { x, y, width, height, labelX } = placed.timing;
        const first = placed.lines[0];
        const labelRight = labelX + first.text.length * first.fontSize * geometry.scoreInkScale(placed) / 4;
        assert.ok(x - width / 2 > labelRight);
        assert.ok(y < first.y);
        assert.ok(placed.y + (y - height / 2) * placed.scale > 160);
        assert.ok(placed.x + (x + width / 2) * placed.scale < 1160);
        assert.ok(placed.x + (x - width / 2) * placed.scale > 552);
      }
    }
  }
}

// v165 timing — runner events and the pitch column share one number per play.
{
  const { applyPitch, applyFieldOut, advanceRunner, confirmPlateAppearance, buildCurrentScoreCellMarks } = rules;
  const links = marks => marks.filter(m => m.timing).map(m => [m.kind, m.text, m.timing, m.pitchIndex]);
  const pitch = (text, n) => ["pitch", text, n, undefined];
  const between = (index, n) => ["timing", "", n, index];
  const single = makeWalkGame(1).state;
  // A steal and a later pickoff can both precede the first pitch.
  const stolen = confirmPlateAppearance(advanceRunner(single, "first", "steal"));
  for (const thrower of ["1", "2"]) for (const receiver of ["4", "6"]) {
    const start = thrower === "1" ? stolen : applyPitch(stolen, "ball");
    const label = rules.formatBasePlay([thrower, receiver], "second", "tag");
    const retired = applyFieldOut(start, "second", label, "second", false, true);
    assert.deepEqual(links(retired.scoreLog[0].marks), [
      ["note", "S", 1, undefined], ["fielderOut", thrower + "-" + receiver + " T.O", 2, undefined]
    ]);
    const expected = thrower === "1" ? [between(0, 1), between(0, 2)] : [pitch("●", 2), between(0, 1)];
    assert.deepEqual(links(buildCurrentScoreCellMarks(retired)), expected);
    const recorded = confirmPlateAppearance(retired);
    assert.deepEqual(links(buildCurrentScoreCellMarks(recorded)), expected);
    assert.equal(recorded.plate.pitches.length, thrower === "1" ? 0 : 1);
  }
  const strike = confirmPlateAppearance(applyPitch(single, "strike"));
  const steal = advanceRunner(applyPitch(strike, "ball"), "first", "steal");
  assert.deepEqual(links(steal.scoreLog[0].marks), [["note", "S", 1, undefined]]);
  assert.deepEqual(links(buildCurrentScoreCellMarks(steal)), [pitch("●", 1)]);
  const first = JSON.parse(JSON.stringify(confirmPlateAppearance(steal)));
  const caught = applyFieldOut(applyPitch(first, "strike"), "second", "CS 2-5", "third");
  assert.deepEqual(links(caught.scoreLog[0].marks), [["note", "S", 1, undefined], ["fielderOut", "CS 2-5", 2, undefined]]);
  const after = confirmPlateAppearance(caught);
  assert.deepEqual(links(buildCurrentScoreCellMarks(after)), [pitch("●", 1), pitch("✕", 2)]);
  const next = confirmLoggedPlate(applyPitches(after, ["ball", "ball", "ball"]));
  const balk = confirmPlateAppearance(advanceRunner(next, "first", "balk"));
  assert.deepEqual(links(balk.scoreLog[1].marks), [pitch("●", 1), pitch("✕", 2), ["note", "BK", 3, undefined]]);
  assert.deepEqual(links(buildCurrentScoreCellMarks(balk)), [between(0, 3)]);
  const passed = confirmPlateAppearance(advanceRunner(applyPitch(balk, "ball"), "second", "passed-ball"));
  const pick = applyFieldOut(passed, "third", "1-5 T.O", "third", false, true);
  assert.deepEqual(links(pick.scoreLog[1].marks).slice(-2), [["note", "P", 4, undefined], ["fielderOut", "1-5 T.O", 5, undefined]]);
  assert.deepEqual(links(buildCurrentScoreCellMarks(pick)), [pitch("●", 4), between(0, 3), between(1, 5)]);
  assert.equal(pick.plate.pitchOwners.length, 1);
  assert.equal(rules.pitchingTotals(pick, "own").sum.total, 11);
  const plain = applyFieldOut(strike, "first", "1-3 T.O", "first", false, false);
  assert.deepEqual(links(plain.scoreLog[0].marks), []);
  assert.deepEqual(links(buildCurrentScoreCellMarks(plain)), []);
  const legacy = { ...strike, plate: { ...strike.plate, steps: undefined } };
  assert.deepEqual(links(buildCurrentScoreCellMarks(advanceRunner(legacy, "first", "steal"))), []);

  // A failed steal of home can replace a provisional run on the last pitch.
  const third = confirmLoggedPlate(rules.moveRunnerToDestination(clone(data.initialState), "batter", "third", "hit", "7"));
  const attempt = advanceRunner(applyPitches(third, ["strike", "strike", "swinging"]), "third", "steal");
  const denied = rules.applyHomeRunnerOut(attempt, "third", "CS 2-1", third.game.runners.third.id);
  const logged = confirmLoggedPlate(denied);
  assert.equal(logged.game.ownScore, 0);
  assert.deepEqual(links(logged.scoreLog[0].marks), [["fielderOut", "CS 2-1", 1, undefined]]);
  assert.deepEqual(links(logged.scoreLog[1].marks), [pitch("◎", 1)]);
  assert.deepEqual(logged.scoreLog[1].marks.filter(m => m.kind === "pitch").map(m => m.timing), [undefined, undefined, 1]);

  for (const count of [2, 3]) {
    const together = rules.classifyCurrentPlay(advanceRunner(applyPitch(makeWalkGame(count).state, "ball"), "first", "steal"));
    for (const entry of together.scoreLog) {
      assert.deepEqual(links(entry.marks), [["note", count === 2 ? "DS" : "TS", 1, undefined]]);
    }
    assert.deepEqual(links(buildCurrentScoreCellMarks(together)), [pitch("●", 1)]);
  }
  // A third-out pickoff can end the inning before the first pitch.
  const twoOut = { ...single, game: { ...single.game, outs: 2 } };
  const pending = {source: "first", destination: "first", resultLabel: "1-3 T.O", pickoff: true};
  assert.deepEqual(links(buildCurrentScoreCellMarks(twoOut, [pending])), [between(0, 1)]);
  const end = confirmLoggedPlate(applyFieldOut(twoOut, "first", "1-3 T.O", "first", false, true));
  assert.deepEqual(links(end.scoreLog[1].marks), [between(0, 1)]);
  assert.equal(rules.pitchingTotals(end, "own").sum.total, 4);
  const bottom = confirmLoggedPlate(applyPitches(end, ["ball", "ball", "ball", "ball"]));
  assert.deepEqual(links(buildCurrentScoreCellMarks(advanceRunner(bottom, "first", "balk"))), [between(0, 1)]);
}
// End v165 timing.

// A steal on the first ball must not move ●′ off the axis of the next ●.
// The same applies to ◎″ and both columns of a long plate appearance.
for (const total of [2, 6, 7, 12, 13, 20]) {
  const marks = Array.from({ length: total }, (_, i) => ({
    kind: "pitch", area: "pitch", text: i < 2 ? "●" : "◎", timing: [1, undefined, 2, 3][i % 4]
  }));
  const layout = geometry.layoutPitches(total, marks);
  const plain = geometry.layoutPitches(total, []);
  const wrap = Math.max(6, Math.ceil(total / 2));
  const radius = 33 * layout.symbolScale;
  for (const [i, { timing }] of marks.entries()) {
    const pos = layout.pitch(i);
    assert.deepEqual(pos, plain.pitch(i));
    assert.equal(pos.x, layout.pitch(i < wrap ? 0 : wrap).x);
    if (!timing) continue;
    const tick = layout.pitchTiming(i, timing);
    assert.ok(tick.x - tick.width / 2 > pos.x + radius);
    assert.ok(tick.x + tick.width / 2 < (i < wrap ? 335 : layout.pitch(0).x - radius));
    assert.ok(tick.y < pos.y && tick.y - tick.height / 2 > 20);
  }
}

// A between-pitch ″ must clear both ◎ rings, even if the next pitch is
// added later, the strip wraps, or a second event shares the same gap.
{
  const tick = (pitchIndex, timing = 2) => ({ kind: "timing", text: "", area: "pitch", timing, pitchIndex });
  const plain = geometry.layoutPitches(2, [{ kind: "pitch", text: "◎", timing: 1 }]);
  assert.equal(plain.pitch(1).y - plain.pitch(0).y, 136);
  const single = geometry.layoutPitches(1, [tick(1)]);
  const next = geometry.layoutPitches(2, [tick(1), tick(1, 3)]);
  assert.deepEqual(single.between(1), next.between(1, 2));
  assert.equal(next.between(1).y, (next.pitch(0).y + next.pitch(1).y) / 2);
  assert.equal(next.symbolScale, plain.symbolScale);

  // Keep separate actions on one vertical axis even before pitch one,
  // at the two-column wrap, and after the final pitch.
  for (const count of [0, 1, 2, 6, 7, 12, 13, 20]) {
    const gaps = Array.from({ length: count + 1 }, (_, i) => i);
    const layout = geometry.layoutPitches(count, gaps.flatMap(i => [tick(i, 3*i+1), tick(i, 3*i+2), tick(i, 3*i+3)]));
    const half = Math.min(64, layout.yGap * .47) / 2;
    const radius = 33 * layout.symbolScale;
    for (const i of gaps) {
      const [a,b,c] = [1,2,3].map(n => layout.between(i, 3*i+n));
      assert.ok(a.x === b.x && b.x === c.x);
      assert.ok(a.y + half < b.y - half && b.y + half < c.y - half);
      assert.ok(a.y - half > 20 && c.y + half < 1005);
      if (i) assert.ok(a.y - half > layout.pitch(i - 1).y + radius);
      if (i < count && c.x === layout.pitch(i).x) assert.ok(c.y + half < layout.pitch(i).y - radius);
    }
  }

  for (const count of [0, 1, 2, 6, 7, 12, 13, 20]) {
    const indices = Array.from({ length: count + 1 }, (_, i) => i);
    for (const gaps of [indices, ...indices.map(i => [i])]) {
      const layout = geometry.layoutPitches(count, gaps.map(i => tick(i)));
      const radius = 33 * layout.symbolScale;
      const halfTick = Math.min(64, layout.yGap * .47) / 2;
      for (const i of gaps) {
        const mark = layout.between(i);
        assert.ok(mark.y - halfTick > 20 && mark.y + halfTick < 1005);
        if (i) {
          assert.equal(mark.x, layout.pitch(i - 1).x);
          assert.ok(mark.y - halfTick > layout.pitch(i - 1).y + radius);
        }
        if (i < count && layout.pitch(i).x === mark.x) {
          assert.ok(mark.y + halfTick < layout.pitch(i).y - radius);
        }
      }
    }
  }
}

// v165: changes of pitcher are marked on the other team's batting sheet.
{
  const start = clone(data.initialState);
  start.ownTeam.battingSide = "bottom";
  start.game.inning = 6;
  const first = confirmLoggedPlate(applyPitches(start, ["strike", "strike", "strike"]));
  const relief = rules.updateLineup(first, "own", rules.changePitcher(first.ownOrder, 9));
  const count = rules.confirmPlateAppearance(rules.applyPitch(relief, "ball"));
  const mid = rules.updateLineup(count, "own", rules.changePitcher(count.ownOrder, 10));
  const end = confirmLoggedPlate(rules.applyPitch(mid, "dead"));
  const saved = JSON.parse(JSON.stringify(end));
  const history = rules.getBatterHistory(saved.scoreLog, "own", 3, saved.lineupChanges, saved);
  assert.deepEqual(history.players.map(p => p.fieldedAt), [undefined, ["6回 1/3"], ["6回 1/3"]]);
  assert.deepEqual(saved.lineupChanges.map(c => c.defense.pitch), [0, 1]);
  assert.equal(rules.getPitcherChanges(saved, "own").size, 0);
  const key = rules.getScoreLogKey(saved.scoreLog[1]);
  const replacements = [{ afterPitch: 0, label: "平木" }, { afterPitch: 1, label: "橋本" }];
  assert.deepEqual([...rules.getPitcherChanges(saved, "opponent")], [[key, replacements]]);
  assert.deepEqual(saved.scoreLog[1].pitchOwners, ["11", "8"]);
  assert.equal(rules.pitchingTotals(saved, "opponent").sum.total, 5);
  // Old records carry known delivery owners but no reliable substitution time.
  for (const c of saved.lineupChanges) delete c.defense;
  assert.deepEqual([...rules.getPitcherChanges(saved, "opponent")], [[key, replacements]]);
  assert.ok(!rules.getBatterHistory(saved.scoreLog, "own", 3, saved.lineupChanges).players[1].fieldedAt);
  saved.scoreLog[0].pitchOwners = undefined;
  saved.scoreLog[1].pitchOwners = ["11", "45"];
  assert.deepEqual([...rules.getPitcherChanges(saved, "opponent")], [[key, [{ afterPitch: 1, label: "#45" }]]]);
  saved.scoreLog[1].pitchOwners = ["", "45"];
  assert.equal(rules.getPitcherChanges(saved, "opponent").size, 0);
}

// v165: the position inherited from a pinch hitter's starter is not a defensive appearance until fielded.
{
  const start = clone(data.initialState);
  start.game.outs = 2;
  const ph = rules.selectBenchBatter(start, start.ownOrder[9].rowId);
  const next = confirmLoggedPlate(applyPitches(ph, ["strike", "strike", "strike"]));
  const history = state => rules.getBatterHistory(state.scoreLog, "own", 1, state.lineupChanges, state).players;
  assert.deepEqual(history(next)[1].positions, ["H"]);
  const remaining = confirmLoggedPlate(rules.applyPitch(next, "dead"));
  assert.deepEqual(history(remaining)[1].positions, ["H", "3"]);
  const replaced = rules.updateLineup(next, "own", rules.exchangePlayers(next.ownOrder, 0, 10));
  assert.deepEqual(history(replaced).map(r => r.positions), [["3"], ["H"], ["3"]]);
  assert.deepEqual(history(replaced)[2].fieldedAt, ["1回"]);
  assert.equal(rules.getPitcherChanges(replaced, "opponent").size, 0);
}
// End v165 substitutions.

// v165: a reliever can finish the inning on a pickoff before throwing a pitch.
{
  const start = makeWalkGame(1).state;
  start.game.outs = 2;
  start.opponentOrder[9].jerseyNumber = "24";
  const relief = rules.updateLineup(start, "opponent", rules.changePitcher(start.opponentOrder, 9));
  const end = confirmLoggedPlate(rules.applyFieldOut(relief, "first", "1-3 T.O", "first", false, true));
  assert.deepEqual([...rules.getPitcherChanges(end, "own").values()], [[{ afterPitch: 0, label: "#24" }]]);
  assert.equal(rules.pitchingTotals(end, "own").sum.total, 4);
}
// End v165 relief pickoff.

// v167: a pinch runner inherits the live base and slot, not the original hit.
{
  const start = clone(data.initialState);
  const single = s => confirmLoggedPlate(rules.advanceRunner({ ...s, plate: rules.addDelivery(s) }, "batter", "hit", "8"));
  const first = single(start);
  const between = rules.confirmPlateAppearance(rules.applyPitch(first, "ball"));
  const enter = (s, base, i) => rules.selectBenchRunner(s, base, s.ownOrder[i].rowId);
  const handover = enter(between, "first", 9);
  const fromOrder = rules.updateLineup(between, "own", rules.exchangePlayers(between.ownOrder, 0, 9));
  assert.deepEqual(handover, fromOrder);
  assert.equal(enter(between, "second", 9), between);
  assert.equal(enter(between, "first", 2), between);
  assert.equal(between.game.runners.first.name, "川崎");
  assert.equal(handover.ownOrder[0].name, "平木");
  assert.equal(handover.game.runners.first.name, "平木");
  assert.equal(handover.game.runners.first.jerseyNumber, "11");
  assert.equal(handover.game.runners.first.id, first.game.runners.first.id);
  assert.deepEqual(handover.plate, between.plate);
  assert.equal(handover.game.balls, 1);
  assert.deepEqual(rules.getCurrentBatter(handover), rules.getCurrentBatter(between));
  assert.deepEqual(handover.lineupChanges[0].pinchRun, { base: "first", scoreLogKey: rules.getScoreLogKey(first.scoreLog[0]) });
  const advance = (s, from, to) => rules.confirmPlateAppearance(rules.refreshScoreLogWithRunners(
    rules.moveRunnerToDestination(s, from, to, "steal")));
  const second = advance(handover, "first", "second");
  const third = advance(enter(second, "second", 10), "second", "third");
  const last = JSON.parse(JSON.stringify(confirmLoggedPlate(rules.applyHomeRun(enter(third, "third", 11)))));
  const history = rules.getBatterHistory(last.scoreLog, "own", 1, last.lineupChanges, last);
  assert.deepEqual(history.players.map(p => [p.playerName, p.positions]),
    [["川崎", ["3"]], ["平木", ["R"]], ["橋本", ["R"]], ["浅井", ["R"]]]);
  assert.deepEqual(history.changes.size, 0);
  const stats = history.players.map(p => rules.playerBattingTotals([last.scoreLog[0]], p, last.lineupChanges));
  assert.deepEqual(stats.map(p => [p.appearances, p.hits, p.steals, p.runs]),
    [[1,1,0,0], [0,0,1,0], [0,0,1,0], [0,0,0,1]]);
  assert.equal(last.scoreLog[0].playerName, "川崎");
  assert.equal(rules.battingTotals(last.scoreLog).runs, 2);

  const loaded = makeWalkGame(3).state;
  const sub = enter(loaded, "second", 9);
  assert.deepEqual(sub.game.runners.first, loaded.game.runners.first);
  assert.deepEqual(sub.game.runners.third, loaded.game.runners.third);
  assert.equal(sub.game.runners.second.name, "平木");
  assert.equal(sub.ownOrder[1].name, "平木");
  const opponent = single({ ...start, ownTeam: { ...start.ownTeam, battingSide: "bottom" } });
  const guest = rules.selectBenchRunner(opponent, "first", opponent.opponentOrder[9].rowId, "21");
  assert.equal(guest.game.runners.first.jerseyNumber, "21");
  assert.equal(guest.opponentOrder[0].jerseyNumber, "21");
  assert.deepEqual(guest.ownOrder, opponent.ownOrder);
  assert.deepEqual(rules.getBatterHistory(guest.scoreLog, "opponent", 1, guest.lineupChanges, guest)
    .players.map(p => p.positions), [[], ["R"]]);
  const anonymous = advance(rules.selectBenchRunner(opponent, "first", opponent.opponentOrder[9].rowId), "first", "second");
  const unknownPlayers = rules.getBatterHistory(anonymous.scoreLog, "opponent", 1, anonymous.lineupChanges).players;
  assert.deepEqual(unknownPlayers.map(p => {
    const stats = rules.playerBattingTotals(anonymous.scoreLog, p, anonymous.lineupChanges);
    return [stats.hits, stats.steals];
  }), [[1,0], [0,1]]);
  const end = confirmLoggedPlate(applyPitches({ ...handover, game: { ...handover.game, outs: 2 } }, ["looking", "looking", "looking"]));
  const defended = rules.confirmPlateAppearance(rules.applyPitch(end, "ball"));
  assert.deepEqual(rules.getBatterHistory(defended.scoreLog, "own", 1, defended.lineupChanges, defended)
    .players.map(p => p.positions), [["3"], ["R", "3"]]);

  const { startCorrection, mergeCorrection, restoreCorrectionLineup } = await importTypeScript("src/correction.ts");
  const walk = makeWalkGame(1);
  const pr = enter(walk.state, "first", 9);
  const saved = { ...walk, state: pr, currentAtBatStartSnapshot: snapshotState(pr) };
  const edited = single(startCorrection(saved, 0).state);
  const corrected = mergeCorrection(saved, edited, walk.preAtBatSnapshots).record;
  assert.equal(corrected.state.game.runners.first.name, "平木");
  assert.equal(corrected.state.scoreLog[0].playerName, "川崎");
  const later = confirmLoggedPlate(rules.applyPitch(pr, "dead"));
  const starts = [...walk.preAtBatSnapshots, snapshotState(pr)];
  const restored = restoreCorrectionLineup(edited, later, starts);
  assert.equal(restored.game.runners.first.name, "平木");
  const replay = mergeCorrection({ state: later, preAtBatSnapshots: starts,
    currentAtBatStartSnapshot: snapshotState(later) }, edited, walk.preAtBatSnapshots).record;
  assert.equal(replay.state.game.runners.second.name, "平木");
  assert.equal(replay.preAtBatSnapshots[1].game.runners.first.name, "平木");
  assert.equal(replay.state.game.runners.second.scoreCard.hitLocation, "8");
}
// End v167 pinch runners.

// Editing the hit must leave the rest of the old play visible until replaced.
{
  const firstPitch = {kind:"pitch", text:"●"};
  const secondPitch = {kind:"pitch", text:"◎"};
  const timing = {kind:"timing", pitchIndex:1, text:"", timing:1};
  const oldPlay = [
    {kind:"hitLocation", text:"8"},
    {kind:"advance", area:"first", text:"", nonHit:false},
    {kind:"fielderOut", area:"second", text:"8-4", batterAdvance:true},
    {kind:"out", text:"I"}
  ];
  const original = [firstPitch, timing, secondPitch, ...oldPlay];
  const guide = (current, hit = "") => geometry.correctionGuide(current, hit, original,
    current.filter(m => m.kind === "pitch").length);
  assert.deepEqual(guide([]).marks, original);
  assert.deepEqual(guide([secondPitch]).marks, [timing, secondPitch, ...oldPlay]);
  assert.deepEqual(guide([secondPitch, timing]).marks, [secondPitch, ...oldPlay]);
  const updated = guide([secondPitch, firstPitch, {kind:"hitLocation", text:"9"}], "single");
  assert.deepEqual(updated.covered, new Set(["first"]));
  assert.deepEqual(updated.marks, oldPlay);
  assert.ok(geometry.buildBatterAdvancePathD(updated.marks));
  assert.equal(updated.totalPitches, 2);
  assert.equal(guide([firstPitch, firstPitch, firstPitch]).totalPitches, 3);
  assert.deepEqual(guide([{kind:"advance", area:"pitch", text:""}]).covered, new Set());
  assert.deepEqual(guide([{kind:"advance", area:"second", text:"", nonHit:true}]).covered, new Set(["second"]));
  assert.deepEqual(guide([{kind:"result", text:"B"}, {kind:"out", text:"I"}]).covered, new Set(["first","center"]));
  assert.deepEqual(guide([{kind:"score", text:""}]).covered, new Set(["center"]));
  assert.deepEqual(guide([{kind:"fielderOut", area:"second", text:"1-6 T.O", pickoff:true}]).covered, new Set(["third"]));
  assert.deepEqual(guide([], "home-run").covered, new Set(["first","second","third","home"]));
}

// The prompt follows the observed play, including cancelled and revised calls.
{
  const { fieldHint } = await importTypeScript("src/fieldHints.ts");
  const hint = overrides => {
    const text = fieldHint({ baseCalls: [], ...overrides });
    assert.doesNotMatch(text, /タップ|ボタン|帽子|確定|スライド|指を|選んで/);
    return text;
  };
  const hit = { kind: "position" };
  const fly = { ...hit, decision: "fly-out" };
  const foul = { kind: "foul" };
  const first = { kind: "base", label: "一塁" };
  const second = { kind: "base", label: "二塁", advanceReason: "passed-ball" };
  const out = { ...first, decision: "out" };
  const error = { ...first, decision: "error" };

  assert.equal(hint({}), "どこに飛んだ？");
  assert.match(hint({ hasRunners: true }), /けん制/);
  assert.match(hint({ pendingBunt: true }), /バント.*誰が拾った/);
  assert.equal(hint({ awaitingPickup: true }), "誰が拾った？");
  assert.equal(hint({ awaitingPickup: true, outfieldCircle: true }), "誰が捕った？");
  assert.match(hint({ awaitingPickup: true, outfieldCircle: true, homeRunOffered: true }), /ホームラン.*誰が捕った/);
  assert.equal(hint({ homeRunAnimating: true, awaitingPickup: true }), "");
  assert.equal(hint({ homeRun: true, awaitingPickup: true }), "");
  assert.equal(hint({ cover: "force", first: hit }), "誰がベースに入った？");
  assert.equal(hint({ cover: "tag", first: hit, baseCalls: [out] }), "誰がタッチにいった？");
  assert.equal(hint({ last: { ...second, advanceReason: "steal" } }), "アウトやエラーなら誰が受けた？");
  assert.equal(hint({ last: second }), "送球はあった？　どの塁へ？");
  const fielderAction = "どの塁でプレーした？　中継なら誰？";
  for (const label of ["7", "8", "9"]) {
    const outfielder = { ...hit, label };
    assert.equal(hint({ first: outfielder, last: outfielder }), "ノーバウンドで捕った？");
    const grounder = { ...outfielder, suppressDecisionBubble: true };
    assert.equal(hint({ first: grounder, last: grounder }), "どの塁に投げた？　中継なら誰？");
    assert.equal(hint({ first: outfielder, last: outfielder, outfieldCircle: true }), "ノーバウンドで捕った？");
    assert.equal(hint({ first: outfielder, last: { ...hit, label: "6" }, outfieldCircle: true }), fielderAction);
    assert.equal(hint({ first: hit, last: outfielder }), "どの塁に投げた？　中継なら誰？");
  }
  assert.equal(hint({ first: fly, last: fly, outfieldCircle: true }), "");
  assert.equal(hint({ first: fly, last: fly, outfieldCircle: true, hasRunners: true }), "タッチアップした？");
  assert.equal(hint({ first: hit, last: hit }), fielderAction);
  assert.equal(hint({ first: { ...hit, suppressDecisionBubble: true } }), "どの塁に投げた？　中継なら誰？");
  assert.equal(hint({ first: hit, last: { ...hit } }), fielderAction);
  assert.equal(hint({ first: { ...hit, suppressDecisionBubble: true }, last: hit }), fielderAction);
  for (const label of "123456789") {
    const bobble = { ...hit, label, decision: "error" };
    const recovered = { ...bobble, recoveredOwnError: true };
    const next = Number(label) <= 6 ? fielderAction : "どの塁に投げた？　中継なら誰？";
    assert.equal(hint({ first: bobble, last: bobble }), "こぼれたボールは誰が拾った？");
    assert.equal(hint({ first: recovered, last: recovered, hasRunners: true }), next);
    assert.equal(hint({ first: recovered, last: recovered }), next);
    assert.equal(hint({ first: recovered, last: recovered, cover: "force" }), "誰がベースに入った？");
    assert.equal(hint({ first: recovered, last: first, baseCalls: [first] }), "一塁でセーフならそのまま");
    assert.equal(hint({ first: bobble, last: { ...hit, label: "5" } }), fielderAction);
  }
  assert.equal(hint({ first: fly, last: fly }), "");
  assert.match(hint({ first: fly, hasRunners: true }), /タッチアップ/);
  assert.match(hint({ last: foul }), /ファウル/);
  assert.equal(hint({ first: foul, last: fly }), "");
  assert.match(hint({ first: foul, last: fly, hasRunners: true }), /タッチアップ/);
  assert.match(hint({ runnerDrag: "box" }), /一塁/);
  assert.match(hint({ runnerDrag: "runner", first: hit }), /どの塁まで/);
  assert.match(hint({ choosingAdvance: true }), /何がきっかけ/);
  assert.equal(hint({ first: second, last: hit, baseCalls: [second] }), fielderAction);
  assert.equal(hint({ last: second, baseCalls: [first, second] }), "二塁でセーフならそのまま");
  assert.equal(hint({ last: first, baseCalls: [out, first] }), "一塁でセーフならそのまま");
  assert.equal(hint({ baseCalls: [{ kind: "base", label: "本塁" }] }), "ホームでセーフならそのまま");
  const safe = { ...first, decision: "safe" };
  assert.equal(hint({ last: safe, baseCalls: [safe] }), hint({ last: first, baseCalls: [first] }));
  assert.match(hint({ last: out, baseCalls: [second, out] }), /ほかに送球/);
  assert.match(hint({ last: error, baseCalls: [second, error] }), /エラーでどこまで/);
  assert.match(hint({ last: out, baseCalls: [out] }), /ほかに送球/);
  assert.match(hint({ last: error, baseCalls: [error] }), /エラーでどこまで/);
  assert.equal(hint({ baseCalls: [{ ...second, advanceReason: "steal" }] }), "盗塁成功ならそのまま");
  const pickoff = { ...first, pickoff: true };
  assert.equal(hint({ baseCalls: [pickoff] }), "けん制でセーフならそのまま");
  assert.equal(hint({ standalonePickoff: true, baseCalls: [pickoff] }), "けん制でセーフなら「キャンセル」");
  assert.equal(hint({ thirdOut: true, last: out, baseCalls: [out] }), "");
  assert.equal(hint({ thirdOut: true, first: fly, hasRunners: true }), "");
  assert.match(hint({ thirdOut: true, canRunOnThirdStrike: true }), /振り逃げ/);
  assert.match(hint({ droppedStrikeCall: true }), /振り逃げ.*一塁/);
  assert.equal(hint({ pitchAdvancing: true, deadBall: true, hasRunners: true }), "");
  assert.equal(hint({ deadBall: true }), "");
  assert.equal(hint({ deadBall: true, hasRunners: true }), "");
  assert.equal(hint({ last: { ...second, advanceReason: "runner-interference" } }), "");
  assert.equal(hint({ needsPlateConfirm: true }), "");
  assert.match(hint({ needsPlateConfirm: true, hasRunners: true }), /ランナーは走った/);
}

// v169: a field tap must work without a synthesized click, and must not
// activate a new target after rotation, scrolling or a cancelled touch.
{
  const { bindSingleTap } = await importTypeScript("src/singleTap.ts");
  const root = new EventTarget();
  const taps = [];
  const cap = { isConnected: true, click: () => taps.push("cap") };
  const base = { isConnected: true, click: () => taps.push("base") };
  const touch = { identifier: 1, clientX: 30, clientY: 50 };
  const send = (name, changes = {}) => {
    const point = { ...touch, ...changes };
    const e = Object.assign(new Event(name, { cancelable: true }), {
      touches: name === "touchend" ? [] : [point], changedTouches: [point]
    });
    root.dispatchEvent(e);
    return e.defaultPrevented;
  };
  globalThis.document = { querySelector: () => null };
  try {
    let target = cap;
    const { resetTap, unbind } = bindSingleTap(root, () => target);
    send("touchstart");
    assert.ok(send("touchend"), "suppress the duplicate native click");
    send("touchstart");
    resetTap();
    send("touchend");
    send("touchstart");
    target = base;
    send("touchend");
    send("touchstart");
    send("touchmove", { clientX: 46 });
    send("touchend");
    send("touchstart");
    send("touchcancel");
    send("touchend");
    assert.deepEqual(taps, ["cap"]);
    send("touchstart");
    send("touchend", { clientY: 53 });
    unbind();
    send("touchstart");
    send("touchend");
    assert.deepEqual(taps, ["cap", "base"]);
  } finally { delete globalThis.document; }
}

// Only the display changes. Replay, scoring, import and totals keep canonical
// codes, including fields shared between the legend, UI and PDF.
{
  const { readMarks, readStoredMarks, marksVersion, markGroups, defaultMarks, displayMark, displayCode, reserveLabel, pitchSymbol } =
    await importTypeScript("src/notation.ts");
  const { markExamples, topicsFor } = await importTypeScript("src/scoreLegendData.ts");
  const items = markGroups.flatMap(g => g.items);
  assert.equal(new Set(items.map(i => i.id)).size, items.length);
  assert.deepEqual(readMarks({dead:123, looking:"invalid", bogus:"<svg>"}),defaultMarks);
  const original = readMarks({looking:"×", swinging:"◎", ball:"●", foul:"△", swingK:"丸で囲んだK", walk:"B"});
  const oldCodes = ["✕","◎","●","△"];
  const pitches = m => oldCodes.map(code => pitchSymbol(code,m));
  assert.deepEqual(pitches(defaultMarks),["○","⊗","一","V"]);
  assert.deepEqual(pitches(original),["×","◎","●","△"]);
  assert.equal(displayCode("B",defaultMarks),"4B");
  assert.equal(displayCode("PB",defaultMarks),"PB");
  for (const passed of ["WP","PB・WP"]) {
    const old = readStoredMarks({passed},marksVersion);
    assert.equal(displayCode("PB",old),"PB");
    assert.equal(displayCode("WP",old),"WP");
  }
  // Older installations saved all marks even for a theme-only change.
  assert.deepEqual(readStoredMarks(original),defaultMarks);
  assert.deepEqual(readStoredMarks({...original,walk:"BB",passed:"P",dead:"HP"}),
    {...defaultMarks,walk:"BB",passed:"P",dead:"HP"});
  assert.deepEqual(pitches(readStoredMarks({...original,ball:"○"})),["×","◎","○","△"]);
  assert.equal(readStoredMarks({...original,calledK:"SO"}).swingK,"丸で囲んだK");
  assert.deepEqual(readStoredMarks(original,marksVersion),original);
  const alt = readMarks({...Object.fromEntries(items.map(i => [i.id,i.options[1]])),
    looking:"○", swingK:"K", walk:"BB", passed:"P"});
  const checks = [["S","SB"],["ST","CS"],["PB","P"],["WP","WP"],["6E-3","E6-3"],["8-6E-2","8-E6-2"],["6-3E","6-E3"],["4E","E4"],["5FC","FC5"],
    ["TO","T.O"],["1-6TO","1-6T.O"],["3-1H","3-1D"],["3A","3U"],["3-1A","3-1A"],["(2)","b"],["9","9"]];
  for (const [from,to] of checks) assert.equal(displayCode(from,alt),to);
  for (const chain of ["1-6","2-6","2-4"]) {
    const [mark] = geometry.layoutScoreMarks([{kind:"fielderOut",text:"CS "+chain,area:"second",timing:1}],"",[],[]);
    for (const caught of ["ST","CS","Cs"]) for (const tag of ["TO","T.O"]) {
      const lines = displayMark(mark, readMarks({caught,tag}), "").lines;
      assert.deepEqual(lines.map(line => line.text), [caught, chain+(tag === "TO" ? " T.O." : " T.O")]);
    }
  }
  assert.equal(pitchSymbol("✕",alt),"○");
  assert.equal(pitchSymbol("◎",alt),alt.swinging);
  const before = clone(markExamples);
  function draw(id,m,hit="single") {
    const base = geometry.getScoreMarkVisual(markExamples[id], hit);
    return displayMark({...reserveLabel(base,m,hit),x:0,y:0,scale:1},m,hit);
  }
  for (const {id,options} of items) {
    assert(options.length > 1);
    assert.equal(defaultMarks[id],options[0]);
    for (const choice of options) {
      const m = readMarks({[id]:choice});
      assert.equal(m[id],choice);
      const mark = markExamples[id];
      if (!mark || mark.kind === "pitch") continue;
      const hit = ({double:"two-base",triple:"three-base",homer:"home-run"})[id] || "single";
      const visual = draw(id,m,hit);
      assert.equal(visual.mark,mark);
      assert(visual.lines.every(l => l.fontSize > 0 && Number.isFinite(l.y) && (!l.textLength || l.textLength>0)));
      if (choice === original[id]) assert.deepEqual(visual,{...geometry.getScoreMarkVisual(mark,hit),x:0,y:0,scale:1});
      else assert.notDeepEqual(visual,draw(id,original,hit),id+" "+choice);
    }
  }
  assert.equal(draw("calledK",defaultMarks).lines[0].text,"K");
  assert.equal(draw("swingK",defaultMarks).lines[0].text,"SO");
  assert.equal(draw("swingK",defaultMarks).decoration,undefined);
  assert.equal(draw("walk",defaultMarks).lines[0].text,"4B");
  assert.equal(draw("passed",readMarks({passed:"WP"})).lines[0].text,"PB");
  assert.equal(draw("calledK",alt).lines[0].reversedK,true);
  assert.equal(draw("swingK",alt).decoration,undefined);
  assert.equal(draw("single",alt).lines[0].text,"1B8");
  assert.equal(draw("sacFly",alt).lines[0].text,"SF9");
  assert.equal(draw("rbi",alt).lines[0].text,"c");
  assert.equal(draw("earned",alt).lines[0].text,"E");
  assert.deepEqual(markExamples,before);
  const guide = topicsFor(alt).flatMap(t=>t.keys.map(([label])=>label));
  for (const key of ["BB","IBB","HP","SB","CS","PH","PR","A B C D"]) assert(guide.includes(key));
}

// A lineup correction starts at the selected plate (or now) and keeps real substitutions.
{
  const { parseGameFile } = await importTypeScript("src/gameTransfer.ts");
  const { startCorrection, restoreCorrectionPinchHitter } = await importTypeScript("src/correction.ts");
  const start = clone(data.initialState);
  const roster = offset => Array.from({length:14}, (_, i) => ({
    rowId: "row-" + (offset + i), jerseyNumber: String(offset + i), name: "Player " + (offset + i),
    positionNumber: i < 9 ? String(i+1) : "", battingOrder: i < 9 ? String(i+1) : "", batterBox: "right"
  }));
  start.ownOrder = roster(1);
  start.opponentOrder = roster(21);
  Object.assign(start.game, {gameStarted:true, currentBatterJerseyNumber:"1", currentOpponentBatterJerseyNumber:"21",
    currentPitcherJerseyNumber:"1", currentOpponentPitcherJerseyNumber:"21"});
  const game = (state, ...starts) => ({
    state, preAtBatSnapshots: starts.map(snapshotState), currentAtBatStartSnapshot: snapshotState(state),
    openingOrders: {ownOrder:start.ownOrder, opponentOrder:start.opponentOrder}
  });
  const single = s => confirmLoggedPlate(rules.advanceRunner({...s, plate:rules.addDelivery(s)}, "batter", "hit", "8"));
  const strikeout = s => confirmLoggedPlate(applyPitches(s, ["looking","looking","looking"]));
  const ball = s => rules.confirmPlateAppearance(rules.applyPitch(s, "ball"));

  // #10 is already running for #1. Switch slots 2 and 3 before a hit, another
  // pinch runner and a pinch hitter one pitch into the next plate.
  const second = rules.selectBenchRunner(single(start), "first", "row-10");
  const hit = single(second);
  const third = rules.selectBenchRunner(hit, "first", "row-11");
  const ph = rules.selectBenchBatter(ball(third), "row-12");
  const original = game(strikeout(ph), start, second, third);
  const untouched = clone(original);
  const rows = second.ownOrder.slice();
  [rows[1], rows[2]] = [rows[2], rows[1]];
  const change = correctOrderAt(original, "own", rows, 1);
  assert.equal(change.conflict, undefined);
  const revised = change.record;
  assert.deepEqual(revised.openingOrders, original.openingOrders);
  assert.deepEqual(revised.preAtBatSnapshots[0], original.preAtBatSnapshots[0]);
  assert.deepEqual(revised.state.scoreLog[0], original.state.scoreLog[0]);
  const baseRunners = correctOrderAt(game(hit, start, second), "own", rows, 1).record.state.game.runners;
  assert.equal(baseRunners.first.jerseyNumber, "3");
  assert.equal(baseRunners.first.id, hit.game.runners.first.id);
  assert.deepEqual(baseRunners.second, hit.game.runners.second);
  assert.deepEqual(revised.state.scoreLog.map(e => e.jerseyNumber), ["1","3","12"]);
  assert.deepEqual(revised.state.scoreLog.map(e => e.marks), original.state.scoreLog.map(e => e.marks));
  assert.deepEqual(revised.state.lineupChanges[0], original.state.lineupChanges[0]);
  const pr = revised.state.lineupChanges[1];
  assert.deepEqual([pr.before.jerseyNumber, pr.after.jerseyNumber], ["3","11"]);
  assert.deepEqual(pr.pinchRun, original.state.lineupChanges[1].pinchRun);
  assert.equal(revised.state.game.runners.first.jerseyNumber, "11");
  assert.equal(revised.state.game.runners.second.jerseyNumber, "10");
  assert.equal(revised.state.scoreLog[2].pinchHitFor.jerseyNumber, "2");
  assert.equal(revised.state.scoreLog[2].pinchHitAfterPitch, 1);
  assert.deepEqual(revised.state.ownOrder.slice(0,3).map(p => p.jerseyNumber), ["10","11","12"]);
  const loaded = parseGameFile(JSON.stringify({format:"dream-score",version:1,record:revised}));
  assert.deepEqual(loaded.state.orderCorrections, revised.state.orderCorrections);
  // Going back once more must not erase the later correction or its pinch runner.
  const fromFirst = correctOrderAt(loaded, "own", rules.exchangePlayers(start.ownOrder,0,12), 0).record;
  assert.deepEqual(fromFirst.state.scoreLog.map(e => e.jerseyNumber), ["13","3","12"]);
  assert.equal(fromFirst.openingOrders.ownOrder[0].jerseyNumber, "13");
  assert.deepEqual(fromFirst.state.lineupChanges.map(c => [c.before.jerseyNumber,c.after.jerseyNumber]),
    [["13","10"],["3","11"]]);
  const replay = startCorrection(loaded, 2).state;
  assert.equal(rules.getCurrentBatter(replay).jerseyNumber, "2");
  const restored = restoreCorrectionPinchHitter(ball(replay), loaded.state, loaded.preAtBatSnapshots);
  assert.equal(rules.getCurrentBatter(restored).jerseyNumber, "12");
  // A pinch hitter announced before pitch one is already in the snapshot.
  // The outgoing hitter is still the player in the corrected third slot.
  const earlyPH = rules.selectBenchBatter(third, "row-12");
  const earlyGame = game(strikeout(earlyPH), start, second, earlyPH);
  const early = correctOrderAt(earlyGame, "own", rows, 1).record;
  assert.equal(early.preAtBatSnapshots[2].plate.pinchHit.original.rowId, "row-2");
  assert.equal(early.state.scoreLog[2].pinchHitFor.playerRowId, "row-2");
  assert.equal(early.state.scoreLog[2].playerRowId, "row-12");
  assert.equal(early.state.scoreLog[2].pinchHitAfterPitch, 0);
  // The selected runner keeps his earlier hit even if his slot is corrected.
  const moved = correctOrderAt(original, "own", rules.exchangePlayers(second.ownOrder,0,12), 1).record;
  assert.deepEqual(moved.preAtBatSnapshots[1].game.runners.first, second.game.runners.first);
  assert.equal(moved.state.game.runners.second.jerseyNumber, "10");
  // A future sub cannot occupy a second slot. Failed edits and discarded
  // drafts must leave the source intact, including the current plate.
  assert.ok(correctOrderAt(original, "own", rules.exchangePlayers(second.ownOrder,8,10), 1).conflict);
  assert.equal(correctOrderAt(original, "own", second.ownOrder, 1).record, original);
  assert.deepEqual(original, untouched);

  // Correct the pitcher AFTER the first substitution, then relieve him
  // mid-plate. Two subsequent fielding swaps must also survive in order.
  const defense = (s, a, b) => rules.updateLineup(s,"opponent",rules.exchangePlayers(s.opponentOrder,a,b));
  const pivot = defense(strikeout(start), 0, 9);
  const mid = ball(pivot);
  const relief = defense(mid, 0, 11);
  const swap = defense(strikeout(relief), 4, 5);
  const back = defense(single(swap), 4, 5);
  const saved = game(strikeout(back), start, pivot, swap, back);
  saved.state.game.gameEnded = true;
  // Replace only the selected defensive change. Never record this as an
  // additional switch or move a mid-plate pitcher back to the first pitch.
  const pristine = clone(saved);
  const [firstArm, secondArm] = defenseRevisions(saved, 1);
  assert.deepEqual([firstArm.pitch, secondArm.pitch], [0,1]);
  assert.deepEqual([firstArm,secondArm].map(r => [r.before.opponentOrder[0].jerseyNumber,
    r.after.opponentOrder[0].jerseyNumber]), [["21","30"],["30","32"]]);
  const newArm = frame => fieldEditor.previewDefense(frame.before, [{position:"1",rowId:"row-31"}]).next;
  const replaced = reviseDefense(saved, 1, firstArm, newArm(firstArm));
  assert.equal(replaced.conflict, undefined);
  assert.deepEqual(replaced.record.state.scoreLog[1].pitchOwners, ["31","32","32","32"]);
  assert.deepEqual(replaced.record.state.scoreLog[0], saved.state.scoreLog[0]);
  assert.equal(replaced.record.state.lineupChanges.length, saved.state.lineupChanges.length);
  assert.deepEqual(replaced.record.state.lineupChanges.slice(0,2).map(c=>[c.before.jerseyNumber,c.after.jerseyNumber]),
    [["21","31"],["31","32"]]);
  assert.deepEqual(replaced.record.state.orderCorrections, saved.state.orderCorrections);
  assert.deepEqual(replaced.record.openingOrders, saved.openingOrders);
  assert.deepEqual(parseGameFile(JSON.stringify({format:"dream-score",version:1,record:replaced.record})).state.lineupChanges,
    replaced.record.state.lineupChanges);
  const later = reviseDefense(saved, 1, secondArm, newArm(secondArm)).record;
  assert.equal(later.state.game.gameEnded, true);
  assert.deepEqual(later.preAtBatSnapshots[1], saved.preAtBatSnapshots[1]);
  assert.deepEqual(later.state.scoreLog[1].pitchOwners, ["30","31","31","31"]);
  assert.deepEqual(later.state.scoreLog[2].pitchOwners, ["31"]);
  assert.equal(restoreCorrectionDefense(ball(startCorrection(later,1).state),later).game.currentOpponentPitcherJerseyNumber,"31");
  const removed = reviseDefense(saved, 1, firstArm, firstArm.before).record;
  assert.deepEqual(removed.state.scoreLog[1].pitchOwners, ["21","32","32","32"]);
  assert.equal(removed.state.lineupChanges.length, saved.state.lineupChanges.length-1);
  const [vacant, last] = defenseRevisions(removed,1);
  assert.equal(vacant.original.length,0);
  assert.deepEqual(reviseDefense(removed, 1, vacant, newArm(vacant)).record.state.scoreLog,
    replaced.record.state.scoreLog);
  assert.deepEqual(reviseDefense(removed, 1, last, last.before).record.state.scoreLog[1].pitchOwners, ["21","21","21","21"]);
  assert.deepEqual(saved,pristine);

  const corrected = rules.exchangePlayers(rules.exchangePlayers(pivot.opponentOrder,0,10),4,6);
  const fixed = correctOrderAt(saved, "opponent", corrected, 1).record;
  assert.equal(fixed.state.game.gameEnded, true);
  assert.deepEqual(fixed.state.scoreLog[0], saved.state.scoreLog[0]);
  assert.deepEqual(fixed.state.scoreLog[1].pitchOwners, ["31","32","32","32"]);
  assert.deepEqual(fixed.state.lineupChanges[0], saved.state.lineupChanges[0]);
  const handover = fixed.state.lineupChanges[1];
  assert.deepEqual([handover.before.jerseyNumber,handover.after.jerseyNumber,handover.defense.pitch], ["31","32",1]);
  assert.deepEqual(fixed.preAtBatSnapshots.slice(1).map(s => s.opponentOrder.slice(4,7).map(p => p.positionNumber)),
    [["7","6","5"], ["6","5","7"], ["5","6","7"]]);
  assert.deepEqual([...rules.pitchingTotals(fixed.state,"own").rows].map(([id,p]) => [id,p.total,p.outs]),
    [["21",3,1], ["31",1,0], ["32",7,2]]);

  // The same edit made live preserves deliveries already thrown.
  const live = game(mid, start);
  live.currentAtBatStartSnapshot = snapshotState(pivot);
  const now = correctOrderAt(live, "opponent", corrected).record;
  assert.deepEqual(now.state.scoreLog, live.state.scoreLog);
  assert.deepEqual(now.state.lineupChanges, live.state.lineupChanges);
  assert.deepEqual(now.currentAtBatStartSnapshot, live.currentAtBatStartSnapshot);
  assert.deepEqual(ball(now.state).plate.pitchOwners, ["30","31"]);

  // Returning to an earlier plate must also respect a later correction
  // between pitches, even though no relief event was recorded.
  const ended = game(strikeout(now.state), start, pivot);
  const backdated = correctOrderAt(ended, "opponent", rules.exchangePlayers(pivot.opponentOrder,0,12), 1).record;
  assert.deepEqual(backdated.state.scoreLog[1].pitchOwners, ["33","31","31","31"]);

  // A later reorder of slots 2/3 must not duplicate a player if a prior
  // correction moves the former second hitter to the top of the order.
  const plain = single(start);
  const savedOrder = game(single(plain), start, plain);
  const swapAt = (g, at, a, b) => {
    const roster = g.preAtBatSnapshots[at].ownOrder.slice();
    [roster[a],roster[b]] = [roster[b],roster[a]];
    return correctOrderAt(g, "own", roster, at).record;
  };
  const edited = swapAt(swapAt(savedOrder, 1, 1, 2), 0, 0, 1);
  assert.deepEqual(edited.state.scoreLog.map(e => e.jerseyNumber), ["2","3"]);
  assert.deepEqual(edited.state.ownOrder.slice(0,3).map(p => p.jerseyNumber), ["2","3","1"]);
  assert.deepEqual(edited.state.ownOrder.slice(0,3).map(p => p.positionNumber), ["2","3","1"]);
  const again = startCorrection(edited, 0);
  const next = (await importTypeScript("src/correction.ts")).restoreCorrectionLineup(
    single(again.state), edited.state, edited.preAtBatSnapshots);
  assert.deepEqual(next.orderCorrections,edited.preAtBatSnapshots[1].orderCorrections);
  assert.deepEqual(next.ownOrder,edited.preAtBatSnapshots[1].ownOrder);
}

// The full sample includes a pinch hitter staying at catcher, double
// switches, relievers, and a ninth-inning pinch runner after an error.
{
  const { createSample } = await importTypeScript("src/sample.ts");
  const game = createSample();
  const { scoreLog, lineupChanges } = game.state;
  const at = scoreLog.findIndex(e => e.teamKey === "opponent" && e.inning === 5);
  const rows = game.preAtBatSnapshots[at].opponentOrder.slice();
  [rows[0],rows[1]] = [rows[1],rows[0]];
  const revised = correctOrderAt(game, "opponent", rows, at).record.state;
  assert.deepEqual([revised.game.ownScore,revised.game.opponentScore,revised.game.gameEnded], [4,2,true]);
  assert.equal(revised.scoreLog.length, 69);
  assert.deepEqual(revised.lineupChanges, lineupChanges);
  assert.deepEqual(revised.scoreLog.slice(0,at), scoreLog.slice(0,at));
  for (const [i,e] of revised.scoreLog.entries()) {
    const original = scoreLog[i];
    const swapped = i >= at && original.teamKey === "opponent" && original.battingOrder <= 2;
    assert.equal(e.playerRowId, swapped ? rows[original.battingOrder-1].rowId : original.playerRowId);
    assert.deepEqual(e.pinchHitFor, original.pinchHitFor);
    assert.deepEqual(e.pitchOwners, original.pitchOwners);
    assert.deepEqual(e.marks, original.marks);
  }
}

// Correct the opening lineup without creating a substitution or rewriting the plays.
{
  const { getStarters, correctStarters, editPlayerInfo, registerOpponentPlayer } = await importTypeScript("src/starterCorrection.ts");
  const { parseGameFile } = await importTypeScript("src/gameTransfer.ts");
  const game = (state, ...starts) => ({
    state, preAtBatSnapshots: starts.map(snapshotState), currentAtBatStartSnapshot: snapshotState(state)
  });
  const start = clone(data.initialState);
  // A real substitution after Play Ball can precede even the first pitch.
  const active = clone(start);
  active.game.gameStarted = true;
  const replaced = rules.updateLineup(active, "own", rules.exchangePlayers(active.ownOrder,0,9));
  const beforePitch = game(replaced);
  beforePitch.openingOrders = { ownOrder: active.ownOrder, opponentOrder: active.opponentOrder };
  const early = getStarters(beforePitch, "own");
  assert.equal(early[0].name, "川崎");
  early[0] = {...early[0], name:"開幕選手"};
  const rebased = correctStarters(beforePitch, "own", early).record;
  assert.equal(rebased.state.ownOrder[0].name, "平木");
  assert.equal(getStarters(rebased, "own")[0].name, "開幕選手");
  assert.deepEqual(rebased.state.lineupChanges.map(c=>[c.at,c.before.playerName,c.after.playerName]), [[0,"開幕選手","平木"]]);
  assert.equal(rebased.state.scoreLog.length,0);

  const hit = confirmLoggedPlate(rules.advanceRunner({...start, plate:rules.addDelivery(start)}, "batter","hit","8"));
  const live = game(hit, start);
  live.state = rules.confirmPlateAppearance(rules.applyPitch(hit, "looking"));
  const original = clone(live);
  const rows = getStarters(live, "own");
  const reordered = [rows[1], rows[0], ...rows.slice(2)].map((p, i) =>
    ({...p, battingOrder:i < 9 ? String(i+1) : ""}));
  const changed = correctStarters(live, "own", reordered, [start, hit]);
  assert.equal(changed.conflict, undefined);
  assert.deepEqual(live, original);
  const { state, currentAtBatStartSnapshot, preAtBatSnapshots } = changed.record;
  assert.equal(state.scoreLog[0].playerName, "小山");
  assert.deepEqual(state.scoreLog[0].marks, hit.scoreLog[0].marks);
  assert.equal(state.game.runners.first.name, "小山");
  assert.equal(state.game.runners.first.id, hit.game.runners.first.id);
  assert.equal(state.game.currentBatterJerseyNumber, rows[0].jerseyNumber);
  assert.equal(state.game.strikes, 1);
  assert.equal(state.lineupChanges?.length ?? 0, 0);
  assert.equal(state.scoreLog[0].pinchHitFor, undefined);
  assert.equal(preAtBatSnapshots[0].ownOrder[0].name, "小山");
  assert.equal(currentAtBatStartSnapshot.game.runners.first.name, "小山");
  assert.equal(changed.history[1].scoreLog[0].playerName, "小山");
  assert.equal(changed.history[1].game.runners.first.name, "小山");
  assert.deepEqual(state.opponentOrder, start.opponentOrder);

  // The starter gets the hit. The real pinch runner stays on first and the pinch hitter keeps the strikeout.
  const pr = rules.selectBenchRunner(hit, "first", start.ownOrder[9].rowId);
  const ph = rules.selectBenchBatter(pr, start.ownOrder[10].rowId);
  const saved = game(confirmLoggedPlate(applyPitches(ph, ["looking","looking","looking"])), start, ph);
  const starters = getStarters(saved, "own");
  assert.deepEqual(starters.slice(0,2).map(p=>p.name), ["川崎","小山"]);
  assert.ok(correctStarters(saved, "own", rules.exchangePlayers(starters,0,9)).conflict);
  const fixed = rules.exchangePlayers(starters,0,11);
  fixed[1] = {...fixed[1], name:"訂正後"};
  const revised = correctStarters(saved, "own", fixed);
  assert.equal(revised.conflict, undefined);
  const loaded = parseGameFile(JSON.stringify({format:"dream-score",version:1,record:revised.record}));
  const after = loaded.state;
  assert.equal(getStarters(loaded, "own")[0].name, "浅井");
  assert.equal(after.game.runners.first.name, "平木");
  assert.equal(after.scoreLog[0].playerName, "浅井");
  assert.equal(after.scoreLog[1].playerName, "橋本");
  assert.equal(after.scoreLog[1].pinchHitFor.playerName, "訂正後");
  assert.equal(loaded.preAtBatSnapshots[1].plate.pinchHit.original.name, "訂正後");
  assert.equal(after.lineupChanges.length, 1);
  assert.deepEqual(after.lineupChanges[0].pinchRun, saved.state.lineupChanges[0].pinchRun);
  const players = rules.getBatterHistory(after.scoreLog, "own", 1, after.lineupChanges, after).players;
  assert.deepEqual(players.map(p=>[p.playerName,p.positions]), [["浅井",["3"]],["平木",["R"]]]);
  assert.deepEqual(players.map(p=>rules.playerBattingTotals(after.scoreLog,p,after.lineupChanges).hits), [1,0]);

  // Identify the opposing starter after the game began, preserving an actual mid-plate pitching change.
  const opening = clone(data.initialState);
  opening.opponentOrder[0].positionNumber = "1";
  opening.opponentOrder[4].positionNumber = "5";
  opening.opponentOrder[5].positionNumber = "6";
  opening.opponentOrder[9].jerseyNumber = "32";
  const strikeout = confirmLoggedPlate(applyPitches(opening, ["looking","looking","looking"]));
  const count = rules.confirmPlateAppearance(rules.applyPitch(strikeout,"ball"));
  const relief = rules.updateLineup(count,"opponent",rules.changePitcher(count.opponentOrder,9));
  const inProgress = game(rules.confirmPlateAppearance(rules.applyPitch(relief,"looking")), opening);
  inProgress.currentAtBatStartSnapshot = snapshotState(strikeout);
  const visitors = getStarters(inProgress,"opponent");
  visitors[0] = {...visitors[0],jerseyNumber:"21"};
  const amended = correctStarters(inProgress,"opponent",visitors);
  assert.equal(amended.conflict, undefined);
  const corrected = amended.record.state;
  assert.deepEqual(corrected.scoreLog[0].pitchOwners, ["21","21","21"]);
  assert.deepEqual(corrected.plate.pitchOwners, ["21","32"]);
  assert.equal(corrected.game.currentOpponentPitcherJerseyNumber, "32");
  assert.equal(amended.record.currentAtBatStartSnapshot.game.currentOpponentPitcherJerseyNumber, "21");
  assert.deepEqual(corrected.lineupChanges.map(c=>[c.before.jerseyNumber,c.after.jerseyNumber,c.defense.pitch]),
    [["21","32",1]]);
  const totals = rules.pitchingTotals(corrected,"own").rows;
  assert.deepEqual([...totals].map(([id,p])=>[id,p.total,p.outs]), [["21",4,1],["32",1,0]]);

  const switched = rules.updateLineup(strikeout, "opponent", rules.exchangePlayers(strikeout.opponentOrder, 4, 5));
  const defense = game(switched, opening);
  const fielders = getStarters(defense, "opponent");
  assert.equal(fielders[4].positionNumber,"5");
  fielders[4] = {...fielders[4],jerseyNumber:"54"};
  const defended = correctStarters(defense, "opponent", fielders).record.state;
  assert.equal(defended.opponentOrder[4].positionNumber,"6");
  assert.deepEqual(defended.lineupChanges.map(c=>[c.before.positionNumber,c.after.positionNumber]), [["5","6"],["6","5"]]);
  assert.equal(defended.lineupChanges[0].after.jerseyNumber,"54");

  // Direct edits belong to the same player, even after a substitution moves that row to the bench.
  const [leadoff, second] = start.ownOrder;
  const edited = editPlayerInfo(live, "own", leadoff.rowId, "jerseyNumber", "33", [start, hit]);
  assert.deepEqual(live, original);
  assert.equal(edited.record.state.scoreLog[0].jerseyNumber, "33");
  assert.equal(edited.record.state.game.runners.first.jerseyNumber, "33");
  assert.equal(edited.record.state.game.runners.first.id, hit.game.runners.first.id);
  assert.equal(edited.record.preAtBatSnapshots[0].game.currentBatterJerseyNumber, "33");
  assert.equal(edited.record.currentAtBatStartSnapshot.game.runners.first.jerseyNumber, "33");
  assert.equal(edited.history[1].scoreLog[0].jerseyNumber, "33");
  assert.equal(edited.history[1].game.runners.first.jerseyNumber, "33");
  assert.equal(edited.record.state.lineupChanges?.length ?? 0, 0);
  assert.equal(edited.record.state.game.strikes, 1);

  const ended = clone(saved);
  ended.state.game.gameEnded = true;
  ended.openingOrders = {ownOrder: clone(start.ownOrder), opponentOrder: clone(start.opponentOrder)};
  const [runner, hitter] = start.ownOrder.slice(9);
  const amend = (record, player, field, value) => editPlayerInfo(record, "own", player.rowId, field, value).record;
  let correctedEnd = amend(ended, leadoff, "name", "山田");
  correctedEnd = amend(correctedEnd, leadoff, "batterBox", "left");
  correctedEnd = amend(correctedEnd, runner, "jerseyNumber", "41");
  correctedEnd = amend(correctedEnd, second, "name", "佐藤");
  correctedEnd = amend(correctedEnd, hitter, "name", "鈴木");
  const roundTrip = parseGameFile(JSON.stringify({format:"dream-score",version:1,record:correctedEnd}));
  const final = roundTrip.state;
  assert.equal(final.game.gameEnded, true);
  assert.deepEqual(final.ownOrder.map(p=>[p.rowId,p.battingOrder,p.positionNumber]),
    saved.state.ownOrder.map(p=>[p.rowId,p.battingOrder,p.positionNumber]));
  assert.deepEqual(final.opponentOrder, saved.state.opponentOrder);
  assert.deepEqual(final.scoreLog.map(e=>e.marks), saved.state.scoreLog.map(e=>e.marks));
  assert.equal(roundTrip.openingOrders.ownOrder[0].name, "山田");
  assert.equal(roundTrip.preAtBatSnapshots[1].plate.pinchHit.original.name, "佐藤");
  assert.equal(final.scoreLog[0].playerName, "山田");
  assert.equal(final.scoreLog[0].batterBox, "left");
  assert.equal(final.scoreLog[1].pinchHitFor.playerName, "佐藤");
  assert.equal(final.scoreLog[1].playerName, "鈴木");
  assert.equal(final.game.runners.first.jerseyNumber, "41");
  assert.equal(final.lineupChanges.length, 1);
  assert.deepEqual(final.lineupChanges[0].pinchRun, saved.state.lineupChanges[0].pinchRun);
  assert.equal(final.lineupChanges[0].before.playerName, "山田");
  assert.equal(final.lineupChanges[0].after.jerseyNumber, "41");
  const slots = rules.getBatterHistory(final.scoreLog,"own",1,final.lineupChanges,final).players;
  assert.deepEqual(slots.map(p=>rules.playerBattingTotals(final.scoreLog,p,final.lineupChanges).hits), [1,0]);

  // An unknown starter and a reliever shared a plate appearance. Editing either preserves the pitch boundary.
  const starterId = opening.opponentOrder[0].rowId, reliefId = opening.opponentOrder[9].rowId;
  const numbered = editPlayerInfo(inProgress, "opponent", starterId, "jerseyNumber", "21").record;
  const renumbered = editPlayerInfo(numbered, "opponent", reliefId, "jerseyNumber", "42").record;
  assert.deepEqual(renumbered.state.scoreLog[0].pitchOwners, ["21","21","21"]);
  assert.deepEqual(renumbered.state.plate.pitchOwners, ["21","42"]);
  assert.equal(renumbered.state.game.currentOpponentPitcherJerseyNumber, "42");
  assert.equal(renumbered.currentAtBatStartSnapshot.game.currentOpponentPitcherJerseyNumber, "21");
  assert.deepEqual(renumbered.state.lineupChanges.map(c=>[c.before.jerseyNumber,c.after.jerseyNumber,c.defense.pitch]),
    [["21","42",1]]);
  assert.deepEqual([...rules.pitchingTotals(renumbered.state,"own").rows].map(([id,p])=>[id,p.total,p.outs]),
    [["21",4,1],["42",1,0]]);

  // Both outs on a double play belong to the reliever, even after clearing a number while typing.
  const dpStart = clone(data.initialState);
  dpStart.game.gameStarted = true;
  dpStart.opponentOrder[0].positionNumber = "1";
  dpStart.game.currentOpponentPitcherJerseyNumber = dpStart.opponentOrder[0].jerseyNumber = "11";
  dpStart.opponentOrder[9].jerseyNumber = "12";
  const single = confirmLoggedPlate(rules.advanceRunner({...dpStart,plate:rules.addDelivery(dpStart)}, "batter","hit","8"));
  const dpRelief = rules.updateLineup(single, "opponent", rules.changePitcher(single.opponentOrder,9));
  const force = rules.applyFieldOut({...dpRelief,plate:rules.addDelivery(dpRelief)}, "first","6-4","second",false);
  const dp = game(confirmLoggedPlate(rules.applyFieldOut(force,"batter","4-3","first",false)), dpStart, dpRelief);
  const editPitcher = (r,id,n) => editPlayerInfo(r,"opponent",id,"jerseyNumber",n).record;
  const updatedDP = editPitcher(editPitcher(editPitcher(dp,starterId,"77"),reliefId,""),reliefId,"66");
  assert.deepEqual(updatedDP.state.scoreLog.map(e=>e.pitchOwners), [["77"],["66"]]);
  assert.deepEqual(updatedDP.state.scoreLog.map(e=>e.marks.find(m=>m.kind==="out").outPitcher), ["66","66"]);

  // Late numbers for unnamed batters must not merge other unknowns or reuse a transient duplicate.
  const blank = clone(data.initialState);
  blank.ownTeam.battingSide = "bottom";
  blank.game.gameStarted = true;
  const walk = s => confirmLoggedPlate(applyPitches(s, ["ball","ball","ball","ball"]));
  const firstWalk = walk(blank);
  const twoWalks = game(walk(firstWalk), blank, firstWalk);
  const number = (record, slot, value) =>
    editPlayerInfo(record, "opponent", blank.opponentOrder[slot].rowId, "jerseyNumber", value).record;
  const oneNumber = number(twoWalks, 0, "1");
  assert.equal(oneNumber.state.scoreLog[1].unregisteredId, blank.opponentOrder[1].rowId);
  const both = number(number(oneNumber, 1, "1"), 1, "18");
  assert.deepEqual(both.state.scoreLog.map(e=>e.jerseyNumber), ["1","18"]);
  assert.equal(both.state.game.runners.second.jerseyNumber, "1");
  assert.equal(both.state.game.runners.first.jerseyNumber, "18");

  // The same batter can be identified in stages, without a substitution.
  const register = (r,slot,n,pos) => registerOpponentPlayer(r,r.state.opponentOrder[slot].rowId,n,pos).record;
  const shortstop = register(twoWalks,0,"","6");
  const complete = register(shortstop,0,"17","");
  for (const frame of [complete.state, complete.openingOrders, ...complete.preAtBatSnapshots, complete.currentAtBatStartSnapshot]) {
    assert.deepEqual(frame.opponentOrder.slice(0,2).map(p=>[p.jerseyNumber,p.positionNumber]), [["17","6"],["",""]]);
  }
  assert.equal(complete.state.game.runners.second.jerseyNumber,"17");
  assert.equal(complete.state.scoreLog[0].positionNumber,"6");
  assert.equal(complete.state.lineupChanges?.length ?? 0,0);
  assert.equal(register(complete,1,"17",""),complete);
  assert.equal(register(complete,1,"","6"),complete);
  assert.equal(register(complete,1,"",""),complete);
  assert.equal(register(twoWalks,0,"17","6").state.scoreLog[0].positionNumber,"6");
  assert.equal(twoWalks.state.opponentOrder[0].positionNumber,"");

  // Two unnamed players can occupy one batting slot. Registering the new player
  // later must keep the original batter anonymous, including during file transfer.
  const anonymousPH = rules.selectBenchBatter(blank,blank.opponentOrder[9].rowId);
  const pinchGame = game(walk(anonymousPH),anonymousPH);
  const identified = register(pinchGame,0,"28","7");
  const transferred = parseGameFile(JSON.stringify({format:"dream-score",version:1,record:identified}));
  const log = transferred.state.scoreLog[0];
  assert.equal(log.pinchHitFor.playerRowId,blank.opponentOrder[0].rowId);
  assert.equal(log.pinchHitFor.jerseyNumber,"");
  assert.equal(log.pinchHitFor.positionNumber,"");
  assert.equal(log.playerRowId,blank.opponentOrder[9].rowId);
  assert.equal(log.jerseyNumber,"28");
  assert.equal(transferred.openingOrders.opponentOrder[9].positionNumber,"");
  assert.equal(transferred.state.game.runners.first.jerseyNumber,"28");
  assert.deepEqual(rules.getBatterHistory([log],"opponent",1).players.map(p=>p.jerseyNumber),["","28"]);
  const swappedUnknown = rules.updateLineup(blank,"opponent",rules.exchangePlayers(blank.opponentOrder,0,9));
  const knownIncoming = register(game(swappedUnknown,blank),0,"22","2").state;
  const withEntry = walk(knownIncoming);
  const slotOne = rules.getBatterHistory(withEntry.scoreLog,"opponent",1,withEntry.lineupChanges);
  assert.equal(slotOne.players.length,2);
  assert.ok(slotOne.changes.has(rules.getScoreLogKey(withEntry.scoreLog[0])));

  // Pitcher identified on defense, batting slot not known until the bottom half.
  for (const firstNumber of ["", "45"]) {
    const firstDefense = clone(data.initialState);
    firstDefense.game.gameStarted = true;
    firstDefense.game.currentOpponentPitcherJerseyNumber = firstNumber;
    const retired = confirmLoggedPlate(applyPitches(firstDefense,["looking","looking","looking"]));
    const unknownPitcher = game(retired,firstDefense);
    const different = register(unknownPitcher,0,"7","6");
    assert.equal(different.state.game.currentOpponentPitcherJerseyNumber,firstNumber);
    const linked = register(different,4,"45",firstNumber ? "" : "1");
    assert.equal(linked.state.opponentOrder[4].positionNumber,"1");
    assert.equal(linked.state.game.currentOpponentPitcherJerseyNumber,"45");
    assert.deepEqual(linked.state.scoreLog[0].pitchOwners,["45","45","45"]);
    assert.equal(linked.state.scoreLog[0].marks.find(m=>m.kind==="out").outPitcher,"45");
    assert.equal(linked.state.lineupChanges?.length ?? 0,0);
  }
  // Stage all changes together. No change may affect the offensive team, the
  // batting slots, or the count. The player replacing a moved fielder inherits
  // that fielder's batting slot, even with a pitching change in the same batch.
  {
    const setup = clone(active);
    setup.ownTeam.battingSide = "bottom";
    setup.game.currentPitcherJerseyNumber = "10";
    const first = rules.confirmPlateAppearance(rules.applyPitch(setup,"looking"));
    const prior = clone(first);
    const swap = (a,b) => ({position:String(a),swap:String(b)});
    for (let a=1; a<9; ++a) for (let b=a+1; b<=9; ++b) {
      const move = swap(a,b);
      const {next,fielders,error} = fieldEditor.previewDefense(first,[move]);
      assert.equal(error,"");
      assert.deepEqual(next.ownOrder.map(p=>p.rowId),first.ownOrder.map(p=>p.rowId));
      assert.equal(fielders[a].rowId,first.ownOrder.find(p=>p.positionNumber===String(b)).rowId);
      assert.equal(fielders[b].rowId,first.ownOrder.find(p=>p.positionNumber===String(a)).rowId);
      assert.equal(next.lineupChanges.length,2);
      assert.deepEqual(next.plate,first.plate);
      assert.equal(fieldEditor.previewDefense(first,[move,move]).next,first);
    }
    const next = fieldEditor.previewDefense(first,[swap(1,8),{position:"8",rowId:"own-11"},swap(7,9)]).next;
    assert.deepEqual(first,prior);
    assert.deepEqual(next.opponentOrder,first.opponentOrder);
    assert.deepEqual(next.lineupChanges.map(c=>[c.slot,c.before.positionNumber,c.after.positionNumber,c.after.jerseyNumber]),
      [[2,"8","1","5"],[3,"1","8","11"],[7,"7","9","9"],[9,"9","7","14"]]);
    assert.ok(next.lineupChanges.every(c=>c.at===0 && c.defense.pitch===1 && c.defense.outs===0));
    assert.deepEqual(rules.addDelivery(next).pitchOwners,["10","5"]);
    assert.equal(next.ownOrder[9].jerseyNumber,"10");
    const bench = fieldEditor.previewDefense(first,[]).reserves.find(p=>!p.jerseyNumber);
    const add = (n) => fieldEditor.previewDefense(first,[{position:"5",rowId:bench.rowId,jerseyNumber:n}]).next;
    assert.equal(add("10"),first);
    assert.equal(add("81").ownOrder[4].jerseyNumber,"81");
    const skipped = add("");
    assert.equal(skipped.ownOrder[4].rowId,bench.rowId);
    assert.equal(skipped.lineupChanges.at(-1).after.unregisteredId,bench.rowId);
    const later = editPlayerInfo(game(skipped),"own",bench.rowId,"jerseyNumber","81").record.state;
    assert.equal(later.ownOrder[4].jerseyNumber,"81");
    assert.deepEqual(later.lineupChanges.map(c => [c.before.jerseyNumber,c.after.jerseyNumber]),[["6","81"]]);
    const named = fieldEditor.previewDefense(first,[{position:"5",rowId:bench.rowId,name:"山田"}]).next;
    assert.equal(named.ownOrder[4].name,"山田");
    assert.equal(named.ownOrder[4].jerseyNumber,"");
    // Once an anonymous player leaves, their blank row is not a fresh substitute.
    const again = fieldEditor.previewDefense(skipped,[{position:"5",rowId:"own-11"}]);
    assert.ok(!again.reserves.some(p=>p.rowId===bench.rowId));
    assert.ok(again.reserves.some(p=>!p.name && !p.jerseyNumber));
    const ended = {...first,game:{...first.game,gameEnded:true}};
    assert.equal(fieldEditor.previewDefense(ended,[swap(3,5)]).next,ended);
  }
  {
    const {isGameRecord} = await importTypeScript("src/validateGameRecord.ts");
    const early = clone(active);
    const firstOut = confirmLoggedPlate(applyPitches(early,["looking","looking","looking"]));
    const switched = fieldEditor.previewDefense(firstOut,[{position:"3",swap:"5"}]).next;
    assert.ok(switched.opponentOrder.every(p=>!p.positionNumber && !p.jerseyNumber));
    assert.equal(fieldEditor.pendingFielders(switched,"opponent").size,2);
    const before = game(switched,early);
    before.openingOrders = { ownOrder:early.ownOrder,opponentOrder:early.opponentOrder };
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(before))));
    const invalid = clone(before);
    delete invalid.state.lineupChanges[0].pendingId;
    assert.equal(isGameRecord(invalid),false);
    const linked = registerOpponentPlayer(before,"opponent-1","31","5",[firstOut,switched]);
    assert.deepEqual(linked.history.map(s=>s.opponentOrder[0].positionNumber),["3","5"]);
    const complete = register(linked.record,1,"32","3");
    assert.deepEqual(complete.openingOrders.opponentOrder.slice(0,2).map(p=>p.positionNumber),["3","5"]);
    assert.deepEqual(complete.state.opponentOrder.slice(0,2).map(p=>p.positionNumber),["5","3"]);
    assert.equal(fieldEditor.pendingFielders(complete.state,"opponent").size,0);
    assert.deepEqual(complete.state.lineupChanges.map(c=>[c.slot,c.at,c.defense.outs]).sort(),[[1,1,1],[2,1,1]]);
    assert.deepEqual(rules.getBatterHistory(complete.state.scoreLog,"opponent",1,complete.state.lineupChanges).players[0].positions,["3","5"]);
    const sub = fieldEditor.previewDefense(switched,[{position:"5",rowId:"opponent-10",jerseyNumber:"88"}]).next;
    assert.ok(!fieldEditor.availableBench(sub,"opponent").some(p=>p.jerseyNumber==="88"));
    const next = register({...before,...game(sub,early)},0,"88","");
    assert.equal(next.state.opponentOrder[0].rowId,"opponent-10");
    assert.equal(next.openingOrders.opponentOrder[0].jerseyNumber,"");
    assert.equal(next.state.opponentOrder[9].rowId,"opponent-1");
    assert.equal(next.state.lineupChanges.at(-1).before.playerRowId,"opponent-1");
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(next))));
    const skipped = fieldEditor.previewDefense(switched,[{position:"5",rowId:"opponent-10"}]).next;
    const learned = register({...before,...game(skipped,early)},0,"78","5");
    assert.equal(learned.state.opponentOrder[0].rowId,"opponent-10");
    assert.equal(learned.state.opponentOrder[0].jerseyNumber,"78");
    assert.equal(learned.openingOrders.opponentOrder[0].jerseyNumber,"");
    assert.equal(learned.state.lineupChanges.at(-1).after.jerseyNumber,"78");
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(learned))));
    const corrected = correctStarters(before,"opponent",complete.openingOrders.opponentOrder);
    assert.deepEqual(corrected.record.state.opponentOrder.slice(0,2).map(p=>p.positionNumber),["5","3"]);
    assert.equal(fieldEditor.pendingFielders(corrected.record.state,"opponent").size,0);
    const historical = correctOrderAt(before,"opponent",complete.openingOrders.opponentOrder,0);
    assert.equal(historical.conflict, undefined);
    assert.deepEqual(historical.record.state.opponentOrder.slice(0,2).map(p=>p.positionNumber),["5","3"]);
    assert.equal(fieldEditor.pendingFielders(historical.record.state,"opponent").size,0);
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(historical.record))));
  }
  // Learn a reliever's number from the pitcher button or at their first at-bat.
  // Only the pitches thrown after the substitution belong to that player.
  {
    const start = clone(active);
    start.game.currentOpponentPitcherJerseyNumber = "11";
    const pitch = s => rules.confirmPlateAppearance(rules.applyPitch(s,"looking"));
    const first = pitch(start);
    const sub = fieldEditor.previewDefense(first,[{position:"1",rowId:"opponent-10"}]).next;
    const record = game(pitch(sub));
    record.openingOrders = {ownOrder:start.ownOrder,opponentOrder:start.opponentOrder};
    const edit = editPlayerInfo(record,"opponent","opponent-10","jerseyNumber","12",[first,sub]);
    assert.deepEqual(edit.history.map(s=>s.game.currentOpponentPitcherJerseyNumber),["11","12"]);
    for (const result of [edit.record, register(record,0,"12","1"), register(edit.record,0,"12","1")]) {
      assert.equal(result.state.game.currentOpponentPitcherJerseyNumber,"12");
      assert.deepEqual(rules.addDelivery(result.state).pitchOwners,["11","12","12"]);
      assert.equal(result.state.lineupChanges.at(-1).before.jerseyNumber,"11");
      assert.equal(result.state.lineupChanges.at(-1).after.jerseyNumber,"12");
    }
  }

}

// A substitute inherits the current count. Confirmed plays without a pitch
// don't move the marker, and replay changes the batter only at that boundary.
{
  const { startCorrection, mergeCorrection, restoreCorrectionPinchHitter } = await importTypeScript("src/correction.ts");
  const { isGameRecord } = await importTypeScript("src/validateGameRecord.ts");
  const pitch = (s, type) => rules.confirmPlateAppearance(rules.applyPitch(s,type));
  for (const side of ["top","bottom"]) {
    const start = clone(data.initialState);
    start.ownTeam.battingSide = side;
    start.game.gameStarted = true;
    const order = side === "top" ? "ownOrder" : "opponentOrder";
    const starter = start[order][0], sub = start[order][9];
    const replace = state => rules.selectBenchBatter(state,sub.rowId,"27");
    const before = pitch(pitch(start,"ball"),"looking");
    assert.equal(replace(rules.confirmPlateAppearance(before)).plate.pinchHit.afterPitch,2);
    const changed = replace(before);
    assert.equal(changed.plate.pinchHit.afterPitch,2);
    assert.deepEqual([changed.game.balls,changed.game.strikes],[1,1]);
    assert.equal(rules.selectBenchBatter(changed,starter.rowId).plate.pinchHit,undefined);
    const record = state => ({state,preAtBatSnapshots:state.scoreLog.length ? [snapshotState(start)] : [],
      currentAtBatStartSnapshot:snapshotState(state.scoreLog.length ? state : start)});
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(record(changed)))));
    const contact = pitch(changed,"foul");
    const logged = confirmLoggedPlate(rules.applyHomeRun({ ...contact, plate:rules.addDelivery(contact) }));
    const [entry] = logged.scoreLog;
    assert.equal(entry.pinchHitAfterPitch,2);
    assert.equal(entry.pitchOwners.length,4);
    assert.equal(entry.jerseyNumber,sub.jerseyNumber || "27");
    assert.equal(entry.pinchHitFor.jerseyNumber,starter.jerseyNumber);
    assert.equal(logged.plate.pinchHit,undefined);
    const saved = record(logged);
    assert.ok(isGameRecord(JSON.parse(JSON.stringify(saved))));
    const old = clone(saved);
    delete old.state.scoreLog[0].pinchHitAfterPitch;
    assert.ok(isGameRecord(old));
    const edit = startCorrection(saved,0);
    const restore = s => restoreCorrectionPinchHitter(s,logged,saved.preAtBatSnapshots);
    const first = restore(pitch(edit.state,"ball"));
    assert.equal(rules.getCurrentBatter(first).rowId,starter.rowId);
    const second = restore(pitch(first,"looking"));
    assert.equal(rules.getCurrentBatter(second).rowId,sub.rowId);
    assert.equal(second.plate.pinchHit.afterPitch,2);
    const cancel = rules.selectBenchBatter(second,starter.rowId);
    assert.equal(restore(rules.confirmPlateAppearance(cancel)).plate.pinchHit,undefined);
    for (const [s,expected] of [[first,2],[second,2],[restore(pitch(replace(first),"looking")),1]]) {
      const fix = mergeCorrection(saved,s,[],snapshotState(edit.state),0);
      assert(!fix.conflict,fix.conflict);
      assert.equal(fix.record.state.scoreLog[0].pinchHitAfterPitch,expected);
      assert.equal(fix.record.preAtBatSnapshots[0][order][0].rowId,starter.rowId);
    }
  }
  const ordinary = geometry.layoutPitches(3,[]);
  assert.equal(ordinary.batterChange(0).y,54);
  assert.equal(ordinary.batterChange(2).y,ordinary.between(2).y);
  const timed = geometry.layoutPitches(4,[{kind:"timing", pitchIndex:2}]);
  assert.equal(timed.batterChange(2).y,timed.between(2).y);
  const wrap = geometry.layoutPitches(8,[]);
  assert(wrap.batterChange(5).x > wrap.batterChange(6).x);
  assert(wrap.batterChange(6).y < wrap.pitch(6).y);
  assert.equal(wrap.batterChange(7).y,wrap.between(7).y);
}

// Rule 9.15(b): only a strikeout after inheriting two strikes transfers the
// batting appearance. Running credit always stays with the actual runner.
{
  const start = clone(data.initialState);
  const sub = types => rules.selectBenchBatter(applyPitches(start,types),start.ownOrder[9].rowId);
  const check = (result, expected) => {
    const e = rules.buildScoreLogEntry(result);
    const split = [e.pinchHitFor,e].map(p => {
      const s = rules.playerBattingTotals([e],p);
      return [s?.appearances ?? 0,s?.atBats ?? 0,s?.strikeouts ?? 0,s?.hits ?? 0,s?.walks ?? 0,s?.runs ?? 0];
    });
    assert.deepEqual(split,expected);
    return e;
  };
  const zero = [0,0,0,0,0,0], k = [1,1,1,0,0,0];
  const two = sub(["foul","ball","looking","foul"]);
  check(rules.applyPitch(two,"swinging"),[k,zero]);
  check(applyPitches(sub(["looking"]),["foul","looking"]),[zero,k]);
  check(rules.applyHomeRun(two),[zero,[1,1,0,1,0,1]]);
  check(applyPitches(two,["ball","ball","ball"]),[zero,[1,0,0,0,1,0]]);
  const dropped = rules.advanceRunner(two,"batter","dropped-third-strike");
  const cell = check(dropped,[k,zero]);
  cell.marks.push({kind:"score", text:"", area:"center"});
  assert.equal(rules.playerBattingTotals([cell],cell).runs,1);
  assert.equal(rules.playerBattingTotals([cell],cell.pinchHitFor).runs,0);
}
console.log("Mid-plate pinch hitter checks passed");

// One declaration seats two runners for every remaining half. TR cells are
// scorebook slots only. They carry running stats, never a pitch or an at-bat.
{
  const { startCorrection, mergeCorrection, restoreCorrectionTieBreak } = await importTypeScript("src/correction.ts");
  const { parseGameFile } = await importTypeScript("src/gameTransfer.ts");
  const strikeout = s => confirmLoggedPlate(applyPitches(s, ["swinging","looking","looking"]));
  const homer = s => confirmLoggedPlate(rules.applyHomeRun({...s, plate: rules.addDelivery(s)}, "8"));
  const ready = clone(data.initialState);
  assert.equal(rules.startTieBreak(ready), ready);
  Object.assign(ready.game, {gameStarted:true, inning:7, inningPlateIndex:0, ownBattingOrder:5, battingOrder:5,
    currentOpponentPitcherJerseyNumber:"71"});
  ready.opponentOrder[0].jerseyNumber = "71";
  ready.opponentOrder[1].jerseyNumber = "72";
  assert(rules.canStartTieBreak(ready));
  for (const [ownScore,opponentScore] of [[3,2],[2,3],[3,3]]) {
    const next = {...ready,game:{...ready.game,ownScore,opponentScore}};
    const tied = ownScore === opponentScore;
    assert.equal(rules.canStartTieBreak(next), tied);
    if (tied) assert.equal(rules.startTieBreak(next).game.tieBreakInning,7);
    else assert.equal(rules.startTieBreak(next),next);
  }
  for (const pitch of ["ball","looking","swinging","foul"]) {
    const recorded = rules.confirmPlateAppearance(rules.applyPitch(ready, pitch));
    assert(!rules.canStartTieBreak(recorded));
    assert.equal(rules.startTieBreak(recorded), recorded);
  }
  // Even without a pitch count, an existing record in this half blocks TR.
  const logged = strikeout(ready).scoreLog;
  assert(logged.length);
  assert(!rules.canStartTieBreak({...ready, scoreLog:logged}));
  assert(rules.canStartTieBreak({...ready, scoreLog:logged, game:{...ready.game,inning:8}}));
  assert(!rules.canStartTieBreak({...ready,plate:{...ready.plate,steps:[{pitch:0,between:true}]}}));
  assert(!rules.canStartTieBreak({...ready,game:{...ready.game,half:"裏"}}));
  assert(!rules.canStartTieBreak({...ready,game:{...ready.game,gameEnded:true}}));
  assert(!rules.canStartTieBreak(strikeout(ready)));
  for (let n = 1; n <= 9; n++) {
    const start = rules.startTieBreak({...ready,game:{...ready.game,ownBattingOrder:n,battingOrder:n}});
    assert.equal(rules.startTieBreak(start), start);
    assert.equal(start.game.battingOrder,n);
    assert.deepEqual(start.scoreLog.map(e => e.battingOrder),[(n+6)%9+1,(n+7)%9+1]);
    for (const [i,area] of ["second","first"].entries()) {
      const e = start.scoreLog[i];
      assert.deepEqual(e.marks,[{kind:"note",text:"TR",area}]);
      assert.equal(start.game.runners[area].scoreLogKey,rules.getScoreLogKey(e));
      assert.equal(e.jerseyNumber,ready.ownOrder[e.battingOrder-1].jerseyNumber);
      assert.match(rules.explainAtBat(e).play,/タイブレーク/);
    }
    assert.equal(rules.battingTotals(start.scoreLog).appearances,0);
    assert.equal(rules.pitchingTotals(start,"own").sum.total,0);
    const hit = homer(start);
    const bat = rules.battingTotals(hit.scoreLog), pit = rules.pitchingTotals(hit,"own").sum;
    assert.deepEqual([bat.appearances,bat.atBats,bat.hits,bat.runs,bat.rbi],[1,1,1,3,3]);
    assert.deepEqual([pit.total,pit.batters,pit.runs,pit.earned],[1,1,3,1]);
    assert.deepEqual(hit.scoreLog.map(e=>e.marks.find(m=>m.kind==="score").text),["","","E"]);
  }
  const start = rules.startTieBreak(ready);
  assert.equal(ready.scoreLog.length,0);
  const moved = rules.advanceRunner(start,"second","steal");
  assert.deepEqual(moved.game.runners.third.scoreAdvances.map(a=>a.destination),["third"]);
  const count = rules.battingTotals(rules.refreshScoreLogWithRunners(moved).scoreLog);
  assert.deepEqual([count.steals,count.appearances],[1,0]);
  const change = s => rules.updateLineup(s,"opponent",rules.changePitcher(s.opponentOrder,1));
  assert.equal(rules.pitchingTotals(homer(change(start)),"own").rows.get("72").runs,3);
  // A change made before declaring TR belongs to the first editable cell.
  const assigned = { ...ready, opponentOrder:rules.assignPosition(ready.opponentOrder,0,"1") };
  const tr = rules.startTieBreak(change(assigned));
  const trState = homer(tr);
  const withSwitch = { state:trState, preAtBatSnapshots:[tr,tr,tr].map(snapshotState),
    currentAtBatStartSnapshot:snapshotState(trState) };
  const [revision] = defenseRevisions(withSwitch,2);
  assert(revision.original.length);
  const noSwitch = reviseDefense(withSwitch,2,revision,revision.before).record;
  assert.deepEqual(noSwitch.state.scoreLog.slice(0,2).map(e=>e.tieBreakPitcher),["71","71"]);
  assert.deepEqual(noSwitch.state.scoreLog[2].pitchOwners,["71"]);
  for (const frame of noSwitch.preAtBatSnapshots) {
    assert.equal(frame.game.currentOpponentPitcherJerseyNumber,"71");
    assert.equal(frame.lineupChanges?.length ?? 0,0);
  }
  const firstPitch = rules.confirmPlateAppearance(rules.applyPitch(start,"ball"));
  const relief = rules.pitchingTotals(homer(change(firstPitch)),"own");
  assert.equal(relief.rows.get("71").runs,2);
  assert.equal(relief.rows.get("72").earned,1);
  const sub = rules.selectBenchRunner(start,"first",start.ownOrder[9].rowId);
  const scored = homer(sub);
  const pr = rules.playerBattingTotals(scored.scoreLog,scored.lineupChanges[0].after,scored.lineupChanges);
  assert.deepEqual([pr.appearances,pr.runs],[0,1]);

  let long = start;
  for (let j=0;j<10;j++) long = confirmLoggedPlate(applyPitches(long,Array(4).fill("ball")));
  assert.equal(new Set(long.scoreLog.map(rules.getScoreLogKey)).size,12);
  assert.equal(rules.battingTotals(long.scoreLog).appearances,10);
  assert.equal(rules.battingTrip(long.scoreLog[10],7),1);
  assert.equal(rules.battingTrip(long.scoreLog[11],7),2);
  assert.deepEqual(long.scoreLog.slice(0,2).map(e=>e.marks[0].text),["TR","TR"]);

  // Correct the last play before the declaration and the first real TB at-bat.
  const before = clone(ready);
  Object.assign(before.game,{inning:6,half:"裏",outs:2,battingOrder:1,opponentBattingOrder:1,inningPlateIndex:2});
  let s = rules.startTieBreak(strikeout(before));
  const starts = [snapshotState(before),snapshotState(s),snapshotState(s)];
  for (const play of [homer,strikeout,strikeout,strikeout,strikeout,strikeout,strikeout]) {
    starts.push(snapshotState(s));
    s = play(s);
    if (s.scoreLog.length > starts.length) starts.push(snapshotState(s),snapshotState(s));
  }
  assert.deepEqual(s.scoreLog.filter(e=>e.tieBreakBase).map(e=>[e.inning,e.teamKey,e.battingOrder]),
    [[7,"own",3],[7,"own",4],[7,"opponent",9],[7,"opponent",1],[8,"own",7],[8,"own",8]]);
  const end = rules.removeUnusedTieBreak(s);
  assert.equal(end.scoreLog.length,s.scoreLog.length-2);
  assert(!end.game.runnerFirst);
  end.game.gameEnded = true;
  const record = {state:end,preAtBatSnapshots:starts.slice(0,-2),currentAtBatStartSnapshot:snapshotState(end)};
  const saved = parseGameFile(JSON.stringify({format:"dream-score",version:1,record}));
  assert.equal(saved.state.game.tieBreakInning,7);
  // Replaying a declaration from a previously saved game does not recheck the score.
  const edited = strikeout(before);
  edited.game.ownScore = 1;
  assert(!rules.canStartTieBreak(edited));
  const restored = restoreCorrectionTieBreak(edited, saved.state, starts);
  assert.equal(restored.game.tieBreakInning,7);
  assert.equal(restored.game.ownScore,1);
  assert(!startCorrection(saved,1));
  for (const [i,play] of [[0,strikeout],[3,homer],[6,strikeout],[11,strikeout]]) {
    const edit = startCorrection(saved,i);
    const result = mergeCorrection(saved,play(edit.state),[...edit.starts,snapshotState(edit.state)],undefined,i);
    assert(!result.conflict,result.conflict);
    const out = result.record;
    assert.equal(out.state.scoreLog.length,out.preAtBatSnapshots.length);
    assert.deepEqual(out.state.scoreLog.map(rules.getScoreLogKey),end.scoreLog.map(rules.getScoreLogKey));
    assert.equal(out.state.game.ownScore,3);
    assert.equal(rules.pitchingTotals(out.state,"own").sum.earned,1);
  }
}
console.log("Tie-break placement, scoring, replay and game transfer checks passed");

// An uncaught third strike creates the same forces as a ground ball, even
// after the field preview has already moved all three runners.
{
  const start = makeWalkGame(3).state;
  start.game.outs = 2;
  const miss = applyPitches(start, ["looking", "looking", "swinging"]);
  const dropped = rules.moveRunnerToDestination(miss, "batter", "first", "dropped-third-strike");
  assert.equal(dropped.game.outs, 2);
  assert.equal(dropped.game.ownScore, 1);
  for (const [from, to, receiver, code] of [["first","second","4","2-4"],["second","third","5","2-5"],["third","home","2","2H"]]) {
    const runner = start.game.runners[from];
    assert.equal(rules.getForcedRunnerBase(start.game.runners, to, runner.id), from);
    const label = rules.formatBasePlay(rules.coverSequence([], receiver, "2"), to, "force");
    assert.equal(label, code);
    const out = to === "home"
      ? rules.applyHomeRunnerOut(dropped, from, label, runner.id)
      : rules.applyFieldOut(dropped, to, label, to);
    assert.equal(out.game.outs, 3);
    assert.equal(out.game.ownScore, 0);
    assert.ok(!out.scoreLog.some(r => r.marks.some(m => m.kind === "score")));
    assert.ok(out.scoreLog[runner.battingOrder - 1].marks.some(m => m.text === code && m.area === to));
  }
}

// An extra base on a loose fourth ball is separate from the forced walk.
{
  const walk = s => applyPitches(s, ["ball","ball","ball","ball"]);
  const onThird = walk(makeWalkGame(2).state);
  for (const [cause, note, earned] of [["passed-ball","P",""], ["wild-pitch","WP","E"]]) {
    const scored = confirmLoggedPlate(rules.moveRunnerToDestination(onThird, "third", "home", cause));
    assert.equal(scored.game.ownScore, 1);
    const marks = scored.scoreLog[0].marks;
    assert.equal(marks.find(m => m.kind === "score")?.text, earned);
    assert.ok(marks.some(m => m.area === "third" && m.text === "B"));
    assert.ok(marks.some(m => m.area === "home" && m.text === note));
  }
  const toSecond = rules.moveRunnerToDestination(walk(clone(data.initialState)), "batter", "second", "wild-pitch");
  const safe = rules.buildCurrentScoreCellMarks(toSecond);
  assert.ok(safe.some(m => m.text === "B" && m.area === "first"));
  assert.ok(safe.some(m => m.text === "WP" && m.area === "second"));
  const out = confirmLoggedPlate(rules.applyFieldOut(toSecond, "batter", "2-6 T.O", "second"));
  assert.ok(out.scoreLog[0].marks.some(m => m.text === "B" && m.area === "first"));
  assert.ok(out.scoreLog[0].marks.some(m => m.text === "2-6 T.O" && m.area === "second"));
}

// A pending force or tag vacates the base for another runner. Preserve
// the retired player's cell and never charge the replacement with the out.
{
  const { parseGameFile } = await importTypeScript("src/gameTransfer.ts");
  const { startCorrection, mergeCorrection } = await importTypeScript("src/correction.ts");
  function finish(play, calls) {
    const entry = rules.buildScoreLogEntry(play, calls);
    const settled = calls.reduce((s, call) => rules.applyFieldOut(
      s, call.source, call.resultLabel, call.destination, false, false, call.runnerId
    ), rules.classifyCurrentPlay(play, calls));
    const refreshed = rules.refreshScoreLogWithRunners(settled);
    return rules.confirmPlateAppearance({ ...refreshed, scoreLog: [...refreshed.scoreLog, entry] });
  }
  const batter = (s, loc) => rules.advanceRunner({ ...s, plate: rules.addDelivery(s) }, "batter", "hit", loc);
  const move = (s, source, to, calls = []) =>
    rules.moveRunnerToDestination(rules.releaseRetiredBase(s, to, calls), source, to, "hit");
  const bases = s => ["first", "second", "third"].map(b => s.game.runners[b]?.battingOrder ?? null);
  const outAt = (s, base, resultLabel) => ({
    source: base, destination: base, resultLabel, runnerId: s.game.runners[base].id
  });
  const has = (entry, kind, text, area) => entry.marks.some(m =>
    m.kind === kind && m.text === text && (!area || m.area === area));
  for (const [loaded, bag, from, to, expected] of [
    [2, "third", "second", "third", [3, null, 2]],
    [2, "second", "batter", "second", [null, 3, 1]],
    [1, "second", "batter", "third", [null, null, 2]],
    [3, "third", "second", "third", [4, null, 3]],
    [2, "third", "batter", "second", [null, 3, 2]]
  ]) {
    const original = batter(makeWalkGame(loaded).state, "6");
    const call = outAt(original, bag, bag === "third" ? "6-5" : "6-4");
    const retired = original.game.runners[bag];
    const pending = move(original, from, to, [call]);
    assert.equal(original.game.runners[bag].id, retired.id);
    const saved = finish(pending, [call]);
    assert.deepEqual(bases(saved), expected);
    assert.equal(saved.game.ownScore, loaded === 3 ? 1 : 0);
    assert.equal(saved.game.outs, 1);
    assert.equal(saved.game.battingOrder, loaded + 2);
    assert.equal(saved.plate.displacedRunners, undefined);
    const out = saved.scoreLog[retired.battingOrder - 1];
    assert.equal(out.runnerId, call.runnerId);
    assert(has(out, "out", "I", "center"));
    assert(has(out, "fielderOut", call.resultLabel, bag));
    assert(!out.marks.some(m => m.kind === "score"));
    assert(has(saved.scoreLog[loaded], "result", "6-", "first"));
    assert.equal(saved.scoreLog[loaded].hitType, "");
    assert.equal(saved.scoreLog.flatMap(e => e.marks).filter(m => m.kind === "out").length, 1);
    if (from === "batter") {
      const marks = saved.scoreLog[loaded].marks;
      assert(marks.some(m => m.kind === "advance" && m.area === to && m.nonHit));
      assert(geometry.buildBatterAdvancePathD(marks));
      assert.deepEqual(rules.buildRunnerScoreCellMarks(saved.game.runners[to], null, to)
        .filter(m => m.kind === "advance").map(m => m.nonHit), to === "third" ? [true, true, true] : [true, true]);
    }
  }
  // Three runners can occupy the same bag in succession. Keep both outs.
  {
    const original = batter(makeWalkGame(2).state, "6");
    const force = outAt(original, "third", "6-5");
    const next = move(original, "second", "third", [force]);
    const tag = outAt(next, "third", "5 T.O");
    const saved = finish(move(next, "batter", "third", [force, tag]), [force, tag]);
    assert.equal(saved.game.ownScore, 0);
    assert.equal(saved.game.outs, 2);
    assert.deepEqual(bases(saved), [null, null, 3]);
    assert(has(saved.scoreLog[0], "out", "I"));
    assert(has(saved.scoreLog[1], "out", "II"));
    assert(has(saved.scoreLog[1], "fielderOut", tag.resultLabel, "third"));
    assert.equal(saved.game.battingOrder, 4);
  }
  // Left-field hit, run scores, another runner tagged at third, batter
  // reaches third. Confirm, transfer, replay and edit the same plate.
  for (const bySteps of [false, true]) {
    const start = clone(data.initialState);
    const first = confirmLoggedPlate(move(batter(start, "8"), "batter", "third"));
    const second = confirmLoggedPlate(move(batter(first, "8"), "batter", "second"));
    function replay(base) {
      const atThird = move(move(batter(base, "7"), "third", "home"), "second", "third");
      const call = outAt(atThird, "third", "7-5 T.O");
      const running = bySteps ? move(atThird, "batter", "second", [call]) : atThird;
      return finish(move(running, "batter", "third", [call]), [call]);
    }
    const state = replay(second);
    assert.equal(state.game.ownScore, 1);
    assert.equal(state.game.outs, 1);
    assert.equal(state.game.battingOrder, 4);
    assert.deepEqual(bases(state), [null, null, 3]);
    assert.equal(state.scoreLog.length, 3);
    assert(state.scoreLog[0].marks.some(m => m.kind === "score"));
    assert(has(state.scoreLog[1], "fielderOut", "7-5 T.O", "third"));
    assert(has(state.scoreLog[1], "out", "I"));
    assert(has(state.scoreLog[2], "hitLocation", "7"));
    assert.equal(state.scoreLog[2].hitType, "three-base");
    const record = {state, preAtBatSnapshots: [start, first, second].map(snapshotState),
      currentAtBatStartSnapshot: snapshotState(state)};
    const saved = parseGameFile(JSON.stringify({ format: "dream-score", version: 1, record }));
    const edit = startCorrection(saved, 2);
    const result = mergeCorrection(saved, replay(edit.state), [...edit.starts, snapshotState(edit.state)], undefined, 2);
    assert(!result.conflict, result.conflict);
    assert.deepEqual(bases(result.record.state), [null, null, 3]);
    assert.deepEqual(result.record.state.scoreLog.map(rules.getScoreLogKey), state.scoreLog.map(rules.getScoreLogKey));
  }
}

// v202: one batted play may include several errors and several runners.
{
  const hit = (s = clone(data.initialState), loc = "5・6") => rules.advanceRunner(s, "batter", "hit", loc);
  const drag = (s, from, to) => rules.moveRunnerToDestination(s, from, to, "hit");
  const errors = e => e.marks.filter(m => rules.isErrorResult(m.text)).map(m => m.text);
  for (const firstError of ["7E-4", "7-4E"]) {
    const second = rules.applyThrowError(drag(hit(), "first", "second"), firstError, "second");
    const third = drag(second, "second", "third");
    const another = rules.applyThrowError(third, "7-4E-5", "third");
    for (const [s, expected] of [[third, [firstError]], [another, [firstError, "7-4E-5"]]]) {
      const home = drag(s, "third", "home");
      const entry = confirmLoggedPlate(home).scoreLog[0];
      assert.equal(entry.hitType, "single");
      assert.deepEqual(errors(entry), expected);
      assert.deepEqual(entry.marks.filter(m => m.kind === "advance" && !m.nonHit).map(m => m.area), ["first"]);
      assert.match(geometry.buildBatterAdvancePathD(entry.marks), /V 596/);
      assert.equal(rules.battingTotals([entry]).rbi, 0);
    }
  }
  const first = rules.applyThrowError(hit(undefined, "6"), "6E-3", "first");
  const twice = rules.applyThrowError(drag(first, "first", "second"), "6-3-4E", "second");
  assert.deepEqual(errors(rules.buildScoreLogEntry(twice)), ["6E-3", "6-3-4E"]);
  assert.equal(rules.buildScoreLogEntry(twice).hitType, "");
  const lead = hit(makeWalkGame(1).state);
  const id = lead.game.runners.second.id;
  const missed = rules.applyThrowError(lead, "7-4E", "second", id);
  // The two calls can be toggled off in either order, without rewinding another runner.
  const both = rules.applyThrowError(missed, "7-4E-3", "first");
  const onlyFirst = rules.undoThrowError(both, lead, "second", id);
  assert.deepEqual(onlyFirst, rules.applyThrowError(lead, "7-4E-3", "first"));
  assert.deepEqual(rules.undoThrowError(onlyFirst, missed, "first"), lead);
  assert.deepEqual(rules.undoThrowError(both, missed, "first"), missed);
  const laterAdvance = drag(onlyFirst, "second", "third");
  const restored = rules.undoThrowError(laterAdvance, lead, "first", undefined, true);
  assert.equal(restored.game.runners.third.id, id);
  assert.equal(restored.game.runners.second, null);
  assert.deepEqual(restored.game.runners.first, lead.game.runners.first);
  assert.deepEqual(restored.scoreLog, drag(lead, "second", "third").scoreLog);
  const homeAfterError = drag(onlyFirst, "second", "home");
  const homeAfterUndo = rules.undoThrowError(homeAfterError, lead, "first", undefined, true);
  assert.equal(homeAfterUndo.game.ownScore, 1);
  assert.deepEqual(confirmLoggedPlate(homeAfterUndo).scoreLog, confirmLoggedPlate(drag(lead, "second", "home")).scoreLog);
  const crossed = drag(missed, "second", "home");
  const saved = confirmLoggedPlate(rules.classifyCurrentPlay(crossed, [], [{}]));
  assert.equal(saved.game.ownScore, 1);
  assert.equal(rules.battingTotals(saved.scoreLog).rbi, 0);
  assert.deepEqual(errors(saved.scoreLog[0]), ["7-4E"]);
  const trailing = drag(crossed, "first", "second");
  assert.equal(rules.buildScoreLogEntry(trailing).hitType, "single");
  const next = drag(hit(saved), "first", "second");
  assert.equal(rules.buildScoreLogEntry(next).hitType, "two-base");
  const field = rules.applyInitialFieldError(hit(undefined, "4"), "4");
  const out = {source:"batter", destination:"first", resultLabel:"4-9-3", flyOut:false};
  const retired = rules.buildScoreLogEntry(field, [out], true);
  assert.deepEqual(errors(retired), []);
  assert.ok(retired.marks.some(m => m.kind === "fielderOut" && m.text === "4-9-3" && m.recoveredAfterError));
  assert.match(rules.explainAtBat(retired).play, /セカンドが後逸.*ライトがファースト.*一塁でアウト/);
}

// A missed grounder followed by a throwing/catching error differs from a relay.
{
  const hit = rules.advanceRunner(clone(data.initialState), "batter", "hit", "4");
  for (const [label, why] of [["4-9-3E", /ライトが送球し、ファーストの捕球エラー/], ["4-9E-3", /ライトからファーストへの悪送球/]]) {
    const field = rules.applyInitialFieldError(hit, "4");
    const reached = rules.applyThrowError(field, label, "first");
    const saved = confirmLoggedPlate(reached);
    const later = rules.moveRunnerToDestination(saved, "first", "second", "steal");
    for (const e of [rules.buildScoreLogEntry(reached), saved.scoreLog[0], later.scoreLog[0]]) {
      assert.ok(e.marks.some(m => m.kind === "result" && m.text === label && m.recoveredAfterError));
      assert.match(rules.explainAtBat(e).play, /セカンドが後逸し、打球を拾った/);
      assert.match(rules.explainAtBat(e).play, why);
    }
    const relay = rules.buildScoreLogEntry(rules.applyThrowError(hit, label, "first"));
    assert.doesNotMatch(rules.explainAtBat(relay).play, /後逸/);
    assert.match(rules.explainAtBat(relay).play, /セカンドの送球を中継した/);
  }
}
console.log("Compound play scoring, reversals and runner identity checks passed");

// Starter corrections replay actual changes, even when opponents were identified
// after a swap and a second pitcher came in during the same at-bat.
{
  const { getStarters, correctStarters, registerOpponentPlayer } = await importTypeScript("src/starterCorrection.ts");
  const start = clone(data.initialState);
  start.game.gameStarted = true;
  const openingOrders = { ownOrder:start.ownOrder, opponentOrder:start.opponentOrder };
  const strike = s => rules.confirmPlateAppearance(rules.applyPitch(s,"looking"));
  const one = strike(start);
  const swap = fieldEditor.previewDefense(one,[{position:"1",swap:"5"}]).next;
  const live = { state:strike(swap), openingOrders, preAtBatSnapshots:[], currentAtBatStartSnapshot:snapshotState(start) };
  const first = registerOpponentPlayer(live,"opponent-1","41","5",[one,swap]);
  const second = registerOpponentPlayer(first.record,"opponent-5","51","1",first.history);
  assert.deepEqual(second.record.state.plate.pitchOwners,["41","51"]);
  const sub = fieldEditor.previewDefense(second.record.state,[{position:"1",rowId:"opponent-10",jerseyNumber:"90"}]).next;
  const final = confirmLoggedPlate(rules.applyPitch(sub,"looking"));
  final.game.gameEnded = true;
  const game = { ...second.record, state:final, preAtBatSnapshots:[second.record.currentAtBatStartSnapshot],
    currentAtBatStartSnapshot:snapshotState(final) };
  const rows = getStarters(game,"opponent");
  assert.deepEqual([rows[0].positionNumber,rows[4].positionNumber],["1","5"]);
  rows[2] = { ...rows[2], positionNumber:"6", jerseyNumber:"31" };
  const revised = correctStarters(game,"opponent",rules.exchangePlayers(rows,0,2),second.history);
  assert.equal(revised.conflict,undefined);
  assert.deepEqual(game.state.scoreLog[0].pitchOwners,["41","51","90"]);
  assert.deepEqual(revised.record.state.scoreLog[0].pitchOwners,["31","51","90"]);
  assert.deepEqual(revised.history.map(s=>s.game.currentOpponentPitcherJerseyNumber),["31","51"]);
  assert.deepEqual(revised.record.state.lineupChanges.map(c=>[c.defense.pitch,c.before.jerseyNumber,c.after.jerseyNumber]),
    [[1,"51","51"],[1,"41","41"],[2,"51","90"]]);
  assert.deepEqual(revised.record.state.lineupChanges.map(c=>[c.before.positionNumber,c.after.positionNumber]),
    [["5","1"],["6","5"],["1","1"]]);
  assert.equal(revised.record.preAtBatSnapshots[0].game.currentOpponentPitcherJerseyNumber,"31");
  assert.equal(revised.record.state.game.currentOpponentPitcherJerseyNumber,"90");
  assert.ok(revised.record.state.game.gameEnded);

  // A swap back to the original position is an explicit assignment. A pinch
  // hitter, by contrast, inherits the position attached to the corrected slot.
  const defense = clone(start);
  defense.ownTeam.battingSide = "bottom";
  const back = rules.updateLineup(defense,"own",rules.exchangePlayers(defense.ownOrder,4,5));
  const returned = rules.updateLineup(back,"own",rules.exchangePlayers(back.ownOrder,4,5));
  const record = state => ({ state, openingOrders, preAtBatSnapshots:[], currentAtBatStartSnapshot:snapshotState(state) });
  const restored = correctStarters(record(returned),"own",rules.exchangePlayers(start.ownOrder,4,6));
  assert.deepEqual(restored.record.state.ownOrder.slice(4,7).map(p=>p.positionNumber),["5","4","7"]);
  const pinch = rules.selectBenchBatter(start,start.ownOrder[9].rowId);
  const corrected = correctStarters(record(pinch),"own",rules.exchangePlayers(start.ownOrder,0,2));
  assert.equal(corrected.record.state.ownOrder[0].positionNumber,"1");
  assert.equal(corrected.record.state.plate.pinchHit.original.positionNumber,"1");
}

// Blank bench rows that already played must not become new anonymous
// players when another PH/PR or defensive substitute is selected.
{
  const start=clone(data.initialState);
  start.ownTeam.battingSide="bottom";
  start.game.gameStarted=true;
  const choose=s=>fieldEditor.availableBench(s,"opponent").find(p=>!p.jerseyNumber&&!p.name).rowId;
  const ph=choose(start);
  const substituted=rules.selectBenchBatter(start,ph);
  const walked=confirmLoggedPlate(applyPitches(substituted,["ball","ball","ball","ball"]));
  assert.equal(walked.scoreLog[0].playerRowId,ph);
  const first=choose(walked);
  const pr1=rules.selectBenchRunner(walked,"first",first);
  assert.equal(pr1.opponentOrder[0].rowId,first);
  assert.ok(!fieldEditor.availableBench(pr1,"opponent").some(p=>p.rowId===ph));
  const second=choose(pr1);
  const pr2=rules.selectBenchRunner(pr1,"first",second);
  assert.equal(pr2.opponentOrder[0].rowId,second);
  assert.equal(new Set([ph,first,second]).size,3);
  assert.deepEqual(pr2.lineupChanges.filter(c=>c.pinchRun).map(c=>[c.before.playerRowId,c.after.playerRowId]),
    [[ph,first],[first,second]]);
  assert.ok(!fieldEditor.availableBench(pr2,"opponent").some(p=>[ph,first].includes(p.rowId)));
  let next=pr2;
  for(let i=0;i<3;i++)next=confirmLoggedPlate(applyPitches(next,["looking","looking","looking"]));
  assert.equal(rules.getBattingTeamKey(next),"own");
  assert.ok(!fieldEditor.previewDefense(next,[]).reserves.some(p=>[ph,first].includes(p.rowId)));
}
console.log("Sequential anonymous substitution identities passed");

// A recorded re-entry keeps the original roster identity and the substitute's credit.
{
  const { parseGameFile } = await importTypeScript("src/gameTransfer.ts");
  let state = clone(data.initialState);
  state.game.gameStarted = true;
  const [starter,,pitcher] = state.ownOrder;
  const [runner,reliever] = state.ownOrder.slice(9);
  const openingOrders = { ownOrder:state.ownOrder, opponentOrder:state.opponentOrder };
  const preAtBatSnapshots = [];
  let currentAtBatStartSnapshot = snapshotState(state);
  const save = play => {
    preAtBatSnapshots.push(currentAtBatStartSnapshot);
    state = confirmLoggedPlate(play(state));
    currentAtBatStartSnapshot = snapshotState(state);
  };
  const resume = () => {
    const record = { state, openingOrders, preAtBatSnapshots, currentAtBatStartSnapshot };
    state = parseGameFile(JSON.stringify({format:"dream-score",version:1,record})).state;
  };
  const strikeout = s => applyPitches(s,["looking","looking","looking"]);
  const homer = s => rules.applyHomeRun({...s,plate:rules.addDelivery(s)}, "8");
  const substitute = (player, position=player.positionNumber) => {
    const preview = fieldEditor.previewDefense(state,[{ position, rowId:player.rowId }]);
    assert.equal(preview.error,"");
    state = preview.next;
    if (!state.plate.pitches.length) currentAtBatStartSnapshot = snapshotState(state);
    assert.equal(fieldEditor.currentDefense(state,"own").fielders[position].rowId,player.rowId);
    assert.ok(!fieldEditor.availableBench(state,"own").some(p=>p.rowId===player.rowId));
  };

  save(s => rules.advanceRunner({...s,plate:rules.addDelivery(s)},"batter","hit","8"));
  state = rules.selectBenchRunner(state,"first",runner.rowId);
  currentAtBatStartSnapshot = snapshotState(state);
  assert.ok(fieldEditor.availableBench(state,"own").some(p=>p.rowId===starter.rowId));
  for (let i=0;i<5;i++) save(homer);
  for (let i=0;i<3;i++) save(strikeout);
  resume();
  substitute(starter);
  assert.deepEqual(state.lineupChanges.map(c=>[c.before.playerRowId,c.after.playerRowId]),
    [[starter.rowId,runner.rowId],[runner.rowId,starter.rowId]]);
  assert.ok(fieldEditor.availableBench(state,"own").some(p=>p.rowId===runner.rowId));

  // Return the pitcher in the same at-bat without losing the reliever's pitch.
  state = rules.confirmPlateAppearance(rules.applyPitch(state,"looking"));
  substitute(reliever,"1");
  state = rules.confirmPlateAppearance(rules.applyPitch(state,"looking"));
  resume();
  substitute(pitcher);
  save(s => rules.applyPitch(s,"looking"));
  const cell = state.scoreLog.at(-1);
  assert.deepEqual(cell.pitchOwners,[pitcher.jerseyNumber,reliever.jerseyNumber,pitcher.jerseyNumber]);
  assert.deepEqual(rules.getPitcherChanges(state,"opponent").get(rules.getScoreLogKey(cell)),
    [{afterPitch:1,label:reliever.name},{afterPitch:2,label:pitcher.name}]);
  const pitching = rules.pitchingTotals(state,"opponent");
  assert.deepEqual([pitching.rows.get(pitcher.jerseyNumber).total,pitching.rows.get(reliever.jerseyNumber).total],[2,1]);
  save(strikeout);
  save(strikeout);
  save(homer);
  resume();
  const log = state.scoreLog.filter(e=>e.teamKey==="own");
  const history = rules.getBatterHistory(state.scoreLog,"own",1,state.lineupChanges,state);
  assert.deepEqual(history.players.map(p=>p.playerRowId),[starter.rowId,runner.rowId]);
  assert.ok(history.changes.has(rules.getScoreLogKey(log.at(-1))));
  const [first,second] = history.players.map(p=>rules.playerBattingTotals(log,p,state.lineupChanges));
  assert.deepEqual([first.appearances,first.hits,first.runs,second.appearances,second.runs],[2,2,1,0,1]);
}
console.log("Re-entry after a pinch runner and mid-plate pitching changes passed");

// Identifying a starter after Play Ball is registration, even if the player
// is still listed on the bench and already reached base as an unknown batter.
{
  const { newGameWithStarters, prepareForPlay } = await importTypeScript("src/startingOrder.ts");
  const { canRegisterStarter, starterBench, registerStarterFromBench, registerOpponentPlayer,
    opponentRegistration, getStarters } = await importTypeScript("src/starterCorrection.ts");
  for (const team of ["own", "opponent"]) {
    const key = team + "Order";
    const start = newGameWithStarters();
    start.game.gameStarted = true;
    start.ownTeam.battingSide = team === "own" ? "top" : "bottom";
    start[key] = prepareForPlay(start.ownOrder, team);
    const [slot, next, third, fourth] = start[key];
    const arm = start[key][11], relief = start[key][12];
    const record = (state, ...starts) => ({
      state, openingOrders: { ownOrder: start.ownOrder, opponentOrder: start.opponentOrder },
      preAtBatSnapshots: starts.map(snapshotState), currentAtBatStartSnapshot: snapshotState(state)
    });
    const hit = confirmLoggedPlate(rules.advanceRunner({ ...start, plate:rules.addDelivery(start) }, "batter", "hit", "8"));
    const added = registerStarterFromBench(record(hit, start), team, slot.rowId, arm.rowId, "1", [start, hit]);
    assert.equal(added.conflict, undefined);
    assert.equal(added.record.state.scoreLog[0].playerRowId, arm.rowId);
    assert.equal(added.record.state.scoreLog[0].unregisteredId, undefined);
    assert.equal(added.record.state.scoreLog[0].pinchHitFor, undefined);
    assert.equal(added.history[1].game.runners.first.name, arm.name);
    assert.equal(getStarters(added.record, team)[0].rowId, arm.rowId);
    assert.ok(!added.record.state.lineupChanges?.length);
    assert.equal(hit.game.runners.first.name, "");
    assert.equal(new Set(added.record.state[key].map(p => p.rowId)).size, start[key].length);
    const typed = registerOpponentPlayer(added.record, next.rowId, relief.jerseyNumber, "3", [], team);
    assert.equal(typed.record.state[key][1].rowId, relief.rowId);
    assert.equal(registerOpponentPlayer(typed.record, third.rowId, relief.jerseyNumber, "", [], team).record, typed.record);
    const unknown = start[key].slice(9).find(p => !data.hasPlayerInfo(p));
    const ph = rules.selectBenchBatter(start, unknown.rowId);
    const pr = rules.selectBenchRunner(hit, "first", unknown.rowId);
    for (const s of [ph,pr]) {
      assert.ok(!canRegisterStarter(s,team,unknown.rowId));
      assert.ok(registerStarterFromBench(record(s), team, unknown.rowId, arm.rowId, "1").conflict);
    }
    const full = clone(start);
    full[key].slice(9).forEach((p,i) => { if (!data.hasPlayerInfo(p)) p.jerseyNumber = String(50+i); });
    assert.ok(opponentRegistration(full, slot, "98", "", team).warning);
    assert.ok(!opponentRegistration(full, slot, arm.jerseyNumber, "", team).warning);

    // The first pitcher's number alone doesn't establish a batting slot.
    // Both a swap and a substitution can happen before the slot is learned.
    const fielding = clone(start);
    fielding.ownTeam.battingSide = team === "own" ? "bottom" : "top";
    const strike = s => rules.confirmPlateAppearance(rules.applyPitch(s,"looking"));
    const firstPitch = strike(fieldEditor.observeUnlinkedPitcher(fielding, team, arm.jerseyNumber));
    const observed = registerStarterFromBench(record(firstPitch), team, third.rowId, arm.rowId, "");
    assert.equal(observed.record.state[key][2].positionNumber, "1");
    assert.equal(observed.record.state[key][0].jerseyNumber, "");
    assert.ok(!observed.record.state.lineupChanges?.length);
    const moved = fieldEditor.previewDefense(firstPitch, [{ position:"1", swap:"5" }]).next;
    const known = registerStarterFromBench(record(strike(moved)), team, third.rowId, arm.rowId, "5");
    const both = registerStarterFromBench(known.record, team, fourth.rowId, relief.rowId, "1");
    assert.equal(getStarters(both.record, team)[2].positionNumber, "1");
    assert.equal(both.record.state[key][2].positionNumber, "5");
    assert.deepEqual(both.record.state.plate.pitchOwners, [arm.jerseyNumber, relief.jerseyNumber]);
    // Learning who left the mound must not give the starter any of an
    // unidentified pitcher's deliveries in later plate appearances.
    const firstOut = confirmLoggedPlate(rules.applyPitch(strike(moved), "looking"));
    const secondOut = confirmLoggedPlate(rules.applyPitch(strike(strike(firstOut)), "looking"));
    const late = registerStarterFromBench(record(secondOut, fielding, firstOut), team, third.rowId, arm.rowId, "5");
    assert.deepEqual(late.record.state.scoreLog.map(e => e.pitchOwners), [[arm.jerseyNumber, "", ""], ["", "", ""]]);
    const named = registerStarterFromBench(late.record, team, fourth.rowId, relief.rowId, "1");
    assert.deepEqual(named.record.state.scoreLog[1].pitchOwners, Array(3).fill(relief.jerseyNumber));
    // A third baseman moves to the mound, is identified there, and is
    // relieved before the original third baseman's batting slot is known.
    const observedSecond = fieldEditor.observeUnlinkedPitcher(moved, team, relief.jerseyNumber);
    const closer = start[key][13];
    const replaced = fieldEditor.observeUnlinkedPitcher(strike(observedSecond), team, closer.jerseyNumber);
    const chain = registerOpponentPlayer(record(replaced), fourth.rowId, closer.jerseyNumber, "1", [], team);
    assert.equal(getStarters(chain.record, team)[3].rowId, relief.rowId);
    assert.equal(getStarters(chain.record, team)[3].positionNumber, "5");
    assert.equal(chain.record.state[key][3].rowId, closer.rowId);
    const changed = fieldEditor.observeUnlinkedPitcher(firstPitch, team, relief.jerseyNumber);
    assert.ok(!starterBench(changed, team).some(p => p.rowId === arm.rowId || p.rowId === relief.rowId));
    const linked = registerOpponentPlayer(record(strike(changed)), third.rowId, relief.jerseyNumber, "1", [], team);
    assert.equal(getStarters(linked.record, team)[2].rowId, arm.rowId);
    assert.equal(linked.record.state[key][2].rowId, relief.rowId);
    assert.deepEqual(linked.record.state.plate.pitchOwners, [arm.jerseyNumber, relief.jerseyNumber]);
    assert.deepEqual(linked.record.state.lineupChanges.map(c => [c.slot,c.before.playerRowId,c.after.playerRowId]),
      [[3,arm.rowId,relief.rowId]]);
  }
}
console.log("Late registration of rostered starters passed");

// Correct the sheet after the game, including the identity of a future pinch hitter.
{
  const start = clone(data.initialState);
  start.game.gameStarted = true;
  const strikeout = s => confirmLoggedPlate(applyPitches(s, ["looking", "looking", "looking"]));
  const ball = s => rules.confirmPlateAppearance(rules.applyPitch(s, "ball"));
  const game = (state, ...starts) => ({
    state, preAtBatSnapshots: starts.map(snapshotState), currentAtBatStartSnapshot: snapshotState(state),
    openingOrders: {ownOrder:start.ownOrder, opponentOrder:start.opponentOrder}
  });
  const firstPH = rules.selectBenchBatter(start, start.ownOrder[9].rowId);
  const known = firstPH.opponentOrder.map((p,i) => !i ? {...p, name:"先発", jerseyNumber:"36", positionNumber:"1"} : p);
  const corrected = correctOrderAt(game(strikeout(firstPH), firstPH), "opponent", known, 0).record;
  assert.equal(corrected.openingOrders.opponentOrder[0].jerseyNumber, "36");
  assert.deepEqual(corrected.openingOrders.ownOrder, start.ownOrder);
  assert.deepEqual(corrected.state.scoreLog[0].pitchOwners, ["36","36","36"]);
  assert.equal(corrected.state.scoreLog[0].pinchHitFor.playerRowId, start.ownOrder[0].rowId);

  const second = strikeout(start);
  const bench = start.ownOrder[9];
  for (const mid of [false,true]) {
    const ph = rules.selectBenchBatter(mid ? ball(second) : second, bench.rowId);
    const original = game(strikeout(ph), start, mid ? second : ph);
    const untouched = clone(original);
    const draft = start.ownOrder.map(p => p.rowId === bench.rowId ?
      {...p, name:"代打", jerseyNumber:"39", batterBox:"right"} : p);
    const updated = correctOrderAt(original, "own", draft, 0).record;
    const entry = updated.state.scoreLog[1];
    assert.deepEqual([entry.playerRowId,entry.playerName,entry.jerseyNumber,entry.batterBox,entry.positionNumber],
      [bench.rowId,"代打","39","right",""]);
    assert.equal(entry.pinchHitFor.playerRowId, start.ownOrder[1].rowId);
    assert.equal(entry.pinchHitAfterPitch, mid ? 1 : 0);
    assert.deepEqual(updated.state.lineupChanges, original.state.lineupChanges);
    assert.equal(updated.state.ownOrder[1].jerseyNumber,"39");
    const impossible = rules.exchangePlayers(start.ownOrder,1,9);
    assert.ok(correctOrderAt(original,"own",impossible,0).conflict);
    assert.deepEqual(original,untouched);
  }
}
console.log("Historical order corrections with pinch hitters passed");

// A late starting sheet links an unidentified pitcher to the correct slot even
// after two relief changes. Neither the count nor the delivery boundaries move.
{
  const { isGameRecord } = await importTypeScript("src/validateGameRecord.ts");
  const start = clone(data.initialState);
  start.game.gameStarted = true;
  const strike = s => rules.confirmPlateAppearance(rules.applyPitch(s,"looking"));
  const sub = (s,rowId) => fieldEditor.previewDefense(s,[{position:"1",rowId}]).next;
  const mid = sub(strike(start),"opponent-10");
  const next = sub(strike(mid),"opponent-11");
  const end = confirmLoggedPlate(rules.applyPitch(next,"looking"));
  const game = {state:end,preAtBatSnapshots:[snapshotState(start)],currentAtBatStartSnapshot:snapshotState(end),
    openingOrders: {ownOrder:start.ownOrder,opponentOrder:start.opponentOrder}};
  const rows = start.opponentOrder.map((p,i) => i === 3 ? {...p,jerseyNumber:"45",positionNumber:"1",name:"先発"} :
    i === 9 || i === 10 ? {...p,jerseyNumber:String(40+i),name:"救援"+i} : p);
  const result = correctOrderAt(game,"opponent",rows,0);
  assert.equal(result.conflict,undefined);
  const revised = result.record;
  assert.deepEqual(revised.state.scoreLog[0].pitchOwners,["45","49","50"]);
  assert.deepEqual(revised.state.lineupChanges.map(c => [c.slot,c.before.jerseyNumber,c.after.jerseyNumber,c.defense.pitch]),
    [[4,"45","49",1],[4,"49","50",2]]);
  assert.equal(revised.state.opponentOrder[3].rowId,"opponent-11");
  assert.equal(revised.state.game.currentOpponentPitcherJerseyNumber,"50");
  assert.equal(revised.openingOrders.opponentOrder[3].jerseyNumber,"45");
  assert.equal(fieldEditor.pendingFielders(revised.state,"opponent").size,0);
  assert.ok(isGameRecord(JSON.parse(JSON.stringify(revised))));
}
console.log("Late historical order correction with anonymous pitchers passed");
