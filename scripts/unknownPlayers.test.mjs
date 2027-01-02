import assert from "node:assert/strict";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const vite = await createServer({ configFile:false,server:{ middlewareMode:true,watch:null,hmr:false },
  optimizeDeps:{ noDiscovery:true } });
try {
  const { ScoreGrid } = await vite.ssrLoadModule("/src/App.tsx");
  const {PreferencesProvider} = await vite.ssrLoadModule("/src/preferences.tsx");
  const r = await vite.ssrLoadModule("/src/scoreRules.ts");
  const { newGameWithStarters } = await vite.ssrLoadModule("/src/startingOrder.ts");
  const { previewDefense } = await vite.ssrLoadModule("/src/defense.ts");
  const { PitchTable } = await vite.ssrLoadModule("/src/App.tsx");
  const grid = state => renderToStaticMarkup(createElement(PreferencesProvider,null,
    createElement(ScoreGrid,{state,teamKey:"opponent",notes:{},inningCount:7,canRedo:()=>false})));
  const pitchTable = state => renderToStaticMarkup(createElement(PitchTable,{
    state,defense:"opponent",inningCount:7,totals:r.pitchingTotals(state,"own"),slots:6}));
  const start = newGameWithStarters();
  start.game.gameStarted = true;
  const unknown = grid(start);
  assert.equal(unknown.match(/不明選手\d+/g).length,9);
  for (const col of ["box","position-cell"])
    assert.equal(unknown.split('class="output-col-'+col+'">？</td>').length-1,9);
  const finish = s => r.confirmPlateAppearance({...s,scoreLog:[...s.scoreLog,r.buildScoreLogEntry(s)]});
  const pitch = (s,n) => r.applyPitch(s,n);
  function change(s,move) {
    const d = previewDefense(s,[{position:"1",...move}]);
    assert.equal(d.error,"");
    return d.next;
  }
  for (const linked of [false,true]) {
    const game = structuredClone(start);
    if (linked) game.opponentOrder[0].positionNumber="1";
    const mid = change(pitch(game,"looking"),{rowId:game.opponentOrder[9].rowId});
    const saved = finish(pitch(pitch(mid,"looking"),"swinging"));
    const next = change(saved,{rowId:game.opponentOrder[10].rowId});
    const end = finish(pitch(next,"dead"));
    const totals = r.pitchingTotals(JSON.parse(JSON.stringify(end)),"own");
    assert.deepEqual([...totals.rows.values()].map(p=>[p.total,p.outs,p.strikeouts,p.hbp]),
      [[1,0,0,0],[2,1,1,0],[1,0,0,1]]);
    assert.equal(totals.rows.get(r.activePitcherKey(end)).total,1);
    const names = pitchTable(end).match(/不明選手\d+/g);
    assert.equal(new Set(names).size,3);
    if (linked) for (const name of names) assert.ok(grid(end).includes(">"+name+"<"));
    assert.ok(!JSON.stringify(end).includes("不明選手"));
    const walk = finish(pitch(pitch(change(pitch(pitch(game,"ball"),"ball"),
      {rowId:game.opponentOrder[9].rowId}),"ball"),"ball"));
    assert.deepEqual([...r.pitchingTotals(walk,"own").rows.values()].map(p=>[p.total,p.walks]),[[2,1],[2,0]]);
  }
  const swap = change(pitch(start,"looking"),{swap:"8"});
  const back = change(pitch(swap,"looking"),{swap:"8"});
  assert.deepEqual([...r.pitchingTotals(finish(pitch(back,"swinging")),"own").rows.values()].map(p=>p.total),[2,1]);
  console.log("Unknown batting sides, score labels, pitching changes and returns passed");

  const {enterStarterNumber, prepareForPlay} = await vite.ssrLoadModule("/src/startingOrder.ts");
  const {correctCurrentOrder} = await vite.ssrLoadModule("/src/starterCorrection.ts");
  const {stripScoreLog, saveGame, loadGame} = await vite.ssrLoadModule("/src/persistence.ts");
  const store = new Map();
  globalThis.window = {localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}};
  for (const team of ["own","opponent"]) {
    const state = newGameWithStarters();
    const key = team + "Order";
    state[key] = prepareForPlay(state.opponentOrder,team);
    state[key][0].jerseyNumber = "2";
    const entered = enterStarterNumber(state[key],1,"２０");
    assert.equal(entered[1].jerseyNumber,"20");
    assert.equal(entered[0].jerseyNumber,"2");
    state.game.gameStarted = true;
    const result=correctCurrentOrder({state,preAtBatSnapshots:[],currentAtBatStartSnapshot:stripScoreLog(state)},team,entered);
    assert.ok(!result.conflict,result.conflict);
    assert.ok(saveGame(team,result.record));
    assert.equal(loadGame(team).state[key][1].jerseyNumber,"20");
    assert.equal(loadGame(team).state[key][0].jerseyNumber,"2");
  }
  console.log("Jersey numbers 2 and 20 survived edits and reloads for both teams");
} finally { await vite.close(); }
