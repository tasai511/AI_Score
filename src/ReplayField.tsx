import { Fragment, useId, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { BallAtPoint, fieldZones } from "./FieldMarks";
import { getScoreLogKey, isErrorResult, isFielderChoiceResult } from "./scoreRules";
import type { ReplayStep } from "./replay";
import type { BaseKey, ScoreCellMark, ScoreLogEntry } from "./types";
import "./replay-field.css";

type Point = { x:number; y:number };
type Motion = { from:Point; to:Point; start:number; end:number };
type Flight = Motion & { kind:"pitch"|"hit"|"throw"|"carry" };
const point = (x:number, y:number) => ({x,y});
// Same 1254 × 1380 school-field.svg anchors as the scoring screen. Keep
// runner slots separate from bags so a runner and receiver can share a base.
const home = point(626,1103);
const bags = [home, point(913,833), point(626,581), point(341,833), home];
const slots = [home, point(1030,859), point(753,460), point(224,859), home];
const positions = [home,point(627,852),point(627,1186),point(849,780),point(757,618),
  point(405,780),point(497,618),point(260,304),point(627,229),point(994,304)];
const bases:BaseKey[] = ["first","second","third"];
const baseIndex = (area:ScoreCellMark["area"]) => ["","first","second","third","home"].indexOf(area ?? "");
const styleAt = (p:Point) => ({ left:p.x / 12.54 + "%", top:p.y / 13.8 + "%" });
const interpolate = (from:Point, to:Point, t:number) => point(from.x+(to.x-from.x)*t, from.y+(to.y-from.y)*t);
const progress = (m:Pick<Motion,"start"|"end">, time:number) => Math.min(1, Math.max(0, (time-m.start)/(m.end-m.start)));
const positionAt = (m:Motion, time:number) => interpolate(m.from,m.to,progress(m,time));

function occupiedBase(step:ReplayStep, entry:ScoreLogEntry) {
  return bases.findIndex(b => {
    const r = step.state.game.runners[b];
    if (!r) return false;
    if (r.scoreLogKey) return r.scoreLogKey === getScoreLogKey(entry);
    if (entry.runnerId) return entry.runnerId === r.id;
    return entry.battingOrder === r.battingOrder;
  }) + 1;
}

function fieldingCode(mark:ScoreCellMark) {
  if (mark.droppedStrikeCause) return mark.droppedStrikeCause;
  if (mark.kind === "fielderOut" ||
      (mark.kind === "result" && isFielderChoiceResult(mark.text)) ||
      ((mark.kind === "note" || mark.kind === "result") && isErrorResult(mark.text))) return mark.text;
  return "";
}

// Derive each transition solely from the visible scorebook marks. In
// particular a hit direction never implies a pickup or any return throw.
function scene(entry:ScoreLogEntry, step:ReplayStep, previous?:ReplayStep) {
  const cells = [{entry, marks:step.marks, before:previous?.marks, batter:true},
    ...bases.flatMap(b => {
      const cell = step.runners[b];
      return cell ? [{...cell, before:previous?.runners[b]?.marks, batter:false}] : [];
    })].map(cell => {
      const marks = previous ? cell.marks.filter(m => !cell.before?.includes(m)) : [];
      const retired = marks.find(m => m.kind === "fielderOut");
      const out = marks.find(m => m.kind === "out");
      const fly = cell.batter && !!retired && !retired.batterAdvance &&
        (retired.flyOut ?? /^F?[1-9]$/.test(retired.text));
      return {...cell, marks, out, fly, retired};
    });
  const batter = cells[0];
  const location = batter.marks.find(m => m.kind === "hitLocation");
  const fielding = cells.flatMap(c => c.marks.map(mark => ({
    code:fieldingCode(mark), mark, order:c.out?.text.length ?? 0, fly:c.fly
  }))).filter(m => /[1-9]/.test(m.code)).sort((a,b) => a.order-b.order);
  const lead = batter.marks.find(m => m.kind === "result" || m.kind === "fielderOut");
  const contact = !!location || !!(lead && !lead.droppedStrikeCause && !lead.batterAdvance &&
    !lead.text.startsWith("K") && /[1-9]/.test(fieldingCode(lead)));
  const boxSide = entry.pinchHitFor && entry.pinchHitAfterPitch && step.pitch <= entry.pinchHitAfterPitch
    ? entry.pinchHitFor.batterBox : entry.batterBox;
  const box = point(boxSide === "left" ? 683 : 571,1063);
  const delivered = previous && step.pitch > previous.pitch;
  // Ordinary fouls have no recorded direction. Alternate sides reproducibly.
  const foul = delivered && !contact && step.state.plate.pitches[step.pitch-1] === "△";
  const flights:Flight[] = [];
  const covers:(Motion & { fielder:number })[] = [];
  const errors = new Map<number, number>();
  const retiredAt = new Map<ScoreCellMark,number>();
  const caps = positions.slice();
  let clock = 0;
  function add(kind:Flight["kind"], from:Point, to:Point, duration:number) {
    flights.push({kind,from,to,start:clock,end:clock+duration});
    clock += duration;
  }
  if (delivered) add("pitch",caps[1],contact || foul ? home : lead?.text === "HP" ? box : caps[2],contact || foul ? 210 : 330);
  const release = clock;
  if (foul) {
    const side = (step.pitch + entry.battingOrder) % 2 ? 1 : -1;
    add("hit",home,point(home.x + side*425,920),340);
  }
  if (contact) {
    const key = location && location.text + (location.over ? "+" : "");
    const first = location?.text ?? fielding[0]?.code.match(/[1-9]/)?.[0];
    const target = fieldZones.find(z => z.location === key) ?? caps[Number(first)];
    if (target) add("hit",home,target,310);
  }
  const catchTime = clock;

  // A double play may be written 6-4 and 6-4-3, or 6-4 and 4-3.
  // Replay the common touches once. Do not connect independent chains.
  let touches:number[] = [];
  for (const {code,mark,fly} of fielding) {
    const chain = (code.match(/[1-9]/g) ?? []).map(Number);
    const destination = baseIndex(mark.area);
    const receiver = chain[chain.length-1];
    const cover = mark.kind === "fielderOut" && !fly && destination > 0 &&
      (chain.length > 1 || /[ABCH]$/.test(code));
    let offset = Math.min(touches.length,chain.length);
    while (offset && !chain.slice(0,offset).every((n,i) => touches[touches.length-offset+i] === n)) offset--;
    for (let i=Math.max(1,offset); i<chain.length; i++) {
      const from = caps[chain[i-1]], to = caps[chain[i]];
      const arriving = cover && i===chain.length-1;
      if (arriving) {
        covers.push({fielder:receiver,from:to,to:bags[destination],start:clock,end:clock+290});
        caps[receiver] = bags[destination];
      }
      add(mark.recoveredAfterError && i===1 ? "hit" : "throw",from,caps[chain[i]],320);
    }
    if (cover && chain.length===1) {
      const from = caps[receiver], to = bags[destination];
      covers.push({fielder:receiver,from,to,start:clock,end:clock+260});
      add("carry",from,to,260);
      caps[receiver] = to;
    }
    if (mark.kind === "fielderOut") retiredAt.set(mark,clock);
    if (code.includes("E")) errors.set(code.includes("E-") ? chain[chain.length-2] : receiver,clock);
    touches = offset ? touches.concat(chain.slice(offset)) : chain;
  }

  const people = cells.flatMap(c => {
    const from = c.batter ? 0 : occupiedBase(previous ?? step,c.entry);
    const current = occupiedBase(step,c.entry);
    if (!c.batter && !from && !current) return [];
    const scored = c.marks.some(m => m.kind === "score");
    const outAtPlate = c.fly || (c.batter && (!c.retired || /^(K|SK|振逃)$/.test(c.retired.text)));
    const outBase = c.out && !outAtPlate ? Math.max(from,baseIndex(c.retired?.area)) : 0;
    const to = scored ? 4 : Math.max(0,current,outBase);
    if (!c.batter && !to && !c.out) return [];
    const path = [from ? slots[from] : box];
    for (let i=from+1; i<to; i++) path.push(bags[i]);
    if (to!==from) path.push(slots[to]);
    const start = !c.batter && !contact ? 0 : batter.fly ? catchTime : release;
    const call = c.retired ? retiredAt.get(c.retired) ?? clock : clock;
    const end = Math.max(start + 405*(path.length-1), c.out ? call : 0);
    const catcher = c.fly && c.retired?.text.match(/[1-9]/)?.[0];
    const callPoint = catcher ? positions[Number(catcher)] : outBase > 0 ? bags[outBase] : box;
    if (outBase) path[path.length-1] = callPoint;
    return [{batter:c.batter,path,out:c.out,callPoint,scored,start,end,slot:c.entry.battingOrder}];
  });
  const duration = Math.max(clock,...people.map(p => p.end));
  return {flights,covers,people,errors,duration,boxSide};
}

type Props = {entry:ScoreLogEntry; step:ReplayStep; previous?:ReplayStep; animate:boolean; children?:ReactNode};

export function ReplayField({entry,step,previous,animate,children}:Props) {
  const play = useMemo(() => scene(entry,step,previous),[entry,step,previous]);
  const [time,setTime] = useState(Infinity);
  const id = useId().replace(/:/g,"");
  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!animate || !play.duration || media.matches) { setTime(Infinity); return; }
    let frame:number, start:number|undefined;
    function tick(now:number) {
      start ??= now;
      const elapsed = (now-start)*Math.max(1,play.duration/1850);
      if (elapsed >= play.duration || media.matches) { setTime(Infinity); return; }
      setTime(elapsed);
      frame=requestAnimationFrame(tick);
    }
    setTime(0);
    frame=requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  },[play,animate]);

  const own = entry.teamKey === "own";
  const color = own ? "red" : "blue";
  const flight = play.flights.find(f => time < f.end);
  const ball = flight ? positionAt(flight,time) : play.flights[play.flights.length-1]?.to ?? positions[1];
  // A runner who scored between pitches remains in the lane until this at-bat ends.
  const alreadyHome = [...bases].reverse().flatMap(base=>{
    const cell = previous?.runners[base];
    return cell?.marks.some(m=>m.kind==="score") ? [{slot:cell.entry.battingOrder}] : [];
  });
  const runs = [...alreadyHome,...play.people.filter(p=>p.scored && time>=p.end).sort((a,b)=>a.end-b.end)];
  return <div className="replay-field" data-batting={entry.teamKey}>
    <div className="replay-art" aria-hidden="true">
      <img className="replay-turf" src="assets/school-field.svg" alt=""/>
      <svg className="replay-lines" viewBox="0 0 1254 1380" preserveAspectRatio="none">
        <defs>{(["hit","throw"] as const).map(kind =>
          <marker key={kind} id={id+kind} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3.1" markerHeight="3.1" orient="auto">
            <path d="M0 0L10 5L0 10Z" fill={"var(--replay-"+kind+")"}/>
          </marker>)}</defs>
        {play.flights.map((f,i) => {
          if (f.kind==="carry" || time<f.start || (f.kind==="pitch" && time>=f.end && play.flights.length>1)) return null;
          const kind = f.kind==="hit" ? "hit" : "throw";
          const length = Math.hypot(f.to.x-f.from.x,f.to.y-f.from.y);
          const t = progress(f,time);
          if (t*length < 98) return null;
          const from = interpolate(f.from,f.to,50/length);
          const to = interpolate(f.from,f.to,t-45/length);
          return <path key={i} data-flight={f.kind} d={`M${from.x} ${from.y} L${to.x} ${to.y}`}
            stroke={"var(--replay-"+kind+")"} strokeWidth={kind==="hit"?14:12} markerEnd={"url(#"+id+kind+")"}/>;
        })}
      </svg>
      {positions.slice(1).map((p,i) => {
        const n = i+1;
        for (const m of play.covers) if (m.fielder===n && m.start<=time) p=positionAt(m,time);
        return <span key={n} className="replay-cap" style={styleAt(p)}>{n}
          {play.errors.has(n) && time>=play.errors.get(n)! && <b>E</b>}</span>;
      })}
      {play.people.map(p => {
        if (p.scored && time>=p.end) return null;
        const fraction = p.end>p.start ? progress(p,time) : 1;
        const index = fraction*(p.path.length-1);
        const point = interpolate(p.path[Math.floor(index)],p.path[Math.ceil(index)],index%1);
        const atBat = p.batter && (!index || p.path.length===1);
        const retired = !!p.out && time>=p.end;
        return <Fragment key={p.slot}>
          <span className="replay-player" style={styleAt(point)} data-retired={retired || undefined}
            data-order={p.slot} data-box={atBat ? play.boxSide : undefined}>
            <img src={"assets/"+(atBat ? "batter-" : "runner-")+color+".svg"} alt=""/>
          </span>
          {retired && <span className="replay-out" data-order={p.slot} data-out="true"
            style={styleAt(p.callPoint)}>アウト</span>}
        </Fragment>;
      })}
      <span className="replay-ball" data-moving={!!flight || undefined} style={styleAt(ball)}>
        <BallAtPoint point={{x:0,y:0}} picked left={ball.x>630}/>
      </span>
      {runs.length>0 && <div className="replay-home-lane">
        {runs.map(r=><span key={r.slot} data-order={r.slot}>
          <img src={"assets/runner-"+color+".svg"} alt=""/>
          <strong>＋1点</strong>
        </span>)}
      </div>}
    </div>
    {children}
  </div>;
}
