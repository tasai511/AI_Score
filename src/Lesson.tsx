import { useMarks } from "./preferences";
import { useLayoutEffect, useRef } from "react";
import { bindSingleTap } from "./singleTap";
import { practiceLeadoffNumber, practiceNewPlayerId, practicePinchHitter, practiceRosterSize, practiceSubstitute, practiceSwap } from "./sample";
import type { AppState, BatterBox, RunnerDestination, TabKey } from "./types";

const confirm = ".plate-confirm-button";
const retire = '[data-play-key="base-first"] .danger-text';
const sheet = '.score-paper[aria-hidden="false"]';
const correctionCell = sheet + ' .output-cell-button[aria-label^="5番 2回 "]';
type Instruction = [selector: string, title: string, message: string, destination?: RunnerDestination | BatterBox];
const intro = {
  order: ['[data-tab="order"]', "試合前は「オーダー」", "オーダーは試合前に作っても、空欄のまま始めても大丈夫です。"],
  score: ['[data-tab="score"]', "試合中は「スコア入力」", "投球や打球、ランナーの動きを見たままタップして記録します。"],
  output: ['[data-tab="output"]', "試合後は「スコア出力」", "打席の解説を見ながら、スコアの付け方を覚えられます。記録の修正も可能です。"]
} satisfies Record<TabKey, Instruction>;

