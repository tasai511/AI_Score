import { useLayoutEffect, useRef } from "react";
import type { AppState, TabKey } from "./types";

const confirm = ".plate-confirm-button";
const steps = [
  ['[data-tab="score"]', "オーダーを確認", "今回は先攻で練習します。上の「スコア入力」をタップしましょう。"],
  [".pitch-buttons .strike", "最初の1球", "1番バッターへの初球はストライク。下の「ストライク」をタップ。"],
  [confirm, "1球ずつ確定", "S が 1 になりました。「確定」で記録します。間違えたときは「キャンセル」で戻せます。"],
  ['[aria-label="守備位置8"]', "センター前ヒット", "2球目はセンター前に落ちました。打球を取ったセンターの帽子「8」をタップ。"],
  [confirm, "ヒットを記録", "バッターが一塁へ。セーフならそのまま「確定」をタップします。"],
  ['[aria-label="守備位置7"]', "次はレフトフライ", "一塁にランナーがいます。2番の打球を捕ったレフトの帽子「7」をタップ。"],
  [".play-decision-actions .danger-text", "フライを捕球", "今度は地面に落ちる前に捕りました。吹き出しの「アウト」をタップ。"],
  [confirm, "アウトを記録", "一塁ランナーはそのまま。「確定」で1アウトにしましょう。"],
  ['[data-tab="output"]', "スコアを見てみよう", "上の「スコア出力」をタップ。今の2打席が用紙にどう書かれたか確認します。"],
  ['.score-paper[aria-hidden="false"] .output-cell-button', "記号の読み方", "1番のマスをタップして解説を開きましょう。通常の試合ではそこから修正もできます。"]
];

export function Lesson({tab, state, pending, out, onExit}: {
  tab: TabKey; state: AppState; pending: boolean; out: boolean; onExit: () => void;
}) {
  const step = tab === "order" ? 0 : tab === "output" ? 9 :
    state.scoreLog.length >= 2 ? 8 :
    state.scoreLog.length === 1 ? (out ? 7 : pending ? 6 : 5) :
    state.plate.confirmedPlayCount ? (pending ? 4 : 3) : pending ? 2 : 1;
  const [selector,title,message] = steps[step];
  const ring = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    let target: HTMLElement | null = null;
    let frame = 0;
    let last = "";
    // Field animations can replace controls and unlock 確定 after a delay.
    function place() {
      const el = document.querySelector<HTMLElement>(selector);
      if (el !== target) {
        target = el;
        if (el && !el.closest(".main-tabs")) el.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
      }
      const r = el?.getBoundingClientRect();
      const key = r ? [r.x,r.y,r.width,r.height,innerHeight,innerWidth,box.current?.offsetHeight].join() : "-";
      if (last !== key && ring.current && box.current) {
        last = key;
        ring.current.hidden = !r;
        if (r) {
          Object.assign(ring.current.style,{ left:r.left-3+"px", top:r.top-3+"px", width:r.width+6+"px", height:r.height+6+"px" });
          const h = box.current.offsetHeight;
          const above = r.top > innerHeight-r.bottom;
          const y = above ? r.top-h-20 : r.bottom+20;
          box.current.style.top = Math.max(8,Math.min(y,innerHeight-h-12))+"px";
          box.current.dataset.side = above ? "above" : "below";
          const offset = r.left+r.width/2-box.current.getBoundingClientRect().left;
          box.current.style.setProperty("--tip",Math.max(20,Math.min(offset,box.current.offsetWidth-20))+"px");
        }
      }
    }
    const update = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    const guard = (e: Event) => {
      const node = e.target as Element;
      if (node.closest(".lesson-coach, .play-popup") || target?.contains(node)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector(".play-popup[open]")) return;
      if (e.key === "Escape") onExit();
      if (e.key === "Tab") {
        e.preventDefault();
        const exit = box.current?.querySelector("button");
        (document.activeElement === target ? exit : target ?? exit)?.focus({preventScroll:true});
      } else guard(e);
    };
    place();
    // The score screen locks the body after mounting. Check its inner
    // scroller again once the mobile browser has applied that layout.
    const settle = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el?.closest(".score-view")) el.scrollIntoView({block:"center", inline:"nearest", behavior:"instant"});
      place();
    });
    const observer = new MutationObserver(update);
    observer.observe(document.querySelector("main")!,{childList:true,subtree:true,attributes:true,attributeFilter:["class","disabled"]});
    const resize = new ResizeObserver(update);
    resize.observe(box.current!);
    if (target) resize.observe(target);
    window.addEventListener("resize",update);
    window.addEventListener("scroll",update,true);
    window.addEventListener("keydown",keys,true);
    for (const name of ["click","pointerdown","focusin"]) window.addEventListener(name,guard,true);
    return () => {
      cancelAnimationFrame(settle);
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize",update);
      window.removeEventListener("scroll",update,true);
      window.removeEventListener("keydown",keys,true);
      for (const name of ["click","pointerdown","focusin"]) window.removeEventListener(name,guard,true);
    };
  },[step,selector,onExit]);
  return <>
    <div className="lesson-ring" ref={ring} aria-hidden="true" hidden />
    <aside className="lesson-coach" ref={box} aria-label="使い方">
      <header><span>練習　{step+1} / {steps.length}</span>
        <button type="button" onClick={onExit}>練習をやめる</button></header>
      <div aria-live="polite"><strong>{title}</strong><p>{message}</p></div>
    </aside>
  </>;
}
