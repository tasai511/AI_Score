import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DoublePlayPart, PitcherChange } from "./scoreRules";
import type { HitType, RunnerDestination, ScoreCellMark } from "./types";

type Example = {
  marks: ScoreCellMark[];
  hitType?: HitType;
  showInningEndSlash?: boolean;
  doublePlay?: DoublePlayPart;
  pitching?: PitcherChange[];
};
type MatrixComponent = ComponentType<Example & { paper: boolean }>;
const topics = ["マスと投球", "三振と出塁", "ヒット", "守備とアウト", "進塁と得点", "交代と回", "メモで残すプレー"];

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
const timed = (mark: ScoreCellMark, timing = 1): ScoreCellMark => ({...mark, timing});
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
      {item({ marks: [...single, moved("second", 1), note("(2)", "second")] }, "右下から反時計回り", "右下が一塁、右上が二塁、左上が三塁、左下がホームです。センター前ヒットの後、2番の打席で二塁へ進んだ例です。")}
      {item({ marks: [{...retired("6-3"), grounder: true}, out("II")] }, "中央の Ⅰ・Ⅱ・Ⅲ", "その回の何人目のアウトかを示します。見本は2アウト目です。")}
      {item({ marks: [...reached("B"), { kind: "note", text: "l", area: "center" }] }, "ℓ　残塁", "ランナーが塁に残ったままチェンジになりました。")}

      {heading(1)}
      {item({ marks: [retired("K"), out("I")] }, "K　見逃し三振", "バットを振らずに3ストライク。")}
      {item({ marks: [retired("SK"), out("I")] }, "丸で囲んだK　空振り三振", "バットを振って空振りし、3ストライクになりました。")}
      {item({ marks: reached("振逃") }, "逆K　振り逃げ", "キャッチャーが第3ストライクを捕れず、バッターが一塁に間に合いました。")}
      {item({ marks: [retired("K 2-3"), out("I")] }, "Kと 2-3　振り逃げでアウト", "キャッチャーが一塁に送球し、バッターはアウトになりました。")}
      {item({ marks: reached("B") }, "B　四球 ／ DB　死球", "どちらも右下に青字で書きます。安打以外の出塁には斜線を引きません。", { marks: reached("HP") })}
      {item({ marks: [...reached("B"), moved("second", 1), note("(4)", "second")] }, "四死球で押し出されたとき", "ランナーのマスには、進んだ塁にバッターの打順だけを書きます。得点して打点がつけば丸数字にします。")}
      {item({ marks: reached("IF") }, "IF2　打撃妨害", "キャッチャーがバッターの打撃を妨げ、一塁が与えられました。")}

      {heading(2)}
      {item({ marks: single }, "赤い直線と守備番号", "赤い線が一塁までなら単打。赤い数字は打球が飛んだ方向で、8 の下に点があればセンター前です。")}
      {item({ marks: [hit("6")], hitType: "single" }, "赤い弧で囲んだ数字　内野安打", "黒い数字は打球を処理した選手の守備番号です。見本はショートへの内野安打です。")}
      {item({ marks: [hit("7", true)], hitType: "two-base" }, "赤い線が二塁まで　二塁打", "外野の数字の上の点は、頭上を越えた打球。見本はレフトオーバーです。")}
      {item({ marks: [hit("9", true)], hitType: "three-base" }, "赤い線が三塁まで　三塁打", "見本はライトの頭上を越え、一気に三塁まで進んだ打球です。")}
      {item({ marks: [hit("8", true), note("④", "home"), { kind: "score", text: "E" }], hitType: "home-run" }, "赤い線が一周　ホームラン", "ホームまで赤い線がつながり、外野の数字の上に赤い弧が付きます。")}

      {heading(3)}
      <ol className="legend-fielders" aria-label="守備番号">
        {["投手","捕手","一塁手","二塁手","三塁手","遊撃手","左翼手","中堅手","右翼手"].map((name, i) =>
          <li key={name}><b>{i + 1}</b>{name}</li>)}
      </ol>
      {item({ marks: [{...retired("6-3"), grounder: true}, out("I")] }, "6-3　ゴロを送球してアウト", "最初の数字の下の弧がゴロです。ショート（6）が捕り、ファースト（3）に送球しました。")}
      {item({ marks: [{...retired("3A"), grounder: true}, out("I")] }, "3A　自分で一塁を踏む", "A は一塁です。3-1A ならファーストから、一塁をカバーしたピッチャーへの送球です。")}
      {item({ marks: [retired("8"), out("I")] }, "黒い弧　フライアウト", "見本はセンターフライ。F5 の上に弧があれば、サードが捕ったファウルフライです。")}
      {item({ marks: [{kind:"result", text:"6-", area:"first", grounder:true}] }, "6-　野手選択", "ショートがほかのランナーをアウトにしようとした間に、バッターが一塁に出ました。")}
      {item({ marks: reached("6-3E") }, "E　エラー", "5E はサードのエラー、6-3E はショートから一塁への送球の際のエラーです。")}
      {item({ marks: [...single, {...retired("1-3 T.O"), pickoff: true, timing:1}, out("I")] }, "1-3TO′　牽制アウト", "一塁で牽制死した例です。記号は次の塁の欄に書きます。TO はタッチアウト。牽制で戻れたときは入力不要です。")}
      {item({ marks: [hit("9"), {...retired("9-2 T.O", "home"), flyThrow:true}, out("III")], hitType:"three-base", doublePlay:"top" }, "フライを捕った後の送球", "ライトが捕球して2アウト。打者の9に送球を示す「-」が付きます。ホームで3アウトになったランナーの欄に9-2と書きます。",
        { marks: [{...retired("9"), flyOut:true, flyThrow:true}, out("II")], doublePlay:"bottom", showInningEndSlash:true })}
      {item({ marks: [...reached("B"), retired("6-4", "second"), out("I")], doublePlay: "top" }, "右の括弧と DP　併殺", "1つのプレーで2人がアウト。見本はショートからセカンド、ファーストへ送ったダブルプレーです。",
        { marks: [retired("4-3"), out("II")], doublePlay: "bottom" })}

      {heading(4)}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), note("(3)", "third")] }, "黒い曲線と（3）", "3番の打席で一塁から三塁へ進んだ例です。一度に2つ以上進むときだけ、通過した塁を線でつなぎます。")}
      {item({ marks: [...single, moved("second", 1), timed(note("S", "second"))] }, "S′　盗塁", "ランナーと、そのときのバッターの投球欄に同じ印が付きます。同じ回の攻撃中は ′、″ と印が増えます。同時に2人なら DS（重盗）、3人なら TS（三重盗）です。",
        {marks:[pitch("✕"),timed(pitch("●")),pitch("△")]})}
      {item({ marks: [...single, timed(retired("CS 2-6", "second")), out("II")] }, "ST′　盗塁失敗", "二塁への盗塁で、キャッチャーからショートへ送球されてタッチアウト。送球経路が分かる場合は下に 2-6TO と書きます。")}
      {item({marks:[...single, timed(note("P","second"))]}, "PB　捕逸 ／ BK　ボーク", "捕手が捕れる球をそらして進むと PB、投手の反則で進むと BK。投球の合間に起きた場合は投球欄に印だけを入れ、球数に含めません。")}
      {item("OB", "OB　走塁妨害", "守備側に走塁を妨げられ、塁が与えられました。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("③", "home"), { kind: "score", text: "E" }] }, "赤い丸　得点", "塗りつぶしは自責点、中抜きは自責点にならない得点です。自責点は入力内容からの推定です。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("E", "home"), note("3", "home"), { kind: "score", text: "" }] }, "左下の ③ と 3　打点の有無", "③ は3番に打点が付きます。丸のない 3 は3番の打席でホームに帰り、打点が付かなかった得点です。")}

      {heading(5)}
      {item("H", "守備欄の H と赤い波線", "H は代打。マスの左にある赤い波線は、その打席からバッターが交代した印です。守備の数字は左から順に読みます。")}
      {item({ marks: [retired("SK"), out("III")], showInningEndSlash: true }, "右下の二重斜線　チェンジ", "その回の攻撃がここで終わりました。")}
      {item({marks:[pitch("●"),pitch("✕"),pitch("△")], pitching:[{afterPitch:2,label:"山田"}]}, "赤い横波線　投手交代", "相手の打席に新しい投手の名前か背番号が入ります。打席の最初ならマスの上辺、途中なら投球欄の交代位置に線を引きます。")}
      {item("6回 1/3", "守備交代の時点", "選手名の横の 6回 1/3 は、6回の1アウトで守備に入ったことを示します。")}
      {item(null, "回の数字の書き直し", "同じ回に打順が一巡すると、続きを次の列に書きます。印刷された回を二重線で消し、横に実際の回を書きます。")}

      {heading(6)}
      <div className="legend-memo">
        <p>以下のプレーには専用の表記がありません。記録が必要な場合はメモに残してください。</p>
        <p>例　守備妨害、暴投、インフィールドフライ、アピールアウト、犠打、犠牲フライなど</p>
      </div>
    </div>
  </dialog>;
}