const steps = {
  addPlayer: ['.setup-bench-head [aria-label="控え選手を追加"]', "まずは名簿に登録", `練習用の名簿には${practiceRosterSize}人います。「＋ 追加」をタップして、${practiceRosterSize + 1}人目を追加しましょう。`],
  roster: [`.setup-reserve[data-order-row="${practiceNewPlayerId}"] .order-jersey`, "背番号だけ登録しましょう", "背番号に「3」を入力して、「次へ」をタップしましょう。名前はあとから入力します。"],
  chooseFirst: ['.setup-starters [data-slot="1"]', "控えからオーダーに配置していきます", "オーダーは打順・守備・選手の3点セットですが、どの順番で指定しても配置できます。\nまずは打順から配置する方法をやってみます。\n左の打順表で「1番」をタップしましょう。"],
  firstPosition: ['[data-defense-position="1"]', "1番打者はピッチャー", "今回は打順・守備・選手の3つをすべて指定します。次は守備です。ピッチャーの帽子「1」をタップしましょう。"],
  firstPlayer: ['[data-roster-id="practice-10"]', "1番のピッチャーはあおい", "最後に、控えから「あおい」をタップしましょう。これで打順・守備・選手がそろいます。"],
  centerSlot: ['.setup-starters [data-slot="2"]', "今度は打順と守備だけで配置します", "まだ選手が分からないときの練習です。左の打順表で「2番」をタップしましょう。"],
  chooseCenter: ['[data-defense-position="8"]', "2番打者はセンター", "センターの帽子「8」をタップしましょう。選手はまだ選びません。"],
  centerPlaced: ['.setup-starters [data-slot="2"]', "選手が未定でも配置できました", "2番の守備がセンターになりました。オレンジの枠は未入力の項目です。「次へ」をタップしましょう。"],
  centerPlayer: [`[data-roster-id="${practiceNewPlayerId}"]`, "2番の背番号が分かりました", "控えから、最初に登録した背番号「3」の選手をタップしましょう。"],
  thirdPlayer: ['[data-order-row="practice-11"] .reserve-up', "今度は選手から", "控えの「ひなた」の左にある上矢印をタップしましょう。背番号や名前の欄は編集に使います。"],
  thirdSlot: ['.setup-starters [data-slot="3"]', "3番打者はひなた", "守備が分からなくても、選手と打順で配置できます。「3番」をタップしましょう。"],
  thirdPosition: ['[data-defense-position="3"]', "ひなたの守備はファースト", "ファーストの帽子「3」をタップしましょう。この練習では、残りの6人を自動で配置します。"],
  starterTab: ['.roster-switch button:nth-child(2)', "スタメンの情報を補いましょう", "配置した選手の名前や背番号は、後から入力できます。下の「スタメン」をタップしましょう。"],
  completePlayer: [`.setup-reserve[data-order-row="${practiceNewPlayerId}"] .order-name`, "2番の選手の名前が分かりました", "背番号「3」の選手の名前に「そら」と入力して、「次へ」をタップしましょう。"],
  swap: [`.setup-starters [data-slot="${practiceSwap.from}"]`, "4番を1番に繰り上げよう", "左端の「4」のつまみを1番までドラッグして、ゆうを差し込みましょう。"],
  orderSecond: ['[data-defense-position="4"]', "セカンドとショートを入れ替えよう", "セカンドの帽子「4」をタップしましょう。"],
  orderShort: ['[data-defense-position="6"]', "次はショート", "ショートの帽子「6」をタップすると、2人の守備が入れ替わります。打順も、左のリストで2人を順にタップすると入れ替えられます。"],
  confirmOrder: ['.setup-controls .order-position-confirm', "打順はそのままです", "りくはショート、つばさはセカンドになりました。「確定」をタップしましょう。"],
  opponent: ['.setup-tabs .opponent-order', "相手のオーダーがまだ届いていません", "「相手チーム」をタップして、空のオーダーを確認しましょう。"],
  order: ['[data-tab="score"]', "相手は未登録でも始められます", "打順・守備・選手がすべて空欄でも試合を始められます。このまま「スコア入力」をタップしましょう。"],
  playBall: [".play-ball-button", "試合を始めよう", "相手の選手が分からなくても、そのまま記録できます。「プレイボール」をタップしましょう。"],
  strike: [".pitch-buttons .looking", "最初の1球", "1番バッターはバットを振らずにストライク。下の「見逃し」をタップしましょう。"],
  saveStrike: [confirm, "1球ずつ確定", "初球で1ストライクです。「確定」をタップしましょう。間違えたときは「キャンセル」で戻せます。"],
  foul: [".foul-zone-left", "三塁側へファウル", "2球目を打って、打球が三塁線の外に落ちました。三塁線の外側にあるサークルをタップしましょう。"],
  saveFoul: [confirm, "これで2ストライク", "誰も捕らずにファウルになりました。これで2ストライクです。「確定」をタップしましょう。"],
  center: [".pos-center", "センターの正面にヒット", "3球目はセンターの手前でワンバウンド。守備の選手の正面に飛んだら、その選手の帽子をタップします。今回は「8」です。"],
  saveHit: [confirm, "センター前ヒットで一塁へ", "「アウト」も「エラー」も押しません。バッターが一塁に着いたら「確定」をタップしましょう。"],
  ball: [".pitch-buttons .ball", "投球と同時にスタート", "2番への初球、ピッチャーが投げると同時に一塁ランナーが走りました。投球はボール。まず「ボール」をタップしましょう。"],
  steal: [".runner-button.runner-first", "二塁へ走らせよう", "まだ確定しません。一塁のランナーを指で押さえ、二塁ベースまで動かして離します。", "second"],
  reason: ['[data-advance="steal"]', "進んだ理由を選択", "ピッチャーが投げた瞬間に走り出したので「盗塁」をタップします。"],
  saveSteal: [confirm, "盗塁成功", "そのまま「確定」をタップしましょう。"],
  wildPitch: [".pitch-buttons .ball", "2球目はミットに当たって後ろへ", "外れた球がキャッチャーのミットに当たり、後ろに転がりました。まず「ボール」をタップしましょう。"],
  toThird: [".runner-button.runner-second", "その間に三塁へ", "キャッチャーがボールを追う間に二塁ランナーが進みました。「確定」の前にランナーを三塁まで動かしましょう。", "third"],
  passedBall: ['[data-advance="passed-ball"]', "三塁に進んだ理由は？", "キャッチャーが投球をそらしたので、「捕逸・暴投」をタップしましょう。"],
  selectWP: ['[data-pitch-cause="WP"]', "捕逸？　暴投？", "普通に捕れる球なら捕逸、捕るのが難しい球なら暴投です。今回は「暴投」を選びましょう。"],
  memo: [".plate-memo-button", "プレーの様子をメモしよう", "今の球は暴投とも捕逸とも取れます。今回は暴投で記録し、確定前に「メモ」をタップしましょう。"],
  saveWildPitch: [confirm, "暴投のメモを残して確定", "三塁ランナーのマスには「WP」、2番の打席にはメモが残ります。「確定」をタップしましょう。"],
  short: [".pos-short", "ショートゴロ", "2番が3球目を打ちました。三塁ランナーは動きません。ゴロを取ったショートの「6」をタップしましょう。"],
  throw: [".base-first", "ショートから一塁へ送球", "白い一塁ベースをタップしましょう。"],
  cover: [".pos-first", "誰がベースに入った？", "一塁まで送球の線が伸びました。送球を受けて一塁を踏んだファーストの帽子「3」をタップしましょう。"],
  groundOut: [retire, "一塁でアウト", "送球を受けた一塁手が先にベースを踏みました。「アウト」をタップしましょう。"],
  saveGround: [confirm, "1アウト、ランナー三塁", "バッターは一塁でアウト。ランナーは三塁に残りました。「確定」をタップしましょう。"],
  first: [".pos-first", "今度はファーストゴロ", "3番が一塁手の正面にゴロを打ちました。帽子の「3」をタップ。"],
  unassisted: [".base-first", "一塁手が自分で踏む", "自分で踏んだときも、まず白い一塁ベースをタップしましょう。"],
  selfCover: [".pos-first", "誰がベースに入った？", "ゴロを拾った一塁手がそのまま踏みました。ボールを持っている選手の帽子「3」をもう一度タップしましょう。"],
  firstOut: [retire, "バッターはアウト", "一塁の吹き出しで「アウト」をタップしましょう。"],
  home: [".runner-button.runner-third", "三塁ランナーがスタート", "一塁手がベースを踏んで2アウト。その間に三塁ランナーがホームを狙います。ランナーをホームまで動かしましょう。", "home"],
  throwHome: [".base-home", "一塁からホームへ送球", "一塁手がホームへ投げました。ホームベースをタップしましょう。"],
  homeCover: [".pos-catcher", "誰がタッチにいった？", "ホームでランナーにタッチしたキャッチャーの帽子「2」をタップしましょう。"],
  tagHome: ['[data-play-key="base-home"] .danger-text', "ホームでタッグアウト", "ランナーがホームに触れる前に、キャッチャーがタッチしました。ホームの吹き出しで「アウト」をタップしましょう。"],
  saveTag: [confirm, "ダブルプレーで3アウト", "一塁とホームで続けてアウト。得点は入りません。「確定」をタップして、1回裏の守備に移りましょう。"],
  defense: [".defense-toggle", "1回裏、守備交代", "実際に守備が変わったら、スコア入力の「守備交代」をタップしましょう。"],
  selectPitcher: ['[data-defense-position="1"]', "ピッチャーとセンターを入れ替えよう", "ここで変えられるのは守備だけです。ピッチャーの帽子「1」をタップしましょう。"],
  selectCenter: ['[data-defense-position="8"]', "次はセンター", "センターの帽子「8」をタップしましょう。打順はそのままです。"],
  selectLeft: ['[data-defense-position="7"]', "レフトを控え選手と交代しよう", "レフトの帽子「7」をタップしましょう。"],
  selectReserve: [`.defense-reserve[data-roster-id="${practiceSubstitute.rowId}"]`, "控え選手を選ぼう", `控えの「${practiceSubstitute.name}」をタップしましょう。`],
  confirmDefense: [".defense-confirm", "守備交代をまとめて記録", "「確定」をタップしましょう。守備の入れ替えと控え選手の出場が、交代としてスコアに残ります。"],
  rightHit: [".pos-right", "相手の1番がライトへヒット", "ライトの手前でワンバウンド。ボールを拾ったライトの帽子「9」をタップしましょう。"],
  double: [".runner-button.runner-first", "一塁を回って二塁へ", "バッターはそのまま二塁を狙います。一塁のランナーを二塁まで動かしましょう。", "second"],
  saveDouble: [confirm, "二塁打を記録", "相手の1番は二塁でセーフ！「確定」をタップしましょう。"],
  openSecond: [".batter-missing", "相手の2番の背番号が分かりました", "「守備交代」の下にある未登録のマークをタップしましょう。"],
  registerSecond: ['.batter-popup .setup-bench [aria-label="2番の背番号"]', "2番が選ばれています", "出場中の2番の背番号に「2」を入力しましょう。名前と守備は空欄で構いません。"],
  confirmSecond: [".batter-popup .defense-confirm", "背番号を反映します", "「確定」をタップしましょう。選手交代にはなりません。"],
  leftBox: [".batter-runner-button", "相手の2番は左打ち", "バッターを指で押さえて、ホームベースの右側にある左打席まで動かして離しましょう。", "left"],
  relayGap: [".hit-zone.gap-left", "三遊間を抜けた！", "相手の2番が打ったゴロが、サードとショートの間を抜けました。「5」と「6」の間の矢印をタップしましょう。"],
  relayPickup: [".pos-left", "誰が拾った？", "打球を拾ったレフトの帽子「7」をタップしましょう。"],
  relayShort: [".pos-short", "レフトからショートへ", "ショートが中継に入りました。中継のときは、送球を受けた選手の帽子「6」を直接タップしましょう。"],
  relayRun: [".runner-button.runner-second", "二塁ランナーが三塁を回った！", "二塁のランナーをホームまで一気に動かしましょう。", "home"],
  relayThrow: [".base-home", "ショートからホームへ", "ショートがホームに投げました。ホームベースをタップしましょう。"],
  relayCover: [".pos-catcher", "誰がタッチした？", "送球を受けたキャッチャーの帽子「2」をタップしましょう。"],
  relayOut: ['[data-play-key="base-home"] .danger-text', "ホームでタッチアウト！", "キャッチャーのタッチが先でした。ホームの吹き出しで「アウト」をタップしましょう。"],
  saveRelay: [confirm, "中継プレーで1アウト", "1番のマスに「7-6-2」が残ります。2番は一塁でセーフ。「確定」をタップしましょう。"],
  pinchRun: ['.pinch-run-select[aria-label^="一塁"]', "一塁ランナーに代走", "一塁のマスの「#2」をタップしましょう。代走を出しても、ヒットは背番号2の選手に記録されます。"],
  pickRunner: ['.bench-player-button[data-unregistered]', "未登録の選手を代走に", "控えの名簿がなくても交代できます。「未登録」をタップしましょう。"],
  registerRunner: [".opponent-batter-form", "代走の背番号が分かりました", "背番号「12」を入力して「登録」をタップしましょう。実際の試合では、不明ならスキップもできます。"],
  pinch: [".batter-select", "相手の3番に代打です", "画面上の「3番」をタップしましょう。"],
  pickPinch: [`.pinch-choice[data-player="${practicePinchHitter.rowId}"]`, "登録済みの選手を代打に", `控えの「#${practicePinchHitter.jerseyNumber} ${practicePinchHitter.name}」をタップしましょう。新しい選手は空欄の上矢印で選べます。`],
  leftCenter: [".hit-zone.left-center", "代打の選手が左中間にフライ", "フライを捕ったときは、打球が飛んだ場所を選んでから、誰が捕ったかを選びます。まずは「7」と「8」の間のサークルをタップしましょう。"],
  pickup: [".pos-left", "誰が捕った？", "レフトが追いついて、ノーバウンドで捕りました。レフトの帽子「7」をタップしましょう。"],
  flyOut: ['[data-play-key="position-7"] .danger-text', "フライを捕球", "地面に落ちる前に捕ったので、打球の「アウト」をタップしましょう。ライナーを捕ったときも同じです。"],
  saveFly: [confirm, "レフトフライで2アウト", "代打の選手はアウト。代走の選手は一塁に残りました。「確定」をタップしましょう。"],
  pickoff: [".base-first", "ピッチャーが一塁へ牽制", "次の投球の前に、ピッチャーが一塁に投げました。ランナーを動かさず、白い一塁ベースをタップしましょう。"],
  pickoffCover: [".pos-first", "誰がタッチにいった？", "ファーストが一塁でタッチしました。帽子の「3」をタップしましょう。"],
  pickoffOut: [retire, "一塁に戻る前にタッチ！", "「一塁牽制」の吹き出しで「アウト」をタップしましょう。"],
  savePickoff: [confirm, "牽制アウトで3アウト", "「確定」で牽制アウトを記録しましょう。牽制で元の塁に戻ってセーフになっただけなら、スコアに残らないので入力は不要です。"],
  foulFly: [".foul-zone-right", "2回表、4番がファウルフライ", "自チームの4番が一塁線の外にフライを打ちました。一塁線の外側にあるサークルをタップしましょう。"],
  catchFoul: [".pos-first", "一塁手がキャッチ！", "今回はボールが地面に落ちる前に一塁手が捕りました。まだ「確定」は押さず、捕った一塁手の帽子「3」をタップしましょう。"],
  saveFoulFly: [confirm, "ファウルフライで1アウト", "ファウルでも、地面に落ちる前に捕ればアウトです。「確定」をタップして記録しましょう。"],
  single: [".hit-zone.right-center", "5番が右中間にヒット", "打球がライトとセンターの間に落ちました。「8」と「9」の間のサークルをタップしましょう。"],
  singlePickup: [".pos-right", "ライトが拾いました", "ライトの帽子「9」をタップしましょう。"],
  singleThrow: [".base-first", "ライトから一塁へ送球", "白い一塁ベースをタップしましょう。"],
  singleCover: [".pos-first", "ファーストが受け取りました", "ファーストの帽子「3」をタップしましょう。"],
  saveSingle: [confirm, "一塁はセーフ！", "最初から「セーフ」が選ばれています。スコアには右中間へのヒットだけが残るので、セーフなら送球の入力は省けます。そのまま「確定」をタップしましょう。"],
  bunt: [".hit-zone.bt-left", "三塁側に送りバント", "6番が送りバント。三塁側の「BT」をタップしましょう。"],
  buntPickup: [".pos-third", "誰が拾った？", "転がったボールをサードが拾いました。帽子の「5」をタップしましょう。"],
  buntThrow: [".base-first", "サードから一塁へ送球", "サードが一塁へ投げました。白い一塁ベースをタップしましょう。"],
  buntCover: [".pos-first", "誰がベースに入った？", "一塁を踏んだファーストの帽子「3」をタップしましょう。"],
  buntOut: [retire, "バッターは一塁でアウト", "一塁ランナーは二塁に進みました。打者走者の吹き出しで「アウト」をタップしましょう。"],
  saveBunt: [confirm, "送りバント成功！", "5番が二塁に進み、これで2アウトです。四角で囲んだ「5-3」が犠打の印です。「確定」をタップしましょう。"],
  scrollToEnd: [".game-set-more", "2回を終えて0対0", "送りバントの後は、両チームとも無得点で2回裏まで自動で進みました。右下の二重矢印をタップしましょう。"],
  gameSet: [".game-set-button", "0対0の引き分け", "同点でタイブレークに入るときは「タイブレーク」をタップします。今回は引き分けで「ゲームセット」をタップしましょう。"],
  confirmGameSet: [".confirm-ok", "試合終了を確定しよう", "終了後は新しいプレーを入力できません。確認画面の「試合を終了」をタップしましょう。"],
  openOrder: ['[data-tab="order"]', "相手のオーダー表が届きました", "試合が終わってからでも、空欄を埋められます。「オーダー」をタップしましょう。"],
  lateOpponent: [".setup-tabs .opponent-order", "オーダー画面での変更は訂正です", "試合中でも、ここで直した内容は交代として記録されません。「相手チーム」をタップしましょう。"],
  lateEntry: ['.opponent-order .setup-bench .setup-reserve:first-child', "1番の空欄を埋めよう", `背番号「${practiceLeadoffNumber}」と名前「はる」を入力して「次へ」をタップしましょう。`],
  lateSlot: ['.opponent-order .setup-starters [data-slot="1"]', "はるの守備を登録しよう", "左の打順リストで「1番」をタップしましょう。"],
  lateCenter: ['.opponent-order [data-defense-position="8"]', "はるはセンター", "センターの帽子「8」をタップしましょう。"],
  confirmLate: [".opponent-order .setup-controls .order-position-confirm", "1番・センター・はる", "「確定」をタップしましょう。この練習では、残りの選手と守備も自動で埋まります。"],
  output: ['[data-tab="output"]', "スコアを見てみよう", "試合後に空欄を埋めても、交代前後の選手がそれぞれスコア表に載ります。「スコア出力」をタップしましょう。"],
  explain: [sheet + ' .output-cell-button[aria-label^="4番 2回 "]', "2回の4番のマス", "マスをタップすると、その打席の解説が見られます。"],
  note: [sheet + ' textarea[aria-label="2番の補足"]', "打席メモを見てみよう", "2番の「補足」欄で、暴投のときに残したメモを確認できます。"],
  editCell: [correctionCell, "打球の方向を直そう", "2回の5番のヒットは、実は左中間でした。マスをタップして「修正」を選びましょう。"],
  correctHit: [".hit-zone.left-center", "左中間のヒットに修正", "打席の最初から入力し直します。「7」と「8」の間のサークルをタップしましょう。"],
  saveCorrection: [".correction-save", "この打席だけ修正しよう", "右上の「確定」をタップしましょう。"],
  reviewCorrection: [correctionCell, "修正した打席を見てみよう", "マスをタップして、ヒットの方向が左中間に変わったことを確認しましょう。"],
  pdf: [".sheet-export", "スコアをPDFにしよう", "「PDF出力」をタップしましょう。先攻と後攻のスコアをまとめた2ページのPDFがダウンロードされます。"],
  finish: ["", "練習完了！", "ボールの動き、選手の動きを見たまま直感でタップしてみましょう。"]
} satisfies Record<string, Instruction>;

