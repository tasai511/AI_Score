import type { HitType } from "./types";
import type { ScoreMarkPlacement, ScoreMarkLine, ScoreMarkVisual } from "./scorebookGeometry";

// The first option is the display default. Saved plays keep their original scoring codes.
function item<K extends string>(id: K, label: string, ...options: string[]) {
  return { id, label, options };
}
export const markGroups = [
  {name:"投球", items:[
    item("looking","見逃し","○","×"),
    item("swinging","空振り","⊗","◎","二重の×（NPB）","×","○"),
    item("ball","ボール","一","●","○"),
    item("foul","ファウル","V","△","一"),
    item("timing","投球との対応","′ ″ ‴","’ ’’ ’’’")
  ]},
  {name:"三振と出塁",items:[
    item("calledK","見逃し三振","K","逆向きのK","SO"),
    item("swingK","空振り三振","SO","丸で囲んだK","K"),
    item("drop","振り逃げ","逆向きのK","K","振逃"),
    item("walk","四球","4B","B","BB"),
    item("intentional","申告敬遠","IB","IBB"),
    item("dead","デッドボール","DB","HP","HBP"),
    item("interference","打撃妨害","IF2","#2","CI"),
    item("choice","野手選択","5FC","FC5","5Fc")
  ]},
  {name:"ヒットとバント",items:[
    item("single","単打","打球方向","1B ＋ 打球方向","S ＋ 打球方向"),
    item("double","二塁打","打球方向","2B ＋ 打球方向","D ＋ 打球方向"),
    item("triple","三塁打","打球方向","3B ＋ 打球方向","T ＋ 打球方向"),
    item("homer","ホームラン","打球方向","HR ＋ 打球方向"),
    item("sacBunt","送りバント","四角で囲む","SH","SAC"),
    item("bunt","バント失敗","BH","B"),
    item("sacFly","犠牲フライ","三角で囲む","SF","四角で囲む F-9")
  ]},
  {name:"守備とアウト",items:[
    item("ground","ゴロ","数字の下に弧","数字のみ"),
    item("fly","フライ","数字の上に弧","F-8","F8"),
    item("foulFly","ファウルフライ","F5の上に弧","FF-5","FF5"),
    item("bases","塁の記号","A B C H","A B C D"),
    item("solo","自分で踏む","塁の記号","U"),
    item("error","エラー","6E","E6"),
    item("tag","タッチアウト","TO","T.O"),
    item("dp","ダブルプレー","DP","D・P"),
    item("tp","トリプルプレー","TP","T・P"),
    item("outs","アウトの順番","Ⅰ Ⅱ Ⅲ","1 2 3"),
    item("lob","残塁","ℓ","LOB")
  ]},
  {name:"走塁と得点",items:[
    item("steal","盗塁","S","SB","O"),
    item("caught","盗塁失敗","ST","CS","Cs"),
    item("ds","重盗","DS","D・S"),
    item("ts","三重盗","TS","T・S"),
    // WP now belongs to wild pitches only. readMarks resets the former
    // combined WP and PB・WP preferences to PB while keeping a custom P.
    item("passed","捕逸","PB","P"),
    item("balk","ボーク","BK","bk"),
    item("obstruction","走塁妨害","OB","OBS"),
    item("order","進塁させた打順","（1）～（9）","a ～ i"),
    item("rbi","打点のある打順","① ～ ⑨","ⓐ ～ ⓘ"),
    item("earned","自責点","●","Ⓔ")
  ]},
  {name:"選手交代",items:[
    item("ph","代打","H","PH"),
    item("pr","代走","R","PR")
  ]}
];
const entries = markGroups.map(g => g.items).flat();
export type MarkId = typeof entries[number]["id"];
export type Marks = Record<MarkId,string>;
export function readMarks(input?: Partial<Marks>): Marks {
  const marks = {} as Marks;
  for (const {id,options} of entries) {
    const value = input?.[id];
    marks[id] = value && options.includes(value) ? value : options[0];
  }
  return marks;
}
export const defaultMarks = readMarks();

