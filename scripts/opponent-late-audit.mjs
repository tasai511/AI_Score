// Paired seven-inning acceptance test: one fully known opponent and one
// progressively registered opponent. The score and event history must match.
// --both-bench runs the same games with both starting lineups initially empty.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import ts from 'typescript';

const modules=new Map();
async function load(name){
 const path=new URL('../src/'+name+'.ts',import.meta.url);
 const {outputText}=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2020},fileName:path.pathname});
 const linked=outputText.replace(/from "(\.\/\w+)"/g,(_,dep)=>'from "'+modules.get(dep)+'"');
 const url='data:text/javascript;base64,'+Buffer.from(linked+'\n//# sourceURL='+path.pathname+'.js').toString('base64');
 modules.set('./'+name,url);
 return import(url);
}
const {initialState}=await load('data');
const r=await load('scoreRules');
const {previewDefense,pendingFielders,availableBench,observeUnlinkedOpponentPitcher,observeUnlinkedPitcher}=await load('defense');
const {defenseRevisions}=await load('defenseRevision');
const {reviseDefense}=await load('orderCorrection');
const {getStarters,correctStarters,registerOpponentPlayer,opponentRegistration,editPlayerInfo,
  registerStarterFromBench,starterBench}=await load('starterCorrection');
await load('sample');
const {stripScoreLog,saveGame,loadGame}=await load('persistence');
const {isGameRecord}=await load('validateGameRecord');
const {parseGameFile,exportGame}=await load('gameTransfer');
const {newGameWithStarters,prepareForPlay}=await load('startingOrder');
const bothBench=process.argv.includes('--both-bench');
const evidence=process.env.DREAM_SCORE_AUDIT_DIR;
if(evidence)mkdirSync(evidence,{recursive:true});
const clone=structuredClone;
const snap=s=>clone(stripScoreLog(s));
const num=id=>String(30+Number(id.split('-').at(-1)));
const name=i=>'相手選手'+(i+1);
const scrub=x=>JSON.parse(JSON.stringify(x));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
let pos= ['6','2','8','1','5','3','7','4','9'];
const cases=[
 {name:'対照：交代なし・最後に全登録',kind:'control',side:'top',rate:0},
 {name:'交代なし・部分登録、守備後判明',kind:'control',side:'bottom',rate:.7},
 {name:'初回から未登録守備の交換・代打代走',kind:'swap',side:'top',rate:.45},
 {name:'同上・自チーム後攻',kind:'swap',side:'bottom',rate:.45},
 {name:'未登録投手を途中交代・複数継投',kind:'pitch',side:'top',rate:.55},
 {name:'未登録投手を途中交代・複数継投（後攻）',kind:'pitch',side:'bottom',rate:.55},
 {name:'守備交代→代打代走・入替複数・最後まで未登録',kind:'mixed',side:'top',rate:0},
 {name:'守備交代→代打代走・部分判明',kind:'mixed',side:'bottom',rate:.65},
 {name:'途中出場後に初めて番号・守備判明',kind:'reserve',side:'top',rate:.8},
 {name:'途中出場後に初めて番号・守備判明（後攻）',kind:'reserve',side:'bottom',rate:.8},
 {name:'既知・未知の混在守備交換',kind:'mixed',side:'top',rate:.85},
 {name:'番号のみ判明した投手の直接交代',kind:'direct',side:'top',rate:.3},
];
function rng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32}}
function order(s){return s.opponentOrder.slice(0,9).map(p=>[p.jerseyNumber,p.positionNumber,p.name]);}
function ownNine(s){return s.ownOrder.slice(0,9).map(p=>[p.rowId,p.jerseyNumber,p.positionNumber,p.name,p.batterBox]);}
function bareOrder(s){return s.opponentOrder.slice(0,9).map(p=>[p.jerseyNumber,p.positionNumber]);}
function info(p){return p&&[p.jerseyNumber,p.positionNumber,p.playerName]}
function events(s){
 return (s.lineupChanges??[]).filter(c=>c.team==='opponent').map(c=>({
  at:c.at,slot:c.slot,pitch:c.defense?.pitch??null,base:c.pinchRun?.base??null,
  before:info(c.before),after:info(c.after),pending:!!c.pendingId
 })).sort((a,b)=>a.at-b.at||((a.pitch??-1)-(b.pitch??-1))||a.slot-b.slot);
}
function keySummary(e){return {key:r.getScoreLogKey(e),batter:info(e),pinch:info(e.pinchHitFor)??null,pitches:e.pitchOwners,
 outs:e.marks.filter(m=>m.kind==='out').map(m=>m.outPitcher),marks:e.marks.map(({outPitcher,...m})=>m),hitType:e.hitType}}
