import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { AppState, BaseKey, TeamKey } from "./types";
import type { GameRecord } from "./persistence";
import { formatJerseyNumber, formatPlayerLabel, pitcherNumber, activePitcherKey, pitchingTotals } from "./scoreRules";
import { replayOrder, replayPlate, type ReplayCell, type ReplayStep } from "./replay";
import { ReplayField } from "./ReplayField";

interface Props {
  record: GameRecord;
  start: number;
  onClose: () => void;
  Matrix: ComponentType<{
    record: GameRecord; index: number; cell?: ReplayCell; current: boolean; step: ReplayStep; last: boolean;
  }>;
  Board: ComponentType<{ state: AppState; battingTeamKey: TeamKey; pitchCount: number }>;
}

const bases = ["third", "second", "first"] as const;
const baseNames = { first: "一塁", second: "二塁", third: "三塁" };

// A runner keeps the same score cell throughout this batter's turn. Show
// where the runner went so the cell cannot be mistaken for an occupied bag.
function runnerPosition(step: ReplayStep, base: BaseKey, cell?: ReplayCell) {
  if (cell?.marks.some(m => m.kind === "out")) return "アウト";
  if (cell?.marks.some(m => m.kind === "score")) return "生還";
  const at = cell && bases.find(b => step.state.game.runners[b]?.battingOrder === cell.entry.battingOrder);
  return at && at !== base ? baseNames[base][0] + "→" + baseNames[at][0] : baseNames[base];
}

function runnerLabel(step: ReplayStep, base: BaseKey, cell: ReplayCell) {
  const runner = step.state.game.runners[base];
  return runner?.name || formatJerseyNumber(runner?.jerseyNumber) ||
    cell.entry.playerName || formatJerseyNumber(cell.entry.jerseyNumber) || cell.entry.battingOrder + "番";
}

function Arrow({ reverse, skip }: { reverse?: boolean; skip?: boolean }) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20">
    <g transform={reverse ? "translate(20 0) scale(-1 1)" : undefined}
      fill="none" stroke="currentColor" strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round">
      <path d={skip ? "M4 4l7 6-7 6 M16 4v12" : "M6.5 3l7 7-7 7"} />
    </g>
  </svg>;
}

