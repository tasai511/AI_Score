import { runnerOutTimes } from "./orderCorrection";
import { pendingFielders, usedPlayerIds } from "./defense";
import { hasPlayerInfo, hasRosterSpace } from "./data";
import { assignPosition, batterRecord, exchangePlayers, getBattingTeamKey, getScoreLogKey } from "./scoreRules";
import type { GameRecord, StateSnapshot } from "./persistence";
import type { AppState, BatterRecord, Player, RunnerState, ScoreLogEntry, TeamKey } from "./types";

function orderKey(team: TeamKey): "ownOrder" | "opponentOrder" {
  return team === "own" ? "ownOrder" : "opponentOrder";
}

// Take the opening nine from the saved order, never from a reordered draft.
// A substitute whose name and number are still unknown is not a spare slot.
export function protectedSubstitutes(state: AppState, team: TeamKey, opening: Player[]): Set<string> {
  const used = usedPlayerIds(state, team);
  for (const p of opening.slice(0, 9)) used.delete(p.rowId);
  return used;
}

// The opening snapshot owns the slots. Registrations can arrive much later,
// including after a player has already returned to the bench.
export function getStarters(record: GameRecord, team: TeamKey): Player[] {
  const key = orderKey(team);
  const start = record.preAtBatSnapshots[0] ?? record.currentAtBatStartSnapshot;
  let order = record.openingOrders?.[key] ?? start[key];
  const pinch = start.plate.pinchHit;
  if (!record.openingOrders && pinch && getBattingTeamKey(start) === team) {
    order = exchangePlayers(order, order.findIndex(p => p.rowId === pinch.incomingId),
      order.findIndex(p => p.rowId === pinch.original.rowId));
  }
  const live = record.state[key];
  return [...order, ...live.filter(p => !order.some(old => old.rowId === p.rowId))].map((p, i) => ({
    ...(live.find(row => row.rowId === p.rowId) ?? p),
    battingOrder: i < 9 ? String(i + 1) : "",
    // A player added only after first pitch did not start at their live position.
    positionNumber: i < order.length ? p.positionNumber : ""
  }));
}

// A pre-pitch change overwrites the current plate snapshot. Capture both
// opening lineups before resuming a game saved without openingOrders.
export function getOpeningOrders(record: GameRecord) {
  return record.openingOrders ?? {
    ownOrder: getStarters(record, "own"), opponentOrder: getStarters(record, "opponent")
  };
}

type RevisedGame = { record: GameRecord; history: AppState[] };
type Correction = RevisedGame | { conflict: string };
export type PlayerInfoField = "name" | "jerseyNumber" | "batterBox";

function rosterHistory(record: GameRecord, team: TeamKey) {
  const key = orderKey(team);
  const original = getStarters(record, team);
  const frames = [...record.preAtBatSnapshots, record.currentAtBatStartSnapshot, record.state];
  const starters = original.slice(0, 9);
  // Older games only stored a number or a name. Do not infer identity from
  // an ambiguous value (including the first digit of a number being edited).
  const byNumber = new Map<string, string>();
  const byName = new Map<string, string>();
  function remember(index: Map<string, string>, value: string, id: string) {
    if (value) index.set(value, index.has(value) && index.get(value) !== id ? "" : id);
  }
  for (const rows of [record.openingOrders?.[key] ?? [], ...frames.map(frame => frame[key])]) {
    for (const p of rows) {
      remember(byNumber, p.jerseyNumber.trim(), p.rowId);
      remember(byName, p.name.trim(), p.rowId);
    }
  }
  function identify(player: BatterRecord) {
    return player.playerRowId || player.unregisteredId || byNumber.get(player.jerseyNumber) || byName.get(player.playerName);
  }
  return { key, original, frames, starters, byNumber, identify };
}

// Edit the same person in every lineup without replaying or reordering it.
export function editPlayerInfo(record: GameRecord, team: TeamKey, rowId: string, field: PlayerInfoField,
  value: string, history: AppState[] = []): RevisedGame {
  const roster = rosterHistory(record, team);
  const player = roster.original.find(p => p.rowId === rowId);
  if (!player || player[field] === value || (field === "batterBox" && value !== "left" && value !== "right" && value !== "unknown")) {
    return { record, history };
  }
  const next = { ...player, [field]: value };
  const rows = roster.original.map(p => p.rowId === rowId ? next : p);
  return rewriteRecord(record, team, history, roster, rows, new Map([[rowId, next]]), { rowId, field });
}

// Empty slots survive an incomplete opening order. An unnamed substitute
// looks the same on screen, but must retain their own history and identity.
export function canRegisterStarter(state: AppState, team: TeamKey, rowId: string): boolean {
  const rows = state[orderKey(team)];
  const index = rows.slice(0, 9).findIndex(p => p.rowId === rowId);
  if (index < 0 || hasPlayerInfo(rows[index])) return false;
  const slot = index + 1;
  if (getBattingTeamKey(state) === team && state.game.battingOrder === slot && state.plate.pinchHit) return false;
  if (state.scoreLog.some(e => e.teamKey === team && e.battingOrder === slot && e.pinchHitFor)) return false;
  return !state.lineupChanges?.some(c => c.team === team && c.slot === slot &&
    (c.pinchRun || c.before.playerRowId !== rowId || c.after.playerRowId !== rowId));
}

export function starterBench(state: AppState, team: TeamKey): Player[] {
  const used = new Set<string>();
  const replaced = new Set<string>();
  const remember = (p?: BatterRecord) => {
    const id = p?.playerRowId || p?.unregisteredId;
    if (id) used.add(id);
  };
  for (const e of state.scoreLog) if (e.teamKey === team) {
    remember(e);
    remember(e.pinchHitFor);
  }
  for (const c of state.lineupChanges ?? []) if (c.team === team) {
    remember(c.before);
    remember(c.after);
    // A pitcher observed by number alone may still be on the roster with
    // no batting slot. Keep him selectable until he has been substituted.
    if (c.pendingId && !c.before.playerRowId && c.after.playerRowId && c.before.jerseyNumber)
      replaced.add(c.before.jerseyNumber);
  }
  if (getBattingTeamKey(state) === team && state.plate.pinchHit) used.add(state.plate.pinchHit.original.rowId);
  return state[orderKey(team)].slice(9).filter(p => hasPlayerInfo(p) &&
    !used.has(p.rowId) && !replaced.has(p.jerseyNumber));
}

