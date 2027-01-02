import assert from "node:assert/strict";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const vite = await createServer({ configFile:false,server:{ middlewareMode:true,watch:null,hmr:false },
  optimizeDeps:{ noDiscovery:true } });
try {
  const load = name => vite.ssrLoadModule("/src/" + name + ".ts");
  const { replayOrder, replayPlate } = await load("replay");
  const r = await load("scoreRules");
  const { stripScoreLog } = await load("persistence");
  const { initialState } = await load("data");
  const { createSample } = await load("sample");
  const sample = createSample();
  const raw = structuredClone(sample);
  const order = replayOrder(sample);
  const log = sample.state.scoreLog;
  assert.equal(order.length,69);
  assert.equal(replayPlate(sample,-1),undefined);
  assert.equal(replayPlate(sample,log.length),undefined);
  assert.deepEqual(replayOrder({...sample,preAtBatSnapshots:[]}),[]);
  const bases = ["first","second","third"];
  const keyAt = game => bases.map(b => game.runners[b]?.scoreLogKey);
  const visible = new Set();
  let deliveries = 0;
  for (const index of order) {
    const plate = replayPlate(sample,index);
    assert.equal(plate.entry,log[index]);
    assert.equal(plate.steps[0].pitch,0);
    assert.deepEqual(plate.steps[0].marks,[]);
    assert.deepEqual(keyAt(plate.steps[0].state.game),keyAt(sample.preAtBatSnapshots[index].game));
    const final = plate.steps.at(-1);
    const game = final.state.game;
    const after = sample.preAtBatSnapshots[index+1]?.game ?? sample.state.game;
    assert.equal(final.pitch,plate.entry.pitchOwners.length);
    deliveries += final.pitch;
    assert.equal(game.ownScore,after.ownScore);
    assert.equal(game.opponentScore,after.opponentScore);
    if (plate.entry.showInningEndSlash) assert.equal(game.outs,3);
    else {
      assert.equal(game.outs,after.outs);
      assert.deepEqual(keyAt(game),keyAt(after));
    }
    for (const [i,step] of plate.steps.entries()) {
      assert.equal(step.pitch,i);
      for (const cell of [{ entry:plate.entry, marks:step.marks }, ...Object.values(step.runners)]) {
        for (const m of cell.marks) { assert.ok(cell.entry.marks.includes(m)); visible.add(m); }
      }
      if (!i) continue;
      const before = plate.steps[i-1];
      assert.ok(before.marks.every(m => step.marks.includes(m)));
      for (const base of Object.keys(before.runners)) {
        assert.equal(step.runners[base].entry,before.runners[base].entry);
        assert.ok(before.runners[base].marks.every(m => step.runners[base].marks.includes(m)));
      }
    }
  }
  assert.equal(deliveries,301);
  assert.equal(visible.size,log.flatMap(e=>e.marks).length);
  assert.deepEqual(sample,raw);
  const steps = i => replayPlate(sample,i).steps;
  const end = i => steps(i).at(-1);
  const has = (cell,kind,text) => cell.marks.some(m => m.kind === kind && (!text || m.text === text));

  // The second batter walks, goes first to third on the next hit, and only
  // scores when the fourth batter hits a sacrifice fly.
  assert.ok(!has(end(1),"score"));
  assert.equal(end(1).marks.filter(m=>m.kind==="advance").length,1);
  assert.deepEqual(steps(2)[0].runners.first.marks,end(1).marks);
  assert.equal(steps(2)[6].state.game.runners.first.battingOrder,2);
  assert.equal(end(2).state.game.runners.third.battingOrder,2);
  assert.ok(has(end(2).runners.first,"note","(3)"));
  assert.ok(!has(end(2).runners.first,"score"));
  assert.ok(has(end(3).runners.third,"score"));
  assert.equal(end(3).state.game.ownScore,1);
  assert.ok(!has(end(3).runners.first,"note","l"));
  assert.ok(has(end(4).runners.first,"note","l"));
  assert.equal(end(7).label,"5-4-3のダブルプレー");
  assert.equal(end(7).description,undefined);
  assert.equal(end(46).label,"6-4-3のダブルプレー");
  assert.equal(end(46).description,undefined);
  assert.equal(end(7).pitch,1);
  assert.equal(end(7).state.plate.pitches.length,0);
  assert.ok(!has(end(6),"out"));
  assert.ok(has(end(7).runners.first,"out","II"));
  assert.equal(end(17).pitch,3);
  assert.equal(end(17).label,"死球");
  assert.equal(end(17).state.plate.pitches.length,2);
  assert.ok(!has(end(17),"out"));
  const caught = steps(18);
  assert.equal(caught[1].state.game.outs,1);
  assert.ok(!has(caught[1].runners.first,"out"));
  assert.equal(caught[2].state.game.outs,2);
  assert.ok(has(caught[2].runners.first,"fielderOut","CS 2-6"));
  assert.equal(caught[2].state.game.runners.first,null);
  assert.equal(caught.at(-1).state.game.outs,3);
  assert.equal(end(25).state.game.ownScore,3);
  assert.equal(steps(67)[0].state.game.runners.first.jerseyNumber,"62"); // pinch runner
  assert.equal(r.getCurrentBatter(steps(68)[0].state).jerseyNumber,"12"); // pinch hitter
  assert.equal(end(68).state.game.opponentScore,2);
  // A safe single never records a return throw. A scored 5-4-3 on the
  // other hand should show each leg once even with two linked out cells.
  const { ReplayField } = await vite.ssrLoadModule("/src/ReplayField.tsx");
  function field(index, frame = -1) {
    const { entry, steps } = replayPlate(sample,index);
    const step = steps.at(frame);
    const previous = steps[steps.indexOf(step)-1];
    return renderToStaticMarkup(createElement(ReplayField, { entry, step, previous, animate:false }));
  }
  assert.doesNotMatch(field(2,0), /data-flight=/);
  assert.match(field(2), /data-flight="hit"/);
  assert.doesNotMatch(field(2), /data-flight="throw"/);
  assert.equal(field(7).match(/data-flight="throw"/g)?.length,2);
  assert.equal(field(7).match(/data-out="true"/g)?.length,2);
  assert.equal(field(7).match(/data-retired="true"/g)?.length,2);
  assert.match(field(0),/data-retired="true"[^>]*data-box="[^"]+"><img src="assets\/batter-/);
  assert.match(field(8),/data-retired="true"[^>]*><img src="assets\/runner-/);
  assert.doesNotMatch(field(18,1),/data-retired/);
  assert.match(field(18,2),/data-retired="true"[^>]*><img src="assets\/runner-/);
  assert.doesNotMatch(field(18,1), /data-flight="throw"/);
  assert.equal(field(18,2).match(/data-flight="throw"/g)?.length,1);
  assert.match(field(3), /＋1点/);
  assert.equal(field(25).match(/＋1点/g)?.length,2);
  assert.match(field(3), /class="replay-out"[^>]*left:20\.73.*?top:22\.02/);
  assert.match(field(8), /class="replay-out"[^>]*left:72\.80.*?top:60\.36/);
  const foulIndex = steps(17).findIndex(step=>step.label==="ファウル");
  assert.ok(foulIndex>0);
  assert.match(field(17,foulIndex),/data-flight="hit"/);
  assert.doesNotMatch(field(17,foulIndex),/data-flight="throw"/);
  assert.match(steps(32)[0].announcements.join(" "),/ピッチャー交代.*西 勇輝 → 木下 里都/);
  assert.match(steps(38)[0].announcements.join(" "),/代打.*木下 里都 → 嶋村 麟士朗/);
  assert.match(steps(57)[0].announcements.join(" "),/ピッチャー交代.*平良 海馬 → 篠原 響.*守備交代.*小島 大河 → 古賀 悠斗/);
  assert.match(steps(67)[0].announcements.join(" "),/代走.*植田 海/);
  assert.match(steps(0)[0].announcements[0],/バッター.*1番 カナリオ/);
  assert.deepEqual(sample,raw);
  const legacy = structuredClone(sample);
  for (const e of legacy.state.scoreLog) {
    delete e.steps;
    delete e.pitchOwners;
  }
  assert.equal(replayOrder(legacy).reduce((sum,i) => sum+replayPlate(legacy,i).steps.at(-1).pitch,0),301);
  assert.equal(replayPlate(legacy,18).steps[2].label,"盗塁死");

  const begin = () => {
    const start = structuredClone(initialState);
    Object.assign(start.game,{gameStarted:true,inningPlateIndex:0});
    return start;
  };
  const snap = s => structuredClone(stripScoreLog(s));
  const ball = s => r.confirmPlateAppearance(r.applyPitch(s,"ball"));
  const logged = s => {
    const field = r.refreshScoreLogWithRunners(r.classifyCurrentPlay(s));
    return r.confirmPlateAppearance({...field,scoreLog:[...field.scoreLog,r.buildScoreLogEntry(field)]});
  };
  const walk = s => logged(r.applyPitch(ball(ball(ball(s))),"ball"));
  const record = (state,starts) => ({state,preAtBatSnapshots:starts,currentAtBatStartSnapshot:snap(state)});
  const first = begin();
  const on = walk(first);
  const stole = r.confirmPlateAppearance(r.advanceRunner(on,"first","steal"));
  const pick = r.confirmPlateAppearance(r.applyFieldOut(stole,"second","1-4 T.O","second",false,true));
  const game = record(logged(r.applyPitch(pick,"dead")),[snap(first),snap(on)]);
  const timed = replayPlate(game,1).steps;
  assert.deepEqual(timed.map(s=>s.pitch),[0,0,0,1]);
  assert.equal(timed[1].state.game.runners.second.battingOrder,1);
  assert.equal(timed[1].state.game.outs,0);
  assert.equal(timed[2].state.game.outs,1);
  assert.deepEqual(timed.map(s=>s.marks.length),[0,1,2,4]);
  assert.ok(has(timed[1].runners.first,"note","S"));
  assert.ok(!has(timed[1].runners.first,"out"));
  assert.ok(has(timed[2].runners.first,"out"));
  // A walk confirmed in one operation is not a first-pitch advance.
  const four = logged(["ball","ball","ball","ball"].reduce((s,p) => r.applyPitch(s,p),on));
  const forced = replayPlate(record(four,[snap(first),snap(on)]),1).steps;
  assert.deepEqual(forced.map(s=>s.pitch),[0,1,2,3,4]);
  assert.equal(forced[3].state.game.runners.first.battingOrder,1);
  assert.equal(forced[4].state.game.runners.second.battingOrder,1);
  assert.equal(forced[4].state.game.runners.first.battingOrder,2);

  const stealing = r.confirmPlateAppearance(r.advanceRunner(r.applyPitch(on,"ball"),"first","steal"));
  const wp = r.confirmPlateAppearance(r.advanceRunner(r.applyPitch(stealing,"ball"),"second","wild-pitch"));
  const score = r.confirmPlateAppearance(r.advanceRunner(r.applyPitch(wp,"looking"),"third","passed-ball"));
  const scored = replayPlate(record(logged(r.applyPitch(score,"dead")),[snap(first),snap(on)]),1).steps;
  assert.deepEqual(scored.map(s=>s.label),["打席開始","盗塁","暴投","捕逸","死球"]);
  assert.deepEqual(scored.map(s=>s.state.game.ownScore),[0,0,0,1,1]);
  assert.ok(!has(scored[2].runners.first,"score"));
  assert.ok(has(scored[3].runners.first,"score"));
  assert.equal(scored[2].state.game.runners.third.battingOrder,1);
  assert.equal(scored[3].state.game.runners.third,null);
  assert.ok(!has(scored[1].state.scoreLog[0],"note","WP"));

  const third = begin();
  third.game.inning = 7;
  const tied = r.startTieBreak(third);
  const hr = logged(r.applyHomeRun({...tied,plate:r.addDelivery(tied)},"8"));
  const tr = record(hr,[snap(tied),snap(tied),snap(tied)]);
  assert.deepEqual(replayOrder(tr),[2]);
  assert.equal(replayPlate(tr,0),undefined);
  const runners = replayPlate(tr,2).steps;
  const homeRun = renderToStaticMarkup(createElement(ReplayField, {entry:tr.state.scoreLog[2],
    step:runners.at(-1),previous:runners.at(-2),animate:false}));
  assert.equal(homeRun.match(/＋1点/g)?.length,3);
  assert.ok(has(runners[0].runners.first,"note","TR"));
  assert.ok(!has(runners[0].runners.first,"score"));
  assert.equal(runners.at(-1).state.game.ownScore,3);
  assert.ok(has(runners.at(-1).runners.second,"score"));

  const start = begin();
  Object.assign(start.opponentOrder[0],{jerseyNumber:"50",positionNumber:"1"});
  Object.assign(start.opponentOrder[1],{jerseyNumber:"51",positionNumber:"2"});
  start.game.currentOpponentPitcherJerseyNumber = "50";
  const pinch = r.selectBenchBatter(ball(start),start.ownOrder[9].rowId);
  const relief = r.updateLineup(pinch,"opponent",r.changePitcher(pinch.opponentOrder,1));
  const mid = record(logged(r.applyPitch(relief,"dead")),[snap(start)]);
  const sub = replayPlate(mid,0).steps;
  const { explainChanges } = await load("changeNotices");
  const lines = explainChanges(mid.state,0,r.getPitcherChanges(mid.state,"own").get(r.getScoreLogKey(mid.state.scoreLog[0])));
  assert.ok(lines.some(text=>text.startsWith("1球目の後　ピッチャー交代")));
  assert.ok(lines.some(text=>text.startsWith("1球目の後　代打")));
  assert.equal(r.getCurrentBatter(sub[1].state).rowId,start.ownOrder[0].rowId);
  assert.equal(r.getCurrentBatter(sub[2].state).rowId,start.ownOrder[9].rowId);
  assert.ok(!sub[1].announcements);
  assert.match(sub[2].announcements.join(" "),/ピッチャー交代.*代打/);
  assert.equal(sub[1].state.game.currentOpponentPitcherJerseyNumber,"50");
  assert.equal(sub[2].state.game.currentOpponentPitcherJerseyNumber,"51");
  assert.deepEqual(sub[2].state.plate.pitchOwners,["50","51"]);
  assert.equal(sub[2].state.opponentOrder[1].positionNumber,"1");
  console.log("Replay passed all 69 sample plates and 301 pitches, between-pitch plays, tie-break and substitutions.");
} finally {
  await vite.close();
}
