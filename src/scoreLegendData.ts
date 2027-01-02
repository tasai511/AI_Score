import { displayCode, type MarkId, type Marks } from "./notation";
import type { DoublePlayPart, PitcherChange } from "./scoreRules";
import type { BaseKey, HitType, RunnerDestination, ScoreCellMark } from "./types";

// Use the score sheet's own mark definitions for both the key and the worked examples.
export type ExampleCell = {
  marks: ScoreCellMark[];
  hitType?: HitType;
  showInningEndSlash?: boolean;
  doublePlay?: DoublePlayPart;
  pitching?: PitcherChange[];
  pinchRuns?: { base: BaseKey; label: string }[];
  batterChangeAfterPitch?: number;
};
export type Key = [label: string, meaning: string, glyph?: ScoreCellMark | "line" | "arrow" | "curve" | "wave" | "inning"];
type Example = [title: string, detail: string, first: ExampleCell, ...others: ExampleCell[]];
type Topic = {
  name: string;
  keys: Key[];
  examples: Example[];
  notes?: string[];
  fielders?: string[];
};

const pitch = (text: string): ScoreCellMark => ({ kind: "pitch", text, area: "pitch" });
const out = (text: string, playGroup?: string): ScoreCellMark => ({ kind: "out", text, area: "center", playGroup });
const retired = (text: string, area: RunnerDestination = "first"): ScoreCellMark => ({ kind: "fielderOut", text, area });
const hit = (text: string, over = false): ScoreCellMark => ({ kind: "hitLocation", text, over });
const result = (text: string): ScoreCellMark => ({ kind: "result", text, area: "first" });
const reached = (text: string): ScoreCellMark[] => [result(text), nonHit("first")];
const moved = (area: RunnerDestination): ScoreCellMark => ({ kind: "advance", text: "", area, arrow: true, playGroup: 1 });
const nonHit = (area: RunnerDestination): ScoreCellMark => ({ kind: "advance", text: "", area, nonHit: true });
const note = (text: string, area: RunnerDestination): ScoreCellMark => ({ kind: "note", text, area });
const timed = (mark: ScoreCellMark, timing = 1): ScoreCellMark => ({...mark, timing});
const score = (earned: boolean): ScoreCellMark => ({ kind: "score", text: earned ? "E" : "" });
const ground = (text: string): ScoreCellMark => ({ ...retired(text), grounder: true });
const single: ScoreCellMark[] = [{ kind: "advance", text: "", area: "first", nonHit: false }, hit("8")];
const leftOnBase: ScoreCellMark = { kind: "note", text: "l", area: "center" };
const sacrificeFly = { ...retired("9"), flyOut: true, sacrificeFly: true };
const sacrificeBunt = { ...retired("5-3"), bunt: true, sacrificeBunt: true };
const oneToHome = [ ...single, moved("second"), moved("third"), moved("home") ];
const timingOnly: ScoreCellMark = { kind: "timing", area: "pitch", text: "", pitchIndex: 1, timing: 2 };

// The settings examples use the same glyph renderer as the score sheet.
export const markExamples: Partial<Record<MarkId,ScoreCellMark>> = {
  looking:pitch("✕"),swinging:pitch("◎"),ball:pitch("●"),foul:pitch("△"),
  calledK:retired("K"),swingK:retired("SK"),drop:result("振逃"),walk:result("B"),
  intentional:result("IB"),dead:result("HP"),interference:result("IF"),choice:result("5FC"),
  single:hit("8"),double:hit("7",true),triple:hit("9",true),homer:hit("8",true),
  sacBunt:sacrificeBunt,bunt:note("BH","first"),sacFly:sacrificeFly,
  ground:ground("6-3"),fly:retired("8"),foulFly:retired("F5"),solo:ground("3A"),bases:retired("3-1H","home"),
  error:result("6E"),tag:retired("T.O"),dp:note("DP","second"),tp:note("TP","second"),outs:out("II"),lob:leftOnBase,
  steal:note("S","second"),caught:note("ST","second"),ds:note("DS","second"),ts:note("TS","second"),
  passed:note("P","second"),balk:note("BK","second"),obstruction:note("OB","second"),
  order:note("(3)","second"),rbi:note("③","home"),earned:score(true)
};

