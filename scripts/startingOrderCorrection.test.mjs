// Run with node scripts/startingOrderCorrection.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createServer } from "vite";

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
const { currentDefense, pendingFielders, previewDefense, swapPendingPitcher } = await load("defense");
await load("orderCorrection");
const { protectedSubstitutes, getStarters, getOpeningOrders, correctStarters } = await load("starterCorrection");
const { isGameRecord } = await load("validateGameRecord");
const { ensureVacantReserve, prepareForPlay, blankOwnOrder } = await load("startingOrder");

// Exercise the order and field taps independently of the drag-to-insert path.
{
  const { canChoose, normalizeOrder, resolveLineup, tapBoard, tapReserve } = await load("lineupTaps");
  const base = normalizeOrder(initialState.opponentOrder);
  Object.assign(base[9], { name:"田中", jerseyNumber:"108", batterBox:"left" });
  Object.assign(base[10], { name:"佐藤", jerseyNumber:"6", batterBox:"right" });
  const fielders = rows => Object.fromEntries(rows.filter(p=>p.positionNumber).map(p=>[p.positionNumber,p]));
  // A number denotes a reserve's row. A new call starts with no selection.
  function play(rows, ...taps) {
    let pick;
    for (const target of taps) {
      rows.forEach(Object.freeze);
      Object.freeze(rows);
      const onField = fielders(rows);
      const space = rows.filter((p,i)=>p.positionNumber || (i<9 && (p.name || p.jerseyNumber))).length < 9;
      const reserve = typeof target === "number";
      if (reserve && !pick) {
        pick = { reserveId:rows[target].rowId };
        continue;
      }
      if (reserve) assert.ok(canChoose(rows,onField,pick,space));
      const result = reserve ? tapReserve(rows,onField,pick,target) : tapBoard(rows,onField,pick,target,space);
      assert.equal(result.error,undefined);
      assert.equal(result.conflict,undefined);
      rows = result.rows ?? rows;
      pick = result.next;
    }
    return rows;
  }
  const full = structuredClone(initialState.ownOrder);
  for (let i=0; i<9; i++) for (let j=0; j<9; j++) {
    const slot = {slot:i}, pos = {pos:String(j+1)};
    const assigned = base.slice();
    assigned[i] = {...base[9], battingOrder:String(i+1), positionNumber:pos.pos};
    assigned[9] = {...base[i], battingOrder:""};
    for (const taps of [[slot,pos,9], [slot,9,pos], [pos,slot,9], [pos,9,slot], [9,slot,pos], [9,pos,slot]]) {
      assert.deepEqual(play(base,...taps),assigned);
    }

    // An anonymous pairing survives unselecting it. Either half can be used later.
    const anonymous = play(base,slot,pos);
    const pair = base.slice();
    pair[i] = {...base[i], positionNumber:pos.pos};
    assert.deepEqual(anonymous,pair);
    assert.deepEqual(play(anonymous,slot,9),assigned);
    assert.deepEqual(play(anonymous,pos,9),assigned);
    assert.deepEqual(play(anonymous,9,slot),assigned);
    assert.deepEqual(play(anonymous,9,pos),assigned);

    // Tap swaps affect the endpoints only. On the field only the positions move.
    const batting = full.slice(), defense = full.slice();
    batting[i] = {...full[j], battingOrder:String(i+1)};
    batting[j] = {...full[i], battingOrder:String(j+1)};
    defense[i] = {...full[i], positionNumber:full[j].positionNumber};
    defense[j] = {...full[j], positionNumber:full[i].positionNumber};
    assert.deepEqual(play(full,slot,{slot:j}),batting);
    assert.deepEqual(play(full,{pos:full[i].positionNumber},{pos:full[j].positionNumber}),defense);
  }

  // Even nine anonymous pairings can be completed without creating a tenth player.
  let filled = base;
  for (let i=0; i<9; i++) filled = play(filled,{slot:i},{pos:String(i+1)});
  const linked = play(filled,{slot:2},9);
  assert.deepEqual(linked[2],{...base[9], battingOrder:"3", positionNumber:"3"});
  assert.deepEqual(linked[9],{...base[2], battingOrder:""});

  // Independent sightings with conflicting names must keep both profiles, including
  // their own row IDs and handedness, whichever one returns to the bench.
  const slot = {slot:2}, pos = {pos:"6"};
  const split = play(play(base,slot,9),pos,10);
  const expected = base.slice();
  expected[2] = {...base[9], battingOrder:"3"};
  expected[9] = {...base[2], battingOrder:""};
  expected[10] = {...base[10], positionNumber:"6"};
  assert.deepEqual(split,expected);
  for (const [first,second] of [[slot,pos],[pos,slot]]) {
    const result = tapBoard(split,fielders(split),first,second,true);
    assert.deepEqual(result,{conflict:{slot:2, pos:"6", fielder:10}});
    for (const keepFielder of [false,true]) {
      const resolved = expected.slice();
      resolved[2] = {...base[keepFielder ? 10 : 9], battingOrder:"3", positionNumber:"6"};
      resolved[10] = base[keepFielder ? 9 : 10];
      assert.deepEqual(resolveLineup(split,result.conflict,keepFielder),resolved);
      assert.deepEqual(split,expected);
    }
  }
  console.log("Lineup taps passed for 81 slot/position pairs, six input sequences, anonymous rows, swaps and both conflict choices.");
}

