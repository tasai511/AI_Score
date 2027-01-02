import { pendingFielders } from "./defense";
import type { DefenseRevision } from "./defenseRevision";
import type { GameRecord, StateSnapshot } from "./persistence";
import { assignPosition, batterRecord, getBattingTeamKey, getScoreLogKey } from "./scoreRules";
import type { AppState, OrderCorrection, Player, RunnerState, ScoreLogEntry, TeamKey } from "./types";

const active = (rows: Player[]) => rows.slice(0, 9);
const pitcher = (rows: Player[]) => rows.find(p => p.positionNumber === "1");
const samePlayer = (a?: Player, b?: Player) => a === b || (a?.rowId === b?.rowId &&
  a?.jerseyNumber === b?.jerseyNumber && a?.name === b?.name &&
  a?.positionNumber === b?.positionNumber && a?.batterBox === b?.batterBox);
const slotRow = (p: Player, i: number, positionNumber = p.positionNumber): Player =>
  ({ ...p, battingOrder: i < 9 ? String(i + 1) : "", positionNumber });

type Result = { record: GameRecord } | { conflict: string };

// Keep a real substitution in the history. It replaces just the events at
// this pitch; it is neither a new starter nor a silent lineup correction.
export function reviseDefense(record: GameRecord, index: number, revision: DefenseRevision,
  replacement: AppState): Result {
  const batting = getBattingTeamKey(revision.before);
  const team = batting === "own" ? "opponent" : "own";
  const rows = team === "own" ? replacement.ownOrder : replacement.opponentOrder;
  return correctOrderAt(record, team, rows, index, { ...revision, replacement });
}