// Earlier versions saved all the marks, even when only a cap or theme changed.
// A later explicit choice of a legacy symbol must survive the next reload.
export const marksVersion = 2;
const previousDefaults = {
  looking:"×", swinging:"◎", ball:"●", foul:"△", swingK:"丸で囲んだK", walk:"B"
};
export function readStoredMarks(input?: Partial<Marks>, version = 1): Marks {
  if (!input || version >= marksVersion) return readMarks(input);
  const previous = readMarks({ ...previousDefaults, ...input });
  const next = { ...previous };
  for (const key of Object.keys(previousDefaults) as (keyof typeof previousDefaults)[]) {
    if (previous[key] === previousDefaults[key]) next[key] = defaultMarks[key];
  }
  // A custom ○ for a ball, for example, would now collide with a called strike.
  const pitches = ["looking","swinging","ball","foul"] as const;
  if (new Set(pitches.map(key => next[key])).size < pitches.length) {
    for (const key of pitches) next[key] = previous[key];
  }
  if (next.calledK === next.swingK) next.swingK = previous.swingK;
  return next;
}

export function pitchSymbol(text: string, m: Marks) {
  switch (text) {
    case "✕": case "×": return m.looking;
    case "◎": return m.swinging;
    case "●": return m.ball;
    case "△": return m.foul;
    default: return text;
  }
}

export function displayCode(text: string, m: Marks) {
  switch (text) {
    case "B": return m.walk;
    case "IB": return m.intentional;
    case "DB": case "HP": return m.dead;
    case "IF2": return m.interference;
    case "S": return m.steal;
    case "ST": return m.caught;
    case "FC": return m.choice.replace("5", "");
    case "DS": return m.ds;
    case "TS": return m.ts;
    case "PB": return m.passed;
    case "BK": return m.balk;
    case "OB": return m.obstruction;
    case "DP": return m.dp;
    case "TP": return m.tp;
    case "BH": return m.bunt;
    case "l": case "ℓ": return m.lob === "ℓ" ? text : m.lob;
  }
  if (/^[1-9]FC$/.test(text)) return m.choice.replace("5",text[0]);
  if (m.order === "a ～ i" && /^\([1-9]\)$/.test(text)) return letter(+text[1]);
  if (m.solo === "U" && /^[1-9][ABCH]$/.test(text)) return text[0]+"U";
  if (m.bases.endsWith("D")) text = text.replace(/(\d)H$/, "$1D");
  if (m.error === "E6") text = text.replace(/([1-9][ABCH]?)E/g,"E$1");
  // A caught stealing keeps its throw chain and tag together on one line.
  if (text.endsWith(" T.O.") && m.tag !== defaultMarks.tag) return text.slice(0, -4) + m.tag;
  return text.replace(/TO$/,m.tag);
}
const letter = (n: number) => String.fromCharCode(96+n);

export function hitPrefix(hit:HitType,m:Marks) {
  if (!hit) return "";
  const option = {single:m.single,"two-base":m.double,"three-base":m.triple,"home-run":m.homer}[hit];
  return option === "打球方向" ? "" : option.split(" ")[0];
}

// Reserve any extra width before collision detection and timing placement.
export function reserveLabel(v:ScoreMarkVisual, m:Marks, hit:HitType):ScoreMarkVisual {
  if (v.mark.kind === "hitLocation") {
    return hitPrefix(hit,m) && v.decoration !== "infield" ? {...v,width:366} : v;
  }
  if (v.mark.text === "l" && m.lob === "LOB") return {...v,width:302};
  if (v.decoration === "fly" && (v.mark.text.startsWith("F") ? m.foulFly : m.fly).endsWith("弧") === false) return {...v,width:352};
  if (v.mark.text === "K" && m.calledK === "SO") return {...v,width:246};
  if (v.mark.text === "B" && m.walk !== "B") return {...v,width:260};
  return v;
}

