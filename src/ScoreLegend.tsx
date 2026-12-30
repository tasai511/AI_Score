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
const topics = ["マスと投球", "三振と出塁", "ヒット", "守備とアウト", "進塁と得点", "交代と回", "注意事項とメモ"];

// Render the examples with the same strokes, paths and symbols as the printed sheet.
const pitch = (text: string): ScoreCellMark => ({ kind: "pitch", text, area: "pitch" });
const out = (text: string, playGroup?: string): ScoreCellMark => ({ kind: "out", text, area: "center", playGroup });
const retired = (text: string, area: RunnerDestination = "first"): ScoreCellMark => ({ kind: "fielderOut", text, area });
const hit = (text: string, over = false): ScoreCellMark => ({ kind: "hitLocation", text, over });
const reached = (text: string): ScoreCellMark[] => [
  { kind: "result", text, area: "first" }, { kind: "advance", text: "", area: "first", nonHit: true }
];
const moved = (area: RunnerDestination, playGroup: number): ScoreCellMark => ({ kind: "advance", text: "", area, arrow: true, playGroup });
const onError = (area: RunnerDestination): ScoreCellMark => ({ kind: "advance", text: "", area, nonHit: true });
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
  function item(sample: Example | string | null, name: string, description: ReactNode, ...more: Example[]) {
    return <div className="legend-item">
      <div className="legend-key" aria-hidden="true">
        {sample === null ? <span><s className="printed-inning">7</s><span className="written-inning">6</span></span>
          : typeof sample === "string" ? sample : <Matrix {...sample} paper />}
        {more.map((example, i) => <Matrix key={i} {...example} paper />)}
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
      {item({ marks: [pitch("◎"), pitch("✕"), pitch("●"), pitch("△"), ...single] }, "左の細い列は投球の順番", "◎ は空振り、× は見逃し、● はボール、△ はファウル。初球から空振りと見逃しを区別します。上から順に、2列なら右の列から読みます。死球は右下に DB と書きます。")}
      {item({ marks: [...single, moved("second", 1), note("(2)", "second")] }, "右下から反時計回り", "右下が一塁、右上が二塁、左上が三塁、左下がホームです。センター前ヒットの後、2番の打席で二塁へ進んだ例です。")}
      {item({ marks: [{...retired("6-3"), grounder: true}, out("II")] }, "中央の Ⅰ・Ⅱ・Ⅲ", "その回の何人目のアウトかを示します。見本は2アウト目です。")}
      {item({ marks: [...reached("B"), { kind: "note", text: "l", area: "center" }] }, "ℓ　残塁", "ランナーが塁に残ったままチェンジになりました。")}

      {heading(1)}
      {item({ marks: [pitch("◎"), pitch("△"), pitch("✕"), retired("K"), out("I")] }, "K　見逃し三振", "バットを振らずに3ストライク。")}
      {item({ marks: [pitch("✕"), pitch("△"), pitch("◎"), retired("SK"), out("I")] }, "丸で囲んだK　空振り三振", "バットを振って空振りし、3ストライクになりました。")}
      {item({ marks: [{...reached("振逃")[0], droppedStrikeCause:"PB"}] }, "逆K　振り逃げで出塁", "捕逸・暴投なら PB、捕手から一塁への送球でエラーがあれば 2-3E を添えます。いずれも三振が1つ付きます。",
        { marks: [{...reached("振逃")[0], droppedStrikeCause:"2-3E"}] })}
      {item({ marks: [retired("K 2-3"), out("I")] }, "Kと 2-3　振り逃げでアウト", "キャッチャーが一塁に送球し、バッターはアウトになりました。")}
      {item({ marks: reached("B") }, "B　四球 ／ DB　死球", "どちらも右下に青字で書きます。安打以外の出塁には斜線を引きません。", { marks: reached("HP") })}
      {item({ marks: [pitch("●"), pitch("✕"), ...reached("IB")] }, "IB　申告敬遠", "バッターを一塁にドラッグして「申告敬遠」を選びます。初球前なら0球、打席の途中ならそれまでの投球と球数を残します。実際にボールを4球投げたら B です。")}
      {item({ marks: [...reached("B"), moved("second", 1), note("(4)", "second")] }, "四死球で押し出されたとき", "ランナーのマスには、進んだ塁にバッターの打順だけを書きます。得点して打点がつけば丸数字にします。")}
      {item({ marks: reached("IF") }, "IF2　打撃妨害", "キャッチャーがバッターの打撃を妨げ、一塁が与えられました。")}

      {heading(2)}
      {item({ marks: single }, "赤い直線と守備番号", "赤い線が一塁までなら単打。赤い数字は打球が飛んだ方向で、8 の下に点があればセンター前です。")}
      {item({ marks: [hit("6・4")], hitType:"single" }, "矢印　内野を抜けたゴロ", "三遊間は 5・6、二遊間は 6・4、一二塁間は 4・3。抜けた場所を押します。送球があれば、次に拾った野手の帽子を押します。")}
      {item({ marks: [hit("7・8")], hitType:"single" }, "外野の楕円　打球が落ちた場所", "左中間は 7・8、右中間は 8・9、レフト線は ・7、ライト線は 9・。送球がなければ場所を選んでそのまま確定できます。")}
      {item({ marks: [hit("6")], hitType: "single" }, "赤い弧で囲んだ数字　内野安打", "黒い数字は打球を処理した選手の守備番号です。見本はショートへの内野安打です。")}
      {item({ marks: [hit("7", true)], hitType: "two-base" }, "赤い線が二塁まで　二塁打", "外野の数字の上の点は、頭上を越えた打球。見本はレフトオーバーです。")}
      {item({ marks: [hit("9", true)], hitType: "three-base" }, "赤い線が三塁まで　三塁打", "見本はライトの頭上を越え、一気に三塁まで進んだ打球です。")}
      {item({ marks: [hit("8", true), { kind: "score", text: "E" }], hitType: "home-run" }, "赤い線が一周　ホームラン", "赤い線がホームまでつながります。バッター自身の得点にも打点が付きますが、自分の打順の丸数字は省きます。")}
      {item({ marks: [...single, {...retired("8-4", "second"), batterAdvance:true}, out("I")] }, "単打のあと、二塁でアウト", "センター前ヒットで一塁まで進み、二塁を狙ってアウト。右下に単打を残し、矢印の先にセンターからセカンドへの送球 8-4 を書きます。")}

      {heading(3)}
      <ol className="legend-fielders" aria-label="守備番号">
        {["投手","捕手","一塁手","二塁手","三塁手","遊撃手","左翼手","中堅手","右翼手"].map((name, i) =>
          <li key={name}><b>{i + 1}</b>{name}</li>)}
      </ol>
      {item({ marks: [{...retired("6-3"), grounder: true}, out("I")] }, "6-3　ゴロを送球してアウト", "最初の数字の下の弧がゴロです。ショート（6）が捕り、ファースト（3）に送球しました。")}
      {item({ marks: [{...retired("3A"), grounder: true}, out("I")] }, "A・B・C・H　踏んだ塁", "A は一塁、B は二塁、C は三塁、H はホーム。3A はファーストが自分で一塁を踏み、3-4A は一塁をカバーしたセカンドへ送球した例です。",
        { marks: [{...retired("3-4A"), grounder: true}, out("II")] })}
      {item({ marks: [retired("8"), out("I")] }, "黒い弧　フライアウト", "見本はセンターフライ。F5 の上に弧があれば、サードが捕ったファウルフライです。")}
      {item({ marks: [hit("9"), note("②", "home"), { kind: "score", text: "E" }], hitType: "three-base" }, "三角で囲んだ数字　犠牲フライ", "2番のライトフライで三塁ランナーがタッチアップして生還。失策がなく、外野フライで得点したときは犠牲フライになり、打点が付きます。打数には数えません。",
        { marks: [{...retired("9"), flyOut: true, sacrificeFly: true}, out("I")] })}
      {item({ marks: [{...retired("5-3"), bunt:true, sacrificeBunt:true}, out("I")] }, "四角で囲んだ数字　送りバント", "BT を押し、打球を処理した野手を選びます。見本はサードが一塁へ送球して、ランナーを進めた犠打です。打数には数えません。")}
      {item({ marks: [{kind:"result", text:"5-", area:"first", bunt:true}] }, "BH　バント失敗", "先のランナーがアウトになった例です。バントで野手選択やエラーなく一塁に出れば、安打になります。")}
      {item({ marks: reached("5FC") }, "5FC　野手選択", "サードが先のランナーを狙い、どちらもセーフ。安打は付きません。先のランナーをアウトにしたときは 5- と書きます。")}
      {item({ marks: reached("6-3E") }, "E　エラー", "5E はサードのエラー、6-3E はショートから一塁への送球の際のエラーです。送球先の塁ではセーフです。さらに進んだときだけランナーを動かします。")}
      {item({ marks: [...single, retired("4-9-4", "second"), out("I")] }, "後逸した打球を別の野手が拾ったとき", "セカンドが後逸し、ライトが拾って二塁へ送球。ランナーには 4-9-4 とアウトを、バッターには 4E を記録します。",
        { marks: reached("4E") })}
      {item({ marks: [...single, onError("second"), note("8E", "second")] }, "単打のあと、エラーで二塁へ", "上はセンターのエラーで 8E。下はセンターからの送球を受けたセカンドのエラーで 8-4E。どちらも右下に単打が残ります。",
        { marks: [...single, onError("second"), note("8-4E", "second")] })}
      {item({ marks: [...single, onError("second"), onError("third"), onError("home"), note("8E", "home"), { kind:"score", text:"" }] }, "単打のあと、エラーで生還", "一塁でセンターの「エラー」を選んでからホームへ進むと単打＋失策です。二塁まで進んでから「エラー」を選び、さらに生還すれば二塁打＋失策です。")}
      {item({ marks: [...single, moved("second",1), timed(note("1-3E","second"))] }, "1-3E′　牽制でエラー", "牽制で「エラー」を選んでもランナーは元の塁に残ります。この例では一塁ランナーが二塁まで進んだので、二塁へ動かします。二塁の欄と、そのときのバッターの投球欄に同じ印を付けます。")}
      {item({ marks: [...single, {...retired("1-3 T.O"), pickoff: true, timing:1}, out("I")] }, "1-3TO′　牽制アウト", "一塁で牽制死した例です。記号は次の塁の欄に書きます。TO はタッチアウト。牽制で戻れたときは入力不要です。")}
      {item({ marks: [hit("9"), {...retired("9-2 T.O", "home"), flyThrow:true}, out("III")], hitType:"three-base", doublePlay:"top" }, "フライを捕った後の送球", "ライトが捕球して2アウト。打者の9に送球を示す「-」が付きます。ホームで3アウトになったランナーの欄に9-2と書きます。",
        { marks: [{...retired("9"), flyOut:true, flyThrow:true}, out("II")], doublePlay:"bottom", showInningEndSlash:true })}
      {item({ marks: [hit("7"), {...retired("9-5 T.O", "third"), flyThrow:true}, out("II")], hitType:"three-base" }, "9-5　三塁に戻れずアウト", "ライトフライの後、三塁へ送球した例です。画面で三塁ランナーを動かさずに三塁で「アウト」を選ぶと、帰塁に失敗した記録になります。二塁ランナーを三塁へ動かした後なら、元の二塁ランナーがアウトです。")}
      {item({ marks: [...reached("B"), retired("6-4", "second"), out("I")], doublePlay: "top" }, "右の括弧と DP　併殺", "ショートからセカンド、ファーストへ送って2人がアウト。ランナーに 6-4、バッターに 6-4-3 と書きます。ショートが自分で二塁を踏めば、ランナーは 6B です。",
        { marks: [{...retired("6-4-3"), grounder:true}, out("II")], doublePlay: "bottom" })}
      {item({ marks: [...single, moved("second", 1), note("(2)", "second"), retired("5C", "third"), out("I", "tp:example")], doublePlay: "top" }, "TP　三重殺", "サードが三塁を踏み、セカンドからファーストへつないで3人がアウト。各ランナーとバッターのマスを括弧で結び、実際にアウトになった順に Ⅰ・Ⅱ・Ⅲ を書きます。",
        { marks: [...reached("B"), retired("5-4", "second"), out("II", "tp:example")], doublePlay: "middle" },
        { marks: [{...retired("5-4-3"), grounder:true}, out("III", "tp:example")], doublePlay: "end", showInningEndSlash:true })}

      {heading(4)}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), note("(3)", "third")] }, "黒い曲線と（3）", "3番の打席で一塁から三塁へ進んだ例です。一度に2つ以上進むときだけ、通過した塁を線でつなぎます。")}
      {item({ marks: [...single, moved("second", 1), timed(note("S", "second"))] }, "S′　盗塁", "ランナーと、そのときのバッターの投球欄に同じ印が付きます。同じ回の攻撃中は ′、″ と印が増えます。同時に2人なら DS（重盗）、3人なら TS（三重盗）です。",
        {marks:[pitch("✕"),timed(pitch("●")),pitch("△")]})}
      {item({ marks: [...single, moved("second", 1), timed(note("S", "second")), moved("third", 1), note("E", "third")] }, "二盗のあと、エラーで三塁へ", "二塁で「盗塁」→「エラー」を選び、ランナーを三塁へ動かします。三塁でセーフなら二塁に S、三塁に E が付きます。盗塁は1つです。")}
      {item({ marks: [...single, timed(retired("CS 2-6", "second")), out("II")] }, "ST′　盗塁失敗", "二塁への盗塁で、キャッチャーからショートへ送球されてタッチアウト。送球経路が分かる場合は下に 2-6TO と書きます。")}
      {item({marks:[...single, timed(note("P","second"))]}, "PB　捕逸・暴投 ／ BK　ボーク", "捕逸と暴投は PB にまとめます。ボークは BK です。投球の合間に起きた場合は投球欄に印だけが付き、球数には含めません。")}
      {item({marks:[...single, {...timed(retired("2-6 T.O","second")), pickoff:false}, out("I")]}, "捕逸・暴投の後の送球", "キャッチャーからショートに送球し、二塁でアウトなら 2-6TO、エラーなら 2-6E。送球せず進んだときはセーフのまま確定します。",
        {marks:[...single, timed(note("2-6E","second"))]})}
      {item("OB", "OB　走塁妨害", "守備側に走塁を妨げられ、塁が与えられました。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("③", "home"), { kind: "score", text: "E" }] }, "赤い丸　得点", "塗りつぶしは自責点、中抜きは自責点にならない得点です。自責点は入力内容からの推定です。")}
      {item({ marks: [...single, moved("second", 1), moved("third", 1), moved("home", 1), note("3", "home"), { kind: "score", text: "" }] }, "左下の ③ と 3　打点の有無", "③ は3番に打点が付きます。丸のない 3 は3番の打席でホームに帰り、打点が付かなかった得点です。")}

      {heading(5)}
      {item("R", "守備欄の R と赤い波線", "代走はランナーの名前かオーダーから選びます。交代した塁に赤い波線と R が入り、元の打席と安打は交代前の選手に残ります。")}
      {item("H", "守備欄の H と赤い波線", "H は代打。マスの左にある赤い波線は、その打席からバッターが交代した印です。守備の数字は左から順に読みます。")}
      {item({ marks: [retired("SK"), out("III")], showInningEndSlash: true }, "右下の二重斜線　チェンジ", "その回の攻撃がここで終わりました。")}
      {item({marks:[pitch("●"),pitch("✕"),pitch("△")], pitching:[{afterPitch:2,label:"山田"}]}, "赤い横波線　投手交代", "相手の打席に新しい投手の名前か背番号が入ります。打席の最初ならマスの上辺、途中なら投球欄の交代位置に線を引きます。")}
      {item("6回 1/3", "守備交代の時点", "選手名の横の 6回 1/3 は、6回の1アウトで守備に入ったことを示します。")}
      {item(null, "回の数字の書き直し", "同じ回に打順が一巡すると、続きを次の列に書きます。印刷された回を二重線で消し、横に実際の回を書きます。")}

      {heading(6)}
      <div className="legend-memo">
        <p>ドリームスコアは、少年野球向けのスコアブックです。初めての方でもスコアをつけられるように操作を簡単にしているため、記録できる内容にはいくつかの制限があります。</p>
        <p><strong>投げた側のミス</strong>　暴投は捕逸とまとめて PB とし、自責点の推定でも捕逸として扱います。悪送球と捕球ミスは区別できません。牽制も含め、投げた側のミスを記録したい場合はメモに残してください。</p>
        <p><strong>外野手のエラー</strong>　外野手のエラーでバッターが同じプレーで二塁以上に進んだ場合は、少なくとも単打を記録します。例えば、レフトが普通に捕れるフライを落としてバッターが二塁まで進んだ場合も「単打＋エラー」になります。</p>
        <p><strong>野手選択</strong>　内野ゴロやバントで先のランナーを狙い、エラーなく両者がセーフになった場合は、一塁に送球していればアウトにできたとみなし、野手選択（FC）として記録します。</p>
        <p><strong>走塁妨害と打撃妨害</strong>　走塁妨害は野手の番号を付けずに OB、キャッチャーによる打撃妨害は IF2 と記録します。</p>
        <p><strong>臨時代走</strong>　元の選手が試合に残るときは交代操作をせず、メモに残してください。</p>
        <p><strong>守備妨害など、攻撃側の反則によるアウト</strong>　審判がアウトとしたバッターやランナーに「アウト」をつけ、必要に応じて理由をメモに残してください。</p>
        <p>インフィールドフライ、アピールアウトなど、専用の表記がないプレーは、スコア入力で「確定」の前に「メモ」を押して残せます。内容はバッターの補足欄に表示されます。</p>
      </div>
    </div>
  </dialog>;
}