// Either team may have changed positions before anyone knew their batting order.
export function opponentRegistration(state: AppState, player: Player, jersey: string, position: string,
  team: TeamKey = "opponent", name = "") {
  const rows = state[orderKey(team)];
  const others = rows.filter(p => p.rowId !== player.rowId);
  const pitcher = rows.some(p => p.positionNumber === "1") ? "" :
    team === "own" ? state.game.currentPitcherJerseyNumber : state.game.currentOpponentPitcherJerseyNumber;
  const number = jersey || player.jerseyNumber;
  const fieldOnly = rows.slice(9).find(p => p.positionNumber &&
    (number && p.jerseyNumber ? p.jerseyNumber === number : p.positionNumber === position));
  const field = player.positionNumber || position || fieldOnly?.positionNumber || (pitcher && number === pitcher ? "1" : "");
  const pendingPlayers = [...pendingFielders(state, team)];
  const byNumber = number ? pendingPlayers.find(([,p]) => number === p.jerseyNumber) : undefined;
  const pending = field ? pendingPlayers.find(([,p]) => field === p.positionNumber) : byNumber;
  const active = pending?.[1];
  // A newly observed number may belong to an unresolved defensive
  // replacement, but without its position/identity we cannot safely attach
  // it to the previously known batter's row.
  const needsPosition = !active && !player.positionNumber && !position &&
    !!player.jerseyNumber && !!jersey && jersey !== player.jerseyNumber &&
    pendingPlayers.some(([,p])=>p.playerRowId && !p.jerseyNumber);
  const selectedPosition = field || active?.positionNumber || "";
  const unnumberedSub = !!active?.playerRowId && !active.jerseyNumber;
  const incomingNumber = unnumberedSub ? jersey || player.jerseyNumber : active?.jerseyNumber;
  const selectedNumber = (active?.playerRowId && player.jerseyNumber ? incomingNumber : number) ||
    active?.jerseyNumber || fieldOnly?.jerseyNumber || (selectedPosition === "1" ? pitcher : "");
  const benchId = (selectedNumber || fieldOnly) && !active?.playerRowId && canRegisterStarter(state, team, player.rowId)
    ? starterBench(state, team).find(p => fieldOnly ? p.rowId === fieldOnly.rowId : p.jerseyNumber === selectedNumber)?.rowId : undefined;
  // Match by roster identity, never by name. A jersey or position can resolve
  // a bench player or a defensive replacement rather than the original slot.
  const targetId = active?.playerRowId || benchId;
  const target = targetId ? rows.find(p => p.rowId === targetId) : player;
  const knownName = target?.name.trim() || "";
  let warning = "";
  if (needsPosition) warning = "交代した選手の守備位置が分かってから登録してください。";
  else if (selectedNumber && others.some(p => p.rowId !== active?.playerRowId && p.rowId !== benchId && p.jerseyNumber === selectedNumber))
    warning = "この背番号はすでに登録されています。";
  else if (fieldOnly && selectedPosition !== fieldOnly.positionNumber)
    warning = "この選手は守備位置" + fieldOnly.positionNumber + "です。";
  else if (selectedPosition && (!/^[1-9]$/.test(selectedPosition) || others.some(p => p.rowId !== benchId && p.positionNumber === selectedPosition)))
    warning = "この守備位置はすでに登録されています。";
  else if (pitcher && selectedNumber && selectedPosition && (selectedPosition === "1") !== (selectedNumber === pitcher))
    warning = "現在のピッチャーは背番号" + pitcher + "です。";
  else if (byNumber && byNumber[1].positionNumber !== selectedPosition && selectedNumber === number)
    warning = "この背番号の選手は守備位置" + byNumber[1].positionNumber + "です。";
  else if (active?.jerseyNumber && selectedNumber !== active.jerseyNumber)
    warning = "この守備位置の選手は背番号" + active.jerseyNumber + "です。";
  else if (name.trim() && knownName && name.trim() !== knownName)
    warning = "登録済みの名前は「" + knownName + "」です。";
  else if ((selectedNumber || name.trim()) && target && !hasPlayerInfo(target) && !hasRosterSpace(rows))
    warning = "選手の登録枠に空きがありません。名簿から選択してください。";
  return { selectedNumber, selectedPosition, knownName, warning, pendingId:pending?.[0], unnumberedSub, needsPosition, benchId };
}

// A starter can move to the mound before their number is first seen.
// Keep their original position but use any number learned before they left.
function firstAssignment(state: AppState, team: TeamKey, pendingId: string) {
  const changes = state.lineupChanges!.filter(c => c.team === team && c.pendingId === pendingId);
  const first = changes[0];
  for (const change of changes) {
    if (change.before.jerseyNumber)
      return { ...first, before: { ...first.before, jerseyNumber: change.before.jerseyNumber } };
    if (change.after.playerRowId) break;
  }
  return first;
}