function stateSummary(state){const {game}=state;return [game.inning,game.half,game.balls,game.strikes,game.outs,game.ownScore,game.opponentScore,game.battingOrder,game.ownBattingOrder,game.opponentBattingOrder]}
function rowStats(s,team){return [...r.pitchingTotals(s,team).rows.entries()].sort(([a],[b])=>a.localeCompare(b))}
function lineupHistory(s){
 return Array.from({length:9},(_,i)=>r.getBatterHistory(s.scoreLog,'opponent',i+1,s.lineupChanges,s).players.map(p=>({player:p.jerseyNumber,positions:p.positions,fieldedAt:p.fieldedAt??[],stats:r.playerBattingTotals(s.scoreLog,p,s.lineupChanges)})));
}
function rec(s){
 let start=snap(s);return {state:s,openingOrders:clone({ownOrder:s.ownOrder,opponentOrder:s.opponentOrder}),preAtBatSnapshots:[],currentAtBatStartSnapshot:start};
}
function start(config,known){
 const s=bothBench&&!known?newGameWithStarters():clone(initialState);
 s.ownTeam.battingSide=config.side;
 if(bothBench){
  s.ownOrder=prepareForPlay(s.ownOrder,'own');
  s.opponentOrder=prepareForPlay(s.opponentOrder,'opponent');
 }
 s.opponentOrder=s.opponentOrder.map((p,i)=>({...p,battingOrder:i<9?String(i+1):'',...(known&&i<9?{positionNumber:pos[i],jerseyNumber:num(p.rowId),name:name(i)}:{})}));
 s.game.gameStarted=true;return rec(s);
}
function capture(g){if(!g.state.plate.confirmedPlayCount&&!g.state.plate.pitches.length&&!g.state.plate.result)
 g.currentAtBatStartSnapshot=snap(g.state);}
