import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DoublePlayPart } from "./scoreRules";
import type { HitType, RunnerDestination, ScoreCellMark } from "./types";

type Example = {
  marks: ScoreCellMark[];
  hitType?: HitType;
  showInningEndSlash?: boolean;
  doublePlay?: DoublePlayPart;
};
type MatrixComponent = ComponentType<Example & { paper: boolean }>;
const topics = ["マスと投球", "三振と出塁", "ヒット", "守備とアウト", "進塁と得点", "交代と回", "メモで残すプレー"];

function MemoGuide() {
  return <div className="legend-memo">
    <p>アウトや進塁など、入力できる結果を先に記録しましょう。記号で表せないことは、スコア表の右端にある<strong>「補足」</strong>に、回と表裏を添えて書きます。</p>
    <div className="legend-memo-example">
      <strong>2番の補足</strong>
      <p>3回裏　暴投で一塁から二塁へ</p>
    </div>
    <p>試合全体のことは<strong>後攻ページの「試合メモ」</strong>に書けます。メモはPDFにも載りますが、得点・球数・自責点などの集計には反映されません。</p>
    <h4>間違えやすい判定</h4>
    <dl>
      <dt>守備妨害</dt>
      <dd>攻撃側が守備を妨げたときは、誰がアウトになったかを書きます。OB は守備側がランナーを妨げた「走塁妨害」です。</dd>
      <dt>暴投（ワイルドピッチ）</dt>
      <dd>捕手が普通に捕れない投球で、誰がどの塁まで進んだかを書きます。P は捕れる球をそらした「捕逸」です。</dd>
      <dt>インフィールドフライ</dt>
      <dd>審判の宣告と、実際に捕ったかどうかを書きます。このアプリの IF は捕手による「打撃妨害」です。</dd>
      <dt>アピールでのアウト</dt>
      <dd>「三塁を踏み忘れた」「フライで塁を離れるのが早かった」など、アウトの理由を書きます。</dd>
    </dl>
    <h4>打球や進塁の内容を補うとき</h4>
    <dl>
      <dt>送りバント（犠打）・スクイズ</dt>
      <dd>「投手前に送りバント。一塁で打者アウト、ランナーは二塁へ」など、バントだったことを添えます。</dd>
      <dt>犠牲フライ・タッチアップ</dt>
      <dd>「センターフライで三塁ランナーがタッチアップして生還」のように書きます。</dd>
      <dt>ライナー・エンタイトルツーベース</dt>
      <dd>「ショートライナー」「打球がバウンドしてフェンスを越え、二塁打」など、打球の様子を残します。</dd>
    </dl>
    <h4>特別な判定や試合のルール</h4>
    <p>スリーバント失敗、申告敬遠、臨時代走、タイブレークで最初から塁にいるランナー、時間切れやコールドの理由もメモで残しましょう。</p>
    <p>入力だけでは塁の状況や球数を再現できない場合があります。実際と違う投球や盗塁を足すと、成績も変わってしまいます。</p>
  </div>;
}

// Render the examples with the same strokes, paths and symbols as the printed sheet.
const pitch = (text: string): ScoreCellMark => ({ kind: "pitch", text, area: "pitch" });
const out = (text: string): ScoreCellMark => ({ kind: "out", text, area: "center" });
const retired = (text: string, area: RunnerDestination = "first"): ScoreCellMark => ({ kind: "fielderOut", text, area });
const hit = (text: string, over = false): ScoreCellMark => ({ kind: "hitLocation", text, over });
const reached = (text: string): ScoreCellMark[] => [
  { kind: "result", text, area: "first" }, { kind: "advance", text: "", area: "first", nonHit: true }
];
const moved = (area: RunnerDestination, playGroup: number): ScoreCellMark => ({ kind: "advance", text: "", area, arrow: true, playGroup });
const note = (text: string, area: RunnerDestination): ScoreCellMark => ({ kind: "note", text, area });
const single: ScoreCellMark[] = [{ kind: "advance", text: "", area: "first", nonHit: false }, hit("8")];