// Resolve one previously anonymous defensive lineage by replaying its batting
// slot from the opening order, not by assigning all old events to today's
// occupant. A pinch hitter/runner can enter before the lineage is identified.
function linkDefense(record: GameRecord, history: AppState[], team: TeamKey, current: Player, pendingId: string, number: string): RevisedGame {
  const key = orderKey(team);
  const own = team === "own";
  const slot = record.state[key].indexOf(current);
  const first = firstAssignment(record.state, team, pendingId);
  const initial = first.before.positionNumber;
  const original = getStarters(record, team);
  // A named starter may have been known only by position. Resolve that
  // original identity before following the substitute(s) in this lineage.
  const known = original.findIndex((p,i) => i >= 9 && p.rowId === first.before.playerRowId);
  const opening = known >= 9 ? exchangePlayers(original, slot, known) : original;
  const starters = opening.map((p,i) => i === slot ? { ...p, positionNumber:initial } : p);
  const people = new Map(starters.map(p => [p.rowId,p]));
  const pitcherKey = own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  const batterKey = own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber";
  const playerAt = (p: Player, pos: string): Player => ({ ...p, battingOrder:String(slot+1), positionNumber:pos });

  // Explicit pinch hits are recorded on the plate/score cell rather than as
  // lineupChanges. Merge the two event streams using the frame's log prefix.
  function project(s: StateSnapshot, at: number, log = record.state.scoreLog) {
    let person = starters[slot], position = initial;
    let cursor = 0;
    function pinchUntil(end: number) {
      for (;cursor < Math.min(end,log.length);cursor++) {
        const e = log[cursor];
        if (e.teamKey === team && e.battingOrder === slot+1 && e.pinchHitFor && e.playerRowId) {
          person = people.get(e.playerRowId) ?? person;
        }
      }
    }
    const changes = s.lineupChanges?.map(c => {
      if (c.team !== team || (c.pendingId !== pendingId && c.slot !== slot+1)) return c;
      pinchUntil(c.at);
      const before = batterRecord(playerAt(person,position));
      // For a pure anonymous swap both sides have no ID. For a real
      // substitution use the incoming ID, including an anonymous reserve.
      if (c.after.playerRowId && c.after.playerRowId !== c.before.playerRowId)
        person = people.get(c.after.playerRowId) ?? person;
      if (c.defense || c.before.positionNumber !== c.after.positionNumber) position = c.after.positionNumber;
      const { pendingId: _id, ...change } = c;
      return { ...change, slot:slot+1, before, after:batterRecord(playerAt(person,position)) };
    });
    // Older pitcher selections can record only the fielder moving to the
    // mound. If their old position became known in this correction, keep
    // the other half of the swap already applied by the lineup replay.
    if (position === "1" && changes && s[key][slot].positionNumber !== "1") {
      const arm = s[key].slice(0,9).findIndex(p => p.positionNumber === "1");
      if (arm >= 0) {
        for (let i=changes.length-1; i>=0; i--) {
          const c = changes[i];
          if (c.team !== team) continue;
          if (c.slot === slot+1) break;
          if (c.slot !== arm+1 || !c.defense || c.after.positionNumber !== "1" || c.before.positionNumber === "1") continue;
          const before = batterRecord(playerAt(person,position));
          position = s[key][slot].positionNumber;
          changes.splice(i+1,0,{ team, at:c.at, slot:slot+1, defense:c.defense,
            before, after:batterRecord(playerAt(person,position)) });
          break;
        }
      }
    }
    pinchUntil(at);
    const batting = getBattingTeamKey(s) === team;
    const plate = { ...s.plate };
    const beforePinch = playerAt(person,position);
    if (batting && s.game.battingOrder === slot+1 && plate.pinchHit) {
      person = people.get(plate.pinchHit.incomingId) ?? person;
      plate.pinchHit = { ...plate.pinchHit, original:beforePinch };
    }
    let rows = [...s[key]];
    const index = rows.findIndex(p => p.rowId === person.rowId);
    if (index >= 9) rows = exchangePlayers(rows,slot,index);
    else if (index < 0) {
      rows.push({ ...rows[slot], battingOrder:"", positionNumber:"" });
      rows[slot] = person;
    }
    rows[slot] = playerAt(person,position);
    const game = { ...s.game, runners:{ ...s.game.runners } };
    const arm = rows.slice(0,9).find(p=>p.positionNumber === "1");
    if (arm) game[pitcherKey] = arm.jerseyNumber;
    const batterSlot = batting ? game.battingOrder : own ? game.ownBattingOrder : game.opponentBattingOrder;
    if (batterSlot === slot+1) game[batterKey] = person.jerseyNumber;
    function runner(r: RunnerState): RunnerState {
      return r.teamKey === team && r.battingOrder === slot+1 ? { ...r, jerseyNumber:person.jerseyNumber, name:person.name } : r;
    }
    for (const base of ["first","second","third"] as const) if (game.runners[base]) game.runners[base] = runner(game.runners[base]!);
    if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
    if (plate.displacedRunners) plate.displacedRunners = plate.displacedRunners.map(runner);
    if (plate.retiredBatter) plate.retiredBatter = { ...plate.retiredBatter, runner:runner(plate.retiredBatter.runner) };
    return { frame:{ ...s, [key]:rows, game, plate, ...(changes && {lineupChanges:changes}) }, beforePinch };
  }
  const starts = record.preAtBatSnapshots.map((s,i)=>project(s,i));
  function live(s: AppState): AppState {
    return { ...project(s,s.scoreLog.length,s.scoreLog).frame, scoreLog:s.scoreLog.map((e,i) => {
      if (e.teamKey !== team || e.battingOrder !== slot+1) return e;
      const start = starts[i];
      if (!start) return e;
      const { unregisteredId, ...rest } = e;
      if (e.pinchHitFor) {
        const incoming = (e.playerRowId && people.get(e.playerRowId)) || start.frame[key][slot];
        return { ...rest, ...batterRecord(incoming), positionNumber:"", pinchHitFor:batterRecord(start.beforePinch) };
      }
      return { ...rest, ...batterRecord(start.frame[key][slot]) };
    }) };
  }
  const openingOrders = getOpeningOrders(record);
  const linked: GameRecord = { ...record, openingOrders:{ ...openingOrders, [key]:starters },
    state:live(record.state), preAtBatSnapshots:starts.map(s=>s.frame),
    currentAtBatStartSnapshot:project(record.currentAtBatStartSnapshot,record.state.scoreLog.length).frame };
  let result: RevisedGame = { record:linked, history:history.map(live) };
  // A number observed in the earlier anonymous event belongs to its earlier
  // occupant, not to the currently registered batter.
  const firstLinked = linked.state.lineupChanges?.find(c=>c.team===team && c.slot===slot+1 && c.at===first.at &&
    c.defense?.pitch===first.defense?.pitch && c.before.positionNumber===first.before.positionNumber);
  const beforeId = firstLinked?.before.playerRowId;
  if (beforeId && firstLinked && first.before.jerseyNumber && !firstLinked.before.jerseyNumber &&
      !linked.state[key].some(p=>p.jerseyNumber===first.before.jerseyNumber && p.rowId!==beforeId)) {
    result = editPlayerInfo(result.record,team,beforeId,"jerseyNumber",first.before.jerseyNumber,result.history);
  }
  const incoming = result.record.state[key][slot];
  if (number && !incoming.jerseyNumber && !result.record.state[key].some(p=>p.jerseyNumber===number && p.rowId!==incoming.rowId))
    result = editPlayerInfo(result.record,team,incoming.rowId,"jerseyNumber",number,result.history);
  return refreshPitcherAttribution(result,team);
}

// Pitching belongs to the player on the mound at the delivery, including
// anonymous changes during the same plate appearance.
function refreshPitcherAttribution(result: RevisedGame, team: TeamKey,
  correctedPitcher?: (at: number, pitch: number) => string | undefined): RevisedGame {
  const {record,history}=result, key=orderKey(team);
  const pitcherKey=team==="own"?"currentPitcherJerseyNumber":"currentOpponentPitcherJerseyNumber";
  const changes=(record.state.lineupChanges??[]).filter(c=>c.team===team && c.after.positionNumber==="1");
  // A registered identity can have its number explicitly cleared. Only an
  // observation with no known player may fall back to the delivery's number.
  function numberFor(p: BatterRecord, fallback: string) {
    return p.playerRowId || p.unregisteredId ? p.jerseyNumber : p.jerseyNumber || fallback;
  }
  function owner(number:string,at:number,pitch:number) {
    const corrected = correctedPitcher?.(at, pitch);
    if (corrected !== undefined) return corrected;
    const frame=record.preAtBatSnapshots[at]??record.currentAtBatStartSnapshot;
    const mid=changes.slice().reverse().find(c=>c.at===at && (c.defense?.pitch??0)>0 && (c.defense?.pitch??0)<=pitch);
    if(mid) return numberFor(mid.after, number);
    // A current-at-bat snapshot can already contain the later pitcher (e.g.
    // after loading/importing a game). Before the first mid-PA change, use
    // the recorded outgoing pitcher rather than that snapshot's current arm.
    const upcoming=(record.state.lineupChanges??[]).find(c=>c.team===team && c.at===at &&
      c.before.positionNumber==="1" && (c.defense?.pitch??0)>pitch);
    const laterSnapshot=(frame.lineupChanges??[]).some(c=>c.team===team && c.at===at && (c.defense?.pitch??0)>pitch);
    if(upcoming && laterSnapshot) return numberFor(upcoming.before, number);
    const pending=[...pendingFielders(frame,team).values()].find(p=>p.positionNumber==="1");
    const arm=frame[key].find(p=>p.positionNumber==="1");
    const fallback = arm?.jerseyNumber || frame.game[pitcherKey] || number;
    return pending ? numberFor(pending, fallback) : fallback;
  }
  function deliveries(plate:Pick<ScoreLogEntry,"pitchOwners"|"intentionalWalkPitcher">,at:number) {
    return {...(plate.pitchOwners && {pitchOwners:plate.pitchOwners.map((n,j)=>owner(n,at,j))}),
      ...(plate.intentionalWalkPitcher!==undefined && {intentionalWalkPitcher:owner(plate.intentionalWalkPitcher,at,plate.pitchOwners?.length??0)})};
  }
  const times=runnerOutTimes(record);
  function entry(e:ScoreLogEntry,at:number):ScoreLogEntry {
    if(e.teamKey===team)return e;
    const out=times.get(getScoreLogKey(e));
    return {...e,...deliveries(e,at),
      ...(e.tieBreakPitcher!==undefined && {tieBreakPitcher:owner(e.tieBreakPitcher,at+(e.tieBreakBase==="second"?2:1),0)}),
      marks:e.marks.map(m=>m.outPitcher===undefined?m:{...m,outPitcher:owner(m.outPitcher,out?.at??at,out?.pitch??Math.max(0,(e.pitchOwners?.length??0)-1))})};
  }
  function snapshot<T extends StateSnapshot>(s:T,at:number):T {
    if(getBattingTeamKey(s)===team)return s;
    return {...s,plate:{...s.plate,...deliveries(s.plate,at)}};
  }
  function live(s:AppState):AppState {return {...snapshot(s,s.scoreLog.length),scoreLog:s.scoreLog.map(entry)};}
  return {record:{...record,state:live(record.state),preAtBatSnapshots:record.preAtBatSnapshots.map(snapshot),
    currentAtBatStartSnapshot:snapshot(record.currentAtBatStartSnapshot,record.state.scoreLog.length)},history:history.map(live)};
}

