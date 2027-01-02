import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({ configFile:false, server:{ middlewareMode:true, hmr:false, watch:null },
  optimizeDeps:{ noDiscovery:true } });
try {
  const { PlayerDialog } = await vite.ssrLoadModule("/src/App.tsx");
  const { newGameWithStarters, prepareForPlay } = await vite.ssrLoadModule("/src/startingOrder.ts");
  const { saveGame, loadGame, stripScoreLog } = await vite.ssrLoadModule("/src/persistence.ts");
  const { parseGameFile, exportGame } = await vite.ssrLoadModule("/src/gameTransfer.ts");
  const { opponentRegistration, registerOpponentPlayer, getStarters } = await vite.ssrLoadModule("/src/starterCorrection.ts");
  const { previewDefense } = await vite.ssrLoadModule("/src/defense.ts");
  const rules = await vite.ssrLoadModule("/src/scoreRules.ts");
  const store = new Map();
  globalThis.window = { localStorage:{ getItem:k => store.get(k) ?? null, setItem:(k,v) => store.set(k,v) } };

  // Both types of legacy saves must still open and transfer. Neither legacy
  // setting prevents identifying a batter at any point in an at-bat.
  const record = (state, ...starts) => ({
    state, preAtBatSnapshots:starts.map(stripScoreLog), currentAtBatStartSnapshot:stripScoreLog(state)
  });
  const legacy = newGameWithStarters();
  legacy.ownTeam.battingSide = "bottom";
  legacy.game.gameStarted = true;
  legacy.promptedBatterKeys = ["opponent-1-表-1"];
  assert.ok(saveGame("enabled",record(legacy)));
  assert.ok(saveGame("deferred",{ ...record(legacy),deferOpponentRegistration:true }));
  assert.equal(loadGame("enabled").deferOpponentRegistration,undefined);
  const saved = loadGame("deferred");
  assert.equal(saved.deferOpponentRegistration,true);
  for (const game of [loadGame("enabled"),saved]) {
    const edited = registerOpponentPlayer(game,game.state.opponentOrder[0].rowId,"23","6",[],"opponent","みき");
    assert.equal(edited.record.state.opponentOrder[0].name,"みき");
    assert.equal(edited.record.deferOpponentRegistration,game.deferOpponentRegistration);
  }
  assert.equal(parseGameFile(exportGame("deferred").text).deferOpponentRegistration,true);
  const invalid = JSON.parse(exportGame("deferred").text);
  invalid.record.deferOpponentRegistration = "false";
  assert.throws(() => parseGameFile(JSON.stringify(invalid)));

  for (const team of ["own","opponent"]) {
    const key = team + "Order";
    const start = newGameWithStarters();
    start.ownTeam.battingSide = team === "own" ? "top" : "bottom";
    start.game.gameStarted = true;
    start[key] = prepareForPlay(start.opponentOrder,team);
    const [slot] = start[key];
    const dialog = (mode,extra={}) => renderToStaticMarkup(createElement(PlayerDialog,{
      state:start, mode, ownBatting:team==="own", ...extra
    }));
    const manual = dialog("register");
    for (const label of ["背番号","名前","守備位置","代打を選ぶ"]) assert.ok(manual.includes(label));
    assert.doesNotMatch(manual,/この試合は後で入力|自動確認|スキップ/);
    assert.doesNotMatch(dialog("batter"),/opponent-batter-form/);
    assert.match(dialog("batter",{ pendingBench:start[key][9] }),/スキップ/);
    const apply = (game, number="", field="", name="", history=[]) =>
      registerOpponentPlayer(game,game.state[key][0].rowId,number,field,history,team,name);
    const identity = p => [p.jerseyNumber,p.positionNumber,p.name];

    // Every field can be learned on its own. Keep pitch count and undo state
    // even if the new information arrives several pitches into this plate.
    const pitched = rules.confirmPlateAppearance(rules.applyPitch(start,"looking"));
    for (const number of ["","37"]) for (const field of ["","6"]) for (const name of [""," はる "]) {
      const result = apply(record(pitched),number,field,name,[start]);
      assert.ok(!result.conflict,result.conflict);
      for (const frame of [result.record.state,result.record.currentAtBatStartSnapshot,result.history[0]]) {
        assert.deepEqual(identity(frame[key][0]),[number,field,name.trim()]);
        assert.equal(frame[key][0].rowId,slot.rowId);
        assert.ok(!frame.lineupChanges?.length);
      }
      assert.deepEqual(result.record.state.plate, pitched.plate);
      assert.equal(result.record.state.game.strikes,pitched.game.strikes);
    }
    const named = apply(record(pitched),"","","はる").record;
    const numbered = apply(named,"37").record;
    const known = apply(numbered,"","6").record;
    assert.deepEqual(identity(known.state[key][0]),["37","6","はる"]);
    assert.deepEqual(identity(slot),["","",""]);
    assert.equal(apply(named,"31","9","別人").record,named);
    assert.ok(saveGame(team,known));
    assert.deepEqual(identity(loadGame(team).state[key][0]),["37","6","はる"]);
    assert.deepEqual(identity(parseGameFile(exportGame(team).text).state[key][0]),["37","6","はる"]);

    // A roster match is the same starter, not a substitution or a new row.
    const roster = structuredClone(start);
    const reserve = roster[key][9];
    Object.assign(reserve,{jerseyNumber:"25",name:"ゆう"});
    const reg = opponentRegistration(roster,slot,"25","8",team,"別人");
    assert.equal(reg.knownName,"ゆう");
    assert.ok(reg.warning);
    const before = record(roster);
    assert.equal(apply(before,"25","8","別人").record,before);
    const identified = apply(before,"25","8").record.state;
    assert.equal(identified[key][0].rowId,reserve.rowId);
    assert.deepEqual(identity(identified[key][0]),["25","8","ゆう"]);
    assert.ok(!identified.lineupChanges?.length);
    const anonymous = structuredClone(roster);
    anonymous[key][9].name = "";
    const linked = apply(record(anonymous),"25","8","ゆう").record;
    assert.equal(getStarters(linked,team)[0].name,"ゆう");
    assert.equal(linked.state[key].find(p => p.rowId===slot.rowId).name,"");

    // Full rosters still allow field-only entry and linking an existing player.
    const full = structuredClone(start);
    full[key] = prepareForPlay(newGameWithStarters().ownOrder,team);
    full[key].slice(9).forEach((p,i) => {p.jerseyNumber=String(i+1);});
    assert.ok(opponentRegistration(full,full[key][0],"","",team,"追加").warning);
    assert.ok(!apply(record(full),"","4").conflict);
    assert.ok(!apply(record(full),"1").conflict);

    // The incoming pinch hitter retains their own identity after a late edit.
    const incoming = start[key][9].rowId;
    const ph = rules.selectBenchBatter(start,incoming);
    const single = rules.advanceRunner({...ph,plate:rules.addDelivery(ph)},"batter","hit","8");
    const hit = rules.confirmPlateAppearance({...single,scoreLog:[rules.buildScoreLogEntry(single)]});
    const late = apply(record(hit,start),"18","5","けい",[start,ph,hit]);
    assert.ok(!late.conflict,late.conflict);
    const e = late.record.state.scoreLog[0];
    assert.deepEqual([e.playerRowId,e.playerName,e.jerseyNumber],[incoming,"けい","18"]);
    assert.equal(e.pinchHitFor.playerName,"");
    assert.equal(getStarters(late.record,team)[0].name,"");
    assert.equal(late.history[0][key][0].name,"");
    assert.equal(late.history[1].plate.pinchHit.original.name,"");
    assert.equal(late.history[2].game.runners.first.name,"けい");
    assert.equal(late.record.state.game.runners.first.jerseyNumber,"18");

    // Two successive anonymous substitutions before learning the batting
    // order. Only the last one owns the name supplied with the position.
    const fielding = structuredClone(start);
    fielding.ownTeam.battingSide = team === "own" ? "bottom" : "top";
    const change = (s,i) => {
      const result=previewDefense(s,[{position:"7",rowId:s[key][i].rowId}]);
      assert.equal(result.error,"");
      return result.next;
    };
    const first = change(fielding,9), second = change(first,10);
    const resolved = apply(record(second),"","7","あき",[fielding,first,second]);
    assert.ok(!resolved.conflict,resolved.conflict);
    assert.equal(resolved.record.state[key][0].rowId,start[key][10].rowId);
    assert.deepEqual(resolved.record.state.lineupChanges.map(c=>[c.slot,c.before.playerName,c.after.playerName]),
      [[1,"",""],[1,"","あき"]]);
    assert.deepEqual(resolved.history.map(s=>s[key][0].name),["","","あき"]);
    assert.equal(getStarters(resolved.record,team)[0].name,"");
  }
  console.log("Manual registration passed for both teams, partial fields, substitutions, undo and legacy transfers.");
} finally {
  await vite.close();
}