// An index is a raw scoreLog index, *not* a batting order or inning number.
export function correctOrderAt(record: GameRecord, team: TeamKey, rows: Player[], index?: number,
  defense?: DefenseRevision & { replacement: AppState }): Result {
  const { state, preAtBatSnapshots: starts } = record;
  const at = index ?? state.scoreLog.length;
  const start = index === undefined ? state : starts[index];
  const anchor = defense?.after ?? start;
  const own = team === "own", key = own ? "ownOrder" : "opponentOrder";
  const pitcherKey = own ? "currentPitcherJerseyNumber" : "currentOpponentPitcherJerseyNumber";
  const batterKey = own ? "currentBatterJerseyNumber" : "currentOpponentBatterJerseyNumber";
  if (!start || (index !== undefined && (!state.scoreLog[index] || state.scoreLog[index].tieBreakBase))) {
    return { conflict: "この打席のオーダーが見つかりません。" };
  }
  const base = anchor[key];
  const ids = new Set(rows.map(p => p.rowId));
  const unique = (values: string[]) => new Set(values.filter(Boolean)).size === values.filter(Boolean).length;
  if (rows.length < 9 || ids.size !== rows.length || base.some(p => !ids.has(p.rowId)) ||
      !unique(rows.map(p => p.jerseyNumber)) || !unique(rows.map(p => p.positionNumber))) {
    return { conflict: "選手、背番号、守備位置の重複を確認してください。" };
  }
  const draft = rows.map((p, i) => slotRow(p, i));
  if (!defense && draft.length === base.length && draft.every((p, i) => samePlayer(p, base[i]))) return { record };

  const pitch = defense?.pitch ?? anchor.plate.pitchOwners?.length ?? anchor.plate.pitches.length;
  const marker: OrderCorrection = {
    at, team, pitch,
    slots: active(draft).flatMap((p, i) => p.rowId !== base[i].rowId ||
      p.name !== base[i].name || p.jerseyNumber !== base[i].jerseyNumber ? [i + 1] : []),
    pitcher: pitcher(base)?.rowId !== pitcher(draft)?.rowId ||
      pitcher(base)?.jerseyNumber !== pitcher(draft)?.jerseyNumber
  };
  const changes = [...((defense?.replacement ?? anchor).lineupChanges ?? [])];
  const firstChange = changes.length;
  const firstEdit = anchor.orderCorrections?.length ?? 0;
  const sourceKeys = new Map(state.scoreLog.map((e, i) => [getScoreLogKey(e), i]));
  const pendingSlots = new Map<string, number>();
  for (const id of pendingFielders({lineupChanges:changes}, team).keys()) pendingSlots.set(id, 0);
  const corrected = starts.slice();
  let previous = anchor;
  let order = draft;
  let conflict = "";

  // Each pair of snapshots tells us what actually changed between them.
  // Carry the corrected occupants and positions forward until the corresponding
  // slot is explicitly reassigned. A returning starter is a real assignment too.
  function advance(frame: StateSnapshot) {
    const old = previous[key], saved = frame[key];
    const before = order;
    const people = new Map([...before, ...saved].map(p => [p.rowId, p]));
    const byId = new Map(old.map(p => [p.rowId, p]));
    for (const person of before) {
      const prev = byId.get(person.rowId), next = people.get(person.rowId)!;
      people.set(person.rowId, { ...person,
        name: prev && prev.name !== next.name ? next.name : person.name,
        jerseyNumber: prev && prev.jerseyNumber !== next.jerseyNumber ? next.jerseyNumber : person.jerseyNumber,
        batterBox: prev && prev.batterBox !== next.batterBox ? next.batterBox : person.batterBox });
    }
    // The old and new changes can have different lengths (a swap is two
    // entries, a reserve is one). Read with the old cursor, write to the new.
    const suffix = (frame.lineupChanges ?? []).slice(previous.lineupChanges?.length ?? 0);
    const occupants = active(before).map(p => people.get(p.rowId)!);
    const positions = active(before).map(p => p.positionNumber);
    for (let c of suffix) {
      // A fielder's batting slot may have been unknown when the swap was
      // recorded. Resolve both sides against the order *before* the swap.
      if (c.team === team && c.pendingId) {
        const { pendingId, ...event } = c;
        const slot = pendingSlots.get(pendingId) ??
          active(before).findIndex(p => p.positionNumber === c.before.positionNumber) + 1;
        pendingSlots.set(pendingId, slot);
        if (slot) c = { ...event, slot };
      }
      if (c.team !== team || !c.slot) { changes.push(c); continue; }
      const i = c.slot - 1;
      const prior = slotRow(occupants[i], i, positions[i]);
      const incoming = c.after.playerRowId && c.after.playerRowId !== c.before.playerRowId
        ? people.get(c.after.playerRowId) : undefined;
      if (incoming && incoming.rowId === prior.rowId) {
        conflict = "この後に交代で入る選手が、すでに同じ打順に入っています。";
        return;
      }
      if (incoming) occupants[i] = incoming;
      if (c.defense || c.after.positionNumber !== c.before.positionNumber) positions[i] = c.after.positionNumber;
      const next = slotRow(occupants[i], i, positions[i]);
      changes.push({ ...c, before: batterRecord(prior), after: batterRecord(next) });
    }
    // Replay a later batting-order move as a permutation of the corrected
    // slots. A pinch hitter, on the other hand, comes in by player identity.
    const from = active(saved).map(p => active(old).findIndex(q => p.rowId === q.rowId));
    order = active(saved).map((p, i) => {
      const j = from[i];
      return j < 0 ? slotRow(people.get(p.rowId)!, i, before[i].positionNumber)
        : slotRow(occupants[j], i, before[j].positionNumber);
    });
    for (const [i, p] of active(saved).entries()) {
      const j = from[i] < 0 ? i : from[i];
      if (p.positionNumber !== old[j].positionNumber) order = assignPosition(order, i, p.positionNumber);
      else if (positions[j] !== before[j].positionNumber) order = assignPosition(order, i, positions[j]);
    }
    const used = new Set(order.map(p => p.rowId));
    if (used.size !== 9) {
      conflict = "この後の交代で同じ選手が二つの打順に入ります。打順と控え選手を確認してください。";
      return;
    }
    // Keep bench identities stable even when the person sent to the bench
    // is different from the one in the old snapshot.
    for (const p of [...saved.slice(9), ...before]) {
      if (used.has(p.rowId)) continue;
      used.add(p.rowId);
      const person = people.get(p.rowId)!;
      // A later assignment (or first actual substitution) takes precedence
      // over a field-only registration made while correcting this plate.
      const previousPosition = byId.get(p.rowId)?.positionNumber;
      const savedPosition = saved.find((q,i) => i >= 9 && q.rowId === p.rowId)?.positionNumber;
      const position = savedPosition !== undefined && savedPosition !== previousPosition
        ? savedPosition : person.battingOrder ? "" : person.positionNumber;
      order.push(slotRow(person, order.length, position));
    }
    if (!unique(order.map(p => p.jerseyNumber))) conflict = "この後の交代で背番号が重複します。";
    if (!unique(order.map(p => p.positionNumber))) conflict = "この後の交代で守備位置が重複します。";
    previous = frame;
  }

  function project(frame: StateSnapshot, i: number): StateSnapshot {
    const previousOrder = order, prior = previous[key];
    if (frame !== start) advance(frame);
    if (conflict) return frame;
    const pending = [...pendingFielders({ lineupChanges: changes }, team).values()];
    if (pending.some(p => active(order).some(row => row.rowId === p.playerRowId ||
        row.positionNumber && row.positionNumber === p.positionNumber))) {
      conflict = "打順が未登録の守備交代と重なります。先に該当選手を登録してください。";
      return frame;
    }
    const batting = getBattingTeamKey(frame) === team;
    const game = { ...frame.game, runners: { ...frame.game.runners } };
    const slot = batting ? game.battingOrder : own ? game.ownBattingOrder : game.opponentBattingOrder;
    game[batterKey] = order[slot - 1]?.jerseyNumber ?? "";
    const arm = pitcher(order);
    if (arm || pitcher(frame[key])) game[pitcherKey] = arm?.jerseyNumber ?? "";
    if (defense && !arm) {
      const pendingArm = pending.find(p => p.positionNumber === "1");
      if (pendingArm) game[pitcherKey] = pendingArm.jerseyNumber;
      else if (frame.game[pitcherKey] === anchor.game[pitcherKey])
        game[pitcherKey] = defense.replacement.game[pitcherKey];
    }
    const plate = { ...frame.plate };
    // Pinch hitters do not appear in lineupChanges. A backdated edit must
    // still leave the incoming player on the bench until the actual change.
    const entry = state.scoreLog[i];
    if (!defense && batting && entry?.pinchHitAfterPitch &&
        (entry.playerRowId ?? entry.unregisteredId) === order[entry.battingOrder - 1]?.rowId) {
      conflict = "この後に代打で入る選手が、すでに同じ打順に入っています。";
      return frame;
    }
    if (batting && plate.pinchHit) {
      const ph = plate.pinchHit;
      const current = order[slot - 1];
      if (current.rowId === ph.original.rowId) delete plate.pinchHit;
      else {
        const original = ph.afterPitch && corrected[i] ? corrected[i][key][slot - 1] :
          prior[slot - 1].rowId === ph.original.rowId ? previousOrder[slot - 1] :
          order.find(p => p.rowId === ph.original.rowId) ?? ph.original;
        if (!defense && original.rowId === current.rowId) {
          conflict = "この後に代打で入る選手が、すでに同じ打順に入っています。";
          return frame;
        }
        plate.pinchHit = { ...ph, incomingId: current.rowId,
          original: slotRow(original, slot - 1, current.positionNumber) };
      }
    }
    function runner(r: RunnerState) {
      const origin = r.scoreLogKey ? sourceKeys.get(r.scoreLogKey) : undefined;
      // A runner already on base keeps the earlier hit and identity; an
      // actual pinch runner, if any, has already been applied in this frame.
      if (r.teamKey !== team || (origin !== undefined && origin < at) ||
          (origin === undefined && Object.values(anchor.game.runners).some(p => p?.id === r.id))) return r;
      const player = order[r.battingOrder - 1];
      return player ? { ...r, name: player.name, jerseyNumber: player.jerseyNumber } : r;
    }
    for (const base of ["first","second","third"] as const) {
      const r = game.runners[base];
      if (r) game.runners[base] = runner(r);
    }
    if (plate.scoringRunners) plate.scoringRunners = plate.scoringRunners.map(runner);
    if (plate.displacedRunners) plate.displacedRunners = plate.displacedRunners.map(runner);
    if (plate.retiredBatter) plate.retiredBatter = { ...plate.retiredBatter, runner: runner(plate.retiredBatter.runner) };
    const edits = frame.orderCorrections ?? [];
    return { ...frame, [key]: order, game, plate,
      ...((frame.lineupChanges || changes.length) && { lineupChanges: changes.slice() }),
      ...(!defense && { orderCorrections: [...edits.slice(0, firstEdit), marker, ...edits.slice(firstEdit)] }) };
  }

  const count = state.scoreLog.length;
  // A live edit is not permission to change deliveries already thrown.
  const live = index === undefined;
  const fresh = !pitch && !anchor.plate.confirmedPlayCount && !anchor.plate.result;
  if (!live) {
    // For a mid-plate change the pre-pitch snapshot must stay unchanged.
    for (let i = at + (defense && pitch > 0 ? 1 : 0); i < count; ++i) {
      if (!starts[i]) return { conflict: "訂正に必要な打席の記録がありません。" };
      corrected[i] = project(starts[i], i);
      if (conflict) return { conflict };
    }
    // A change just before a manual tie-break is edited on its first real
    // batter. Keep the two automatic runner snapshots in sync as well.
    if (defense && !pitch && defense.original.some(c => c.at < at)) {
      const frame = corrected[at];
      for (let i = at - 1; i >= 0 && state.scoreLog[i].tieBreakBase; --i) {
        const tr = corrected[i];
        corrected[i] = { ...tr, [key]: frame[key], lineupChanges: frame.lineupChanges,
          game: { ...tr.game, [pitcherKey]: frame.game[pitcherKey], [batterKey]: frame.game[batterKey] } };
      }
    }
  }
  const current = live ? record.currentAtBatStartSnapshot : project(record.currentAtBatStartSnapshot, count);
  if (conflict) return { conflict };
  const next = project(state, count);
  if (conflict) return { conflict };
  const { scoreLog: _log, ...now } = next as AppState;

  function batter(e: ScoreLogEntry, i: number) {
    const start = corrected[i], slot = e.battingOrder - 1;
    const player = start[key][slot];
    const prior = starts[i][key][slot];
    const { unregisteredId: _blank, pinchHitFor: _old, pinchHitAfterPitch: _pitch, ...rest } = e;
    if (e.pinchHitFor && e.pinchHitAfterPitch) {
      // A substitution after one or more pitches belongs to the original
      // batter's slot, and the incoming hitter still gets the final result.
      const id = e.playerRowId ?? e.unregisteredId;
      const incoming = start[key].find(p => p.rowId === id);
      const old = starts[i][key].find(p => p.rowId === id);
      if (incoming && old && !samePlayer(incoming, old)) {
        // A number/name first supplied during the substitution takes precedence.
        const hitter = { ...incoming, positionNumber: "",
          jerseyNumber: old.jerseyNumber === e.jerseyNumber ? incoming.jerseyNumber : e.jerseyNumber,
          name: old.name === e.playerName ? incoming.name : e.playerName,
          batterBox: old.batterBox === e.batterBox ? incoming.batterBox : e.batterBox };
        return { ...rest, ...batterRecord(hitter), pinchHitFor: batterRecord(player), pinchHitAfterPitch: e.pinchHitAfterPitch };
      }
      return samePlayer(player, prior) ? e : { ...e, pinchHitFor: batterRecord(player) };
    }
    if (samePlayer(player, prior) && samePlayer(start.plate.pinchHit?.original, starts[i].plate.pinchHit?.original)) return e;
    const sub = start.plate.pinchHit;
    return { ...rest, ...batterRecord(player),
      ...(sub && { pinchHitFor: batterRecord(sub.original), pinchHitAfterPitch: sub.afterPitch, positionNumber: "" }) };
  }

  // Record charge follows the pitcher on the mound for each delivery, not
  // necessarily the one at the end of the plate appearance.
  const relief = changes.slice(firstChange).filter(c => c.team === team && c.after.positionNumber === "1");
  function owner(original: string, i: number, delivery: number) {
    if (i < at || (i === at && delivery < pitch)) return original;
    const frame = corrected[i] ?? current;
    const old = starts[i] ?? record.currentAtBatStartSnapshot;
    const change = relief.filter(c => c.at === i && c.defense && c.defense.pitch > 0 &&
      c.defense.pitch <= delivery).pop();
    if (change) return change.after.jerseyNumber;
    if (defense && i === at) return defense.replacement.game[pitcherKey];
    const was = pitcher(old[key])?.jerseyNumber ?? old.game[pitcherKey];
    // A later correction made between pitches may already have taken effect.
    if (original === was) return pitcher(frame[key])?.jerseyNumber ?? frame.game[pitcherKey];
    return original;
  }
  function deliveries(e: Pick<ScoreLogEntry, "pitchOwners" | "intentionalWalkPitcher">, i: number) {
    return {
      ...(e.pitchOwners && { pitchOwners: e.pitchOwners.map((n, j) => owner(n, i, j)) }),
      ...(e.intentionalWalkPitcher !== undefined && { intentionalWalkPitcher:
        owner(e.intentionalWalkPitcher, i, e.pitchOwners?.length ?? 0) })
    };
  }
  const outs = runnerOutTimes(record, at);
  const scoreLog = live ? state.scoreLog : state.scoreLog.map((e, i) => {
    if (e.teamKey === team) return i < at ? e : batter(e, i);
    const out = outs.get(getScoreLogKey(e));
    const firstPlay = i + (e.tieBreakBase === "second" ? 2 : 1);
    if (i < at && !out && !(e.tieBreakBase && firstPlay >= at)) return e;
    return { ...e, ...deliveries(e, i),
      ...(e.tieBreakPitcher !== undefined && { tieBreakPitcher: owner(e.tieBreakPitcher, firstPlay, 0) }),
      marks: e.marks.map(m => m.outPitcher === undefined ? m : { ...m,
        outPitcher: owner(m.outPitcher, out?.at ?? i, out?.pitch ?? Math.max(0, (e.pitchOwners?.length ?? 0) - 1)) }) };
  });
  if (!live && getBattingTeamKey(next) !== team) Object.assign(next.plate, deliveries(next.plate, count));
  const opening = !defense && at === 0 && fresh &&
    !(anchor.plate.pinchHit && getBattingTeamKey(anchor) === team) &&
    !changes.slice(0, firstChange).some(c => c.team === team);
  const openingOrders = record.openingOrders ?? { ownOrder: anchor.ownOrder, opponentOrder: anchor.opponentOrder };
  return { record: { ...record,
    ...(opening && { openingOrders: { ...openingOrders, [key]: draft } }),
    state: { ...next, scoreLog }, preAtBatSnapshots: corrected,
    currentAtBatStartSnapshot: live && fresh ? now : current
  } };
}

// Outs on earlier runners are written to the runner's original score cell.
export function runnerOutTimes(record: GameRecord, from = 0) {
  const times = new Map<string, { at: number; pitch: number }>();
  const plates = [...record.state.scoreLog, record.state.plate];
  for (let at = from; at < plates.length; ++at) {
    const start = record.preAtBatSnapshots[at] ?? record.currentAtBatStartSnapshot;
    const plate = plates[at];
    for (const runner of Object.values(start.game.runners)) {
      if (runner?.scoreLogKey) times.set(runner.scoreLogKey, { at, pitch: Math.max(0, (plate.pitchOwners?.length ?? 0) - 1) });
    }
    for (const step of plate.steps ?? []) {
      for (const id of step.outs ?? []) times.set(id, { at, pitch: step.between ? step.pitch : Math.max(0, step.pitch - 1) });
    }
  }
  return times;
}
