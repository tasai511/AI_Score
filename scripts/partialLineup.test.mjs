import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ configFile:false, server:{ middlewareMode:true, hmr:false, watch:null },
  optimizeDeps:{ noDiscovery:true } });
try {
  const load = name => vite.ssrLoadModule("/src/" + name + ".ts");
  const setup = await load("startingOrder");
  const rules = await load("scoreRules");
  const { availableBench, currentDefense, formerPlayers, pendingFielders, previewDefense } = await load("defense");
  const { getOpeningOrders, getStarters, starterBench, registerStarterFromBench, registerOpponentPlayer,
    correctCurrentOrder } = await load("starterCorrection");
  const { correctOrderAt, reviseDefense } = await load("orderCorrection");
  const { defenseRevisions } = await load("defenseRevision");
  const { isGameRecord } = await load("validateGameRecord");
  const store = new Map();
  globalThis.window = { localStorage:{ getItem:k => store.get(k) ?? null, setItem:(k,v) => store.set(k,v) } };

  for (const team of ["own", "opponent"]) {
    const key = team + "Order";
    const pitcherKey = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
    const rows = setup.newGameWithStarters().opponentOrder.map(p => ({ ...p, rowId:p.rowId.replace("opponent",team) }));
    rows[0].positionNumber = "8"; // The leadoff batter plays CF. Identity is unknown.
    Object.assign(rows[1], { jerseyNumber:"3", name:"田中" }); // Defensive position still unknown.
    Object.assign(rows[9], { positionNumber:"1", jerseyNumber:"10", name:"高田" });
    Object.assign(rows[10], { positionNumber:"7", jerseyNumber:"7", name:"林" });
    Object.assign(rows[11], { jerseyNumber:"12", name:"松井" });
    const pitcher = rows[9].rowId, left = rows[10].rowId, reserve = rows[11].rowId;
    const setupState = rules.updateLineup(setup.newGameWithStarters(), team, rows, false);
    if (team === "own") {
      assert.ok(setup.saveRoster(setupState));
      assert.ok(setup.saveStartingOrder(setupState));
      const newGame = setup.newGameWithStarters();
      assert.ok(newGame.ownOrder.every(p => !p.positionNumber));
      assert.ok(setup.canLoadStartingOrder(newGame));
      const restored = setup.loadStartingOrder(newGame);
      assert.equal(restored.missing, 0);
      assert.equal(restored.rows[0].positionNumber,"8");
      assert.equal(restored.rows[0].jerseyNumber,"");
      assert.equal(restored.rows[1].rowId,rows[1].rowId);
      assert.equal(restored.rows[1].positionNumber,"");
      assert.equal(restored.rows.find(p => p.rowId === pitcher).positionNumber,"1");
      assert.equal(restored.rows.find(p => p.rowId === left).positionNumber,"7");
      assert.equal(restored.rows.find(p => p.rowId === reserve).positionNumber,"");
      const numbered = setup.enterStarterNumber(restored.rows,6,"10");
      assert.equal(numbered[6].rowId,pitcher);
      assert.equal(numbered[6].positionNumber,"1");
      assert.equal(numbered.filter(p => p.positionNumber === "1").length,1);
    }

    const state = rules.updateLineup(setupState,team,setup.prepareForPlay(rows,team),false);
    state.game.gameStarted = true;
    state.ownTeam.battingSide = team === "own" ? "bottom" : "top";
    const frame = game => {
      const { scoreLog, ...rest } = structuredClone(game);
      return rest;
    };
    const record = { state, preAtBatSnapshots:[], currentAtBatStartSnapshot:frame(state) };
    record.openingOrders = getOpeningOrders(record);
    assert.ok(isGameRecord(record));
    assert.equal(state.game[pitcherKey],"10");
    const defense = currentDefense(state,team);
    assert.equal(defense.fielders["1"].rowId,pitcher);
    assert.equal(defense.fielders["7"].rowId,left);
    assert.deepEqual(defense.battingOrders,{"8":1});
    const draft = state[key].map(p => p.rowId === pitcher ? { ...p, positionNumber:"5" } : p);
    assert.equal(currentDefense(state,team,draft).fielders["1"],undefined);
    assert.equal(currentDefense(state,team,draft).fielders["5"].rowId,pitcher);
    assert.ok(availableBench(state,team).some(p => p.rowId === reserve));
    assert.ok(!availableBench(state,team).some(p => p.rowId === pitcher || p.rowId === left));
    assert.ok(!previewDefense(state,[]).reserves.some(p => p.rowId === pitcher || p.rowId === left));
    assert.ok(starterBench(state,team).some(p => p.rowId === pitcher));
    const batting = { ...state, ownTeam:{ ...state.ownTeam, battingSide: team === "own" ? "top" : "bottom" } };
    assert.equal(rules.selectBenchBatter(batting,pitcher),batting);

    // A player added after first pitch was not a second starting CF.
    const expanded = setup.addReserve(state[key],team);
    expanded.at(-1).name = "森";
    const late = previewDefense({ ...state, [key]:expanded },[{position:"8",rowId:expanded.at(-1).rowId}]);
    assert.equal(late.error,"");
    const starters = getStarters({ ...record, state:late.next },team);
    assert.equal(starters.filter(p => p.positionNumber === "8").length,1);
    assert.equal(starters.find(p => p.name === "森").positionNumber,"");

    const slot = state[key][6].rowId;
    const register = (game,number,position) => registerOpponentPlayer(game,slot,number,position,[],team).record;
    for (const linked of [register(record,"10",""),register(record,"","1"),
      registerStarterFromBench(record,team,slot,pitcher,"").record]) {
      assert.ok(isGameRecord(linked));
      assert.equal(linked.state[key][6].rowId,pitcher);
      assert.equal(linked.state[key][6].positionNumber,"1");
      assert.equal(linked.state[key].filter(p => p.positionNumber === "1").length,1);
      assert.equal(currentDefense(linked.state,team).battingOrders["1"],7);
      assert.equal(linked.state.lineupChanges?.length ?? 0,0);
    }

    const byName = structuredClone(record);
    for (const s of [byName.state,byName.currentAtBatStartSnapshot,byName.openingOrders])
      s[key].find(p => p.rowId === left).jerseyNumber = "";
    const learned = register(byName,"77","7");
    assert.equal(learned.state[key][6].rowId,left);
    assert.equal(learned.state[key][6].jerseyNumber,"77");
    assert.equal(learned.state[key][6].name,"林");

    for (const correct of [correctCurrentOrder, correctOrderAt]) {
      const placed = correct(record,team,state[key].map(p => p.rowId === reserve ? { ...p,positionNumber:"5" } : p));
      assert.ok(!placed.conflict,placed.conflict);
      const placedRows = placed.record.state[key];
      assert.equal(currentDefense(placed.record.state,team).fielders["5"]?.rowId,reserve);
      const inserted = rules.exchangePlayers(placedRows,6,placedRows.findIndex(p => p.rowId === reserve));
      const linked = correct(placed.record,team,rules.assignPosition(inserted,6,"5"));
      assert.ok(!linked.conflict,linked.conflict);
      assert.equal(linked.record.state[key][6].rowId,reserve);
      assert.equal(linked.record.state[key].filter(p => p.positionNumber === "5").length,1);
      assert.equal(linked.record.state.lineupChanges?.length ?? 0,0);
      assert.ok(isGameRecord(linked.record));
    }

    for (const [move,incoming,number] of [[{position:"1",rowId:reserve},reserve,"12"],[{position:"1",swap:"7"},left,"7"]]) {
      const changed = previewDefense(state,[move]);
      assert.equal(changed.error,"");
      const next = { ...record, state:changed.next, currentAtBatStartSnapshot:frame(changed.next) };
      assert.ok(isGameRecord(next));
      assert.equal(currentDefense(next.state,team).fielders["1"]?.rowId,incoming);
      assert.equal(next.state.game[pitcherKey],number);
      assert.ok(pendingFielders(next.state,team).size);
      const moved = next.state[key].map(p => p.rowId === incoming ? { ...p, positionNumber:"4" } : p);
      assert.equal(currentDefense(next.state,team,moved).fielders["1"],undefined);
      assert.equal(currentDefense(next.state,team,moved).fielders["4"]?.rowId,incoming);
      assert.equal(formerPlayers(next.state,team).some(p => p.rowId === pitcher),incoming === reserve);
      let walked = next.state;
      for (let n=0;n<3;n++) walked = rules.confirmPlateAppearance(rules.applyPitch(walked,"ball"));
      const fourth = rules.applyPitch(walked,"ball");
      walked = rules.confirmPlateAppearance({ ...fourth, scoreLog:[rules.buildScoreLogEntry(fourth)] });
      const finished = { ...next, state:walked, preAtBatSnapshots:[frame(next.state)],
        currentAtBatStartSnapshot:frame(walked) };
      const [revision] = defenseRevisions(finished,0);
      assert.equal(currentDefense(revision.before,team).fielders["1"]?.rowId,pitcher);
      assert.equal(currentDefense(revision.after,team).fielders["1"]?.rowId,incoming);
      const undone = reviseDefense(finished,0,revision,revision.before);
      assert.ok(!undone.conflict,undone.conflict);
      assert.equal(currentDefense(undone.record.state,team).fielders["1"]?.rowId,pitcher);
      assert.equal(undone.record.state.lineupChanges?.length ?? 0,0);
      assert.ok(isGameRecord(undone.record));
      const linked = register(next,number,"1");
      assert.ok(isGameRecord(linked));
      assert.equal(linked.state[key][6].rowId,incoming);
      assert.equal(getStarters(linked,team)[6].rowId,incoming === reserve ? pitcher : left);
      assert.equal(currentDefense(linked.state,team).battingOrders["1"],7);
      assert.ok(linked.state.lineupChanges.some(c => c.slot === 7 && c.after.playerRowId === incoming));
    }
  }
  console.log("Partial batting and fielding assignments passed for both teams");
} finally {
  await vite.close();
}
