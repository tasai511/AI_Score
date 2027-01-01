import cap from "../public/assets/cap-red.svg?raw";
import batter from "../public/assets/batter-red.svg?raw";
import runner from "../public/assets/runner-red.svg?raw";
import "./appearance.css";

// Keep the theme independent of team uniforms and of the ink on a score sheet.
export const defaultTheme = {id:"navy", name:"ナイター", color:"#192e55", accent:"#305792", paper:"#edf2fb", card:"#fcfdff", tint:"#dbe8fa"};
export const themes = [
  defaultTheme,
  {id:"classic", name:"クラシック", color:"#153f3c", accent:"#1b604f", paper:"#fff7e4", card:"#fffdf3", tint:"#e6f4eb"},
  {id:"sky", name:"青空", color:"#05546b", accent:"#006585", paper:"#e9f8fb", card:"#fbfeff", tint:"#d3eff5"},
  {id:"rose", name:"さくら", color:"#702d4a", accent:"#993b5c", paper:"#fff0f3", card:"#fffafb", tint:"#f9dce7"},
  {id:"plum", name:"すみれ", color:"#473364", accent:"#70509c", paper:"#f2effc", card:"#fefcff", tint:"#e6e0fa"},
  {id:"mocha", name:"モカ", color:"#52352d", accent:"#845034", paper:"#f9eddf", card:"#fffaf3", tint:"#f3dfc8"}
];

// Uniform, high-contrast lettering, and ball path use different shades.
export const teamColors = [
  {id:"red", name:"レッド", color:"#dc4734", ink:"#ab3025", line:"#ff533f"},
  {id:"blue", name:"ブルー", color:"#255aaf", ink:"#214d91", line:"#47a3ff"},
  {id:"green", name:"グリーン", color:"#168458", ink:"#07643f", line:"#008755"},
  {id:"orange", name:"オレンジ", color:"#e97a19", ink:"#9c4604", line:"#d85b00"},
  {id:"purple", name:"パープル", color:"#8551bf", ink:"#69309f", line:"#8746d1"},
  {id:"pink", name:"ピンク", color:"#d93681", ink:"#b11f63", line:"#d61b77"},
  {id:"cyan", name:"スカイ", color:"#0e95bb", ink:"#006381", line:"#007fa6"},
  {id:"black", name:"ブラック", color:"#394253", ink:"#252b38", line:"#293245"}
];

// The built-in game uses its own uniforms, independently of personal settings.
export const sampleUniforms = {
  own: teamColors.find(c => c.id === "blue")!,
  opponent: teamColors.find(c => c.id === "black")!
};

function shade(hex: string, fraction: number) {
  const channels = hex.slice(1).match(/../g)!;
  return "#" + channels.map(channel => {
    const n = parseInt(channel,16);
    return Math.round(n + ((fraction > 0 ? 255 : 0) - n) * Math.abs(fraction)).toString(16).padStart(2,"0");
  }).join("");
}

// Only change the uniform fills. CSS hue filters also recolor the skin, bat and outline.
function uniformPainter(color: string) {
  const paint: Record<string,string> = {
    "#dc4734": color, "#da493c": color, "#bd332b": shade(color,-.21),
    "#e05940": shade(color,.11), "#85242b": shade(color,-.47),
    "#f37e6b": shade(color,.39), "#f58868": shade(color,.46)
  };
  return (svg: string) => {
    const tinted = svg.replace(/#[0-9a-f]{6}/g, fill => paint[fill] ?? fill);
    return 'url("data:image/svg+xml,' + encodeURIComponent(tinted) + '")';
  };
}

export function capPreview(team: typeof teamColors[number]) {
  return team.id === "red" || team.id === "blue"
    ? 'url("assets/cap-' + team.id + '.svg")'
    : uniformPainter(team.color)(cap);
}

function uniformArt(color: string) {
  const url = uniformPainter(color);
  return { cap:url(cap), runner:url(runner), batter:url(batter) };
}

function applyTeam(side: "own" | "opponent", selection: string) {
  const root = document.documentElement;
  const original = teamColors[side === "own" ? 0 : 1];
  const team = teamColors.find(t => t.id === selection) ?? original;
  const attribute = "data-" + side + "-uniform";
  if (team === original) {
    root.removeAttribute(attribute);
    for (const key of ["cap","runner","batter","ink","line"]) root.style.removeProperty("--"+side+"-"+key);
    return;
  }
  if (root.getAttribute(attribute) === team.id) return;
  // CSS variables are resolved against the consuming stylesheet's URL.
  const stock = (kind: string) => 'url("' + new URL("assets/" + kind + "-" + team.id + ".svg", document.baseURI).href + '")';
  const art = team.id === "red" || team.id === "blue"
    ? {cap:stock("cap"), runner:stock("runner"), batter:stock("batter")}
    : uniformArt(team.color);
  for (const [key, value] of Object.entries({...art, ink:team.ink, line:team.line})) {
    root.style.setProperty("--"+side+"-"+key,value);
  }
  root.setAttribute(attribute,team.id);
}

export function applyAppearance(theme: string, own: string, opponent: string): void {
  const root = document.documentElement;
  const choice = themes.find(t => t.id === theme) ?? defaultTheme;
  const palette = {ink:choice.color, accent:choice.accent, paper:choice.paper, card:choice.card, tint:choice.tint};
  for (const [key,value] of Object.entries(palette)) root.style.setProperty("--appearance-"+key, value);
  if (choice.id === "classic") root.removeAttribute("data-app-theme");
  else root.dataset.appTheme = choice.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",choice.color);
  applyTeam("own",own);
  applyTeam("opponent",opponent);
}
