import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { BatterChangeWave } from "./ScoreInk";
import { useMarks } from "./preferences";
import { limitsFor, topicsFor, type ExampleCell, type Key } from "./scoreLegendData";
import type { ScoreCellMark } from "./types";

type Graphics = {
  Matrix: ComponentType<ExampleCell & { paper: boolean }>;
  Symbol: ComponentType<{ mark: ScoreCellMark }>;
};


function LegendIcon() {
  return <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="1" y="2.5" width="18" height="15" rx="1"/><path d="M5 3v14M12 6l4 4-4 4-4-4z"/>
  </svg>;
}

function KeyMark({ label, glyph, Symbol }: { label: string; glyph: Key[2]; Symbol: Graphics["Symbol"] }) {
  if (typeof glyph === "object") return <Symbol mark={glyph}/>;
  if (!glyph) return <>{label}</>;
  if (glyph === "inning") {
    return <svg viewBox="0 0 60 30" className="matrix-inning-end-slash"><path d="M20 27 L35 3 M27 27 L42 3"/></svg>;
  }
  const paths = {
    wave: "M6 15q3-6 6 0t6 0t6 0t6 0t6 0t6 0t6 0t6 0",
    line: "M17 27 L43 3",
    arrow: "M30 27V3 M25 8L30 3L35 8",
    curve: "M46 26V15Q46 5 36 5H13 M18 1L13 5L18 10"
  };
  const red = glyph === "line" || glyph === "wave";
  return <svg viewBox="0 0 60 30" fill="none" stroke={red ? "#e83b2e" : "#111"}
    strokeWidth={red ? 2 : 1.6} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[glyph]}/>
  </svg>;
}

export function ScoreLegend({ Matrix, Symbol, disabled }: Graphics & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="sheet-legend" aria-haspopup="dialog" onClick={() => setOpen(true)} disabled={disabled}>
      <LegendIcon/>凡例
    </button>
    {open && createPortal(<LegendDialog Matrix={Matrix} Symbol={Symbol} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function LegendDialog({ Matrix, Symbol, onClose }: Graphics & { onClose: () => void }) {
  const marks = useMarks();
  const topics = topicsFor(marks);
  const limits = limitsFor(marks);
  const headings = [...topics.map(topic => topic.name), "注意事項とメモ"];
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  function jump(index: number) {
    const target = list.current!.querySelector<HTMLElement>(index < 0 ? "nav" : "#legend-" + index)!;
    // The section, unlike its sticky heading, never moves when scrolling.
    list.current!.scrollTop = index < 0 ? 0 : target.parentElement!.offsetTop;
    target.focus({ preventScroll: true });
  }
  function heading(i: number) {
    return <h3 id={"legend-" + i} tabIndex={-1}>
      <span><b aria-hidden="true">{String(i + 1).padStart(2, "0")}</b>{headings[i]}</span>
      <button type="button" onClick={() => jump(-1)}>目次へ ↑</button>
    </h3>;
  }
  return <dialog className="score-legend" ref={dialog} aria-labelledby="legend-title" onClose={onClose}
    onPointerDownCapture={e => {
      // Mobile browsers may retarget a backdrop tap to nearby content.
      const r = e.currentTarget.getBoundingClientRect();
      pressedOutside.current = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    }}
    onClickCapture={e => {
      if (e.target === e.currentTarget || (pressedOutside.current && e.detail > 0)) {
        e.stopPropagation();
        e.currentTarget.close();
      }
    }}>
    <header><h2 id="legend-title"><LegendIcon/>スコアの凡例</h2>
      <button type="button" onClick={() => dialog.current?.close()}>閉じる</button>
    </header>
    <div ref={list} className="legend-list">
      <nav aria-label="凡例の目次" tabIndex={-1}>
        {headings.map((topic, i) => <button type="button" key={topic} onClick={() => jump(i)}>{topic}</button>)}
      </nav>
      {topics.map(({name, keys, fielders, examples, notes}, i) =>
        <section key={name} aria-labelledby={"legend-" + i}>
          {heading(i)}
          {fielders && <>
            <h4>守備番号</h4>
            <ol className="legend-fielders">
              {fielders.map((name, j) => <li key={name}><b>{j + 1}</b>{name}</li>)}
            </ol>
          </>}
          <h4>記号と意味</h4>
          <table className="legend-symbols" aria-label={name + "の記号と意味"}>
            <tbody>
              {keys.map(([label, meaning, glyph]) =>
                <tr key={meaning}>
                  <th scope="row" aria-label={label}>
                    <span aria-hidden="true"><KeyMark label={label} glyph={glyph} Symbol={Symbol}/></span>
                  </th>
                  <td>{meaning}</td>
                </tr>)}
            </tbody>
          </table>
          <h4>記入例</h4>
          <div className="legend-examples">
            {examples.map(([title, detail, ...cells]) =>
              <div className="legend-item" key={title}>
                <div className="legend-key" aria-hidden="true">
                  {cells.map(({batterChange, ...cell}, j) => <div key={j}>
                    <Matrix {...cell} paper />
                    {batterChange && <BatterChangeWave/>}
                  </div>)}
                </div>
                <div><strong>{title}</strong><p>{detail}</p></div>
              </div>)}
            {i === 5 && <div className="legend-item">
              <div className="legend-key" aria-hidden="true"><s className="printed-inning">7</s><span className="written-inning">6</span></div>
              <div><strong>6回の攻撃が続くとき</strong><p>打順が一巡したので、次の列の「7」を二重線で消し、「6」と書き直した例です。</p></div>
            </div>}
          </div>
          {notes && <aside className="legend-note">
            <strong>補足</strong>{notes.map(note => <p key={note}>{note}</p>)}
          </aside>}
        </section>)}
      <section aria-labelledby={"legend-" + topics.length}>
        {heading(topics.length)}
        <div className="legend-memo">
          <p>ドリームスコアは少年野球向けです。初めての方でもスコアをつけられるように、記録を簡略化しているところがあります。</p>
          <h4>このアプリでの記録</h4>
          <dl>{limits.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
          <h4>打席メモに残すプレー</h4>
          <p>守備妨害などでアウトになったら、結果は通常のアウトとして記録し、理由をメモに残せます。</p>
          <p>臨時代走で元の選手が試合に残る場合や、インフィールドフライ、アピールアウトなど、専用の記号がないプレーにも使えます。</p>
          <div className="legend-note">
            <strong>補足欄の例</strong>
            <p className="legend-memo-example">4回表②: 一塁走者の川崎に打球が当たり、守備妨害でアウト</p>
            <p>打席メモはバッターの「補足」欄と、各打席の解説に表示されます。</p>
          </div>
        </div>
      </section>
    </div>
  </dialog>;
}