type Registration = RevisedGame & { conflict?: string };

// Exchange the placeholder and the real player at the start of the game.
// The normal starter correction path then projects this identity into every
// plate, runner and undo frame, without manufacturing a PH or a field change.
function fillOpeningSlot(record: GameRecord, team: TeamKey, rowId: string, benchId: string,
  position: string, number: string, history: AppState[]): Registration {
  const rows = getStarters(record, team);
  const slot = rows.findIndex(p => p.rowId === rowId);
  const bench = rows.findIndex(p => p.rowId === benchId);
  if (slot < 0 || slot >= 9 || bench < 9)
    return { record, history, conflict: "先発選手を確認できません。スコア出力から該当する打席を修正してください。" };
  const opening = exchangePlayers(rows, slot, bench);
  opening[slot] = { ...opening[slot], positionNumber: rows[slot].positionNumber || position,
    jerseyNumber: opening[slot].jerseyNumber || number };
  const result = correctStarters(record, team, opening, history);
  return "conflict" in result ? { record, history, conflict: result.conflict } : result;
}

export function registerStarterFromBench(record: GameRecord, team: TeamKey, rowId: string, benchId: string,
  position: string, history: AppState[] = []): Registration {
  const { state } = record;
  const current = state[orderKey(team)].find(p => p.rowId === rowId);
  const player = starterBench(state, team).find(p => p.rowId === benchId);
  if (!current || !player || !canRegisterStarter(state, team, rowId))
    return { record, history, conflict: "登録できる選手を選び直してください。" };
  if (player.positionNumber && (current.positionNumber || position) &&
      (current.positionNumber || position) !== player.positionNumber)
    return { record, history, conflict:"この選手は守備位置" + player.positionNumber + "です。" };
  const reg = opponentRegistration(state, current, player.jerseyNumber, position || player.positionNumber, team);
  if (reg.warning) return { record, history, conflict: reg.warning };
  if (reg.benchId && reg.benchId !== benchId)
    return { record, history, conflict: "この守備位置の選手は背番号" + reg.selectedNumber + "です。" };
  // A pair of caps may already have swapped. The selected position is
  // today's position. Replay that swap starting from the original one.
  const pending = reg.pendingId && firstAssignment(state, team, reg.pendingId);
  if (reg.pendingId && pendingFielders(state, team).get(reg.pendingId)?.playerRowId)
    return { record, history, conflict: "交代した選手は背番号・守備位置から登録してください。" };
  return fillOpeningSlot(record, team, rowId, benchId, pending ? pending.before.positionNumber : reg.selectedPosition,
    reg.selectedNumber, history);
}

// Resolve the active player first. Both a bench match and a pending fielding
// change can replace the placeholder ID in this slot.
export function registerOpponentPlayer(record: GameRecord, rowId: string, jersey: string, position: string,
  history: AppState[] = [], team: TeamKey = "opponent", name = ""): Registration {
  const key = orderKey(team);
  const slot = record.state[key].slice(0, 9).findIndex(p => p.rowId === rowId);
  if (slot < 0) return { record, history };
  const current = record.state[key][slot];
  const reg = opponentRegistration(record.state, current, jersey, position, team, name);
  if (reg.warning) return { record, history, conflict: reg.warning };
  const result = registerNumberAndPosition(record, team, current, reg, history);
  const label = name.trim();
  if (!label || result.conflict) return result;
  const player = result.record.state[key][slot];
  if (player.name.trim() === label) return result;
  // A replay may resolve a different incoming player. Keep the edit atomic.
  if (player.name.trim()) return { record, history, conflict: "登録済みの名前を確認してください。" };
  return editPlayerInfo(result.record, team, player.rowId, "name", label, result.history);
}

// Learning a missing position doesn't replace the player or swap any fielders.
function registerNumberAndPosition(record: GameRecord, team: TeamKey, current: Player,
  reg: ReturnType<typeof opponentRegistration>, history: AppState[]): Registration {
  const key = orderKey(team);
  const { rowId } = current;
  const { selectedNumber: number, selectedPosition: field, pendingId, benchId } = reg;
  if (benchId) {
    // A position-only starter may have been entered by name. Preserve both
    // their identity and the number just learned at the plate.
    if (number && !record.state[key].find(p => p.rowId === benchId)?.jerseyNumber)
      return fillOpeningSlot(record, team, rowId, benchId, field, number, history);
    return registerStarterFromBench(record, team, rowId, benchId, field, history);
  }
  if (pendingId && !current.positionNumber) {
    // If a rostered starting pitcher was replaced before the first trip to
    // the plate, the preceding number identifies the starter, not the relief.
    const first = firstAssignment(record.state, team, pendingId).before;
    const arm = !first.playerRowId && first.jerseyNumber && canRegisterStarter(record.state, team, rowId) &&
      record.state[key].slice(9).find(p => p.jerseyNumber === first.jerseyNumber);
    const linked = arm
      ? fillOpeningSlot(record, team, rowId, arm.rowId, first.positionNumber, first.jerseyNumber, history)
      : linkDefense(record, history, team, current, pendingId, number);
    const incoming = linked.record.state[key][record.state[key].indexOf(current)];
    if (number && incoming.rowId !== current.rowId && !incoming.jerseyNumber) {
      return editPlayerInfo(linked.record, team, incoming.rowId, "jerseyNumber", number, linked.history);
    }
    return linked;
  }

  const result = number && !current.jerseyNumber
    ? editPlayerInfo(record, team, rowId, "jerseyNumber", number, history) : { record, history };
  if (!field || current.positionNumber) return result;
  const roster = rosterHistory(result.record, team);
  const next = { ...current, jerseyNumber: number, positionNumber: field };
  const rows = roster.original.map((p,i) => i < 9 && p.rowId === rowId && !p.positionNumber &&
    !roster.starters.some(s => s.positionNumber === field) ? { ...p, positionNumber: field } : p);
  return rewriteRecord(result.record, team, result.history, roster, rows,
    new Map([[rowId, next]]), { rowId, field: "positionNumber" });
}