export function topicsFor(m: Marks): Topic[] {
  const [tick,twice,third] = m.timing.split(" ");
  const code = (text:string) => displayCode(text,m);
  const rbi = (n:number) => String.fromCharCode((m.rbi.startsWith("①") ? 0x245f : 0x24cf) + n);
  const order = (n:number) => m.order.startsWith("a") ? String.fromCharCode(96+n) : "（"+n+"）";
  return [
  {
    name: "マスと投球",
    keys: [
      [m.looking, "見逃しストライク", pitch("✕")],
      [m.swinging, "空振りストライク", pitch("◎")],
      [m.ball, "ボール", pitch("●")],
      [m.foul, "ファウル", pitch("△")],
      [tick, "盗塁などがあった投球とランナーに付く印"],
      [twice, `同じ攻撃で2回目。3回目は ${third}`],
      [m.outs, "その回の1・2・3アウト目"],
      [m.lob, "残塁。塁に残ったランナー", leftOnBase]
    ],
    examples: [
      ["左の細い列は投球の順番", "上から空振り、見逃し、ボール、ファウル。5球目を打ってセンター前ヒット。", {
        marks: [pitch("◎"), pitch("✕"), pitch("●"), pitch("△"), ...single]
      }],
      ["右下の一塁から反時計回り", "右上が二塁、左上が三塁、左下がホーム。単打で出た選手が、2番の打席で二塁へ進みました。", {
        marks: [...single, moved("second"), note("(2)", "second")]
      }],
      [`${m.steal}${tick} と ${m.ball}${tick} は同じプレー`, "上は一塁ランナーの二盗。下はそのときのバッターです。2球目のボールで走ったので、両方に同じ印が付きます。",
        { marks: [...single, moved("second"), timed(note("S", "second"))] },
        { marks: [pitch("✕"), timed(pitch("●")), pitch("●")] }],
      ["印だけなら投球の合間", "初球のボールのあとに牽制アウト。次の見逃しが2球目です。印だけの行は球数に含めません。",
        { marks: [pitch("●"), timingOnly, pitch("✕")] }],
      ["中央にアウトや残塁", "上はショートゴロで2アウト目。下は四球で一塁に出たまま残塁です。",
        { marks: [ground("6-3"), out("II")] }, { marks: [...reached("B"), leftOnBase] }]
    ],
    notes: [
      "投球欄が2列なら右の列から読みます。打球や死球は投球欄に記号がなくても1球です。",
      `盗塁や牽制アウトなどの印は、攻守が替わると ${tick} から始まります。`
    ]
  },
  {
    name: "三振と出塁",
    keys: [
      [m.calledK, "見逃し三振", retired("K")],
      [m.swingK, "空振り三振", retired("SK")],
      [m.drop, "振り逃げで出塁", result("振逃")],
      [m.walk, "四球（フォアボール）", result("B")],
      [m.dead, "死球（デッドボール）", result("HP")],
      [m.intentional, "申告敬遠", result("IB")],
      [m.interference, "キャッチャーによる打撃妨害", result("IF")]
    ],
    examples: [
      ["最後のストライクに注目", "上は見逃しで三振。下は空振りで三振。左の投球欄でも最後の球を確認できます。",
        { marks: [pitch("◎"), pitch("△"), pitch("✕"), retired("K"), out("I")] },
        { marks: [pitch("✕"), pitch("△"), pitch("◎"), retired("SK"), out("II")] }],
      ["振り逃げで一塁セーフ", `「捕逸・暴投」を押して、捕逸（${m.passed}）か暴投（WP）を選びます。振り逃げの記号の下に原因が付きます。どちらも三振が1つ付きます。`,
        { marks: [{...result("振逃"), droppedStrikeCause:"PB"}] },
        { marks: [{...result("振逃"), droppedStrikeCause:"WP"}] }],
      ["振り逃げとエラー", "上はキャッチャー（2）の悪送球、下はファースト（3）の捕球ミスで一塁セーフになった例です。",
        { marks: [{...result("振逃"), droppedStrikeCause:"2E-3"}] },
        { marks: [{...result("振逃"), droppedStrikeCause:"2-3E"}] }],
      ["振り逃げを試みてアウト", "キャッチャー（2）がファースト（3）に送球。K の下に 2-3 が付きます。",
        { marks: [retired("K 2-3"), out("I")] }],
      ["四球と死球は青字", "上は四球、下は死球。どちらも右下の一塁の欄に記録します。安打の赤い線は付きません。",
        { marks: [pitch("●"), pitch("●"), pitch("●"), pitch("●"), ...reached("B")] }, { marks: reached("HP") }],
      ["打席の途中で申告敬遠", "ボール、見逃しのあとに申告敬遠。ここまでの2球は残ります。初球の前なら0球です。",
        { marks: [pitch("●"), pitch("✕"), ...reached("IB")] }],
      ["打撃妨害で一塁へ", "バットがキャッチャーのミットに当たり、一塁が与えられました。", { marks: reached("IF") }]
    ],
    notes: ["第3ストライクをキャッチャーが正規に捕れず、一塁が空いているか、2アウトのときに振り逃げができます。"]
  },
  {
    name: "ヒット",
    keys: [
      ["赤い線", "ヒットで進んだ塁までの線", "line"],
      ["8の下に点", "センター前ヒット。点は野手の手前", hit("8")],
      ["8の上に点", "センター越えのヒット", hit("8", true)],
      ["赤い弧の6", "ショートへの内野安打", hit("6")],
      ["5・6", "三遊間。\nサードとショートの間にヒット", hit("5・6")],
      ["6・4", "二遊間。\nショートとセカンドの間にヒット", hit("6・4")],
      ["4・3", "一二塁間。\nセカンドとファーストの間にヒット", hit("4・3")],
      ["7・8", "左中間。\nレフトとセンターの間にヒット", hit("7・8")],
      ["8・9", "右中間。\nセンターとライトの間にヒット", hit("8・9")],
      ["・7", "レフト線にヒット", hit("・7")],
      ["9・", "ライト線にヒット", hit("9・")],
      ["黒い直線矢印", "打った選手が同じプレーでさらに進んだ、または次の塁でアウト", "arrow"]
    ],
    examples: [
      ["単打は赤い線が1本", "上は二遊間を抜けたゴロ。下は左中間に落ちたヒット。数字の間の点は、打球が通った場所や落ちた場所を示します。",
        { marks: [hit("6・4")], hitType:"single" }, { marks: [hit("7・8")], hitType:"single" }],
      ["内野安打", "ショートが処理した打球で一塁セーフ。守備番号の 6 を赤い弧で囲みます。",
        { marks: [hit("6")], hitType:"single" }],
      ["二塁打と三塁打", "上はレフトの頭を越えた二塁打。下はライトの頭を越えた三塁打。赤い線が届いた塁を見ます。",
        { marks: [hit("7", true)], hitType:"two-base" }, { marks: [hit("9", true)], hitType:"three-base" }],
      ["ホームラン", "赤い線が一周して中央に得点の丸が付きます。本人にも打点が付きますが、自分の打順の丸囲みは省きます。",
        { marks: [hit("8", true), score(true)], hitType:"home-run" }],
      ["単打のあと、二塁でアウト", "センター前ヒットのあと二塁を狙い、センターからセカンドへの送球でアウト。赤い線は一塁までです。",
        { marks: [...single, {...retired("8-4", "second"), batterAdvance:true}, out("I")] }],
      ["単打のあと、エラーで二塁へ", "上はセンターの後逸。下はセンターからの送球をセカンドが捕れずに進塁。どちらも安打は単打です。",
        { marks: [...single, nonHit("second"), note("8E", "second")] },
        { marks: [...single, nonHit("second"), note("8-4E", "second")] }],
      ["単打のあと、一気にホームへ", "センターの失策で生還。単打の赤い線に続く黒い矢印が、エラーで進んだ分です。",
        { marks: [...single, nonHit("second"), nonHit("third"), nonHit("home"), note("8E", "home"), score(false)] }]
    ],
    notes: ["赤い 6・4 は二遊間へのヒット。黒い 6-4 はショートからセカンドへの送球です。"]
  },
  {
    name: "守備とアウト",
    fielders: ["ピッチャー", "キャッチャー", "ファースト", "セカンド", "サード", "ショート", "レフト", "センター", "ライト"],
    keys: [
      ["6-4", "ショートからセカンドへ送球", retired("6-4", "second")],
      [m.ground, "ゴロ。ショートから一塁へ送球", ground("6-3")],
      [m.fly, "フライ・ライナーのアウト。数字は捕った選手", retired("8")],
      [m.foulFly, "ファウルフライ。サードが捕球", retired("F5")],
      [m.bases, "順に一塁・二塁・三塁・ホーム。数字の後ろに付くと、その野手が踏んだ塁"],
      [m.tag, "タッチアウト", retired("T.O", "second")],
      [m.error, "エラー（失策）。数字は失策した野手", note("6E", "second")],
      [code("6E-3"), "送球エラー。ショート（6）が一塁へ悪送球", result("6E-3")],
      [code("6-3E"), "捕球エラー。ファースト（3）が送球を捕り損ねた", result("6-3E")],
      [m.choice, "野手選択。サードが先のランナーを狙い、打った選手が出塁", result("5FC")],
      ["5-", "サードが処理。先のランナーがアウトになり、打った選手は一塁へ", result("5-")],
      [m.sacBunt, "送りバント（犠打）", sacrificeBunt],
      [m.bunt, "バント失敗", note("BH", "second")],
      [m.sacFly, "犠牲フライ（犠飛）", sacrificeFly],
      [m.dp, "ダブルプレー（併殺）", note("DP", "second")],
      [m.tp, "トリプルプレー（三重殺）", note("TP", "second")]
    ],
    examples: [
      ["ショートゴロで一塁アウト", "ショート（6）からファースト（3）へ送球。通常の一塁への送球は 6-3 です。",
        { marks: [ground("6-3"), out("I")] }],
      [`ファーストが自分で踏むと ${code("3A")}`, "上はファーストが自分で一塁を踏んだ例。下は一塁をカバーしたピッチャーに送球したので 3-1A です。",
        { marks: [ground("3A"), out("I")] }, { marks: [ground("3-1A"), out("II")] }],
      ["フライでアウト", "上はセンターが捕ったフライ。下はサードがファウルゾーンで捕ったフライです。",
        { marks: [retired("8"), out("I")] }, { marks: [retired("F5"), out("II")] }],
      ["送りバントの成功と失敗", `上はサードから一塁に送ってアウト。ランナーが進んだので犠打です。下は先のランナーがアウトになり、${m.bunt} が付きました。`,
        { marks: [sacrificeBunt, out("I")] }, { marks: [{ ...result("5-"), bunt:true }] }],
      ["スクイズで生還", "ファーストがホームへ送球し、どちらもセーフ。野手選択で犠打も付いた例です。エラーで出塁したときも、犠打なら同じ印を付けます。",
        { marks: [{ ...result("3FC"), bunt:true, sacrificeBunt:true }] }],
      ["ライトへの犠牲フライ", `上はタッチアップで生還したランナー。左下の ${rbi(2)} は2番の打点です。下はフライを打った2番のマスです。`,
        { marks: [hit("9"), note("②", "home"), score(true)], hitType:"three-base" },
        { marks: [sacrificeFly, out("I")] }],
      [`${code("5FC")} と ${code("6-3E")} の違い`, "上はサードが二塁を狙い、どちらもセーフ。下はショートからの送球をファーストが捕れず、打った選手が一塁に残りました。",
        { marks: reached("5FC") }, { marks: reached("6-3E") }],
      ["一塁への送球でエラー", "「エラー」のあと、上の例ならショートの「送球」、下の例ならファーストの「捕球」を選びます。ミスをした野手の番号に E が付きます。",
        { marks: reached("6E-3") }, { marks: reached("6-3E") }],
      ["中継した選手の悪送球", `${code("8-6E-2")} はセンター（8）からショート（6）を経由してキャッチャー（2）への送球です。ショートの送球がそれて、二塁ランナーが生還しました。`,
        { marks: [hit("8", true), moved("third"), moved("home"), note("8-6E-2", "home"), score(false)], hitType:"two-base" }],
      ["後逸をカバーして二塁アウト", `上は一塁ランナー。セカンドが後逸し、ライトが拾ってセカンドへ送球。下は打った選手で、セカンドの失策を ${code("4E")} と記録します。`,
        { marks: [...single, retired("4-9-4", "second"), out("I")] }, { marks: reached("4E") }],
      ["牽制でアウト", "ピッチャーからファーストへの牽制で一塁に戻れず、タッチアウト。記号は一つ先の二塁の欄です。元の塁に戻ってセーフになっただけなら、スコアに残らないので入力は不要です。",
        { marks: [...single, {...retired("1-3 T.O"), pickoff:true, timing:1}, out("I")] }],
      ["フライの後にホームへ送球", `下のライトフライが2アウト目。9 の後ろの線は捕球後の送球です。上の三塁ランナーはホームで3アウト目になり、${m.dp} が付きます。`,
        { marks: [hit("9"), {...retired("9-2 T.O", "home"), flyThrow:true}, out("III")], hitType:"three-base", doublePlay:"top" },
        { marks: [{...retired("9"), flyOut:true, flyThrow:true}, out("II")], doublePlay:"bottom", showInningEndSlash:true }],
      ["三塁に戻れずアウト", "ライトフライのあと、ライトからサードへ送球。三塁ランナーは元の塁に戻れませんでした。",
        { marks: [hit("7"), {...retired("9-5 T.O", "third"), flyThrow:true}, out("II")], hitType:"three-base" }],
      ["6-4-3 のダブルプレー", "ショートからセカンドへ送球し、二塁で1アウト目。さらに一塁へ送って2アウト目。右の括弧で2人を結びます。",
        { marks: [...reached("B"), retired("6-4", "second"), out("I")], doublePlay:"top" },
        { marks: [ground("6-4-3"), out("II")], doublePlay:"bottom" }],
      ["三塁からトリプルプレー", `サードが自分で三塁を踏んで ${code("5C")}。続いて二塁、一塁へ送球し、3人がアウト。中央の ${m.outs.split(" ").join("・")} がアウトになった順番です。`,
        { marks: [...single, moved("second"), note("(2)", "second"), retired("5C", "third"), out("I", "tp:example")], doublePlay:"top" },
        { marks: [...reached("B"), retired("5-4", "second"), out("II", "tp:example")], doublePlay:"middle" },
        { marks: [ground("5-4-3"), out("III", "tp:example")], doublePlay:"end", showInningEndSlash:true }]
    ],
    notes: [
      m.solo === "U" ? "捕った選手が自分で塁を踏むと U、別の選手がカバーに入ると塁の文字が付きます。" :
        "自分で塁を踏んだときや、普段と違う守備位置の選手が塁をカバーしたときは、数字に塁の文字が付きます。",
      "犠打と犠牲フライは打席に含め、打数には含めません。バントヒットには内野安打と同じ赤い弧が付きます。"
    ]
  },
  {
    name: "進塁と得点",
    keys: [
      [order(3), "3番の打席で次の塁へ進んだ", note("(3)", "second")],
      ["黒い曲線矢印", "後のバッターの打席で一度に2つ以上進んだ", "curve"],
      ["TR", "タイブレークで最初から塁にいるランナー", note("TR", "second")],
      [m.steal, "盗塁成功", note("S", "second")],
      [m.caught, "盗塁失敗", note("ST", "second")],
      [m.ds, "重盗。2人が同時に盗塁成功", note("DS", "second")],
      [m.ts, "三重盗。3人が同時に盗塁成功", note("TS", "second")],
      [m.passed, "捕逸。普通に捕れる投球をキャッチャーがそらして進塁", note("P", "second")],
      ["WP", "暴投。投球が大きくそれるなど、捕るのが難しい球で進塁", note("WP", "second")],
      [m.balk, "ボーク。投球動作の反則で進塁", note("BK", "second")],
      [m.obstruction, "走塁妨害。守備側が走るのを妨げた", note("OB", "second")],
      [m.earned, "得点。ピッチャーの自責点", score(true)],
      ["赤い白抜き丸", "得点。自責点にならない", score(false)],
      [rbi(3), "ホームの欄なら、3番に打点が付いた", note("③", "home")],
      ["3", "ホームの欄なら、3番の打席で生還。打点なし", note("3", "home")]
    ],
    examples: [
      ["タイブレークの一・二塁", "5番から始まるときは、3番が二塁（右上）、4番が一塁（右下）です。打席や安打は増えず、得点してもピッチャーの自責点にはなりません。",
        { marks: [note("TR", "second")] }, { marks: [note("TR", "first")] }],
      ["一塁から三塁へ", `3番の打席で二塁を通過。三塁の欄に${order(3)}が入り、黒い矢印でつながります。`,
        { marks: [...single, moved("second"), moved("third"), note("(3)", "third")] }],
      ["四球で押し出されて二塁へ", `四球で出た一塁ランナーが、4番の四球で二塁へ。進んだ先に${order(4)}が付きます。`,
        { marks: [...reached("B"), moved("second"), note("(4)", "second")] }],
      ["二盗のあと、エラーで三塁へ", `二塁までが盗塁で、三塁へはエラーで進みました。盗塁は1つ。送球経路が分かる下の例では、三塁の欄が ${code("2-6E")} になります。`,
        { marks: [...single, moved("second"), timed(note("S", "second")), moved("third"), note("E", "third")] },
        { marks: [...single, moved("second"), timed(note("S", "second")), moved("third"), note("2-6E", "third")] }],
      ["二盗に失敗してタッチアウト", `二塁の欄で、${m.caught} の下に送球とタッチアウトを記します。ショートがタッチした場合、投球後ならキャッチャーからの ${code("2-6 T.O.")}、投球前ならピッチャーからの ${code("1-6 T.O.")} です。`,
        { marks: [...single, timed(retired("CS 2-6", "second")), out("II")] },
        { marks: [...single, timed(retired("CS 1-6", "second")), out("II")] }],
      ["二塁と三塁へダブルスチール", `上の二塁ランナーと下の一塁ランナーが同時に盗塁を決めました。同じプレーなので両方に ${m.ds}${tick} が付きます。`,
        { marks: [hit("8", true), moved("third"), timed(note("DS", "third"))], hitType:"two-base" },
        { marks: [...reached("B"), moved("second"), timed(note("DS", "second"))] }],
      ["捕逸と暴投で二塁へ", `投球を入力し、「確定」の前にランナーを動かして「捕逸・暴投」を選びます。捕れる球をそらしたら捕逸（上の ${m.passed}）、投球が大きくそれたら暴投（下の WP）です。`,
        { marks: [...single, moved("second"), timed(note("P", "second"))] },
        { marks: [...single, moved("second"), timed(note("WP", "second"))] }],
      ["ボークで二塁へ", "投球前にランナーを次の塁に動かし、「ボーク」を選ぶと全員が一つずつ進みます。盗塁は付きません。",
        { marks: [...single, moved("second"), timed(note("BK", "second"))] }],
      ["捕逸・暴投の後の送球", "キャッチャーからショートへ送球。上は二塁でタッチアウト、下はショートのエラーでセーフです。",
        { marks: [...single, timed(retired("2-6 T.O", "second")), out("I")] },
        { marks: [...single, timed(note("2-6E", "second"))] }],
      ["牽制のエラーで二塁へ", `一塁への牽制でランナーが二塁に進みました。上はピッチャーの悪送球で ${code("1E-3")}${tick}、下はファーストの捕球ミスで ${code("1-3E")}${tick} です。`,
        { marks: [...single, moved("second"), timed(note("1E-3", "second"))] },
        { marks: [...single, moved("second"), timed(note("1-3E", "second"))] }],
      ["走塁妨害で進塁", "守備側に走塁を妨げられ、一塁ランナーに二塁が与えられました。",
        { marks: [...single, moved("second"), note("OB", "second")] }],
      ["どちらも1点、打点は上だけ", `得点はマスの中央、打点は左下を見ます。上の ${rbi(3)} は3番に打点が付き、下の 3 は打点が付きません。`,
        { marks: [...oneToHome, note("③", "home"), score(true)] },
        { marks: [...oneToHome, note("3", "home"), score(false)] }]
    ],
    notes: ["「タイブレーク」は、同点で迎えた回の表で、最初のプレーを記録する前だけ右下の二重矢印から選べます。その裏も次の回以降も、自動でノーアウト一・二塁から始まります。",
      "中央の丸はピッチャーの自責点、左下の丸囲みはバッターの打点を示します。それぞれ別の判定です。"]
  },
  {
    name: "交代と回",
    keys: [
      ["#", "背番号。守備欄の数字は守備位置"],
      ["左右", "右打ち・左打ちなど、打席に立つ側"],
      [m.ph, "代打。交代したところから投球欄に赤い縦の波線"],
      [m.pr, `代走。交代した塁に赤い波線と ${m.pr}`],
      ["赤い横波線", "ピッチャー交代", "wave"],
      ["6回 1/3", "6回の1アウトで守備に入った。2/3 は2アウト"],
      ["右下の二重斜線", "チェンジ。その回の攻撃が終了", "inning"],
      ["回の訂正", "同じ回に打順が一巡。書き直した数字が実際の回"]
    ],
    examples: [
      ["打席の途中で代打", "ボール、見逃しのあとに代打が出て、ファウル、レフトフライ。赤い縦波線は2球目と3球目の間から始まります。",
        { marks: [pitch("●"), pitch("✕"), pitch("△"), retired("7"), out("II")], batterChangeAfterPitch:2 }],
      ["最初から代打", `初球から代打が打席に立つと、マスの左上から赤い縦波線が入ります。守備欄の ${m.ph} は代打の印です。`,
        { marks: [pitch("●"), pitch("✕"), pitch("△"), retired("7"), out("II")], batterChangeAfterPitch:0 }],
      ["二塁打のあとに代走", `二塁のところに ${m.pr}。二塁打は交代前の選手に、その後の盗塁や得点は代走の選手に付きます。`,
        { marks: [hit("8", true)], hitType:"two-base", pinchRuns:[{base:"second", label:"#12"}] }],
      ["打席の途中でピッチャー交代", "2球目と3球目の間の赤い波線が交代の時点です。打席の最初から交代したときはマスの上に波線が入ります。",
        { marks: [pitch("●"), pitch("✕"), pitch("△")], pitching:[{afterPitch:2, label:"山田"}] }],
      ["3アウトでチェンジ", "空振り三振で3アウト目。最後の打席の右下に二重斜線が付きます。",
        { marks: [retired("SK"), out("III")], showInningEndSlash:true }]
    ],
    notes: ["2ストライクから代打が三振すると、打数と三振は交代前のバッターに付きます。ヒットや四球は代打の記録です。",
      "守備位置が変わったときは、守備欄の数字を左から順に読みます。投手交代の波線は相手チームの打席に付きます。"]
  }
];

}
export function limitsFor(m: Marks) {
  return [
  ["ライナー", "ライナーを捕ったときも、打球の「アウト」を選びます。ライナー専用の記号はなく、フライアウトと同じ記号で記録します。"],
  ["臨時代走", "臨時代走は入力せず、元の選手のまま記録します。元の選手が守備に戻れず交代するときは、その時点で選手交代を入力してください。"],
  ["外野手のエラー", "外野手の失策で、打った選手が同じプレーで二塁以上に進むと、少なくとも単打が付きます。普通に捕れるフライの落球でも同じです。"],
  ["野手選択", `内野ゴロやバントで先のランナーを狙い、エラーなしで両者がセーフなら、一塁に投げればアウトにできたとみなし、サードなら ${m.choice} と記録します。`],
  ["盗塁とエラー", `盗塁した塁で止まったときは、捕球ミスでセーフになった場合も ${m.steal} のみです。送球や捕球のミスでさらに進んだときや、ほかのランナーが進んだときは、その進塁にエラーを付けます。`],
  ["重盗・三重盗", `同時に2人または3人がエラーなしで1つずつ盗塁すると、${m.ds}・${m.ts} が付きます。1人が盗塁でアウトになると、ほかのランナーの進塁は ${m.choice.replace("5", "")}（野手選択）とし、盗塁は付きません。`],
  ["自責点", "入力した内容から、捕逸やエラーがなくても得点したかを推定します。暴投による進塁はそのまま数えます。"],
  ["走塁妨害・打撃妨害", `走塁妨害は守備番号を付けずに ${m.obstruction}、打撃妨害はキャッチャーによる ${m.interference} と記録します。`]
];
}