// Use the real board, including its buttons, instead of inferring its lock state from game data.
async function checkOrderBoard(anonymous, named, formerId, activeId) {
  const vite = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)), configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  });
  try {
    function checkGuide(html) {
      const guide=html.indexOf('class="setup-hint field-hint" role="status"');
      assert.ok(guide>=0 && guide<html.indexOf('class="setup-board"'));
      assert.equal(html.match(/class="setup-hint/g)?.length,1);
    }
    const { LineupSetup, insertBattingSlot } = await vite.ssrLoadModule("/src/LineupSetup.tsx");
    const render = (state, canCorrect = state.game.gameStarted) => renderToStaticMarkup(createElement(LineupSetup, {
      state, updateOrderValue() {},
      orderEdit: canCorrect ? {
        onEditingChange() {},
        apply() { assert.fail("Unexpected roster change"); }
      } : undefined
    }));
    // Dragging inserts a player between rows and carries that same player's
    // defensive position with them. No other order or bench changes are allowed.
    const { BattingStrip, battingIndexAt } = await vite.ssrLoadModule("/src/LineupBoard.tsx");
    const starters = initialState.ownOrder;
    const original = structuredClone(starters);
    const identitiesExcept = (rows, index) => rows.filter((_,i)=>i!==index).map(p=>[p.rowId,p.positionNumber]);
    const top=182.25, height=35.4375;
    assert.equal(battingIndexAt(top-1, top, height), -1);
    assert.equal(battingIndexAt(top+9*height, top, height), -1);
    for (let from = 0; from < 9; from++) for (let to = 0; to < 9; to++) {
      for (const fraction of [0.01,0.5,0.99]) {
        assert.equal(battingIndexAt(top+(to+fraction)*height,top,height),to);
      }
      const moved = insertBattingSlot(starters, from, to);
      assert.equal(moved[to].rowId,original[from].rowId);
      assert.deepEqual(identitiesExcept(moved,to), identitiesExcept(original,from));
      assert.equal(moved[to].positionNumber,original[from].positionNumber);
      assert.deepEqual(moved.slice(0,9).map(p=>p.battingOrder), ["1","2","3","4","5","6","7","8","9"]);
      assert.deepEqual(moved.slice(9), starters.slice(9));
    }
    assert.deepEqual(starters, original);
    const preview = renderToStaticMarkup(createElement(BattingStrip, {
      rows:insertBattingSlot(starters,3,0), move:{from:3, to:0, previous:3},
      onPick() {}, onInsert() {}
    }));
    assert.match(preview,/data-slot="1"[^>]*data-moving="true"/);
    assert.equal(preview.match(/data-batting-grip="true"/g)?.length,9);
    assert.doesNotMatch(renderToStaticMarkup(createElement(BattingStrip,{rows:starters})),/data-batting-grip/);
    assert.equal(preview.match(/data-slide="down"/g)?.length,3);
    assert.doesNotMatch(preview,/strip-ghost|data-insert/);
    const before = render(initialState);
    checkGuide(before);
    assert.equal(before.match(/<button [^>]*data-slot=/g)?.length, 9);
    assert.equal(before.match(/<button [^>]*data-defense-position=/g)?.length, 9);
    assert.match(before,/class="strip-heading"[^>]*><span>打<\/span><span>守<\/span><span>#<\/span><span>名前<\/span>/);
    assert.match(before,/class="jersey-field"><span aria-hidden="true">#<\/span>/);
    assert.doesNotMatch(before,/交代済み|data-cap-handle|bench-cap|setup-assign|守備位置と名簿を表示/);
    assert.ok(before.includes("打順はタップで交換、つまみで挿入"));
    assert.ok(!before.includes("スタメン訂正"));
    assert.match(before,/class="reserve-up"/);
    for (const label of ["次回用に保存","保存済みを読み込む","変更を破棄","名簿を保存"])
      assert.ok(before.includes(label));

    // Both live substitutions and historical revisions use the same read-only list.
    const { DefenseEditor } = await vite.ssrLoadModule("/src/DefenseEditor.tsx");
    const state = structuredClone(initialState);
    state.ownTeam.battingSide = "bottom";
    state.game.gameStarted = true;
    const defense = previewDefense(state, []);
    for (const revision of [undefined, { times:[0,1], index:0, onSelect() {}, onRemove() {} }]) {
      const dialog = renderToStaticMarkup(createElement(DefenseEditor, {
        ...defense, team:"own", draft:{ selected:"", changes:[] }, rows:state.ownOrder.slice(0,9),
        cap:"", positionName:pos=>pos, revision, onChange() {}, onCancel() {}, onConfirm() {}
      }));
      checkGuide(dialog);
      assert.doesNotMatch(dialog, /<input|<textarea|contenteditable|class="setup-box"|class="defense-dialog"/i);
      assert.match(dialog, /class="defense-jersey">#\d+/);
      assert.match(dialog, /class="defense-name">[^<]+/);
      assert.match(dialog, /class="defense-hand"[^>]*>[左右]/);
      assert.match(dialog, /class="setup-reserve reserve-choice defense-reserve"/);
      assert.match(dialog, /class="defense-add"[^>]*disabled/);
      assert.doesNotMatch(dialog, /bench-cap|data-cap-handle|data-batting-grip|reserve-up|data-slot="[^"]+"[^>]*aria-pressed/);
      assert.match(dialog, /aria-label="打順表（固定）" data-fixed="true"/);
      assert.match(dialog, /class="order-position-confirm defense-confirm" disabled/);
    }

    // Only missing cells are highlighted, without preselecting the next empty slot.
    const partial = blankOwnOrder();
    for (let i = 0; i < 3; i++) {
      partial[i].jerseyNumber = String(i+1);
      partial[i].positionNumber = ["","1","8"][i];
    }
    const board = () => render({ ...initialState, ownOrder:partial });
    assert.doesNotMatch(board(), /data-next=|data-selected=/);
    assert.match(board(), /オレンジの枠は未入力/);
    const strip = i => board().match(new RegExp('<button [^>]*data-slot="' + i + '"[^>]*>(.*?)</button>'))[1];
    const stripText = i => strip(i).replace(/<[^>]*>/g, "");
    assert.equal(stripText(1), "11名無し");
    assert.match(strip(1), /missing-position/);
    assert.match(strip(1), /missing-name/);
    assert.doesNotMatch(strip(4), /missing-/);
    assert.equal(stripText(4), "4");
    partial[1].name = "あいうえ";
    assert.equal(stripText(2), "2投2あいうえ");
    partial[1].jerseyNumber = "";
    assert.equal(stripText(2), "2投#あいうえ");
    partial[0].positionNumber="3";
    assert.doesNotMatch(strip(1),/missing-position/);
    partial[7].positionNumber="7";
    assert.match(strip(8), /missing-name/);
    assert.equal(stripText(8),"8左#未登録");
    assert.match(strip(8), /strip-unregistered.*combined-player/);
    assert.match(strip(2), /missing-number/);
    assert.doesNotMatch(board(), /data-unassigned/);
    partial[9].positionNumber="5";
    partial[9].jerseyNumber="20";
    assert.equal(board().match(/data-unassigned="true"/g)?.length,1);
    assert.match(board(), /打順未登録.*#20/);
    assert.match(board(), /<b>!<\/b>/);
    partial[9].positionNumber="";
    partial[9].jerseyNumber="";
    assert.match(board(), /data-defense-position="7"[^>]*data-vacant="true"[^>]*data-numbered="true"/);

    // The sixth slot is unknown, but the seventh player can be identified first.
    // Never preselect a slot when opening an in-progress or completed game.
    const five = initialState.ownOrder.map((p,i)=>i<5 || i>=9 ? p :
      {...p,positionNumber:"",name:"",jerseyNumber:""});
    for (const gameEnded of [false,true]) {
      const during = ownOrder => render({ ...initialState, ownOrder,
        game:{ ...initialState.game, gameStarted:true, gameEnded } });
      for (const rows of [five, partial, blankOwnOrder()]) {
        const html = during(rows);
        assert.doesNotMatch(html, /data-next=|data-selected=|autofocus/i);
        assert.match(html, /打順か守備をタップして配置|打順・守備・控えの矢印から配置|オレンジの枠は未入力/);
        assert.doesNotMatch(html, /番の帽子|帽子をタップ/);
        const slot = html.match(/<button [^>]*data-slot="7"[^>]*>/)?.[0];
        assert.ok(slot && !slot.includes("disabled") && slot.includes("この打順に登録"));
      }
      assert.match(during(five), /aria-label="控え選手"/);
      assert.match(during(blankOwnOrder()), /aria-label="7番の背番号"/);
    }

    // Live and finished games allow direct correction except during transient locks.
    for (const [gameEnded, canCorrect] of [[false, true], [true, true], [false, false]]) {
      const html = render({ ...initialState, game: { ...initialState.game, gameStarted: true, gameEnded } }, canCorrect);
      assert.ok(!html.includes("スタメン訂正"));
      assert.equal(html.includes("オーダー画面での変更は、選手交代として記録されません。"), canCorrect);
      const tag = canCorrect ? "button" : "div";
      assert.equal(html.match(new RegExp("<"+tag+" [^>]*data-slot=", "g"))?.length, 9);
      assert.equal(html.match(new RegExp("<"+tag+" [^>]*data-defense-position=", "g"))?.length, 9);
      assert.equal(html.match(/class="field-order-badge"/g)?.length, 9);
      assert.equal(/<button [^>]*(data-slot=|data-defense-position=|を配置|の守備を選択|守備位置と名簿を表示)/.test(html), canCorrect);
      for (const label of ["1番の名前", "1番の背番号", "1番の打席"]) {
        const field = html.match(new RegExp('<(?:input|button) [^>]*aria-label="' + label + '[^>]*>'))?.[0];
        assert.ok(field && !/disabled|readonly/i.test(field), label);
      }
    }
    // The active anonymous reliever belongs with the fielders even without a batting slot.
    const html = render(anonymous);
    for (const match of [html,render(named)]) {
      assert.match(match,/控え <small>0<\/small>/);
      assert.match(match,/出場中 <small>1<\/small>/);
      assert.match(match,/交代済み <small>1<\/small>/);
      assert.match(match,/自チーム<small>2人<\/small>/);
    }
    assert.ok(html.includes('data-order-row="' + activeId + '"'));
    assert.ok(!html.includes('data-order-row="' + formerId + '"'));
    assert.ok(/data-defense-position="1"[^>]*aria-label="[^"]*川上"/.test(render(named)));
  } finally {
    await vite.close();
  }
}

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
  // The order tab can show the attacking team's unlinked pitcher as well.
  const battingSide = team === "own" ? "top" : "bottom";
  const display = currentDefense({ ...state, ownTeam: { ...state.ownTeam, battingSide } }, team);
  assert.equal(display.fielders["1"].rowId, b);
  assert.equal(display.battingOrders["1"], undefined);
  if (team === "own") await checkOrderBoard(two, state, a, b);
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

// The order tab edits the present lineup, including the final lineup after
// game set. Rewinding across an actual substitution must still reveal it.
const { correctCurrentOrder } = await load("starterCorrection");
for (const team of ["own", "opponent"]) {
  const key = team + "Order";
  const pitcherKey = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  const start = structuredClone(initialState);
  start.ownTeam.battingSide = team === "own" ? "bottom" : "top";
  start.game.gameStarted = true;
  start[key] = prepareForPlay(structuredClone(initialState.ownOrder), team);
  start.game[pitcherKey] = "10";
  const openingOrders = { ownOrder:start.ownOrder, opponentOrder:start.opponentOrder };
  const [a,b,c] = start[key].slice(9,12).map(p=>p.rowId);
  const first = ball(start);
  const relief = replacePitcher(first, a);
  const second = ball(relief);
  const saved = { state:second, currentAtBatStartSnapshot:snapshot(start), preAtBatSnapshots:[], openingOrders };
  const original = structuredClone(saved);
  const draft = rules.exchangePlayers(second[key],2,10);
  const result = correctCurrentOrder(saved,team,draft,[start,first,relief,second]);
  assert.equal(result.conflict, undefined);
  assert.ok(isGameRecord(result.record));
  assert.deepEqual(original, saved);
  assert.deepEqual(result.record.state.plate.pitchOwners, ["10","8"]);
  assert.deepEqual(result.record.state.lineupChanges.map(e=>[e.slot,e.before.jerseyNumber,e.after.jerseyNumber]),[[3,"10","8"]]);
  assert.deepEqual(result.history.map(s=>s.game[pitcherKey]),["10","10","8","8"]);
  assert.equal(result.record.openingOrders[key][2].rowId,start[key][2].rowId);
  assert.equal(result.record.state[key][2].rowId,b);
  const returned = rules.exchangePlayers(second[key],2,second[key].findIndex(p=>p.rowId === start[key][2].rowId));
  assert.ok(correctCurrentOrder(saved,team,returned).conflict);
  const named = structuredClone(draft);
  Object.assign(named[2],{jerseyNumber:"55",name:"新投手",batterBox:"left"});
  const revised = correctCurrentOrder(result.record,team,named,result.history);
  assert.deepEqual(revised.record.state.plate.pitchOwners, ["10","55"]);
  assert.equal(revised.record.state.lineupChanges[0].after.playerName,"新投手");
  assert.equal(revised.record.state.lineupChanges[0].after.batterBox,"left");
  assert.equal(revised.record.state.lineupChanges[0].before.jerseyNumber,"10");

  // A batting order correction unrelated to the relief change belongs to
  // the two starters and must not promote the substitute to a starter.
  const swapped = [...second[key]];
  [swapped[0],swapped[3]] = [swapped[3],swapped[0]];
  const moved = correctCurrentOrder(saved,team,swapped,[start,second]);
  assert.ok(isGameRecord(moved.record));
  for (const order of [moved.record.openingOrders[key],moved.record.state[key],...moved.history.map(s=>s[key])])
    assert.deepEqual([order[0].jerseyNumber,order[3].jerseyNumber],["2","3"]);
  assert.deepEqual(moved.record.state.lineupChanges,second.lineupChanges);
  assert.equal(moved.record.openingOrders[key][2].jerseyNumber,"10");
  const switched = correctCurrentOrder(saved,team,rules.exchangePlayers(second[key],0,2),[start,first,second]);
  assert.ok(isGameRecord(switched.record));
  assert.deepEqual(switched.history.map(s=>s.game[pitcherKey]),["10","10","3"]);
  assert.deepEqual(switched.record.state.plate.pitchOwners,["10","3"]);
  assert.equal(switched.record.state.lineupChanges.length,1);
  const fourth = rules.applyPitch(ball(second),"ball");
  const closed = rules.confirmPlateAppearance({...fourth,scoreLog:[rules.buildScoreLogEntry(fourth)]});
  closed.game.gameEnded = true;
  const final = { state:closed,openingOrders,preAtBatSnapshots:[snapshot(start)],currentAtBatStartSnapshot:snapshot(closed) };
  for (const [order,number] of [[draft,"8"],[rules.exchangePlayers(closed[key],0,2),"3"]]) {
    const fixed = correctCurrentOrder(final,team,order,[start,first,second]);
    assert.ok(isGameRecord(fixed.record));
    assert.equal(fixed.record.state.game.gameEnded,true);
    assert.deepEqual(fixed.record.state.scoreLog[0].pitchOwners,["10",number,number,number]);
    const totals = rules.pitchingTotals(fixed.record.state,team==="own"?"opponent":"own");
    assert.equal(totals.sum.total,4);
    assert.equal(totals.rows.get("10").total,1);
    assert.equal(totals.rows.get(number).total,3);
    assert.equal(totals.rows.get(number).walks,1);
    assert.equal(totals.rows.has("11"),false);
  }

  const hitting = { ...start, ownTeam:{ ...start.ownTeam, battingSide:team==="own"?"top":"bottom" } };
  // After a relief appearance and a PH for that reliever, changing the PH
  // must not transfer the earlier pitcher's deliveries to the new batter.
  const battingThird = { ...closed, game:{...start.game,half:"裏",battingOrder:3,
    [team+"BattingOrder"]:3,[pitcherKey]:"11"} };
  const pinchForPitcher = rules.selectBenchBatter(battingThird,b);
  const replacedPH = correctCurrentOrder({...final,state:pinchForPitcher,currentAtBatStartSnapshot:snapshot(battingThird)},
    team,rules.exchangePlayers(pinchForPitcher[key],2,11));
  assert.ok(isGameRecord(replacedPH.record));
  assert.equal(replacedPH.record.state.plate.pinchHit.original.rowId,a);
  assert.equal(replacedPH.record.state.plate.pinchHit.incomingId,c);
  assert.deepEqual(replacedPH.record.state.scoreLog[0].pitchOwners,["10","11","11","11"]);
  // A batting-slot swap involving a reliever only takes effect when both
  // players have entered. It must not draw a second substitution mark.
  const hit = rules.applyPitch(ball(ball(ball(hitting))), "ball");
  const oldEntry = rules.buildScoreLogEntry(hit);
  const fielding = { ...start, scoreLog:[oldEntry] };
  const change = replacePitcher(fielding,a);
  const later = { ...change, ownTeam:hitting.ownTeam, game:{...hitting.game,inning:2} };
  const laterHit = rules.applyPitch(ball(ball(ball(later))),"ball");
  const last = rules.confirmPlateAppearance({ ...laterHit, scoreLog:[oldEntry,rules.buildScoreLogEntry(laterHit)] });
  const reorder = [...last[key]];
  [reorder[0],reorder[2]] = [reorder[2],reorder[0]];
  const reordered = correctCurrentOrder({ state:last,openingOrders,preAtBatSnapshots:[snapshot(hitting),snapshot(later)],
    currentAtBatStartSnapshot:snapshot(last) },team,reorder,[hitting,fielding,change,last]);
  assert.ok(isGameRecord(reordered.record));
  const after = reordered.record.state;
  assert.deepEqual(after.scoreLog.map(e=>e.jerseyNumber),["3","11"]);
  assert.deepEqual(reordered.history.map(s=>s[key][0].jerseyNumber),["3","3","11","11"]);
  assert.equal(after.lineupChanges.length,1);
  assert.equal(rules.getBatterHistory(after.scoreLog,team,1,after.lineupChanges,after).changes.size,0);
  const pinch = rules.selectBenchBatter(ball(hitting),a);
  const corrected = correctCurrentOrder({ state:pinch, openingOrders, preAtBatSnapshots:[],
    currentAtBatStartSnapshot:snapshot(hitting) },team,rules.exchangePlayers(pinch[key],0,10),[hitting,pinch]);
  assert.equal(corrected.record.state.plate.pinchHit.incomingId,b);
  assert.equal(corrected.record.state.plate.pinchHit.original.rowId,hitting[key][0].rowId);
  assert.equal(corrected.record.state.lineupChanges?.length ?? 0,0);
  const walk = rules.applyPitch(ball(ball(pinch)),"ball");
  const onBase = rules.confirmPlateAppearance({ ...walk,scoreLog:[rules.buildScoreLogEntry(walk)] });
  const plate = { state:onBase, openingOrders, preAtBatSnapshots:[snapshot(hitting)], currentAtBatStartSnapshot:snapshot(onBase) };
  const ph = correctCurrentOrder(plate,team,rules.exchangePlayers(onBase[key],0,10));
  assert.ok(isGameRecord(ph.record));
  assert.equal(ph.record.state.scoreLog[0].playerRowId,b);
  assert.equal(ph.record.state.scoreLog[0].pinchHitFor.playerRowId,hitting[key][0].rowId);
  assert.equal(ph.record.state.game.runners.first.jerseyNumber,"8");
  const running = rules.selectBenchRunner(onBase,"first",b);
  const pr = correctCurrentOrder({...plate, state:running, currentAtBatStartSnapshot:snapshot(running)},team,
    rules.exchangePlayers(running[key],0,11),[pinch,onBase,running]);
  assert.ok(isGameRecord(pr.record));
  assert.equal(pr.record.state.scoreLog[0].playerRowId,a);
  assert.equal(pr.record.state.scoreLog[0].pinchHitFor.playerRowId,hitting[key][0].rowId);
  assert.deepEqual(pr.record.state.lineupChanges.map(e=>[e.before.playerRowId,e.after.playerRowId]),[[a,c]]);
  assert.equal(pr.history[1].game.runners.first.jerseyNumber,"11");
  assert.equal(pr.record.state.game.runners.first.jerseyNumber,"12");

  const blank = structuredClone(start);
  blank[key] = prepareForPlay(team === "own" ? blankOwnOrder() : initialState.opponentOrder, team);
  blank.game[pitcherKey] = "";
  const arm1 = replacePitcher(blank,blank[key][9].rowId);
  const arm2 = replacePitcher(ball(arm1),blank[key][10].rowId);
  const latest = ball(arm2);
  const assign = structuredClone(latest[key]);
  Object.assign(assign[4],{positionNumber:"1",jerseyNumber:"42",name:"抑え"});
  const linked = correctCurrentOrder({state:latest,openingOrders:{ownOrder:blank.ownOrder,opponentOrder:blank.opponentOrder},
    preAtBatSnapshots:[],currentAtBatStartSnapshot:snapshot(arm1)},team,assign,[blank,arm1,arm2]);
  assert.equal(linked.conflict,undefined);
  assert.ok(isGameRecord(linked.record));
  assert.equal(pendingFielders(linked.record.state,team).size,0);
  assert.deepEqual(linked.record.state.lineupChanges.map(e=>[e.slot,e.after.jerseyNumber]),[[5,""],[5,"42"]]);
  assert.deepEqual(linked.record.state.plate.pitchOwners,["","42"]);
  assert.equal(linked.record.state[key][4].name,"抑え");
  assert.equal(linked.record.openingOrders[key][4].name,"");
}
console.log("Current lineup corrections retained real pitching, PH, PR and unlinked defensive history for both teams.");