// Keep the original mark for stats and placement. Fit longer captions to the
// same reserved space so superscripts, adjacent notes and runners stay clear.
export function displayMark(p: ScoreMarkPlacement, m: Marks, hit: HitType): ScoreMarkPlacement {
  const { mark, decoration, lines } = p;
  const fit = (line: ScoreMarkLine, text: string): ScoreMarkLine => {
    if (text === line.text) return line;
    const width = Math.min(p.width-8, line.textLength ?? Infinity, text.length * line.fontSize * .52);
    return { ...line, text, textLength: width, fontSize: Math.min(line.fontSize, width * 2.55 / text.length) };
  };
  function caption(text:string, fontSize = 196, box?: ScoreMarkPlacement["decoration"]) {
    const width = Math.min(p.width-14, box ? 310 : 390);
    return {...p, decoration:box, lines:[{text, y:0, fontSize:Math.min(fontSize,width*2.25/text.length),
      textLength:Math.min(width, fontSize*text.length*.51),strokeWidth:10}]};
  }
  if (mark.kind === "out" && m.outs === "1 2 3" && /^I{1,3}$/.test(mark.text)) return caption(String(mark.text.length),240);
  if (p.rbiNumber && p.rbiNumber <= 9 && m.rbi === "ⓐ ～ ⓘ") return caption(letter(p.rbiNumber),160,"rbi");
  if (decoration === "score" && mark.text === "E" && m.earned === "Ⓔ") return caption("E",149,"score");
  if (mark.kind === "hitLocation" && hit) {
    const code = hitPrefix(hit,m);
    if (code) {
      if (decoration === "infield") return {...p, lines:[{text:code,y:-55,fontSize:112},{text:mark.text,y:50,fontSize:138}]};
      return {...p, width:Math.max(310,p.width), lines:[
        {text:code + mark.text, y:lines[0].y, fontSize:Math.min(171,720/(code.length+mark.text.length)),
          textLength:Math.min(340, (code.length+mark.text.length)*86),strokeWidth:10}]};
    }
    return p;
  }
  if (mark.text === "K" && m.calledK !== "K") {
    return m.calledK === "SO" ? caption("SO") : {...p, lines:[{...lines[0],reversedK:true}]};
  }
  if (mark.text === "SK" && m.swingK !== "丸で囲んだK") return caption(m.swingK,214);
  if (mark.text === "振逃") {
    const first = m.drop === "振逃" ? {...lines[0],text:"振逃",fontSize:112,textLength:198,reversedK:false}
      : {...lines[0],reversedK:m.drop === "逆向きのK"};
    return {...p,lines:[first,...lines.slice(1).map(l => fit(l,displayCode(l.text,m)))]};
  }
  if (decoration === "buntFly") {
    const kind = mark.text.startsWith("F") ? m.foulFly : m.fly;
    if (!kind.endsWith("弧")) return {...p,decoration:undefined,lines:[
      fit(lines[0],m.bunt),fit(lines[1],kind.replace(/[58]/,mark.text.slice(-1))+(mark.flyThrow?"-":""))]};
  }
  if (decoration === "ground" && m.ground === "数字のみ") return caption(displayCode(mark.text,m),lines[0].fontSize);
  if (decoration === "fly") {
    const kind = mark.text.startsWith("F") ? m.foulFly : m.fly;
    if (kind.startsWith("F") && !kind.endsWith("弧")) return caption(kind.replace(/[58]/,mark.text.slice(-1))+(mark.flyThrow?"-":""));
  }
  if (decoration === "sacrificeBunt" && m.sacBunt !== "四角で囲む") return {...p,decoration:undefined,lines:[
    {text:m.sacBunt,y:-54,fontSize:108},{text:displayCode(mark.text,m),y:51,fontSize:128,textLength:Math.min(322,mark.text.length*68)}]};
  if (decoration === "sacrificeFly" && m.sacFly !== "三角で囲む") {
    return m.sacFly === "SF" ? caption("SF"+lines[0].text,176) : caption("F-"+lines[0].text,176,"sacrificeBunt");
  }
  return {...p,lines:lines.map(l => fit(l,displayCode(l.text,m)))};
}
