import assert from "node:assert/strict";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const vite = await createServer({ configFile:false,server:{ middlewareMode:true,watch:null,hmr:false },
  optimizeDeps:{ noDiscovery:true } });
try {
  const { arrangeScoreRows } = await vite.ssrLoadModule("/src/scoreRows.ts");
  const { createSample } = await vite.ssrLoadModule("/src/sample.ts");
  const { ScoreGrid } = await vite.ssrLoadModule("/src/App.tsx");
  function check(counts) {
    const groups = counts.map((n, i) => Array.from({length:Math.max(n,3)}, (_,j) =>
      ({player:j<n ? {id:i*100+j} : null})));
    const {slots,extra} = arrangeScoreRows(groups);
    for (const row of [...slots.flat(),...extra]) assert.equal(row.code,row.order+10*row.index);
    assert.ok(slots.every(group => group.length === 3));
    const ids = rows => rows.filter(r => r.player).map(r => r.player.id).sort();
    assert.deepEqual(ids([...slots.flat(),...extra]),ids(groups.flat()));
    return {slots,extra};
  }
  assert.equal(check([4,1,1]).slots[1][2].code,31);
  assert.equal(check([1,1,4]).slots[1][2].order,3);
  assert.equal(check([5,1,1]).extra.length,0);
  assert.equal(check([4,3,3]).extra.length,1);
  assert.deepEqual(check([6,1,1]).slots.flat().filter(r=>r.index>=3).map(r=>r.code),[31,41,51]);
  assert.deepEqual(check([6,2,2]).extra.map(r=>r.code),[51]);
  assert.deepEqual(check([5,5,1,1]).extra, []);
  const {state} = createSample();
  const {PreferencesProvider} = await vite.ssrLoadModule("/src/preferences.tsx");
  for (const teamKey of ["own","opponent"]) {
    const html = renderToStaticMarkup(createElement(PreferencesProvider,null,createElement(ScoreGrid,{state,teamKey,notes:{},inningCount:9,canRedo:()=>false})));
    const body = html.split("<tbody>")[1].split("</tbody>")[0];
    assert.equal(body.match(/<tr[ >]/g).length,27);
    assert.equal(body.match(/rowSpan="3"/gi).length,90);
    if (teamKey === "own") assert.ok(body.includes('aria-label="ST 2-6 T.O."'));
    if (teamKey === "opponent") {
      assert.match(body,/打席前　ピッチャー交代　平良 海馬 → 篠原 響 打席前　守備交代　キャッチャー　小島 大河 → 古賀 悠斗/);
      assert.match(body,/打席前　代打　9番 木下 里都 → 嶋村 麟士朗/);
      assert.match(body,/打席前　代走　大山 悠輔 → 植田 海/);
      const footer = html.split("<tfoot>")[1];
      assert.ok(!footer.includes("extra-player"));
      for (const [old,code,name] of [[26,37,"工藤"],[18,47,"及川"],[28,57,"坂本"]]) {
        assert.match(body,new RegExp('<s class="printed-order">'+old+'</s><span class="written-order">'+code+'</span></td><td[^>]*>'+name));
      }
      console.log("Sample: 26→37, 18→47, 28→57 without extra rows");
    }
  }
} finally { await vite.close(); }