function commit(g,play){
 const {state}=g; capture(g);
 const proposed=play(state);
 const withRunners=r.refreshScoreLogWithRunners(proposed);
 const ends=r.isCurrentBatterPlateAppearanceComplete(withRunners)||withRunners.game.outs>=3;
 const log=ends?[...withRunners.scoreLog,r.buildScoreLogEntry(proposed)]:withRunners.scoreLog;
 g.state=r.confirmPlateAppearance({...withRunners,scoreLog:log});
 if(ends){g.preAtBatSnapshots.push(g.currentAtBatStartSnapshot);g.currentAtBatStartSnapshot=snap(g.state)}
 return g;
}
function setDefense(g,moves){
 const d=previewDefense(g.state,moves);if(d.error||d.next===g.state) return d.error||'no change';
 g.state=d.next;if(!g.state.plate.confirmedPlayCount&&!g.state.plate.pitches.length)g.currentAtBatStartSnapshot=snap(g.state);
 return '';
}
function roundtrip(g){return parseGameFile(JSON.stringify({format:'dream-score',version:1,record:g}));}
const storage=new Map();globalThis.window={localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}};
function run(config,seed){
 const rand=rng(seed);if(config.positions)pos=config.positions;let truth=start(config,true),late=start(config,false);
 const issues=[], actions=[], counts={pitch:0,PA:0,opponentPA:0,PH:0,PR:0,defense:0,pitchChange:0,reg:0,reloads:0};
 const fail=(type,detail)=>{if(!issues.some(i=>i.type===type))issues.push({type,...detail});};
 const mark=(type,detail)=>actions.push({at:truth.state.scoreLog.length,inning:truth.state.game.inning,half:truth.state.game.half,type,...detail});
 // A team defending first can identify its pitcher before knowing the batting
 // order. Register each starter through the same picker as their first at-bat.
 function observeOwnTeam(){
  if(r.getBattingTeamKey(late.state)!=='own'){
   if(!late.state.game.currentPitcherJerseyNumber)
    late.state=observeUnlinkedPitcher(late.state,'own',r.pitcherNumber(truth.state));
   return;
  }
  const i=late.state.game.battingOrder-1,slot=late.state.ownOrder[i];
  if(slot.name||slot.jerseyNumber)return;
  const starter=truth.state.ownOrder[i];
  const choice=starterBench(late.state,'own').find(p=>p.rowId===starter.rowId);
  if(!choice)throw Error('Own starter missing from bench at slot '+(i+1));
  const picked=registerStarterFromBench(late,'own',slot.rowId,choice.rowId,starter.positionNumber);
  if(picked.conflict)throw Error(picked.conflict);
  late=picked.record;
  counts.ownStarters=(counts.ownStarters??0)+1;
  mark('register own starter',{slot:i+1,id:choice.rowId});
 }
 function pair(play){
  if(bothBench)observeOwnTeam();
  const before=truth.state.scoreLog.length;commit(truth,play);commit(late,play);
  counts.pitch++;if(truth.state.scoreLog.length>before){counts.PA++;if(truth.state.scoreLog.at(-1).teamKey==='opponent')counts.opponentPA++;}
  if(!same(stateSummary(truth.state),stateSummary(late.state)))fail('GAME_STATE_CHANGED',{at:before,expected:stateSummary(truth.state),actual:stateSummary(late.state)});
 }
 function pitch(type){pair(s=>r.applyPitch(s,type))}
 function hr(){pair(s=>r.applyHomeRun({...s,plate:r.addDelivery(s)},'8'))}
 function hit(){pair(s=>r.advanceRunner({...s,plate:r.addDelivery(s)},'batter','hit','7'))}
 function walk(){for(let i=0;i<4;i++)pitch('ball')}
 function strikeout(){while(truth.state.game.strikes<2)pitch('looking');pitch('swinging')}
 function ground(){pair(s=>r.applyFieldOut({...s,plate:r.addDelivery(s)},'batter','6-3','first'))}
 function reserveId(){const used=new Set((truth.state.lineupChanges??[]).flatMap(c=>[c.before.playerRowId,c.after.playerRowId]));for(const e of truth.state.scoreLog){used.add(e.playerRowId);if(e.pinchHitFor)used.add(e.pinchHitFor.playerRowId)}
  return truth.state.opponentOrder.slice(9).find(p=>!p.jerseyNumber&&!used.has(p.rowId))?.rowId;}
 function register(slot,number=true,position=true){
  const t=truth.state.opponentOrder[slot],p=late.state.opponentOrder[slot];
  const n=number?t.jerseyNumber:'',f=position?t.positionNumber:'';
  if((!n||p.jerseyNumber===n)&&(!f||p.positionNumber===f))return;
  const reg=opponentRegistration(late.state,p,n,f);
  if(reg.warning){
   if(reg.needsPosition && n && !f && p.jerseyNumber && p.jerseyNumber!==n){
    // The batting slot is known but the new defender's slot isn't. Do not
    // guess or overwrite a prior player; the final order must still match.
    const result=registerOpponentPlayer(late,p.rowId,n,f);
    if(result.record!==late)fail('AMBIGUOUS_REGISTRATION_OVERWROTE_PLAYER',{slot:slot+1,n,f});
    mark('registration deferred',{slot:slot+1,n,f,reason:reg.warning});return;
   }
   fail('REGISTRATION_REJECTED',{at:truth.state.scoreLog.length,slot:slot+1,entered:[n,f],existing:[p.jerseyNumber,p.positionNumber],reason:reg.warning});mark('registration rejected',{slot:slot+1,n,f,reason:reg.warning});return;
  }
  const result=registerOpponentPlayer(late,p.rowId,n,f);
  late=result.record;counts.reg++;mark('register',{slot:slot+1,n,f});
  const after=late.state.opponentOrder[slot];
  if((n&&after.jerseyNumber!==n)||(f&&after.positionNumber!==f))fail('REGISTRATION_WRONG_PLAYER',{at:truth.state.scoreLog.length,slot:slot+1,expected:[n,f],actual:[after.jerseyNumber,after.positionNumber]});
 }
 function seePitcher(n){
  // App.setOpponentPitcher: if batting slot is unknown, store just the observed number;
  // if linked and unnumbered, use player-info edit; do not invent a batting slot.
  const s=late.state,p=s.opponentOrder.find(p=>p.positionNumber==='1');
  const active=[...pendingFielders(s,'opponent').values()].find(p=>p.positionNumber==='1');
  if(!p){
   const player=s.opponentOrder.find(p=>p.jerseyNumber===n);
   if(!player&&active?.playerRowId&&!active.jerseyNumber)late=editPlayerInfo(late,'opponent',active.playerRowId,'jerseyNumber',n).record;
   else if(!player||s.opponentOrder.indexOf(player)>=9)late.state=observeUnlinkedOpponentPitcher(s,n);
   else if(!player.positionNumber&&(!s.game.currentOpponentPitcherJerseyNumber||s.game.currentOpponentPitcherJerseyNumber===n))late=registerOpponentPlayer(late,player.rowId,n,'1').record;
   else {late.state=r.updateLineup(s,'opponent',r.changePitcher(s.opponentOrder,s.opponentOrder.indexOf(player)));}
  }else if(!p.jerseyNumber&&!s.opponentOrder.some(x=>x.jerseyNumber===n))late=editPlayerInfo(late,'opponent',p.rowId,'jerseyNumber',n).record;
  else if(p.jerseyNumber===n){}else {
   let existing=s.opponentOrder.findIndex(x=>x.jerseyNumber===n);
   let rows=s.opponentOrder;
   if(existing<0){existing=rows.findIndex((x,i)=>i>=9&&!x.jerseyNumber&&!x.name&&!x.positionNumber);if(existing>=0)rows=rows.map((x,i)=>i===existing?{...x,jerseyNumber:n}:x);}
   if(existing>=0)late.state=r.updateLineup(s,'opponent',r.changePitcher(rows,existing));
  }
  mark('see pitcher',{number:n});
 }
 function defense(moves){
  const b=truth.state.opponentOrder.find(p=>p.positionNumber==='1')?.jerseyNumber;
  let t=setDefense(truth,moves),l=setDefense(late,moves);
  mark('defense',{moves,error:l||undefined});counts.defense++;
  if(t)throw Error('invalid truth move '+t+JSON.stringify(moves));
  if(l)fail('DEFENSE_ACTION_REJECTED',{at:truth.state.scoreLog.length,moves,error:l});
  if(b!==truth.state.opponentOrder.find(p=>p.positionNumber==='1')?.jerseyNumber)counts.pitchChange++;
 }
 function swap(a,b){defense([{position:String(a),swap:String(b)}])}
 function sub(field,known=true){const id=reserveId();if(!id)return;const n=known?num(id):undefined;
  if(known)defense([{position:String(field),rowId:id,jerseyNumber:n}]);
  else {let t=setDefense(truth,[{position:String(field),rowId:id,jerseyNumber:num(id)}]);let l=setDefense(late,[{position:String(field),rowId:id}]);
    if(t)throw Error('truth invalid '+t);counts.defense++;counts.pitchChange+=Number(field===1);mark('defense unknown reserve',{field,id,error:l||undefined});if(l)fail('DEFENSE_ACTION_REJECTED',{at:truth.state.scoreLog.length,field,id,error:l});}
 }
 // Two successive reserves occupy the same defending position. Masks
 // 0=neither, 1=number only, 2=name only, 3=both; later learn each identity.
 function reserveChain(field,mask){
  const id=reserveId();if(!id)throw Error('missing distinct reserve');
  const jerseyNumber=num(id),name='控え選手'+jerseyNumber;
  const choices=previewDefense(late.state,[]).reserves;
  if(!choices.some(p=>p.rowId===id))fail('FRESH_RESERVE_UNAVAILABLE',{id,field,mask});
  const t=setDefense(truth,[{position:String(field),rowId:id,jerseyNumber,name}]);
  const l=setDefense(late,[{position:String(field),rowId:id,...(mask&1?{jerseyNumber}:{}),...(mask&2?{name}:{})}]);
  if(t)throw Error('truth chain invalid '+t);
  counts.defense++;counts.pitchChange+=Number(field===1);
  mark('reserve chain',{field,id,mask,name,number:jerseyNumber,error:l||undefined});
  if(l)fail('DEFENSE_ACTION_REJECTED',{id,field,mask,error:l});
  const rows=late.state.opponentOrder,person=rows.find(p=>p.rowId===id);
  if(!person||person.name!==(mask&2?name:'')||person.jerseyNumber!==(mask&1?jerseyNumber:''))
    fail('RESERVE_REGISTRATION_WRONG',{id,mask,actual:person});
  const previous=actions.filter(a=>a.type==='reserve chain').slice(0,-1);
  for(const a of previous){
    if(a.id===id)fail('ANONYMOUS_RESERVE_REUSED',{id,field});
    if(!rows.some(p=>p.rowId===a.id))fail('PREVIOUS_RESERVE_LOST',{id:a.id,field});
    const former=rows.find(p=>p.rowId===a.id);
    if(former&&!former.name&&!former.jerseyNumber&&(previewDefense(late.state,[]).reserves.some(p=>p.rowId===a.id)||availableBench(late.state,'opponent').some(p=>p.rowId===a.id)))
      fail('USED_ANONYMOUS_RESERVE_AVAILABLE',{id:a.id,field});
  }
 }
 function pinch(kind,known=true){
  const id=reserveId();if(!id)return;const n=num(id);
  let a=truth.state,b=late.state;
  if(kind==='PH'){truth.state=r.selectBenchBatter(a,id,n);late.state=r.selectBenchBatter(b,id,known?n:undefined);counts.PH++;}
  else{truth.state=r.selectBenchRunner(a,'first',id,n);late.state=r.selectBenchRunner(b,'first',id,known?n:undefined);counts.PR++;
   for(const g of [truth,late])if(!g.state.plate.confirmedPlayCount&&!g.state.plate.pitches.length)g.currentAtBatStartSnapshot=snap(g.state);}
  mark(kind,{id,number:known?n:''});
  if(truth.state===a)throw Error('truth pinch not applied');
  if(late.state===b)fail('PINCH_ACTION_REJECTED',{at:truth.state.scoreLog.length,kind,id});
 }
 let nextOwn=0,nextOpponent=0;
 try{
 for(let half=0;half<14;half++){
  const batting=r.getBattingTeamKey(truth.state);const opp=batting==='opponent';const h=opp?++nextOpponent:++nextOwn;
  if(!opp){
   if(h===1){
    if(config.kind!=='control'&&config.kind!=='swap'&&config.kind!=='mixed' ||config.rate>.5)seePitcher(truth.state.opponentOrder.find(p=>p.positionNumber==='1').jerseyNumber);
    if(['swap','mixed'].includes(config.kind))swap(3,5);
    if(config.kind==='reserve')sub(7,false);
    if(config.kind==='reserveChain'){if(config.chainField===1)pitch('ball');reserveChain(config.chainField,config.reserveMasks[0]);}
    if(config.kind==='pitch'){pitch('ball');sub(1,false);seePitcher(truth.state.opponentOrder.find(p=>p.positionNumber==='1').jerseyNumber);}
    if(config.kind==='direct'){
     pitch('ball');const id=reserveId(),n=num(id);setDefense(truth,[{position:'1',rowId:id,jerseyNumber:n}]);seePitcher(n);counts.pitchChange++;
    }
   }
   if(h===2&&config.kind==='reserveChain'){if(config.chainField===1)pitch('ball');reserveChain(config.chainField,config.reserveMasks[1]);}
   if(h===2&&['swap','mixed','pitch','reserve'].includes(config.kind)){pitch('ball');swap(1,8);}
   if(h===3&&['mixed','reserve','pitch'].includes(config.kind)){sub(5,true);}
   if(h===4&&['swap','mixed','pitch'].includes(config.kind)){swap(2,6);swap(3,9);}
   if(h===5&&['mixed','pitch'].includes(config.kind)){pitch('looking');sub(1,true);}
   if(h===6&&['swap','mixed','reserve'].includes(config.kind)){swap(4,7);}
  }
  const battingSlot=()=>truth.state.game.battingOrder-1;
  const observe=()=>{if(opp&&rand()<config.rate){const q=rand();register(battingSlot(),q<.8,q>.2);}};
  observe();
  // The first hitter reaches base, allowing PR and subsequent scoring before the inning ends.
  if(opp&&h===2&&config.kind!=='control')pinch('PH',true);
  if(truth.state.game.balls===0&&truth.state.game.strikes===0) { if(config.varied?rand()<.5:h%2)walk();else hit(); }
  else {while(truth.state.game.balls<3)pitch('ball');pitch('ball');}
  if(opp&&[1,3].includes(h)&&config.kind!=='control')pinch('PR',h!==1||config.kind!=='reserve');
  if(truth.state.game.runners.first){pair(s=>r.advanceRunner(s,'first','steal'));}
  observe();
  if(opp&&h===4&&config.kind!=='control'){pitch('looking');pitch('looking');pinch('PH',false);pitch('swinging');observe();}
  if(config.varied&&rand()<.5)hit();else hr();
  observe();
  if(config.varied?rand()<.5:h%2)ground();else strikeout();
  observe();
  while(truth.state.game.outs!==0){strikeout();if(truth.state.game.outs)observe();}
  if(half===4||half===9){
   try{late=roundtrip(late);counts.reloads++;}catch(e){fail('MIDGAME_TRANSFER_INVALID',{half,error:e.message});}
  }
 }
 truth.state={...truth.state,game:{...truth.state.game,gameEnded:true}};late.state={...late.state,game:{...late.state.game,gameEnded:true}};
 // Resolve substitute jersey numbers that can be read from the actual players before correcting starters.
 // Do not use hidden truth to repair an unlinked defensive slot: only identify known reserve rowIds by their observed jersey.
 // For a still-anonymous PH/PR, its roster row is known from the substitution input; identify via the normal player-info edit.
 for(const a of actions.filter(a=>['PH','PR','defense unknown reserve','reserve chain'].includes(a.type)&&a.id)){
   const p=late.state.opponentOrder.find(p=>p.rowId===a.id);
   if(p&&!p.jerseyNumber)late=editPlayerInfo(late,'opponent',p.rowId,'jerseyNumber',num(a.id)).record;
   if(p&&a.type==='reserve chain'&&!p.name)late=editPlayerInfo(late,'opponent',p.rowId,'name',a.name).record;
 }
 const finalRows=getStarters(late,'opponent').map((p,i)=>i<9?{...p,jerseyNumber:String(31+i),name:name(i),positionNumber:pos[i]}:p);
 const before=clone(late),input=late;
 const result=correctStarters(late,'opponent',finalRows);
 if(result.conflict){fail('FINAL_STARTER_CORRECTION_REJECTED',{error:result.conflict});return {config,seed,counts,issues,actions};}
 late=result.record;
 assert.deepEqual(input,before,'starter correction must not mutate its input');
 // Compare scores and all play marks, player identity, pitch ownership, batting and pitching results.
 const actual=late.state,expected=truth.state;
 if(!same(stateSummary(actual),stateSummary(expected)))fail('FINAL_GAME_STATE',{expected:stateSummary(expected),actual:stateSummary(actual)});
 if(bothBench){
  if(counts.ownStarters!==9||!same(ownNine(actual),ownNine(expected)))
   fail('OWN_STARTERS',{count:counts.ownStarters,expected:ownNine(expected),actual:ownNine(actual)});
  if(actual.lineupChanges?.some(c=>c.team==='own'))fail('SPURIOUS_STARTING_SUBSTITUTION',{});
 }
 const finalExpected=bareOrder(expected),finalActual=bareOrder(actual);
 if(!same(finalExpected,finalActual))fail('FINAL_LINEUP',{expected:finalExpected,actual:finalActual});
 const starters=getStarters(late,'opponent').slice(0,9).map(p=>[p.jerseyNumber,p.positionNumber,p.name]);
 const desired=pos.map((p,i)=>[String(31+i),p,name(i)]);
 if(!same(starters,desired))fail('STARTERS_NOT_RETAINED',{expected:desired,actual:starters});
 for(let i=0;i<expected.scoreLog.length;i++){
  const a=actual.scoreLog[i],e=expected.scoreLog[i];
  if(!a){fail('MISSING_SCORE_CELL',{i});continue;}
  const A=keySummary(a),E=keySummary(e);
  // Compare all non-identity marks, and identity separately for clear diagnostics.
  if(!same(A.key,E.key)||!same(A.marks,E.marks)||A.hitType!==E.hitType)fail('PLAY_MARKS_CHANGED',{i,expected:E,actual:A});
  if(bothBench||e.teamKey==='opponent'){
   if(!same(A.batter,E.batter)||!same(A.pinch,E.pinch))fail('BATTER_IDENTITY_OR_POSITION',{i,expected:[E.batter,E.pinch],actual:[A.batter,A.pinch]});
  }
  if((bothBench||e.teamKey==='own')&&(!same(A.pitches,E.pitches)||!same(A.outs,E.outs)))fail('PITCHER_ATTRIBUTION',{i,expected:[E.pitches,E.outs],actual:[A.pitches,A.outs]});
 }
 const T=rowStats(expected,'own'),L=rowStats(actual,'own');
 if(!same(T,L))fail('PITCHING_TOTALS',{expected:T,actual:L});
 const H=lineupHistory(expected),J=lineupHistory(actual);
 if(!same(H,J)){const slot=H.findIndex((x,i)=>!same(x,J[i]));fail('BATTING_HISTORY_OR_STATS',{slot:slot+1,expected:H[slot],actual:J[slot]});}
 const c1=events(expected),c2=events(actual);
 if(!same(c1,c2)){const n=c1.findIndex((c,i)=>!same(c,c2[i]));fail('LINEUP_CHANGE_HISTORY',{expectedCount:c1.length,actualCount:c2.length,firstDifference:n,expected:c1[n],actual:c2[n]});}
 const pending=pendingFielders(actual,'opponent');if(pending.size)fail('UNRESOLVED_DEFENSE',{pending:[...pending]});
 for(let i=0;i<truth.preAtBatSnapshots.length;i++){
  const e=truth.preAtBatSnapshots[i],a=late.preAtBatSnapshots[i];if(!a){fail('MISSING_SNAPSHOT',{i});continue;}
  if(bothBench&&!same(ownNine(e),ownNine(a)))fail('OWN_ORDER_HISTORY',{i,expected:ownNine(e),actual:ownNine(a)});
  if(!same(bareOrder(e),bareOrder(a)))fail('HISTORICAL_LINEUP',{i,expected:bareOrder(e),actual:bareOrder(a)});
  if(r.getBattingTeamKey(e)==='own'&&r.pitcherNumber(e)!==r.pitcherNumber(a))fail('HISTORICAL_PITCHER',{i,expected:r.pitcherNumber(e),actual:r.pitcherNumber(a)});
  const runners=s=>Object.entries(s.game.runners).map(([b,p])=>[b,p?.battingOrder,p?.jerseyNumber]);
  if(!same(runners(e),runners(a)))fail('HISTORICAL_RUNNERS',{i,expected:runners(e),actual:runners(a)});
 }
 try{
  assert.ok(isGameRecord(scrub(late)));
  assert.ok(saveGame('audit-'+seed,late));
  const stored=loadGame('audit-'+seed);
  assert.ok(stored);assert.deepEqual(scrub(stored.state.scoreLog),scrub(late.state.scoreLog));
  const file=exportGame('audit-'+seed);const imported=parseGameFile(file.text);assert.deepEqual(scrub(imported),scrub(stored));
  counts.reloads++;
 }catch(e){fail('FINAL_PERSISTENCE_OR_TRANSFER',{error:String(e).slice(0,1000)});}
 // Save actual record for replay diagnosis and UI import.
 if(evidence&&seed<=12)writeFileSync(join(evidence,'dream-audit-'+seed+'.json'),JSON.stringify({format:'dream-score',version:1,record:late}));
 // After final lineup correction, test removing one recorded defensive change on a copy.
 const changes=actual.lineupChanges??[];const target=changes.find(c=>c.team==='opponent'&&c.defense&&c.slot);
 if(target){try{const revision=defenseRevisions(late,target.at).find(x=>x.original.length&&x.pitch===target.defense.pitch);
  if(revision){const revised=reviseDefense(late,target.at,revision,revision.before);
   if(revised.conflict)fail('DEFENSE_REVISION_REJECTED',{error:revised.conflict});
   else if(!isGameRecord(scrub(revised.record)))fail('DEFENSE_REVISION_INVALID',{at:target.at});
   else if(!same(stateSummary(revised.record.state),stateSummary(actual)))fail('DEFENSE_REVISION_GAME_CHANGED',{at:target.at});
  }else fail('DEFENSE_REVISION_MISSING',{at:target.at});
 }catch(e){fail('DEFENSE_REVISION_CRASH',{error:String(e)});}}
 }catch(e){fail('EXECUTION_ERROR',{error:String(e),stack:e.stack?.slice(0,1500)});}
 return {config,seed,counts,issues,actions};
}
const countArg=process.argv.slice(2).find(arg=>arg!=='--both-bench');
const onlyChain=process.argv.includes('--reserve-chain'),progressiveChain=process.argv.includes('--reserve-chain-progressive'),count=onlyChain||progressiveChain?0:Number(countArg??48),results=[];
for(let i=0;i<count;i++){
 let config=i<cases.length?cases[i]:{...cases[2+(i%9)],name:'組合せ '+(i+1),side:i%2?'top':'bottom',rate:[0,.25,.5,.75,1][i%5],varied:true};
 if(i>=cases.length){let positions=['1','2','3','4','5','6','7','8','9'],rand=rng(i*813);for(let j=positions.length-1;j>0;j--){let k=Math.floor(rand()*(j+1));[positions[j],positions[k]]=[positions[k],positions[j]];}config.positions=positions;}
 const res=run(config,i+1);results.push(res);
 console.log('CASE',i+1,config.name,JSON.stringify(res.counts),res.issues.length?'FAIL '+res.issues.map(x=>x.type).join(','):'PASS');
}
// All 16 combinations of incomplete registration for two successive
// reserves, both for pitcher and a non-pitcher. No opponent batting positions
// are pre-entered. Some cases also learn information during the game.
if(onlyChain||progressiveChain||countArg===undefined){
 for(const rate of (progressiveChain?[.65]:onlyChain?[0]:[0,.65]))for(const field of [1,3])for(let a=0;a<4;a++)for(let b=0;b<4;b++){
  const config={name:'連続控え交代 '+field+' '+a+'→'+b+' 登録率'+rate,kind:'reserveChain',side:(a+b+field)%2?'top':'bottom',
   rate,positions:['6','2','8','1','5','3','7','4','9'],chainField:field,reserveMasks:[a,b]};
  const seed=49+(rate?32:0)+((field===1?0:16)+a*4+b);
  const res=run(config,seed);results.push(res);
  console.log('CHAIN',config.name,JSON.stringify(res.counts),res.issues.length?'FAIL '+res.issues.map(x=>x.type).join(','):'PASS');
 }
}
if(evidence)writeFileSync(join(evidence,'dream-audit-results.json'),JSON.stringify(results,null,2));
console.log('TOTAL',results.length,'PASS',results.filter(x=>!x.issues.length).length,'FAIL',results.filter(x=>x.issues.length).length);

if(results.some(x=>x.issues.length))process.exitCode=1;