// One cursor into the saved game. No game reducer, persistence or correction
// handlers are mounted here, even for a game which is still in progress.
export function ReplayScreen({ record, start, onClose, Matrix, Board }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const order = useMemo(() => replayOrder(record), [record]);
  const [cursor, setCursor] = useState({ index: start, frame: 0, animate: false });
  const { index, frame, animate } = cursor;
  const plate = useMemo(() => replayPlate(record, index), [record, index]);
  const pos = order.indexOf(index);
  const status = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    if (status.current) status.current.scrollTop = 0;
  }, [index, frame]);

  if (!plate || pos < 0) return <dialog ref={dialog} className="replay-unavailable" onCancel={onClose}>
    <p>この打席を再生するための記録がありません。</p><button onClick={onClose}>閉じる</button>
  </dialog>;

  const { entry, steps } = plate;
  const step = steps[frame];
  const { pitch, state, label, description } = step;
  const previous = steps[frame - 1];
  const last = frame === steps.length - 1;
  const own = entry.teamKey === "own";
  const prior = order[pos - 1];
  const following = order[pos + 1];
  const end = last && following === undefined;

  function seek(to: number | undefined, toEnd = false) {
    if (to === undefined) return;
    const length = toEnd ? replayPlate(record, to)?.steps.length : 1;
    setCursor({ index: to, frame: (length || 1) - 1, animate: false });
  }
  function move(direction: 1 | -1) {
    if (direction === 1 && last) return seek(following);
    if (direction === -1 && frame === 0) return seek(prior, true);
    setCursor({ index, frame: frame + direction, animate: direction === 1 });
  }

  const pitcher = pitcherNumber(state);
  const pitching = own ? state.opponentOrder : state.ownOrder;
  const pitcherText = formatPlayerLabel(pitching.find(p => pitcher ? p.jerseyNumber === pitcher : p.positionNumber === "1"), pitcher);
  const pitchCount = pitchingTotals(state, entry.teamKey).rows.get(activePitcherKey(state))?.total ?? 0;
  const beforePinch = !!entry.pinchHitFor && !!entry.pinchHitAfterPitch && pitch <= entry.pinchHitAfterPitch;
  const batter = beforePinch ? entry.pinchHitFor! : entry;
  const batterText = formatPlayerLabel({ name: batter.playerName, jerseyNumber: batter.jerseyNumber });
  const delivery = previous && pitch > previous.pitch;
  const caption = delivery ? `第${pitch}球` : frame ? "プレー" : `${state.game.inning}回${state.game.half}`;

  return <dialog ref={dialog} className="replay-screen score-shell" aria-label="試合再生"
    data-index={index} data-step={frame} data-steps={steps.length}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onKeyDown={e => {
      if (e.altKey || e.metaKey || e.ctrlKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      if (e.shiftKey) seek(e.key === "ArrowLeft" ? prior : following);
      else move(e.key === "ArrowLeft" ? -1 : 1);
    }}>
    <header className="replay-header">
      <button type="button" data-replay="close" onClick={onClose}><Arrow reverse />スコア出力</button>
      <strong>試合再生</strong>
      <span>{pos + 1} / {order.length} 打席</span>
    </header>
    <section className="replay-stage" data-playing={animate || undefined} data-defense={own ? "opponent" : "own"}>
      <section className="player-row">
        <div className="player-summary-card" key={index}>
          <div className="player-summary-main">
            <div className="player-battery-panel">
              <div className="pitcher-select battery-row pitcher-row">
                <span>ピッチャー</span>
                <b><span className="player-name-text">{pitcherText || "未登録"}</span></b>
              </div>
              <div className="batter-row">
                <img className="batter-icon" src={own ? "assets/batter-red.svg" : "assets/batter-blue.svg"} alt="" />
                <div className="player-copy battery-row">
                  <p>{entry.pinchHitFor && !beforePinch ? "代打" : "バッター"}</p>
                  <strong><span className="player-name-text">{entry.battingOrder}番 {batterText || "未登録"}</span></strong>
                </div>
              </div>
            </div>
            <article className="score-cell replay-batter-cell" aria-label="バッターのスコア">
              <Matrix record={record} index={index} current cell={{ entry, marks: step.marks }} step={step} last={last} />
            </article>
          </div>
          <div className="runner-score-strip">
            {bases.map(base => {
              const cell = step.runners[base];
              const previousCell = previous?.runners[base];
              const changed = cell && previousCell && previousCell.marks.length !== cell.marks.length;
              return <article key={base} className={`runner-score-card replay-runner-cell${cell ? " occupied" : ""}`}
                data-advanced={changed || undefined}>
                <div className="runner-score-title">
                  <span>{runnerPosition(step, base, cell)}</span>
                  {cell && <b>{runnerLabel(steps[0], base, cell)}</b>}
                </div>
                <Matrix record={record} index={index} cell={cell} current={false} step={step} last={last} />
              </article>;
            })}
          </div>
        </div>
      </section>
      <ReplayField key={index + "/" + frame} entry={entry} step={step} previous={previous} animate={animate}>
        <Board state={state} pitchCount={pitchCount} battingTeamKey={entry.teamKey} />
      </ReplayField>
      <div className="replay-transport">
        <div className="replay-progress" aria-hidden="true"><i style={{ width: (100 * frame / Math.max(1, steps.length - 1)) + "%" }} /></div>
        <div className="replay-status" ref={status} role="status" aria-atomic="true">
          <div><span>{caption}</span><strong>{label}</strong></div>
          {step.announcements?.map((message,i)=><p key={i} className="replay-change">{message}</p>)}
          {!!frame && description && description !== label && <p>{description}</p>}
        </div>
        <div className="replay-controls">
          <button type="button" data-replay="prev" disabled={prior === undefined} onClick={() => seek(prior)}>
            <Arrow reverse skip />前の打席
          </button>
          <button type="button" data-replay="back" disabled={prior === undefined && !frame} onClick={() => move(-1)}>
            <Arrow reverse />戻る
          </button>
          <button type="button" data-replay="forward" disabled={end} onClick={() => move(1)}>
            {end ? "再生終了" : "次へ"}{!end && <Arrow />}
          </button>
          <button type="button" data-replay="next" disabled={following === undefined} onClick={() => seek(following)}>
            次の打席<Arrow skip />
          </button>
        </div>
      </div>
    </section>
  </dialog>;
}