export function correctStarters(record: GameRecord, team: TeamKey, rows: Player[], history: AppState[] = []): Correction {
  const roster = rosterHistory(record, team);
  const { key, original, frames, starters, identify } = roster;
  if (rows.length < 9 || new Set(rows.map(p => p.rowId)).size !== rows.length ||
      original.some(p => !rows.some(r => r.rowId === p.rowId))) {
    return { conflict: "訂正前の選手が見つかりません。オーダーを開き直してください。" };
  }
  const unique = (values: string[]) => new Set(values.filter(Boolean)).size === values.filter(Boolean).length;
  if (!unique(rows.map(p => p.jerseyNumber)) || !unique(rows.map(p => p.positionNumber))) {
    return { conflict: "背番号、守備位置の重複を確認してください。" };
  }
  rows = rows.map((p,i) => ({ ...p, battingOrder: i < 9 ? String(i+1) : "" }));

  // Assign the replacement by batting slot, never by the new batting order of
  // the old player. Bench players who actually came in keep their own identity.
  const incoming = rows.slice(0, 9).filter(p => !starters.some(old => old.rowId === p.rowId));
  const used = incoming.find(p =>
    frames.some(frame => frame[key].slice(0, 9).some(r => r.rowId === p.rowId)) ||
    record.state.lineupChanges?.some(c => c.team === team && (!c.pendingId || c.after.playerRowId) && identify(c.after) === p.rowId) ||
    record.state.scoreLog.some(e => e.teamKey === team && identify(e) === p.rowId));
  if (used) return { conflict: (used.name || (used.jerseyNumber ? "背番号" + used.jerseyNumber : "この選手")) +
    "はすでに途中出場しています。交代記録と重なるため、先発には変更できません。" };

  const replacements = new Map(starters.map((p, i) => [p.rowId, rows[i]]));
  const outgoing = rows.slice(9).filter(p => starters.some(old => old.rowId === p.rowId));
  for (const p of original.slice(9)) {
    const match = rows.find(row => row.rowId === p.rowId);
    if (match) replacements.set(p.rowId, match.battingOrder ? outgoing.shift()! : match);
  }
  let result = rewriteRecord(record, team, history, roster, rows, replacements);
  // A correction supplies the opening position, whereas the batter dialog
  // supplies the current one. Follow each unresolved assignment from its start.
  for (const id of pendingFielders(record.state,team).keys()) {
    const first = firstAssignment(record.state, team, id);
    const index = rows.findIndex((p,i) => i < 9 && p.positionNumber === first.before.positionNumber);
    if (index < 0) continue;
    const player = result.record.state[key][index];
    result = linkDefense(result.record, result.history, team, player, id, "");
  }
  if (!unique(result.record.state[key].map(p=>p.positionNumber))) {
    return { conflict:"交代後の守備位置が重複します。守備交代の記録を確認してください。" };
  }
  return refreshPitcherAttribution(result,team);
}