export function ScoreLegend({ Matrix, disabled }: { Matrix: MatrixComponent; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="sheet-legend" aria-haspopup="dialog" onClick={() => setOpen(true)} disabled={disabled}>
      <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="1" y="2.5" width="18" height="15" rx="1"/><path d="M5 3v14M12 6l4 4-4 4-4-4z"/>
      </svg>凡例
    </button>
    {open && createPortal(<LegendDialog Matrix={Matrix} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function LegendDialog({ Matrix, onClose }: { Matrix: MatrixComponent; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  function jump(index: number) {
    const target = list.current!.querySelector<HTMLElement>(index < 0 ? "nav" : "#legend-" + index)!;
    target.focus({ preventScroll: true });
    list.current!.scrollTop = index < 0 ? 0 : target.offsetTop;
  }
  function heading(i: number) {
    return <h3 id={"legend-" + i} tabIndex={-1}>{topics[i]}
      <button type="button" onClick={() => jump(-1)}>目次へ ↑</button>
    </h3>;
  }
  function item(sample: Example | string | null, name: string, description: ReactNode, next?: Example) {
    return <div className="legend-item">
      <div className="legend-key" aria-hidden="true">
        {sample === null ? <span><s className="printed-inning">7</s><span className="written-inning">6</span></span>
          : typeof sample === "string" ? sample : <Matrix {...sample} paper />}
        {next && <Matrix {...next} paper />}
      </div>
      <div><strong>{name}</strong><p>{description}</p></div>
    </div>;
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
    <header><h2 id="legend-title">スコアの凡例</h2>
      <button type="button" onClick={() => dialog.current?.close()}>閉じる</button>
    </header>
    <div ref={list} className="legend-list">
      <nav aria-label="凡例の目次" tabIndex={-1}>
        {topics.map((topic, i) => <button type="button" key={topic} onClick={() => jump(i)}>{topic}</button>)}
      </nav>
      {heading(0)}
      {item({ marks: [pitch("✕"), pitch("●"), pitch("△"), ...single] }, "左の細い列は投球の順番", "× はストライク、○ はボール、△ はファウル。上から読み、2列なら右の列から読みます。打球の結果や死球は右のマスに書きます。")}
      {item({ marks: [...single, moved("second", 1), note("S", "second"), note("(2)", "second")] }, "右下から反時計回り", "右下が一塁、右上が二塁、左上が三塁、左下がホームです。見本ではセンター前に打ち、2番の打席で二塁に盗塁しました。")}
      {item({ marks: [retired("6-3"), out("II")] }, "中央の Ⅰ・Ⅱ・Ⅲ", "その回の何人目のアウトかを示します。見本は2アウト目です。")}
      {item({ marks: [...reached("B"), { kind: "note", text: "l", area: "center" }] }, "ℓ　残塁", "ランナーが塁に残ったままチェンジになりました。")}

      {heading(1)}
      {item({ marks: [retired("K"), out("I")] }, "K　見逃し三振", "バットを振らずに3ストライク。")}
      {item({ marks: [retired("SK"), out("I")] }, "SK　空振り三振", "バットを振って空振りし、3ストライクになりました。")}
      {item({ marks: reached("振逃") }, "逆Kに小さな印　振り逃げ", "キャッチャーが第3ストライクを捕れず、バッターが一塁に間に合いました。")}
      {item({ marks: [retired("K 2-3"), out("I")] }, "逆Kと 2-3　振り逃げでアウト", "キャッチャーが一塁に送球し、バッターはアウトになりました。")}
      {item({ marks: reached("B") }, "B　四球 ／ HP　死球", "フォアボールとデッドボールは青字です。ヒット以外で塁を得たときは黒い直線を引きます。")}
      {item({ marks: reached("IF") }, "IF　打撃妨害", "キャッチャーがバッターの打撃を妨げ、一塁が与えられました。")}

      {heading(2)}
      {item({ marks: single }, "赤い直線と守備番号", "赤い線が一塁までなら単打。赤い数字は打球が飛んだ方向で、8 の下に点があればセンター前です。")}
      {item({ marks: [hit("6")], hitType: "single" }, "数字の右下に赤い弧　内野安打", "見本はショートへの打球で一塁にセーフ。")}
      {item({ marks: [hit("7", true)], hitType: "two-base" }, "赤い線が二塁まで　二塁打", "外野の数字の上の点は、頭上を越えた打球。見本はレフトオーバーです。")}
      {item({ marks: [hit("9", true)], hitType: "three-base" }, "赤い線が三塁まで　三塁打", "見本はライトの頭上を越え、一気に三塁まで進んだ打球です。")}
      {item({ marks: [hit("8", true), note("④", "home"), { kind: "score", text: "E" }], hitType: "home-run" }, "赤い線が一周　ホームラン", "ホームまで赤い線がつながり、外野の数字の上に赤い弧が付きます。")}

      {heading(3)}
      <ol className="legend-fielders" aria-label="守備番号">
        {["投手","捕手","一塁手","二塁手","三塁手","遊撃手","左翼手","中堅手","右翼手"].map((name, i) =>
          <li key={name}><b>{i + 1}</b>{name}</li>)}
      </ol>
      {item({ marks: [retired("6-3"), out("I")] }, "6-3　送球してアウト", "ショート（6）がゴロを捕り、ファースト（3）に送球。数字を左から追うとボールの動きがわかります。")}
      {item({ marks: [retired("3A"), out("I")] }, "3A　自分で一塁を踏む", "A は一塁です。3-1A ならファーストから、一塁をカバーしたピッチャーへの送球です。")}
      {item({ marks: [retired("8"), out("I")] }, "黒い弧　フライアウト", "見本はセンターフライ。F5 の上に弧があれば、サードが捕ったファウルフライです。")}
      {item({ marks: [{kind:"result", text:"6-", area:"first"}] }, "6-　野手選択", "ショートがほかのランナーをアウトにしようとした間に、バッターが一塁に出ました。")}
      {item({ marks: reached("6-3E") }, "E　エラー", "5E はサードのエラー、6-3E はショートから一塁への送球の際のエラーです。")}
      {item({ marks: [...single, retired("1-3 T.O"), out("I")] }, "1-3 と T.O　牽制アウト", "一塁に出たランナーが投手の牽制でアウト。T.O はタッチアウトです。牽制でセーフなら入力は不要です。")}
      {item({ marks: [...reached("B"), retired("6-4", "second"), out("I")], doublePlay: "top" }, "右の括弧と DP　併殺", "1つのプレーで2人がアウト。見本はショートからセカンド、ファーストへ送ったダブルプレーです。",
        { marks: [retired("4-3"), out("II")], doublePlay: "bottom" })}

      {heading(4)}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), note("(3)", "third")] }, "黒い曲線と（3）", "出塁後に進んだ道です。（3）は3番の打席中の進塁。一気に進むと線はつながり、別のプレーなら途中で切れます。")}
      {item({ marks: [...single, moved("second", 1), note("S", "second"), note("(2)", "second")] }, "S　盗塁", "2人が同時に盗塁すると DS（重盗）、3人なら TS（三重盗）です。")}
      {item({ marks: [...single, retired("CS 2-6", "second"), out("II")] }, "CS　盗塁失敗", "見本は二塁へ盗塁し、キャッチャーからショートへの送球でアウトになった場面です。")}
      {item("P・BK", "P　捕逸 ／ BK　ボーク", "捕手が捕れる球をそらした場合は P、投手の反則で進んだ場合は BK です。")}
      {item("OB", "OB　走塁妨害", "守備側に走塁を妨げられ、塁が与えられました。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("③", "home"), { kind: "score", text: "E" }] }, "赤い丸　得点", "塗りつぶしは自責点、中抜きは自責点にならない得点です。自責点は入力内容からの推定です。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("E", "home"), note("3", "home"), { kind: "score", text: "" }] }, "左下の ③ と 3　打点の有無", "③ は3番に打点が付きます。丸のない 3 は3番の打席でホームに帰り、打点が付かなかった得点です。")}

      {heading(5)}
      {item("H", "守備欄の H と赤い波線", "H は代打。マスの左にある赤い波線は、その打席からバッターが交代した印です。守備の数字は左から順に読みます。")}
      {item({ marks: [retired("SK"), out("III")], showInningEndSlash: true }, "右下の二重斜線　チェンジ", "その回の攻撃がここで終わりました。")}
      {item(null, "回の数字の書き直し", "同じ回に打順が一巡すると、続きを次の列に書きます。印刷された回を二重線で消し、横に実際の回を書きます。")}

      {heading(6)}
      <MemoGuide />
    </div>
  </dialog>;
}
