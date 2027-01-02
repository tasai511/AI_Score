// Run with node scripts/defenseInfo.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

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
const { initialState } = await load("data");
const { applyPitch, buildScoreLogEntry, confirmPlateAppearance } = await load("scoreRules");
const { previewDefense, formerPlayers } = await load("defense");
await load("orderCorrection");
await load("starterCorrection");
const { isGameRecord } = await load("validateGameRecord");
const { previewDefenseInfo, buildDefensePreview, applyDefenseInfo } = await load("defenseInfo");

const edit = (rowId, field, value) => ({ rowId, field, value });
function snapshot({ scoreLog, ...rest }) { return structuredClone(rest); }

for (const team of ["own", "opponent"]) {
  const key = team + "Order";
  const pitcher = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  const start = structuredClone(initialState);
  start.ownTeam.battingSide = team === "own" ? "bottom" : "top";
  start.game.gameStarted = true;
  start.game[pitcher] = "10";
  start[key] = structuredClone(initialState.ownOrder);
  const prior = structuredClone(start);
  const openingOrders = { ownOrder: start.ownOrder, opponentOrder: start.opponentOrder };
  const record = state => ({ state, openingOrders, preAtBatSnapshots: [], currentAtBatStartSnapshot: snapshot(start) });
  const firstArm = start[key][2].rowId;
  const replacement = start[key][9].rowId;
  const preview = (s, moves, edits) => previewDefenseInfo(s, team, previewDefense(s, moves), edits);
  const renumber = [edit(firstArm, "jerseyNumber", "30")];
  const noMoves = preview(start, [], renumber);
  assert.equal(noMoves.next, start);
  assert.equal(noMoves.fielders["1"].jerseyNumber, "30");
  assert.equal(noMoves.rows[2].jerseyNumber, "30");
  assert.equal(noMoves.rows.length, 9);
  const justInfo = applyDefenseInfo(record(start), team, renumber, [start]);
  assert.equal(justInfo.record.state.game[pitcher], "30");
  assert.equal(justInfo.record.state.lineupChanges?.length ?? 0, 0);
  assert.equal(justInfo.history[0].game[pitcher], "30");
  assert.deepEqual(start, prior);

  // A reserve is named before taking over the mound in mid-count. All
  // versions of that row must change without changing the original starter.
  const pitched = confirmPlateAppearance(applyPitch(start, "looking"));
  const changes = [{ position: "1", rowId: replacement }];
  const edits = [...renumber, edit(replacement, "jerseyNumber", "3"), edit(replacement, "jerseyNumber", "31"),
    edit(replacement, "batterBox", "right"), edit(replacement, "name", "高橋太郎")];
  assert.match(preview(pitched, changes, edits.slice(0, 2)).error, /重複/);
  const staged = preview(pitched, changes, edits);
  assert.equal(staged.error, "");
  assert.deepEqual(staged.editedIds, [firstArm, replacement]);
  assert.equal(staged.rows[2].name, "高橋太郎");
  assert.equal(staged.fielders["1"].jerseyNumber, "31");
  assert.equal(staged.reserves.find(p => p.rowId === firstArm).jerseyNumber, "30");
  assert.equal(staged.next[key][2].jerseyNumber, "11");
  const committed = applyDefenseInfo(record(staged.next), team, edits, [start, pitched]);
  const active = committed.record.state;
  assert.equal(active.game[pitcher], "31");
  assert.equal(active[key][2].batterBox, "right");
  assert.equal(active[key][2].name, "高橋太郎");
  assert.deepEqual(active.lineupChanges.map(c => [c.slot, c.before.jerseyNumber, c.after.jerseyNumber]), [[3, "30", "31"]]);
  assert.deepEqual(applyPitch(active, "ball").plate.pitchOwners, ["30", "31"]);
  assert.equal(committed.record.openingOrders[key][2].rowId, firstArm);
  assert.equal(committed.record.currentAtBatStartSnapshot[key][2].jerseyNumber, "30");
  assert.equal(committed.history[1][key][9].name, "高橋太郎");
  assert.ok(isGameRecord(JSON.parse(JSON.stringify(committed.record))));

  // Correct #10 to #30 and register a new pitcher wearing #10, without
  // recording the old delivery against the newly numbered relief pitcher.
  const fresh = previewDefense(pitched, []).reserves.find(p => !p.name && !p.jerseyNumber);
  const reuse = [{ position: "1", rowId: fresh.rowId, jerseyNumber: "10" }];
  assert.ok(buildDefensePreview(pitched, team, reuse, []).error);
  const freshDraft = buildDefensePreview(pitched, team, reuse, renumber);
  assert.equal(freshDraft.error, "");
  assert.equal(freshDraft.rows[2].jerseyNumber, "10");
  assert.equal(freshDraft.rows[2].rowId, fresh.rowId);
  assert.equal(freshDraft.fielders["1"].jerseyNumber, "10");
  assert.equal(freshDraft.reserves.find(p => p.rowId === firstArm).jerseyNumber, "30");
  assert.deepEqual(renumber, [edit(firstArm, "jerseyNumber", "30")]);
  assert.equal(reuse[0].jerseyNumber, "10");
  const saved = applyDefenseInfo(record(freshDraft.next), team, freshDraft.effectiveEdits, [pitched]);
  const current = saved.record.state;
  assert.deepEqual(current.lineupChanges.map(c =>
    [c.before.playerRowId, c.before.jerseyNumber, c.after.playerRowId, c.after.jerseyNumber]),
    [[firstArm, "30", fresh.rowId, "10"]]);
  assert.equal(current.lineupChanges[0].after.unregisteredId, undefined);
  assert.equal(current.game[pitcher], "10");
  assert.equal(saved.history[0].game[pitcher], "30");
  assert.deepEqual(saved.history[0].plate.pitchOwners, ["30"]);
  assert.deepEqual(applyPitch(current, "ball").plate.pitchOwners, ["30", "10"]);
  assert.ok(isGameRecord(saved.record));

  const strikeThree = applyPitch(confirmPlateAppearance(applyPitch(pitched, "looking")), "looking");
  const afterOut = confirmPlateAppearance({ ...strikeThree, scoreLog: [buildScoreLogEntry(strikeThree)] });
  const laterDraft = buildDefensePreview(afterOut, team, reuse, renumber);
  const priorPlate = applyDefenseInfo({
    ...record(laterDraft.next), preAtBatSnapshots: [snapshot(start)],
    currentAtBatStartSnapshot: snapshot(laterDraft.next)
  }, team, laterDraft.effectiveEdits, [afterOut]);
  const priorOut = priorPlate.record.state.scoreLog[0];
  assert.deepEqual(priorOut.pitchOwners, ["30", "30", "30"]);
  assert.equal(priorOut.marks.find(m => m.kind === "out").outPitcher, "30");
  assert.equal(priorPlate.record.preAtBatSnapshots[0].game[pitcher], "30");
  assert.equal(priorPlate.record.currentAtBatStartSnapshot.game[pitcher], "10");
  assert.ok(isGameRecord(priorPlate.record));

  // Two consecutive anonymous substitutions keep different identities.
  const anonymous = structuredClone(start);
  anonymous[key] = structuredClone(initialState.opponentOrder);
  anonymous.game[pitcher] = "";
  const first = anonymous[key][9].rowId, second = anonymous[key][10].rowId;
  const once = preview(anonymous, [{ position: "1", rowId: first }], []);
  assert.deepEqual(once.unlinked.map(p=>p.rowId), [first]);
  const twice = preview(once.next, [{ position: "1", rowId: second }], [edit(second, "name", "後任")]);
  assert.equal(twice.fielders["1"].name, "後任");
  assert.deepEqual(twice.unlinked.map(p=>[p.rowId,p.name,p.positionNumber]), [[second,"後任","1"]]);
  assert.ok(twice.rows.every(p => !p.name));
  assert.ok(!twice.reserves.some(p => p.rowId === first || p.rowId === second));
  // A blank former player is distinct from both a new player and the active unlinked pitcher.
  assert.deepEqual(twice.former.map(p=>p.rowId), [first]);
  assert.deepEqual(formerPlayers(twice.next,team).map(p=>p.rowId), [first]);
  const returning = {position:"1",rowId:first,reentry:true};
  assert.ok(previewDefense(twice.next,[{position:"1",rowId:first}]).error);
  const back = preview(twice.next,[returning],[edit(first,"name","再登板")]);
  assert.equal(back.error,"");
  assert.equal(back.fielders["1"].rowId,first);
  assert.deepEqual(back.former.map(p=>p.rowId),[second]);
  assert.deepEqual(back.next.lineupChanges.map(c=>c.after.playerRowId),[first,second,first]);
  assert.ok(previewDefense(back.next,[returning]).error);
  assert.deepEqual(formerPlayers(back.next, team).map(p=>p.rowId),[second]);
  const unresolved = { state: twice.next, preAtBatSnapshots: [], currentAtBatStartSnapshot: snapshot(anonymous),
    openingOrders: { ownOrder: anonymous.ownOrder, opponentOrder: anonymous.opponentOrder } };
  const later = applyDefenseInfo(unresolved, team, [edit(second, "name", "後任"), edit(second, "jerseyNumber", "42")], []);
  assert.deepEqual(later.record.state.lineupChanges.map(c => [c.slot, c.after.playerRowId, c.after.jerseyNumber]),
    [[0, first, ""], [0, second, "42"]]);
  assert.equal(later.record.state.game[pitcher], "42");
  assert.ok(isGameRecord(later.record));

  // The observed arm is not an extra free number or a player with an invented slot.
  anonymous.game[pitcher] = "88";
  assert.match(preview(anonymous, [], [edit(anonymous[key][0].rowId, "jerseyNumber", "88")]).error, /重複/);
  assert.match(preview(anonymous, [], [edit("nonexistent", "name", "誤登録")]).error, /選び直し/);
  const full = structuredClone(anonymous);
  full[key].push({ ...full[key][0], rowId: "other" });
  full[key].slice(1).forEach((p,i) => { p.jerseyNumber = String(i + 1); });
  assert.match(preview(full, [], [edit(full[key][0].rowId, "name", "追加")]).error, /空き/);
  assert.equal(preview(full, [], [edit(full[key][1].rowId, "name", "登録済み")]).error, "");
}
console.log("Live defensive roster edits passed for both teams");