function rewriteRecord(record: GameRecord, team: TeamKey, history: AppState[], roster: ReturnType<typeof rosterHistory>,
  rows: Player[], replacements: Map<string, Player>, edit?: { rowId: string; field: PlayerInfoField | "positionNumber" }): RevisedGame {
  const { key, starters, byNumber, identify } = roster;
  const rebuilt = new Map<StateSnapshot, Pick<StateSnapshot, "lineupChanges"> & { order: Player[] }>();
  // A pending fielder has no batting slot. Only an explicit identity can
  // update this event, since a number alone may identify an earlier pitcher.
  function revisePending(player: BatterRecord): BatterRecord {
    const id = player.playerRowId || player.unregisteredId;
    const row = id && replacements.get(id);
    return row && row.rowId === id ? batterRecord({ ...row, positionNumber: player.positionNumber }) : player;
  }
  function correctedOrder(frame: StateSnapshot) {
    const before = frame[key];
    if (edit) {
      const player = replacements.get(edit.rowId)!;
      if (edit.field === "positionNumber") {
        if (before.some(p => p.positionNumber === player.positionNumber)) return before;
        return before.map((p,i) => i < 9 && p.rowId === edit.rowId && !p.positionNumber
          ? { ...p, positionNumber: player.positionNumber } : p);
      }
      return before.map(p => p.rowId === edit.rowId ? { ...p, [edit.field]: player[edit.field] } : p);
    }
    const cached = rebuilt.get(frame);
    if (cached) return cached.order;
    let order = before.map((p, i) => {
      const next = replacements.get(p.rowId) ?? p;
      const priorPosition = roster.original.find(r => r.rowId === p.rowId)?.positionNumber;
      const fieldOnly = next.battingOrder ? "" : next.rowId === p.rowId && priorPosition !== p.positionNumber
        ? p.positionNumber : next.positionNumber;
      return { ...next, battingOrder: i < 9 ? String(i+1) : "",
        positionNumber: i < 9 ? rows[i].positionNumber : fieldOnly };
    });
    // Added reserves must also be available after a rewind.
    for (const p of rows) if (!order.some(row => row.rowId === p.rowId)) order.push({ ...p });
    // Each snapshot contains just the substitutions effective at that time.
    // A pinch runner or hitter inherits the corrected position until a real
    // fielding assignment, including a later return to the original position.
    let prior = order;
    const seen = new Set<number>();
    const assigned = new Map<number,string>();
    const lineupChanges = frame.lineupChanges?.map((c, n, all) => {
      if (c.team !== team) return c;
      if (!c.slot) return { ...c, before: revisePending(c.before), after: revisePending(c.after) };
      const i = c.slot - 1;
      const last = all[n-1];
      // The two sides of a swap share the same pre-change lineup.
      if (!last || last.team !== team || last.at !== c.at || seen.has(i) ||
          last.defense?.pitch !== c.defense?.pitch) {
        prior = order;
        seen.clear();
      }
      seen.add(i);
      const from = prior[i].positionNumber;
      if (c.defense || c.before.positionNumber !== c.after.positionNumber) {
        assigned.set(i, c.after.positionNumber);
        order = assignPosition(order, i, c.after.positionNumber);
      }
      return { ...c,
        before: { ...revisePlayer(c.before, c.slot), positionNumber: from },
        after: { ...revisePlayer(c.after, c.slot, true), positionNumber: order[i].positionNumber } };
    });
    // Older saves may only have a snapshot for a later registration or edit.
    before.slice(0,9).forEach((p, i) => {
      if (p.positionNumber !== (assigned.get(i) ?? starters[i].positionNumber)) {
        order = assignPosition(order, i, p.positionNumber);
      }
    });
    rebuilt.set(frame, { order, lineupChanges });
    return order;
  }

  function revisePlayer(player: BatterRecord, slot: number, preservePosition = false, fallbackId?: string): BatterRecord {
    const id = identify(player) || fallbackId || (!edit && starters[slot - 1]?.rowId);
    if (!id) return player;
    const next = replacements.get(id);
    if (!next) return player;
    if (edit) {
      if (edit.field === "positionNumber") return player.positionNumber ? player : { ...player, positionNumber: next.positionNumber };
      const updated = { name: player.playerName, jerseyNumber: player.jerseyNumber, batterBox: player.batterBox,
        [edit.field]: next[edit.field] };
      return batterRecord({ ...next, ...updated, positionNumber: player.positionNumber });
    }
    const starter = starters.find(p => p.rowId === id);
    const positionNumber = !preservePosition && starter && player.positionNumber === starter.positionNumber
      ? next.positionNumber : player.positionNumber;
    return batterRecord({ ...next, positionNumber });
  }

  const oldPitcher = roster.original.find(p => p.positionNumber === "1");
  const newPitcher = rows.find(p => p.positionNumber === "1")?.jerseyNumber ?? "";
  const fillingPitcher = edit?.field === "positionNumber" && rows.some(p => p.rowId === edit.rowId && p.positionNumber === "1");
  const pitcherChanges = (record.state.lineupChanges ?? []).filter(c => c.team === team && c.after.positionNumber === "1");
  // While a swap is unresolved, the opening pitcher may already have
  // left the mound. Keep the observed number (including unknown) until
  // linkDefense resolves who was pitching at the time of each delivery.
  const unlinkedArm = (frame: StateSnapshot) => [...pendingFielders(frame, team).values()].find(p => p.positionNumber === "1");
  function owner(number: string, at: number, pitch: number) {
    if (edit && edit.field !== "jerseyNumber" && !fillingPitcher) return number;
    if (fillingPitcher && number) return number;
    if (!edit) {
      const start = record.preAtBatSnapshots[at] ?? record.currentAtBatStartSnapshot;
      if (unlinkedArm(start)) return number;
      const arm = start[key].find(p => p.positionNumber === "1");
      const relief = pitcherChanges.some(c => c.at === at && c.defense && c.defense.pitch > 0 && c.defense.pitch <= pitch);
      if (!relief && (!number || arm?.jerseyNumber === number)) {
        return correctedOrder(start).find(p => p.positionNumber === "1")?.jerseyNumber ?? (arm ? "" : number);
      }
    }
    // A relief appearance may start partway through a plate appearance.
    for (let i = pitcherChanges.length - 1; i >= 0; --i) {
      const c = pitcherChanges[i];
      if (c.at < at || (c.at === at && (c.defense?.pitch ?? 0) <= pitch)) {
        if (edit) return identify(c.after) === edit.rowId ? replacements.get(edit.rowId)!.jerseyNumber : number;
        return number === c.after.jerseyNumber ? revisePlayer(c.after, c.slot, true).jerseyNumber : number;
      }
    }
    if (fillingPitcher) return newPitcher;
    if (edit) return oldPitcher?.rowId === edit.rowId && (!number || number === oldPitcher.jerseyNumber) ? newPitcher : number;
    return !number || (oldPitcher && byNumber.get(number) === oldPitcher.rowId) ? newPitcher : number;
  }
  function deliveries(plate: Pick<ScoreLogEntry, "pitchOwners" | "intentionalWalkPitcher">, at: number) {
    return {
      ...(plate.pitchOwners && { pitchOwners: plate.pitchOwners.map((n, pitch) => owner(n, at, pitch)) }),
      ...(plate.intentionalWalkPitcher !== undefined &&
        { intentionalWalkPitcher: owner(plate.intentionalWalkPitcher, at, plate.pitchOwners?.length ?? 0) })
    };
  }
  const runnerOuts = runnerOutTimes(record);
  function entry(e: ScoreLogEntry, at: number): ScoreLogEntry {
    if (e.teamKey !== team) {
      if (edit && edit.field !== "jerseyNumber" && !fillingPitcher) return e;
      const out = runnerOuts.get(getScoreLogKey(e));
      // Both TR runners belong to the pitcher at the first actual play,
      // including a change entered just after automatic placement.
      const firstPlay = at + (e.tieBreakBase === "second" ? 2 : 1);
      return { ...e, ...deliveries(e, at),
        ...(e.tieBreakPitcher !== undefined && { tieBreakPitcher: owner(e.tieBreakPitcher, firstPlay, 0) }),
        marks: e.marks.map(m => {
          if (m.outPitcher === undefined) return m;
          // Older saves may not have the runner's scoreLogKey.
          const known = edit && byNumber.get(m.outPitcher);
          const outPitcher = edit && known
            ? (known === edit.rowId ? replacements.get(edit.rowId)!.jerseyNumber : m.outPitcher)
            : owner(m.outPitcher, out?.at ?? at, out?.pitch ?? Math.max(0, (e.pitchOwners?.length ?? 0) - 1));
          return { ...m, outPitcher };
        }) };
    }
    const start = record.preAtBatSnapshots[at];
    const current = start?.[key][e.battingOrder - 1]?.rowId;
    let batter = revisePlayer(e, e.battingOrder, !!e.pinchHitFor, e.pinchHitFor ? start?.plate.pinchHit?.incomingId : current);
    let previous = e.pinchHitFor && revisePlayer(e.pinchHitFor, e.battingOrder, false,
      start?.plate.pinchHit?.original.rowId ?? current);
    if (!edit && start) {
      const positionNumber = correctedOrder(start)[e.battingOrder - 1].positionNumber;
      if (previous) previous = { ...previous, positionNumber };
      else batter = { ...batter, positionNumber };
    }
    if (previous) batter = { ...batter, positionNumber:"" };
    if (batter === e && previous === e.pinchHitFor) return e;
    const { unregisteredId, ...rest } = e;
    return { ...rest, ...batter, ...(previous && { pinchHitFor: previous }) };
  }
  function snapshot(frame: StateSnapshot, at: number): StateSnapshot {
    const order = correctedOrder(frame);
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const batting = getBattingTeamKey(frame) === team;
    const slot = batting ? game.battingOrder : team === "own" ? game.ownBattingOrder : game.opponentBattingOrder;
    const batter = order[slot - 1];
    const pending = unlinkedArm(frame);
    const armId = pending?.playerRowId || pending?.unregisteredId;
    const pitcher = pending ? order.find(p => p.rowId === armId) : order.find(p => p.positionNumber === "1");
    if (!edit || batter?.rowId === edit.rowId)
      game[team === "own" ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = batter?.jerseyNumber ?? "";
    const pitcherKey = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
    if (pitcher && (!edit || pitcher.rowId === edit.rowId)) game[pitcherKey] = pitcher.jerseyNumber;
    else if (!edit && !pending && oldPitcher) game[pitcherKey] = "";
    function runner(r: RunnerState): RunnerState {
      const player = order[r.battingOrder - 1];
      return r.teamKey !== team || !player || (edit && player.rowId !== edit.rowId) ? r :
        { ...r, name: player.name, jerseyNumber: player.jerseyNumber };
    }
    for (const base of ["first", "second", "third"] as const) {
      const r = game.runners[base];
      if (r) game.runners[base] = runner(r);
    }
    const plate = { ...frame.plate };
    if (!batting) Object.assign(plate, deliveries(plate, at));
    else {
      if (plate.pinchHit) {
        const { original } = plate.pinchHit;
        const next = replacements.get(original.rowId);
        if (next) plate.pinchHit = { ...plate.pinchHit, original: edit ? { ...original, [edit.field]: next[edit.field] } : { ...original, ...next,
          battingOrder: original.battingOrder, positionNumber: order[slot-1].positionNumber } };
      }
      if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
      if (plate.displacedRunners) plate.displacedRunners = plate.displacedRunners.map(runner);
      if (plate.retiredBatter) plate.retiredBatter = { ...plate.retiredBatter, runner: runner(plate.retiredBatter.runner) };
    }
    const lineupChanges = rebuilt.get(frame)?.lineupChanges ?? frame.lineupChanges?.map(c => c.team !== team ? c : {
      ...c, before: revisePlayer(c.before, c.slot), after: revisePlayer(c.after, c.slot, true)
    });
    return { ...frame, [key]: order, game, plate, ...(lineupChanges && { lineupChanges }) };
  }
  function live(state: AppState): AppState {
    return { ...snapshot(state, state.scoreLog.length), scoreLog: state.scoreLog.map(entry) };
  }
  const openingOrders = getOpeningOrders(record);
  return { record: { ...record, openingOrders: { ...openingOrders, [key]: rows }, state: live(record.state),
    preAtBatSnapshots: record.preAtBatSnapshots.map(snapshot),
    currentAtBatStartSnapshot: snapshot(record.currentAtBatStartSnapshot, record.state.scoreLog.length)
  }, history: history.map(live) };
}

// Correct the players who are on the field now. The unit of a correction is
// a connected set of slots (an order move or a fielding swap). Never apply
// just half of one swap to a frame from before a substitute entered.
export function correctCurrentOrder(record: GameRecord, team: TeamKey, rows: Player[], history: AppState[] = []): Correction {
  const key = orderKey(team);
  const ids = new Set(rows.map(p => p.rowId));
  const unique = (values: string[]) => new Set(values.filter(Boolean)).size === values.filter(Boolean).length;
  if (rows.length < 9 || ids.size !== rows.length || record.state[key].some(p => !ids.has(p.rowId)))
    return { conflict: "訂正前の選手が見つかりません。オーダーを開き直してください。" };
  rows = rows.map((p, i) => ({ ...p, battingOrder: i < 9 ? String(i + 1) : "" }));
  if (!unique(rows.map(p => p.jerseyNumber)) || !unique(rows.map(p => p.positionNumber)))
    return { conflict: "背番号、守備位置の重複を確認してください。" };

  // A fielder without a batting order may already have replaced several
  // players. Resolve the recorded chain before considering any roster edits.
  for (const [id, fielder] of pendingFielders(record.state, team)) {
    const i = rows.findIndex((p, i) => i < 9 && p.positionNumber === fielder.positionNumber);
    if (i < 0) continue;
    const current = record.state[key][i];
    if (current.positionNumber || (rows[i].rowId !== current.rowId && rows[i].rowId !== fielder.playerRowId))
      return { conflict: "打順が未定の守備位置です。先に守備不明の打順と結び付けてください。" };
    ({ record, history } = linkDefense(record, history, team, current, id, ""));
    const incoming = record.state[key][i];
    if (incoming.rowId !== rows[i].rowId) {
      const bench = rows.findIndex(p => p.rowId === incoming.rowId);
      if (bench < 9) return { conflict: "交代した選手の打順が重複しています。" };
      const entered = rows[i];
      rows = exchangePlayers(rows, i, bench);
      rows[bench] = record.state[key].find(p => p.rowId === current.rowId)!;
      for (const field of ["jerseyNumber", "name", "batterBox"] as const) {
        if (entered[field] !== current[field]) rows[i] = { ...rows[i], [field]: entered[field] };
      }
    }
  }

  const used = usedPlayerIds(record.state, team);
  if (rows.slice(0,9).some(p => used.has(p.rowId) && !record.state[key].slice(0,9).some(q => q.rowId === p.rowId)))
    return { conflict: "交代済みの選手です。出場時の打席からオーダーを修正してください。" };
  if (!unique(rows.map(p => p.jerseyNumber))) return { conflict: "背番号の重複を確認してください。" };
  const opening = getOpeningOrders(record);
  const batting = getBattingTeamKey(record.state) === team;
  if (!record.state.lineupChanges?.some(c => c.team === team) &&
      !record.state.orderCorrections?.some(c => c.team === team) &&
      !(batting && record.state.plate.pinchHit) &&
      !record.state.scoreLog.some(e => e.teamKey === team && e.pinchHitFor) &&
      opening[key].slice(0,9).every((p,i) => p.rowId === record.state[key][i].rowId))
    return correctStarters(record, team, rows, history);

  // A spelling/number change belongs to the person even when that person
  // previously played a different position or occupied a different slot.
  for (const p of rows) {
    const saved = record.state[key].find(q => q.rowId === p.rowId);
    if (!saved) continue;
    for (const field of ["name", "jerseyNumber", "batterBox"] as const) {
      if (p[field] !== saved[field]) ({ record, history } = editPlayerInfo(record, team, p.rowId, field, p[field], history));
    }
  }
  const base = record.state[key].slice(0,9);
  const draft = rows.slice(0,9);
  const changes = record.state.lineupChanges ?? [];
  const { identify } = rosterHistory(record, team);
  const groups: number[][] = [];
  for (let i = 0; i < 9; i++) {
    const next = draft[i];
    if (next.rowId === base[i].rowId && next.positionNumber === base[i].positionNumber) continue;
    const slots = new Set([i]);
    base.forEach((p,j) => {
      if (p.rowId === next.rowId || (p.positionNumber && p.positionNumber === next.positionNumber)) slots.add(j);
    });
    for (let n = groups.length - 1; n >= 0; --n) {
      if (groups[n].some(j => slots.has(j))) groups.splice(n,1)[0].forEach(j => slots.add(j));
    }
    groups.push([...slots]);
  }
  const fieldOnly = new Map(rows.slice(9).map(p => [p.rowId, p.positionNumber]));
  const priorFields = new Map(record.state[key].slice(9).map(p => [p.rowId, p.positionNumber]));
  const changedField = [...fieldOnly].some(([id,pos]) => (priorFields.get(id) || "") !== pos);
  if (!groups.length && !changedField && rows.length === record.state[key].length) return { record, history };

  const scopes = groups.map(slots => {
    // A person can leave and later return. Only the last stint is editable
    // here. Identity-only fixes follow that stint through defensive moves.
    const positions = slots.some(i => draft[i].positionNumber !== base[i].positionNumber);
    let first = 0;
    changes.forEach((c,n) => {
      if (c.team === team && slots.includes(c.slot-1) && (positions || identify(c.before) !== identify(c.after))) first = n+1;
    });
    const event = changes[first-1];
    const applies = (order: Player[], count: number) => count >= first &&
      slots.every(i => order[i].rowId === base[i].rowId && (!positions || order[i].positionNumber === base[i].positionNumber));
    // A move between active slots must not create inferred substitutes on
    // the score sheet. Explicit PH, PR and defensive events still win.
    const moved = slots.filter(i => draft[i].rowId !== base[i].rowId);
    let at = event?.at ?? 0;
    record.state.scoreLog.forEach((e, index) => {
      if (e.teamKey === team && e.pinchHitFor && slots.includes(e.battingOrder-1) &&
          identify(e) === base[e.battingOrder-1].rowId) at = Math.max(at, index);
    });
    if (batting && record.state.plate.pinchHit && slots.includes(record.state.game.battingOrder-1))
      at = record.state.scoreLog.length;
    const marker = moved.length > 1 && !applies(opening[key],0)
      ? { team, at, pitch: event?.at === at ? event.defense?.pitch ?? 0 : 0, slots:moved.map(i => i+1) } : undefined;
    return { slots, positions, first, event, applies, marker, at };
  });
  const place = (p: Player, i: number, positionNumber: string): Player =>
    ({ ...p, battingOrder: String(i+1), positionNumber });
  let conflict = "";
  function orderAt(order: Player[], count: number) {
    const revised = order.slice(0,9);
    for (const scope of scopes) if (scope.applies(order,count)) {
      for (const i of scope.slots) revised[i] = place(draft[i], i, scope.positions ? draft[i].positionNumber : order[i].positionNumber);
    }
    const onField = new Set(revised.map(p => p.rowId));
    if (onField.size !== 9 || !unique(revised.map(p => p.positionNumber)))
      conflict = "以前の守備位置と重複します。該当する打席からオーダーを修正してください。";
    for (const p of [...order.slice(9), ...order.slice(0,9), ...rows]) {
      if (onField.has(p.rowId)) continue;
      onField.add(p.rowId);
      const oldPosition = p.battingOrder ? "" : p.positionNumber;
      const positionNumber = priorFields.get(p.rowId) === oldPosition && fieldOnly.has(p.rowId)
        ? fieldOnly.get(p.rowId)! : oldPosition;
      revised.push({ ...p, battingOrder: "", positionNumber });
    }
    if (!unique(revised.map(p => p.positionNumber)))
      conflict = "以前の守備位置と重複します。該当する打席からオーダーを修正してください。";
    return revised;
  }

  // Only the incoming side of a real substitution can change. For a pair
  // of simultaneous fielding moves both slots have the same pitch boundary.
  const revisedChanges = changes.map((c,n) => {
    if (c.team !== team || !c.slot) return c;
    const i = c.slot - 1, scope = scopes.find(g => g.slots.includes(i));
    if (!scope || c.at < scope.at || identify(c.after) !== base[i].rowId) return c;
    const last = scope.event;
    const simultaneous = last && c.defense && last.defense && c.at === last.at &&
      c.defense.pitch === last.defense.pitch && c.slot !== last.slot &&
      !changes.slice(n+1,scope.first).some(other => other.team === team && other.slot === c.slot);
    if (n+1 < scope.first && !simultaneous) return c;
    const after = batterRecord(place(draft[i], i, scope.positions ? draft[i].positionNumber : c.after.positionNumber));
    const before = n+1 > scope.first && identify(c.before) === base[i].rowId
      ? batterRecord(place(draft[i], i, c.before.positionNumber)) : c.before;
    return { ...c, before, after };
  });

  function project(frame: StateSnapshot): StateSnapshot {
    const count = frame.lineupChanges?.length ?? 0;
    const order = orderAt(frame[key], count);
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const plate = { ...frame.plate };
    const hitting = getBattingTeamKey(frame) === team;
    const slot = hitting ? game.battingOrder : team === "own" ? game.ownBattingOrder : game.opponentBattingOrder;
    game[team === "own" ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber"] = order[slot-1]?.jerseyNumber ?? "";
    const pitcherKey = team === "own" ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
    const arm = order.find(p => p.positionNumber === "1");
    if (arm || frame[key].some(p => p.positionNumber === "1")) game[pitcherKey] = arm?.jerseyNumber ?? "";
    function runner(r: RunnerState): RunnerState {
      const p = order[r.battingOrder-1];
      return r.teamKey !== team || !p ? r : { ...r, name:p.name, jerseyNumber:p.jerseyNumber };
    }
    for (const b of ["first","second","third"] as const) if (game.runners[b]) game.runners[b] = runner(game.runners[b]!);
    if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
    if (plate.displacedRunners) plate.displacedRunners = plate.displacedRunners.map(runner);
    if (plate.retiredBatter) plate.retiredBatter = { ...plate.retiredBatter, runner:runner(plate.retiredBatter.runner) };
    if (hitting && plate.pinchHit) plate.pinchHit = { ...plate.pinchHit, incomingId:order[slot-1].rowId };
    const lineupChanges = frame.lineupChanges?.map((c,i) => c.team === team ? revisedChanges[i] ?? c : c);
    const markers = scopes.flatMap(g => g.marker && g.applies(frame[key], count) ? [g.marker] : []);
    return { ...frame, game, plate, [key]:order, ...(lineupChanges && { lineupChanges }),
      ...(markers.length && { orderCorrections:[...(frame.orderCorrections ?? []), ...markers] }) };
  }

  const starts = record.preAtBatSnapshots.map(project);
  function entry(e: ScoreLogEntry, at: number): ScoreLogEntry {
    if (e.teamKey !== team || !starts[at]) return e;
    const i = e.battingOrder - 1;
    if (!scopes.some(g => g.slots.includes(i))) return e;
    const { unregisteredId, ...rest } = e;
    if (e.pinchHitFor) {
      // A pinch hitter can enter after the saved first pitch of this plate.
      const id = identify(e);
      if (!id || id !== base[i].rowId || !scopes.some(g => g.slots.includes(i) && g.first <= (starts[at].lineupChanges?.length ?? 0))) return e;
      return { ...rest, ...batterRecord(draft[i]), positionNumber:"" };
    }
    if (starts[at][key][i] === record.preAtBatSnapshots[at][key][i]) return e;
    return { ...rest, ...batterRecord(starts[at][key][i]) };
  }
  function live(s: AppState): AppState {
    return { ...project(s), scoreLog:s.scoreLog.map(entry) };
  }
  const saved = getOpeningOrders(record);
  const result = { record:{ ...record, openingOrders:{ ...saved, [key]:orderAt(saved[key],0) },
    state:live(record.state), preAtBatSnapshots:starts, currentAtBatStartSnapshot:project(record.currentAtBatStartSnapshot) },
    history:history.map(live) };
  // A corrected pitcher may have been on the field all along. The real
  // substitution then records a different position and cannot identify
  // the pitcher for the remainder of that plate by itself.
  const mound = scopes.find(g => g.slots.some(i => base[i].positionNumber === "1" || draft[i].positionNumber === "1"));
  const arm = draft.find(p => p.positionNumber === "1");
  function correctedPitcher(at: number, pitch: number) {
    if (!mound || at < mound.at) return;
    const event = mound.event;
    if (event?.at === at && pitch < (event.defense?.pitch ?? 0)) return;
    const frame = record.preAtBatSnapshots[at] ?? record.currentAtBatStartSnapshot;
    if (mound.applies(frame[key],frame.lineupChanges?.length ?? 0) || (event?.defense && event.at === at))
      return arm?.jerseyNumber ?? "";
  }
  if (conflict) return { conflict };
  return mound || changedField ? refreshPitcherAttribution(result,team,correctedPitcher) : result;
}
