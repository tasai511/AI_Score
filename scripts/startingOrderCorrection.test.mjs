// Run with node scripts/startingOrderCorrection.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Load the real rules, using the same dependency order as the game audits.
const modules = new Map();
async function load(name) {
  const path = new URL("../src/" + name + ".ts", import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2020 }
  });
  const linked = outputText.replace(/from "(\.\/\w+)"/g, (_, dep) => 'from "' + modules.get(dep) + '"');
  const url = "data:text/javascript;base64," + Buffer.from(linked + "\n//# sourceURL=" + path.pathname).toString("base64");
  modules.set("./" + name, url);
  return import(url);
}

const { initialState, maxLineupRows } = await load("data");
const rules = await load("scoreRules");
const { pendingFielders, previewDefense, swapPendingPitcher } = await load("defense");
await load("orderCorrection");
const { protectedSubstitutes, getStarters, getOpeningOrders, correctStarters } = await load("starterCorrection");
const { isGameRecord } = await load("validateGameRecord");
const { ensureVacantReserve, prepareForPlay, blankOwnOrder } = await load("startingOrder");

function snapshot(state) {
  const { scoreLog, ...frame } = structuredClone(state);
  return frame;
}

function replacePitcher(state, rowId) {
  const preview = previewDefense(state, [{ position: "1", rowId }]);
  assert.equal(preview.error, "");
  return preview.next;
}

