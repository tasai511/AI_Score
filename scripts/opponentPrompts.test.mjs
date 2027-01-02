import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({ configFile:false, server:{ middlewareMode:true, hmr:false, watch:null },
  optimizeDeps:{ noDiscovery:true } });
try {
  const { BatterPopup } = await vite.ssrLoadModule("/src/BatterPopup.tsx");
  const { PlayerDialog, MissingBatterInfo } = await vite.ssrLoadModule("/src/App.tsx");
  const { newGameWithStarters, prepareForPlay } = await vite.ssrLoadModule("/src/startingOrder.ts");
  const { saveGame, loadGame, stripScoreLog } = await vite.ssrLoadModule("/src/persistence.ts");
  const { parseGameFile, exportGame } = await vite.ssrLoadModule("/src/gameTransfer.ts");
  const { correctCurrentOrder, opponentRegistration, registerOpponentPlayer, getStarters } = await vite.ssrLoadModule("/src/starterCorrection.ts");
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
    const popup = (register,state=start) => renderToStaticMarkup(createElement(BatterPopup,{state,register}));
    const icons = player => renderToStaticMarkup(createElement(MissingBatterInfo,{player,slot:1}));
    assert.match(icons(slot),/背番号・名前・守備位置・打席/);
    const onlyBox = {...slot, name:"みき",jerseyNumber:"31",positionNumber:"7"};
    assert.match(icons(onlyBox),/1番の打席をオーダーで入力/);
    assert.match(icons(slot),/combined-player.*#.*<svg.*未登録/);
    assert.match(icons({...slot,jerseyNumber:"20"}),/missing-name.*<svg.*名無し/);
    assert.equal(icons(onlyBox).match(/data-known="true"/g).length,3);
    for (const batterBox of ["right","left"]) {
      const full=icons({...onlyBox,batterBox});
      assert.equal(full.match(/data-known="true"/g).length,4);
      assert.doesNotMatch(full,/data-missing|未登録|名無し/);
      assert.match(full,/登録情報を確認・編集/);
    }
    const manual = popup(true);
    assert.match(manual,/1番の打席　？/);
    assert.deepEqual(["unknown","right","left"].map(rules.nextBox),["right","left","unknown"]);
    assert.match(manual,/1番　オーダー/);
    assert.match(manual,/data-selected="true"/);
    assert.match(manual,/1番の背番号/);
    assert.doesNotMatch(manual,/代打を選ぶ/);
    for (let n=1; n<=9; n++) {
      const frame=structuredClone(start);
      frame.game.battingOrder=n;
      const html=popup(true,frame);
      assert.equal(html.match(/の背番号"/g).length,1);
      assert.equal(html.match(/の名前"/g).length,1);
      assert.equal(html.match(/の打席　/g).length,1);
      assert.doesNotMatch(html,/data-batting-grip|控え選手を追加|控えに戻す|交代済み|解除/);
      assert.match(html,/打順表（固定）/);
      assert.match(html,new RegExp('data-slot="'+n+'"[^>]*data-selected="true"'));
      assert.match(html,new RegExp('data-selected="true"><span class="setup-slot"><b>'+n+'</b></span><label[^>]*><span[^>]*>#</span><input[^>]*aria-label="'+n+'番の背番号"'));
    }
    const occupied = structuredClone(start);
    occupied[key][1].positionNumber = "4";
    assert.match(popup(true,occupied), /<button[^>]*disabled=""[^>]*data-defense-position="4"/);
    const initialRows=structuredClone(start[key]);
    Object.assign(initialRows[0],{name:"みき",jerseyNumber:"31",positionNumber:"7"});
    const corrected=correctCurrentOrder(record(start),team,initialRows);
    assert.ok(!corrected.conflict,corrected.conflict);
    assert.equal(corrected.record.state[key][0].name,"みき");
    assert.ok(!corrected.record.state.lineupChanges?.length);
    assert.ok(!corrected.record.state.plate.pinchHit);
    const pinch = popup(false);
    assert.match(pinch,/新しい代打の名前/);
    assert.match(pinch,/新しい代打の背番号/);
    assert.match(pinch,/新しい代打を選択/);
    assert.doesNotMatch(pinch,/batter-dialog-panel|opponent-batter-form/);
    assert.match(dialog("batter",{pinchBase:"first",pendingBench:start[key][9]}),/スキップ/);
    for(const jersey of ["","52"]) for(const name of [""," なお "]) {
      const id=start[key][9].rowId;
      const next=rules.selectBenchBatter(start,id,jersey,{name,batterBox:"left"});
      assert.deepEqual([next[key][0].rowId,next[key][0].jerseyNumber,next[key][0].name,next[key][0].batterBox],[id,jersey,name.trim(),"left"]);
      assert.equal(next.plate.pinchHit.original.rowId,slot.rowId);
      assert.equal(rules.selectBenchBatter(next,slot.rowId).plate.pinchHit,undefined);
    }
    const listed=structuredClone(start);
    Object.assign(listed[key][9],{jerseyNumber:"33",name:"ゆう"});
    assert.match(popup(false,listed),/class="setup-reserve reserve-edit pinch-choice"[^>]*>[^]*ゆう/);
    assert.equal(rules.selectBenchBatter(listed,listed[key][10].rowId,"33",{name:"",batterBox:"right"}),listed);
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
