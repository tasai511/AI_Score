import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({ configFile:false, server:{ middlewareMode:true, hmr:false, watch:null },
  optimizeDeps:{ noDiscovery:true } });
try {
  const { PlayerDialog } = await vite.ssrLoadModule("/src/App.tsx");
  const { markBatterPrompted, shouldPromptBatter } = await vite.ssrLoadModule("/src/batterPrompts.ts");
  const { newGameWithStarters } = await vite.ssrLoadModule("/src/startingOrder.ts");
  const { saveGame, loadGame, stripScoreLog } = await vite.ssrLoadModule("/src/persistence.ts");
  const { parseGameFile, exportGame } = await vite.ssrLoadModule("/src/gameTransfer.ts");
  const { registerOpponentPlayer } = await vite.ssrLoadModule("/src/starterCorrection.ts");
  const store = new Map();
  globalThis.window = { localStorage:{ getItem:k => store.get(k) ?? null, setItem:(k,v) => store.set(k,v) } };

  const state = newGameWithStarters();
  state.ownTeam.battingSide = "bottom";
  state.game.gameStarted = true;
  const unregistered = structuredClone(state);
  for (const own of [false,true]) for (const practice of [false,true]) {
    for (const jerseyNumber of ["","32"]) for (const positionNumber of ["","6"]) {
      const current = structuredClone(state);
      current.ownTeam.battingSide = own ? "top" : "bottom";
      Object.assign((own ? current.ownOrder : current.opponentOrder)[0],{jerseyNumber,positionNumber});
      const missing = !jerseyNumber || (!positionNumber && !own && !practice);
      assert.equal(shouldPromptBatter(current,practice,false),missing);
      assert.equal(shouldPromptBatter(current,practice,true),missing && (own || practice));
      assert.equal(shouldPromptBatter(markBatterPrompted(current),practice,false),false);
    }
  }

  const render = (options={}) => renderToStaticMarkup(createElement(PlayerDialog,{
    state, mode:"batter", ownBatting:false, forceRegistration:true, toggleOpponentPrompts() {}, ...options
  }));
  const defer = /class="defer-opponent-registration"/;
  const resume = /class="resume-opponent-registration"/;
  const neither = /class="(?:defer|resume)-opponent-registration"/;
  assert.match(render(),defer);
  assert.match(render(),/スキップ/);
  assert.match(render({chooseStarter(){}}),defer);
  assert.doesNotMatch(render({toggleOpponentPrompts:undefined,practiceSkip:true}),neither);
  assert.doesNotMatch(render({ownBatting:true}),neither);
  assert.doesNotMatch(render({mode:"pitcher"}),neither);
  assert.doesNotMatch(render({forceRegistration:false}),neither);
  const manual = {forceRegistration:false,deferOpponentRegistration:true};
  assert.match(render(manual),resume);
  assert.match(render(manual),/register-current/);
  assert.match(render({...manual,chooseStarter(){}}),resume);
  assert.doesNotMatch(render({...manual,pinchBase:"first"}),neither);
  assert.doesNotMatch(render({...manual,pendingBench:state.opponentOrder[9]}),neither);

  // One batter skipped, then the setting is still independent of each plate's undo snapshots.
  const skipped = markBatterPrompted(state);
  assert.equal(skipped,markBatterPrompted(skipped));
  assert.deepEqual(state,unregistered);
  const next = { ...skipped, promptedBatterKeys:[], game:{ ...state.game, battingOrder:2,opponentBattingOrder:2 } };
  assert.ok(shouldPromptBatter(next,false,false));
  const record = { state:next, preAtBatSnapshots:[], currentAtBatStartSnapshot:stripScoreLog(next) };
  assert.ok(saveGame("enabled",record));
  assert.ok(saveGame("deferred",{ ...record,deferOpponentRegistration:true }));
  assert.equal(loadGame("enabled").deferOpponentRegistration,undefined);
  const saved = loadGame("deferred");
  assert.equal(saved.deferOpponentRegistration,true);
  assert.equal(shouldPromptBatter(saved.state,false,saved.deferOpponentRegistration),false);
  assert.equal(parseGameFile(exportGame("deferred").text).deferOpponentRegistration,true);
  const invalid = JSON.parse(exportGame("deferred").text);
  invalid.record.deferOpponentRegistration = "false";
  assert.throws(() => parseGameFile(JSON.stringify(invalid)));

  const edited = registerOpponentPlayer(saved,saved.state.opponentOrder[1].rowId,"23","6").record;
  assert.equal(edited.state.opponentOrder[1].jerseyNumber,"23");
  assert.equal(edited.state.opponentOrder[1].positionNumber,"6");
  assert.equal(edited.deferOpponentRegistration,true);
  assert.equal(edited.state.lineupChanges?.length ?? 0,0);

  const resumed = markBatterPrompted(saved.state);
  assert.ok(saveGame("deferred",{...record,state:resumed}));
  assert.equal(loadGame("deferred").deferOpponentRegistration,undefined);
  assert.equal(shouldPromptBatter(resumed,false,false),false);
  const third = { ...resumed,game:{ ...resumed.game, battingOrder:3,opponentBattingOrder:3 } };
  assert.ok(shouldPromptBatter(third,false,false));
  console.log("Opponent prompts passed for automatic and manual registration, substitutions, practice, resume and transfer.");
} finally {
  await vite.close();
}