const ball = state => rules.confirmPlateAppearance(rules.applyPitch(state, "ball"));
for (const team of ["own", "opponent"]) {
  const start = structuredClone(initialState);
  const key = team + "Order";
  const pitcherKey = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  start.ownTeam.battingSide = team === "own" ? "bottom" : "top";
  start.game.gameStarted = true;
  // A legacy save resumed before pitch one has no openingOrders yet.
  const legacyStart = structuredClone(start);
  legacyStart[key] = prepareForPlay(structuredClone(initialState.ownOrder), team);
  legacyStart.game[pitcherKey] = "10";
  const legacy = {state:legacyStart, preAtBatSnapshots:[], currentAtBatStartSnapshot:snapshot(legacyStart)};
  const recovered = getOpeningOrders(legacy);
  const changed = replacePitcher(legacyStart,legacyStart[key][9].rowId);
  const resumed = { ...legacy, state:changed, currentAtBatStartSnapshot:snapshot(changed), openingOrders:recovered };
  assert.equal(changed.game[pitcherKey],"11");
  assert.equal(getStarters(resumed,team).find(p=>p.positionNumber==="1").jerseyNumber,"10");
  assert.equal(getOpeningOrders(resumed), recovered);
  assert.ok(isGameRecord(resumed));

  start[key] = prepareForPlay(team === "own" ? blankOwnOrder() : start[key], team);
  // The pitcher shortcut must move the unlinked reliever to shortstop.
  // Entering the opening pitcher later cannot create two pitchers.
  for (const jerseyNumber of ["23", ""]) for (const knownPosition of [true, false]) {
    const partial = structuredClone(start);
    partial.game[pitcherKey] = "";
    Object.assign(partial[key][0], { jerseyNumber, name:"遊撃手", positionNumber:knownPosition ? "6" : "" });
    const relief = previewDefense(partial, [{position:"1", rowId:partial[key][9].rowId, jerseyNumber:"20"}]).next;
    const swapped = knownPosition ? swapPendingPitcher(relief,team,relief[key][0])
      : rules.updateLineup(relief,team,rules.changePitcher(relief[key],0));
    assert.ok(swapped);
    const resumed = { state:swapped, preAtBatSnapshots:[], currentAtBatStartSnapshot:snapshot(swapped),
      openingOrders:{ownOrder:partial.ownOrder,opponentOrder:partial.opponentOrder} };
    const rows = getStarters(resumed,team);
    rows[0] = {...rows[0],positionNumber:"6"};
    rows[1] = {...rows[1],positionNumber:"1",jerseyNumber:"15"};
    const corrected = correctStarters(resumed,team,rows);
    assert.ok(!corrected.conflict,corrected.conflict);
    const live = corrected.record.state;
    assert.deepEqual(live[key].filter(p=>p.positionNumber==="1").map(p=>p.rowId), [partial[key][0].rowId]);
    assert.equal(live[key][1].positionNumber,"6");
    assert.equal(live[key][1].jerseyNumber,"20");
    assert.equal(live.game[pitcherKey],jerseyNumber);
    assert.equal(pendingFielders(live,team).size,0);
    assert.ok(isGameRecord(corrected.record));
    const repeat = correctStarters(corrected.record,team,getStarters(corrected.record,team));
    assert.ok(!repeat.conflict, repeat.conflict);
    assert.deepEqual(repeat.record.state[key].slice(0,2).map(p=>p.positionNumber), ["1","6"]);
  }
  const opening = start[key];
  const [a, b] = opening.slice(9, 11).map(p => p.rowId);

  // Both replacements were skipped and remain in the bench portion until
  // the opening pitcher's batting slot is supplied.
  const first = replacePitcher(start, a);
  const one = ball(first);
  const second = replacePitcher(one, b);
  const two = ball(second);
  const record = {
    state: two,
    openingOrders: { ownOrder: start.ownOrder, opponentOrder: start.opponentOrder },
    currentAtBatStartSnapshot: snapshot(first),
    preAtBatSnapshots: []
  };
  const saved = structuredClone(record);
  const locked = protectedSubstitutes(two, team, opening);
  assert.deepEqual(locked, new Set([a, b]));
  const short = opening.slice(0, 11);
  assert.equal(ensureVacantReserve(short, team), short);
  const padded = ensureVacantReserve(short, team, locked);
  assert.deepEqual(padded.slice(0, 11), short);
  assert.equal(padded.length, 12);
  assert.equal(new Set(padded.map(p => p.rowId)).size, 12);
  assert.equal(ensureVacantReserve(padded, team, locked), padded);
  let full = opening;
  while (full.length < maxLineupRows) {
    const extended = ensureVacantReserve(full, team, new Set(full.map(p => p.rowId)));
    assert.equal(extended.length, full.length + 1);
    full = extended;
  }
  assert.equal(ensureVacantReserve(full, team, new Set(full.map(p => p.rowId))), full);
  assert.ok(correctStarters(record, team, rules.exchangePlayers(opening, 0, 9)).conflict);

  // Editing a substitute's details must update both ends of their stint
  // without assigning a batting slot, rewriting a play or touching the opponent.
  const draft = getStarters(record, team);
  draft[9] = { ...draft[9], jerseyNumber: "92", name: "田中", batterBox: "left" };
  draft[10] = { ...draft[10], jerseyNumber: "93", name: "川上" };
  const revised = correctStarters(record, team, draft, [start, first, one, second, two]);
  assert.equal(revised.conflict, undefined);
  assert.deepEqual(record, saved);
  const state = revised.record.state;
  assert.equal(isGameRecord(JSON.parse(JSON.stringify(revised.record))), true);
  assert.deepEqual(state.lineupChanges.map(c => [c.slot, c.before.playerRowId, c.after.playerRowId]),
    [[0, undefined, a], [0, a, b]]);
  assert.deepEqual(state.lineupChanges[0].after, state.lineupChanges[1].before);
  assert.equal(state.lineupChanges[0].after.batterBox, "left");
  assert.equal(state.lineupChanges[0].after.unregisteredId, undefined);
  assert.equal([...pendingFielders(state, team).values()][0].playerName, "川上");
  assert.deepEqual(state.plate.pitchOwners, ["92", "93"]);
  assert.deepEqual(revised.history.map(s => s.game[pitcherKey]), ["", "92", "92", "93", "93"]);
  assert.equal(revised.record.currentAtBatStartSnapshot.game[pitcherKey], "92");
  assert.equal(state.game[pitcherKey], "93");
  const other = team === "own" ? "opponentOrder" : "ownOrder";
  assert.deepEqual(state[other], two[other]);

  // Removing an incorrect number must not leave the previous number on file.
  const cleared = getStarters(revised.record, team);
  cleared[9].jerseyNumber = "";
  cleared[10].jerseyNumber = "";
  const reset = correctStarters(revised.record, team, cleared);
  assert.deepEqual(reset.record.state.plate.pitchOwners, ["", ""]);
  assert.equal(reset.record.state.game[pitcherKey], "");

  // Recalculate completed at-bats as well as the live plate.
  const fourthBall = rules.applyPitch(ball(two), "ball");
  const complete = rules.confirmPlateAppearance({ ...fourthBall, scoreLog: [rules.buildScoreLogEntry(fourthBall)] });
  const logged = correctStarters({ ...record, state: complete,
    preAtBatSnapshots: [snapshot(first)], currentAtBatStartSnapshot: snapshot(complete) }, team, draft);
  assert.deepEqual(logged.record.state.scoreLog[0].pitchOwners, ["92", "93", "93", "93"]);
  assert.equal(logged.record.preAtBatSnapshots[0].game[pitcherKey], "92");

  const known = getStarters(revised.record, team);
  known[2] = { ...known[2], jerseyNumber: "44", positionNumber: "1" };
  const linked = correctStarters(revised.record, team, known, revised.history);
  assert.equal(linked.conflict, undefined);
  assert.equal(pendingFielders(linked.record.state, team).size, 0);
  assert.deepEqual(linked.record.state.lineupChanges.map(c => [c.slot, c.before.jerseyNumber, c.after.jerseyNumber]),
    [[3, "44", "92"], [3, "92", "93"]]);
  assert.equal(linked.record.state[key][2].rowId, b);
  assert.deepEqual(linked.record.state.plate.pitchOwners, ["92", "93"]);
  assert.deepEqual(protectedSubstitutes(linked.record.state, team, known), locked);

  // Active pinch hitters and pinch runners must never double as empty rows.
  const batting = { ...start, ownTeam: { ...start.ownTeam, battingSide: team === "own" ? "top" : "bottom" } };
  const hitter = rules.selectBenchBatter(batting, a);
  assert.deepEqual(protectedSubstitutes(hitter, team, opening), new Set([a]));
  const walk = rules.applyPitch(ball(ball(ball(hitter))), "ball");
  const onBase = rules.confirmPlateAppearance({ ...walk, scoreLog: [rules.buildScoreLogEntry(walk)] });
  const running = rules.selectBenchRunner(onBase, "first", b);
  assert.deepEqual(protectedSubstitutes(running, team, opening), locked);
}
console.log("Starter correction preserved anonymous substitute identities and pitching history for both teams.");