export type OrderLesson = "addPlayer" | "roster" | "chooseFirst" | "firstPosition" | "chooseCenter" | "centerPlayer" | "centerSlot" |
  "centerPlaced" | "firstPlayer" | "thirdPlayer" | "thirdSlot" | "thirdPosition" | "starterTab" | "completePlayer" |
  "swap" | "orderSecond" | "orderShort" | "confirmOrder" | "opponent" | "order" |
  "lateOpponent" | "lateEntry" | "lateSlot" | "lateCenter" | "confirmLate" | "output";
export type OutputLesson = "explain" | "note" | "editCell" | "reviewCorrection" | "pdf" | "finish";

// Advance only after the real play state changes, not on an attempted tap.
export function lessonStep(tab: TabKey, state: AppState, pending: boolean, pendingOuts: readonly { flyOut?: boolean }[], selection: string | null, outputStep: OutputLesson, orderStep: OrderLesson,
  dialog: string | null, defense: { count: number; selected: string } | undefined, confirming: boolean, gameSetVisible: boolean, correcting: boolean): keyof typeof steps {
  // A catch tried on a ground ball is not the out at first.
  const baseOuts = pendingOuts.filter(out => !out.flyOut).length;
  const out = pendingOuts.length > 0;
  if (tab === "order") return orderStep;
  if (tab === "output") return outputStep;
  if (correcting) return pending ? "saveCorrection" : "correctHit";
  if (!state.game.gameStarted) return "playBall";
  const count = state.plate.confirmedPlayCount ?? 0;
  const runners = state.game.runners;
  switch (state.scoreLog.length) {
    case 0:
      if (!count) return pending ? "saveStrike" : "strike";
      if (count === 1) return pending ? "saveFoul" : "foul";
      return pending ? "saveHit" : "center";
    case 1:
      if (!count) {
        if (!pending) return "ball";
        if (runners.second) return "saveSteal";
        return selection === "base-second" ? "reason" : "steal";
      }
      if (count === 1) {
        if (!pending) return "wildPitch";
        if (runners.third) return state.plate.memo?.trim() ? "saveWildPitch" : "memo";
        return selection === "pitch-cause" ? "selectWP" : selection === "base-third" ? "passedBall" : "toThird";
      }
      if (!pending) return "short";
      if (baseOuts) return "saveGround";
      if (selection === "base-first") return "groundOut";
      return selection === "cover-first" ? "cover" : "throw";
    case 2:
      if (!pending) return "first";
      if (baseOuts === 2) return "saveTag";
      if (baseOuts && runners.third) return "home";
      if (baseOuts) {
        if (selection === "cover-home") return "homeCover";
        return selection === "base-home" ? "tagHome" : "throwHome";
      }
      if (selection === "cover-first") return "selfCover";
      return selection === "base-first" ? "firstOut" : "unassisted";
    case 3:
      if (defense) {
        if (defense.count === 0) return defense.selected ? "selectCenter" : "selectPitcher";
        if (defense.count === 1) return defense.selected ? "selectReserve" : "selectLeft";
        return "confirmDefense";
      }
      if (state.game.currentPitcherJerseyNumber !== "3" || state.ownOrder[6].rowId !== practiceSubstitute.rowId) return "defense";
      if (!pending) return "rightHit";
      return runners.second ? "saveDouble" : "double";
    case 4:
      if (!state.opponentOrder[1].jerseyNumber) return dialog === "confirmSecond" ? "confirmSecond" : dialog === "register" ? "registerSecond" : "openSecond";
      if (state.opponentOrder[1].batterBox !== "left") return "leftBox";
      if (!pending) return "relayGap";
      if (baseOuts) return "saveRelay";
      if (selection === "gap-left") return "relayPickup";
      if (selection === "position-7") return "relayShort";
      if (runners.second) return "relayRun";
      if (selection === "cover-home") return "relayCover";
      return selection === "base-home" ? "relayOut" : "relayThrow";
    case 5:
      if (state.opponentOrder[1].jerseyNumber !== "12") {
        return dialog === "sub" ? "registerRunner" : dialog === "batter" ? "pickRunner" : "pinchRun";
      }
      if (state.opponentOrder[2].rowId !== practicePinchHitter.rowId)
        return dialog === "batter" ? "pickPinch" : "pinch";
      if (!pending) return "leftCenter";
      if (out) return "saveFly";
      return selection === "position-7" ? "flyOut" : "pickup";
    case 6:
      if (selection === "cover-first") return "pickoffCover";
      if (!pending) return "pickoff";
      return out ? "savePickoff" : "pickoffOut";
    case 7:
      if (!pending) return "foulFly";
      return out || selection === "position-3" ? "saveFoulFly" : "catchFoul";
    case 8:
      if (!pending) return "single";
      if (selection === "position-9") return "singleThrow";
      if (selection === "cover-first") return "singleCover";
      if (selection === "base-first") return "saveSingle";
      return "singlePickup";
    case 9:
      if (!pending) return "bunt";
      if (selection === "bt-left") return "buntPickup";
      if (baseOuts) return "saveBunt";
      if (selection === "base-first") return "buntOut";
      return selection === "cover-first" ? "buntCover" : "buntThrow";
    default:
      if (state.game.gameEnded) return "openOrder";
      return confirming ? "confirmGameSet" : gameSetVisible ? "gameSet" : "scrollToEnd";
  }
}

export function lessonDestination(step: keyof typeof steps) {
  return steps[step][3];
}

export function Lesson({step, pdfError, introTab, reviewHit, retryHit, retryFoulCatch, waiting, onExit, nextReady, onNext}: {
  pdfError: string; introTab?: TabKey; reviewHit: boolean; retryHit: boolean; retryFoulCatch: boolean; nextReady: boolean; onNext?: () => void;
  step: keyof typeof steps; waiting: boolean; onExit: () => void;
}) {
  const [selector,rawTitle,rawMessage,destination]: Instruction = introTab ? intro[introTab] :
    retryFoulCatch ? ['[data-call="foul"] .danger-text', "ファウルフライを捕りました", "地面に落ちる前に捕ったので、「アウト」をもう一度タップしましょう。"] :
    retryHit ? ['[data-call="hit"] button[aria-pressed="true"]', "地面に落ちてから拾いました", "今回はエラーもありません。選んだボタンをもう一度タップして、選択を解除しましょう。"] : steps[step];
  const marks = useMarks();
  const title = rawTitle;
  const message = rawMessage
    .replace("四角で囲んだ「5-3」", marks.sacBunt === "四角で囲む" ? "四角で囲んだ「5-3」" : "「5-3」の上の「"+marks.sacBunt+"」");
  const order = Object.keys(steps);
  const sheetTarget = selector.startsWith(sheet);
  const dragging = step === "swap";
  const registration = step === "registerSecond" || step === "registerRunner";
  const rosterEntry = step === "roster" || step === "completePlayer" || step === "lateEntry";
  const editing = !introTab && (rosterEntry || registration);
  const origin = useRef<HTMLDivElement>(null);
  const path = useRef<SVGSVGElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    box.current?.querySelector("[aria-live]")?.scrollTo(0, 0);
  }, [title, message]);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const scoreView = document.querySelector<HTMLElement>(".score-view[data-guide]");
    let target: HTMLElement | null = null;
    let swapPartner: HTMLElement | null = null;
    let call: HTMLElement | null = null;
    function clearCall() {
      call?.removeAttribute("data-lesson-call");
      call?.style.removeProperty("translate");
    }
    let frame = 0;
    let last = "";
    let centerTarget = false;
    let layoutWidth = innerWidth;
    const landscape = matchMedia("(orientation: landscape) and (min-width: 500px) and (max-height: 540px)");
    // Field animations can replace controls and unlock 確定 after a delay.
    function place() {
      const el = waiting ? null : document.querySelector<HTMLElement>(selector);
      const jersey = registration ? el?.closest<HTMLElement>(".batter-dialog-panel[data-practice-jersey]") : null;
      if (el !== target || centerTarget) {
        target?.removeAttribute("data-lesson-target");
        target = el;
        if (el?.matches(".play-decision-actions button")) el.dataset.lessonTarget = "";
        const defense = el?.closest<HTMLDialogElement>(".order-position-dialog");
        if (step === "pdf") window.scrollTo({ top: 0, behavior: "instant" });
        else if (defense && el) {
          // In landscape the bench can be below the fold in the modal.
          // Return to the diamond for the preview without scrolling the game.
          if (step === "confirmDefense") defense.scrollTop = 0;
          const offset = el.getBoundingClientRect().bottom - defense.getBoundingClientRect().bottom;
          if (offset > -10) defense.scrollTop += offset + 10;
        }
        else if (el && !jersey && (centerTarget || !el.contains(document.activeElement)) && !el.closest(".main-tabs, .is-dragging, .score-view")) {
          el.scrollIntoView({block:"center", inline:sheetTarget ? "end" : "nearest", behavior:"instant"});
        }
      }
      centerTarget = false;
      const visibleTop = viewport?.offsetTop ?? 0;
      const height = viewport?.height ?? innerHeight;
      const visibleBottom = visibleTop + height;
      if (jersey) {
        // Keep the input near the top even before Safari reports the keyboard.
        // A panned visual viewport can still end at the original document bottom.
        const dialog = jersey.parentElement!.getBoundingClientRect();
        const split = landscape.matches;
        const gap = Math.min(56, Math.max(8, height - (split ? 140 : 250)));
        jersey.toggleAttribute("data-short", height - gap < (split ? 250 : 395));
        const latest = visibleBottom - gap - jersey.offsetHeight;
        const top = split ? visibleTop + (height - gap - jersey.offsetHeight) / 2
          : visibleTop + Math.min(200, Math.max(166, height * .48));
        jersey.style.setProperty("--jersey-top", Math.max(0, Math.min(top, latest) - dialog.top) + "px");
      }
      // Keep the path from first to second clear during the double.
      const panel = el?.closest<HTMLElement>(".play-decision-bubble") ??
        (waiting || step === "double" || step === "saveDouble" ? null : scoreView?.querySelector<HTMLElement>(".play-decision-bubble[data-call]")) ?? null;
      if (panel !== call) {
        clearCall();
        call = panel;
        // Keep the bubble clear of the target, but only highlight a batted-ball
        // call when the lesson actually asks the player to make or undo it.
        if (call && (call.dataset.call !== "hit" || call.contains(el))) {
          call.dataset.lessonCall = retryHit ? "retry" : call.contains(el) ? "action" : "read";
        }
      }
      if (call) {
        // On a short phone the pinned batter cell can cover the call.
        const cell = scoreView?.querySelector(".score-cell")?.getBoundingClientRect();
        call.style.removeProperty("translate");
        const b = call.getBoundingClientRect();
        const stage = el?.closest(".field-stage")?.getBoundingClientRect();
        const next = el && !call.contains(el) ? el.getBoundingClientRect() : null;
        if (landscape.matches && stage && next && b.right + 10 > next.left && b.left < next.right + 10 &&
            b.bottom + 10 > next.top && b.top < next.bottom + 10) {
          const shiftY = next.top - b.height - 10 > stage.top
            ? next.top - 10 - b.bottom : next.bottom + 10 - b.top;
          call.style.translate = "0 " + shiftY + "px";
        } else if (cell && b.top < cell.bottom + 10 && b.right > cell.left - 10) {
          call.style.translate = cell.left > b.width + 18
            ? (cell.left - 12 - b.right) + "px" : "0 " + (cell.bottom + 12 - b.top) + "px";
        }
      }
      const decision = call?.getBoundingClientRect();
      const grip = dragging && el?.querySelector<HTMLElement>("[data-batting-grip]");
      const rect = (grip || el)?.getBoundingClientRect();
      swapPartner = step === "swap" && el
        ? el.closest(".setup-starters")?.querySelector<HTMLElement>(`[data-slot="${practiceSwap.to}"]`) ?? null : null;
      const first = swapPartner?.getBoundingClientRect();
      // The name badge extends outside the cap button. Include it in the spotlight.
      const badge = el?.querySelector(".defense-label")?.getBoundingClientRect();
      const r = first && rect ? new DOMRect(rect.left, first.top, rect.width, rect.bottom - first.top)
        : badge?.height && rect ? new DOMRect(Math.min(rect.left, badge.left), rect.top,
          Math.max(rect.width, badge.width), Math.max(rect.bottom, badge.bottom) - rect.top)
        : rect;
      const boxTarget = destination === "left" || destination === "right";
      const base = destination ? document.querySelector((boxTarget ? ".batter-box-" : ".base-") + destination)?.getBoundingClientRect() : null;
      // Measure the target and overlay origin in the same coordinate space.
      // iOS standalone can offset fixed layers by the status bar after rotation.
      const anchor = origin.current?.getBoundingClientRect();
      const dy = -(anchor?.top ?? 0);
      const dx = -(anchor?.left ?? 0);
      const key = r ? [r.x,r.y,r.width,r.height,base?.x,base?.y,base?.width,base?.height,decision?.top,decision?.bottom,dx,dy,visibleTop,visibleBottom,innerWidth,box.current?.offsetHeight].join() : "-";
      if (last !== key && ring.current && box.current) {
        last = key;
        ring.current.hidden = !r;
        if (r) {
          if (first && rect) ring.current.style.setProperty("--swap-row-height", rect.height+"px");
          Object.assign(ring.current.style,{ left:r.left+dx-3+"px", top:r.top+dy-3+"px", width:r.width+6+"px", height:r.height+6+"px" });
          // In split view the other column leaves the active controls accessible.
          const splitEntry = landscape.matches && (editing || sheetTarget);
          const rightColumn = (sheetTarget || rosterEntry) && r.left < innerWidth - r.right;
          const space = editing ? innerWidth / 2 : Math.max(r.left, innerWidth - r.right);
          const defenseDialog = el?.closest(".order-position-dialog");
          const fieldLeft = step === "confirmDefense" && landscape.matches
            ? defenseDialog?.querySelector(".defense-ground")?.getBoundingClientRect().left : undefined;
          const other = fieldLeft && fieldLeft >= 228
            ? new DOMRect(0, visibleTop, fieldLeft, height)
            : splitEntry
            ? new DOMRect(rightColumn ? r.right : 0, visibleTop, space, height)
            : !defenseDialog && landscape.matches && el?.closest(".score-view")
            ? document.querySelector(el.closest(".field-stage, .defense-ground")
                ? ".score-view .player-row" : ".score-view .field-stage, .score-view .defense-ground")?.getBoundingClientRect()
            : null;
          const coach = box.current;
          const aboveRow = rosterEntry && !introTab && !splitEntry;
          coach.toggleAttribute("data-above-row", aboveRow);
          coach.style.width = splitEntry ? `min(320px, ${space}px - var(--side-inset) - 20px)`
            : other ? Math.min(320, other.width - 16) + "px" : "";
          coach.style.left = splitEntry ? (rightColumn ? r.right + 10 : space - coach.offsetWidth - 10) + dx + "px"
            : other ? other.left + (other.width - coach.offsetWidth) / 2 + dx + "px" : "";
          coach.style.right = other ? "auto" : "";
          const jerseyTop = jersey && !splitEntry ? jersey.getBoundingClientRect().top : undefined;
          const availableHeight = jersey && splitEntry ? height - 16 : height - 24;
          coach.style.maxHeight = Math.max(80, jerseyTop === undefined ? availableHeight : jerseyTop - visibleTop - 22) + "px";
          box.current.toggleAttribute("data-compact", aboveRow || (editing && height < 560));
          let h = box.current.offsetHeight;
          if (path.current && base) {
            const x = base.left+base.width/2, y = base.top+base.height/2;
            const from = r;
            const vx = x-from.left-from.width/2, vy = y-from.top-from.height/2;
            const angle = Math.atan2(vy,vx)*180/Math.PI;
            const distance = Math.hypot(vx,vy);
            // The two batter's boxes are closer together than a full-sized arrow.
            const scale = boxTarget && distance > 0 ? Math.min(1, distance / 68) : 1;
            path.current.querySelector("g")!.setAttribute("transform", `translate(${x+dx} ${y+dy}) rotate(${angle}) scale(${scale})`);
            path.current.querySelector("line")!.setAttribute("x1", String(25-distance/scale));
          }
          if (other) {
            delete coach.dataset.side;
            const middle = Math.max(visibleTop, other.top) + (Math.min(visibleBottom, other.bottom) - Math.max(visibleTop, other.top)) / 2;
            coach.style.top = dy + Math.max(visibleTop + 8, Math.min(middle - h / 2, visibleBottom - h - 16)) + "px";
            return;
          }
          const offset = r.left+r.width/2-coach.getBoundingClientRect().left;
          coach.style.setProperty("--tip",Math.max(20,Math.min(offset,coach.offsetWidth-20))+"px");
          if (aboveRow || jerseyTop !== undefined) {
            // Anchor to the same row as the spotlight. WebKit can already have
            // panned the document while visualViewport still reports an offset.
            coach.dataset.side = "above";
            coach.style.top = (dy + (jerseyTop ?? r.top) - h - 16) + "px";
            return;
          }
          const action = call?.contains(el);
          const review = step === "confirmDefense" ? el?.closest(".defense-controls")?.getBoundingClientRect() : null;
          const top = Math.min(r.top, base?.top ?? r.top, review?.top ?? r.top, action && decision ? decision.top : r.top);
          const bottom = Math.max(r.bottom,base?.bottom ?? r.bottom, action && decision ? decision.bottom : r.bottom);
          let above = top-visibleTop > visibleBottom-bottom;
          // Prefer explaining the drag below the bases.
          if (step === "double") {
            if (bottom + 20 + h > visibleBottom - 12) {
              box.current.setAttribute("data-compact", "");
              h = box.current.offsetHeight;
            }
            if (bottom + 20 + h <= visibleBottom - 12) above = false;
          }
          // Leave the updated score visible even on short screens. Prefer
          // moving the coach below the target before shortening the card.
          if (scoreView && above) {
            const cells = scoreView.querySelectorAll(".score-cell, [data-updated] .runner-score-matrix");
            const limit = Math.max(...Array.from(cells, cell => cell.getBoundingClientRect().bottom)) + 8;
            const room = top - 20 - limit;
            if (room < h) {
              if (bottom + 20 + h <= visibleBottom - 12) above = false;
              else {
                box.current.setAttribute("data-compact", "");
                h = box.current.offsetHeight;
              }
            }
          }
          if (landscape.matches && Math.max(top - visibleTop, visibleBottom - bottom) < h + 32 && !editing) {
            coach.setAttribute("data-compact", "");
            h = coach.offsetHeight;
          }
          // Keep the full instruction scrollable without covering the control.
          if (editing || landscape.matches) {
            const room = (above ? top - visibleTop : visibleBottom - bottom) - 32;
            if (room < h) {
              coach.style.maxHeight = Math.max(90, room) + "px";
              h = coach.offsetHeight;
            }
          }
          let y = above ? top-h-20 : bottom+20;
          if (decision && !action && y < decision.bottom + 10 && y + h > decision.top - 10) {
            const below = Math.max(bottom, decision.bottom) + 20;
            if (below + h <= visibleBottom - 12) {
              above = false;
              y = below;
            } else {
              const limit = (scoreView?.querySelector(".score-cell")?.getBoundingClientRect().bottom ?? visibleTop) + 10;
              if (decision.top - h - 14 < limit) {
                box.current.setAttribute("data-compact", "");
                h = box.current.offsetHeight;
              }
              y = Math.min(top, decision.top) - h - 14;
            }
          }
          box.current.style.top = (dy + Math.max(visibleTop+8,Math.min(y,visibleBottom-h-12)))+"px";
          if (decision && y + h < top - 24) delete box.current.dataset.side;
          else box.current.dataset.side = above ? "above" : "below";
        }
      }
    }
    const update = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    // Safari can finish panning and resizing its scroll containers after
    // orientationchange. Re-read the field anchors and the output grid then.
    let settleRotation = 0;
    const reflow = () => {
      centerTarget = true;
      last = "";
      update();
    };
    const onRotate = () => {
      resetTap();
      layoutWidth = innerWidth;
      reflow();
      clearTimeout(settleRotation);
      settleRotation = window.setTimeout(reflow, 400);
    };
    // Track the keyboard immediately even when animation frames are throttled.
    // Safari may finish panning after its last resize event.
    let settleInput = 0;
    const onEntry = () => {
      place();
      clearTimeout(settleInput);
      settleInput = window.setTimeout(place, 400);
    };
    const onPan = registration ? onEntry : update;
    const onResize = () => {
      if (innerWidth !== layoutWidth) onRotate();
      else onPan();
    };
    // WebKit may hit-test the previous layout or omit the compatibility click
    // after rotating. Resolve a single tap against the visible lesson controls.
    const buttonAt = (touch: Touch) => {
      // Both overlays live directly under the root, outside inner scrollers.
      // Match page coordinates without reusing a stale visual viewport offset.
      const inside = (el: HTMLElement) => {
        let x = touch.pageX, y = touch.pageY;
        for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) {
          x -= n.offsetLeft;
          y -= n.offsetTop;
        }
        return x >= 0 && x < el.offsetWidth && y >= 0 && y < el.offsetHeight;
      };
      for (const button of box.current!.querySelectorAll<HTMLButtonElement>("button:enabled")) {
        if (inside(button)) return button;
      }
      if (inside(box.current!)) return;
      // Descendants of panels can be transformed or scrolled. Measure them
      // relative to the same origin as the ring, including on short screens.
      const anchor = origin.current!;
      const rect = anchor.getBoundingClientRect();
      const parent = anchor.offsetParent as HTMLElement;
      const x = touch.pageX - parent.offsetLeft + rect.left;
      const y = touch.pageY - parent.offsetTop + rect.top;
      const panel = registration ? target : call;
      for (const button of panel?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []) {
        const b = button.getBoundingClientRect();
        if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) return button;
      }
      if (introTab || retryHit || waiting || destination ||
          dragging || !ring.current || ring.current.hidden) return;
      if (target instanceof HTMLButtonElement && target.isConnected && !target.disabled &&
          inside(ring.current)) return target;
    };
    const guard = (e: Event) => {
      const node = e.target as Element;
      // Field controls can remount between the plate reset and the next frame.
      if (!waiting && !target?.isConnected) place();
      // The PDF exporter clicks a temporary download link outside the highlighted button.
      if (step === "pdf" && e.type === "click" && node instanceof HTMLAnchorElement &&
          node.download.endsWith(".pdf") && node.protocol === "blob:") return;
      // Only the current call can be explored. The next action remains guarded.
      if (call?.contains(node) && node.closest(".play-decision-actions button") &&
          (reviewHit || step === "buntThrow" || step === "throw" || step === "unassisted" || step === "saveFly" ||
           step === "saveFoulFly" || call.contains(target))) return;
      // Only the drag source starts a placement. A tap must not switch the
      // visible roster and hide the next practice control.
      if (dragging && !node.closest(".lesson-coach")) {
        if (target?.contains(node) && (e.type === "pointerdown" || e.type === "focusin")) return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (node.closest(".lesson-coach, .play-popup, .plate-memo[open], .call-choice[open]") || (!retryHit && !introTab && (!rosterEntry || node.matches("input")) && step !== "note" && target?.contains(node))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector(".play-popup[open], .plate-memo[open]")) return;
      if (e.key === "Escape") onExit();
      if (e.key === "Tab") {
        e.preventDefault();
        if (editing && target && box.current) {
          const controls = target instanceof HTMLInputElement ? [target] : rosterEntry ? target.querySelectorAll<HTMLInputElement>("input:enabled") :
            target.querySelectorAll<HTMLElement>("input:enabled, select:enabled, button[type=submit]:enabled");
          const fields = [...controls, ...box.current.querySelectorAll<HTMLElement>("button.lesson-next:enabled, header button")];
          const index = fields.indexOf(document.activeElement as HTMLElement);
          fields[(index + (e.shiftKey ? -1 : 1) + fields.length) % fields.length]?.focus();
          return;
        }
        const exit = box.current?.querySelector<HTMLButtonElement>("button.lesson-next:enabled") ?? box.current?.querySelector("button");
        (document.activeElement === target ? exit : target ?? exit)?.focus({preventScroll:true});
      } else guard(e);
    };
    place();
    // Recheck after the mobile browser has applied the tab layout.
    const settle = requestAnimationFrame(() => {
      const el = waiting ? null : document.querySelector<HTMLElement>(selector);
      if (el && sheetTarget) el.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
      place();
    });
    const observer = new MutationObserver(update);
    observer.observe(document.querySelector("main")!,{childList:true,subtree:true,attributes:true,attributeFilter:step === "swap" ? ["class","disabled","style"] : ["class","disabled"]});
    const resize = new ResizeObserver(update);
    resize.observe(box.current!);
    if (origin.current?.parentElement) resize.observe(origin.current.parentElement);
    if (target) resize.observe(target);
    const field = document.querySelector(".score-view .field-stage");
    if (field) resize.observe(field);
    const { resetTap, unbind } = bindSingleTap(window, buttonAt);
    window.addEventListener("orientationchange",onRotate);
    viewport?.addEventListener("resize",onResize);
    viewport?.addEventListener("scroll",onPan);
    if (registration) {
      window.addEventListener("focusin", onEntry, true);
      window.addEventListener("input", onEntry, true);
      onEntry();
    }
    window.addEventListener("resize",onResize);
    window.addEventListener("scroll",onPan,true);
    window.addEventListener("keydown",keys,true);
    for (const name of ["click","pointerdown","focusin"]) window.addEventListener(name,guard,true);
    return () => {
      target?.removeAttribute("data-lesson-target");
      clearCall();
      cancelAnimationFrame(settle);
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(settleRotation);
      clearTimeout(settleInput);
      window.removeEventListener("focusin", onEntry, true);
      window.removeEventListener("input", onEntry, true);
      unbind();
      window.removeEventListener("orientationchange",onRotate);
      viewport?.removeEventListener("resize",onResize);
      viewport?.removeEventListener("scroll",onPan);
      window.removeEventListener("resize",onResize);
      window.removeEventListener("scroll",onPan,true);
      window.removeEventListener("keydown",keys,true);
      for (const name of ["click","pointerdown","focusin"]) window.removeEventListener(name,guard,true);
    };
  },[step,introTab,reviewHit,retryHit,selector,destination,dragging,waiting,onExit,editing,rosterEntry]);
  return <>
    <div className="lesson-origin" ref={origin} aria-hidden="true" />
    <div className="lesson-ring" data-swap={step === "swap" || undefined} ref={ring} aria-hidden="true" hidden />
    {destination && !waiting && <svg className="lesson-path" ref={path} aria-hidden="true">
      <g stroke="#ffdb5f" strokeWidth="3" fill="none">
        <circle r="20" />
        <line x2="-30" strokeDasharray="5 5" />
        <path d="M-38 -6 L-28 0 L-38 6" />
      </g>
    </svg>}
    {/* Show the entire instruction with its target, never a transient caption during the run. */}
    <aside className="lesson-coach" hidden={waiting} ref={box} aria-label="チュートリアル">
      <header><span>{introTab ? `試合の流れ　${Object.keys(intro).indexOf(introTab)+1} / 3` : `練習　${order.indexOf(step)+1}`}</span>
        <button type="button" onClick={onExit}>練習をやめる</button></header>
      <div aria-live="polite">{!waiting && <><strong>{title}</strong><p style={step==="chooseFirst" ? {whiteSpace:"pre-line"} : undefined}>{pdfError || message}</p></>}</div>
      {onNext && <button className="lesson-next" type="button" disabled={!nextReady}
        onPointerDown={event => { if (editing) event.preventDefault(); }}
        onClick={() => { (document.activeElement as HTMLElement)?.blur(); onNext(); }}>{introTab === "output" ? "練習を始める" : "次へ"}</button>}
    </aside>
  </>;
}


export function LessonFinish({ onExit }: { onExit: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="lesson-coach lesson-finish" aria-label={steps.finish[1]} onCancel={onExit}>
    <p className="lesson-takeaway">{steps.finish[2]}</p>
    <p>相手チームの情報がわからなくてもそのまま入力を続けて、あとで補足しましょう。</p>
    <p>よくわからないことが起きた時は、確定前に「メモ」で残しておきましょう。</p>
    <button type="button" className="lesson-next" onClick={onExit}>試合一覧へ</button>
  </dialog>;
}
