import { PDFDocument, PageSizes } from "pdf-lib";

type Context = CanvasRenderingContext2D;
const green = "#18894c";
const pen = '"Yomogi", "Hiragino Maru Gothic ProN", sans-serif';
const width = 1440;
const height = Math.round(width * 210 / 297);
const margin = 34;
const inner = width - margin * 2;

// Read the same SVG primitives as the preview. Neither scrolling nor the
// phone's physical pixel density should affect the printed score marks.
function drawSvg(ctx: Context, svg: SVGSVGElement, x: number, y: number, w: number, h: number) {
  const view = svg.viewBox.baseVal;
  const inverse = svg.getCTM()!.inverse();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / view.width, h / view.height);
  for (const item of svg.querySelectorAll<SVGGraphicsElement>("path,line,circle,text")) {
    const style = getComputedStyle(item);
    const m = inverse.multiply(item.getCTM()!);
    const n = (key: string) => Number(item.getAttribute(key));
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.fillStyle = style.fill;
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = parseFloat(style.strokeWidth);
    ctx.lineCap = style.strokeLinecap as CanvasLineCap;
    if (style.strokeDasharray !== "none") ctx.setLineDash(style.strokeDasharray.split(/[, ]+/).map(parseFloat));
    if (item.localName === "text") {
      const str = item.textContent ?? "";
      ctx.font = "400 " + style.fontSize + " " + pen;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.translate(n("x"), n("y"));
      if (n("textLength")) ctx.scale(n("textLength") / (ctx.measureText(str).width || 1), 1);
      if (style.stroke !== "none") ctx.strokeText(str, 0, 0);
      ctx.fillText(str, 0, 0);
    } else {
      const path = new Path2D(item.getAttribute("d") || "");
      if (item.localName === "line") {
        path.moveTo(n("x1"), n("y1"));
        path.lineTo(n("x2"), n("y2"));
      }
      if (item.localName === "circle") path.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
      if (style.fill !== "none") ctx.fill(path);
      if (style.stroke !== "none") ctx.stroke(path);
    }
    ctx.restore();
  }
  ctx.restore();
}

function renderSheet(ctx: Context, sheet: HTMLElement, page: number, notes: Record<string, string>) {
  const grid = sheet.querySelector<HTMLTableElement>(".output-grid")!;
  const pitchers = sheet.querySelector<HTMLTableElement>(".pitching table")!;
  const board = sheet.querySelector<HTMLTableElement>('[aria-label="回別得点"]');
  const side = page === 0 ? "先攻" : "後攻";
  const title = sheet.dataset.name || "";
  const cell = (x: number, y: number, w: number, h: number, value: string, printed = false, size = 16, left = false, clipText = false) => {
    ctx.strokeStyle = green;
    ctx.lineWidth = 0.95;
    ctx.strokeRect(x, y, w, h);
    if (!value) return;
    ctx.font = printed ? "600 " + size + "px sans-serif" : "400 " + size + "px " + pen;
    ctx.fillStyle = printed ? green : "#111";
    ctx.textAlign = left ? "left" : "center";
    ctx.textBaseline = "middle";
    if (clipText) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x+4,y+1,w-8,h-2);
      ctx.clip();
      const chars = Array.from(value).slice(0, Math.ceil(w));
      while (chars.length && ctx.measureText(chars.join("")).width > w-10) chars.pop();
      ctx.fillText(chars.join(""), x+5, y+h/2);
      ctx.restore();
      return;
    }
    ctx.fillText(value, x + (left ? 5 : w / 2), y + h / 2, Math.max(1,w - 5));
  };

  function smallTable(table: HTMLTableElement, x: number, y: number, w: number, h: number, rowCount: number) {
    const first = w * .39;
    const col = (w - first) / (table.rows[0].cells.length - 1);
    const rowHeight = h / rowCount;
    for (let r = 0; r < rowCount; r++) {
      const row = table.rows[r];
      for (let j = 0; j < table.rows[0].cells.length; j++) {
        const td = row?.cells[j];
        cell(x + (j ? first + (j-1)*col : 0), y + r*rowHeight, j ? col : first, rowHeight,
          td?.textContent ?? "", td?.tagName === "TH", Math.min(rowHeight*.78, td?.tagName === "TH" ? 14 : 18), !j, !j);
      }
    }
  }

  function drawNote(value: string, x: number, y: number, w: number, boxHeight: number, initialSize: number) {
    // Reflow the full value, including text scrolled out of the textarea.
    let size = initialSize;
    let lines: string[];
    do {
      ctx.font = "400 " + size + "px " + pen;
      lines = [];
      for (const para of value.split("\n")) {
        let line = "";
        for (const c of para) {
          if (ctx.measureText(line+c).width > w-10) { lines.push(line); line = ""; }
          line += c;
        }
        lines.push(line);
      }
      if (lines.length*size*1.12 <= boxHeight-3) break;
      size--;
    } while (size >= 6);
    ctx.fillStyle="#111";
    ctx.textAlign="left";
    ctx.textBaseline="middle";
    const step = Math.min(size*1.12,(boxHeight-3)/lines.length);
    ctx.save();
    ctx.translate(x+5,y+1.5);
    ctx.scale(1,step/size/1.12);
    lines.forEach((line,i)=>ctx.fillText(line,0,(i+.5)*size*1.12,w-10));
    ctx.restore();
  }

  const weights = [...grid.querySelectorAll<HTMLElement>("thead .output-col-inning")].map(th => Number(th.dataset.width));
  const innings = weights.length;
  const statCount = grid.querySelectorAll("thead .bat-stat").length;
  const remaining = inner - 248 - statCount*34;
  const rows = [...grid.tBodies[0].rows];
  const pitchRows = pitchers.rows.length;
  const pitchHeight = Math.min(248, pitchRows * 24);
  // Only the scoring area is square. The pitch strip (left) and any
  // double-play bracket (right) are outside it in the SVG coordinate space.
  const matrixEnd = 1382;
  const squareUnits = matrixEnd - 350;
  const headerHeight = 100 + 38;
  const availableHeight = height - 2 * margin - headerHeight - 28 - 26 - 46 - pitchHeight;
  const totalUnits = weights.reduce((sum, weight) => sum + weight, 0);
  const unitWidth = Math.min(availableHeight / (9 * squareUnits), (remaining - 130) / totalUnits);
  const slotHeight = squareUnits * unitWidth;
  const noteWidth = remaining - totalUnits * unitWidth;
  const sizes = [34,94,24,24,24,24,24,...weights.map(weight => weight * unitWidth),...Array<number>(statCount).fill(34),noteWidth];
  // Centre the sheet if extra innings constrain the grid horizontally.
  let y = margin + (availableHeight - 9 * slotHeight) / 2;

  const infoWidth = board ? 554 : 468;
  if (board) {
    const meta = [["試合日時", [notes.date?.replace(/-/g," / "), notes.time].filter(Boolean).join("　")], ["大会名", notes.event], ["場所", notes.place]];
    meta.forEach(([key,value],i) => {
      cell(margin, y + 30*i, 78, 30, key, true, 14);
      cell(margin + 78, y + 30*i, infoWidth - 78, 30, value || "", false, 18, true, true);
    });
  } else {
    cell(margin, y, 78, 90, "試合メモ", true, 14);
    cell(margin + 78, y, 390, 90, "");
    if (notes.memo) drawNote(notes.memo, margin + 78, y, 390, 90, 18);
  }
  const summary = board ?? sheet.querySelector<HTMLTableElement>(".comparison table")!;
  smallTable(summary, margin + infoWidth + 14, y, inner - infoWidth - 14, 90, 3);
  y += 100;
  cell(margin, y, 76, 38, side, true);
  cell(margin+76, y, inner - 152, 38, title, false, 23, true, true);
  cell(width-margin-76, y, 76, 38, (page+1)+" / 2", true, 15);
  y += 38;

  const marks: (() => void)[] = [];
  const spanWidth = (col: number, count: number) => sizes.slice(col,col+count).reduce((a,b)=>a+b,0);
  function paintRow(row: HTMLTableRowElement, h: number, continuation = false) {
    let col = continuation ? 1 : 0;
    for (const td of row.cells) {
      if (continuation && col === 7) col += innings;
      const x = margin + spanWidth(0,col);
      const w = spanWidth(col, td.colSpan);
      const boxHeight = td.rowSpan * h;
      const matrix = td.querySelector(".score-matrix");
      const input = td.querySelector("textarea");
      const printed = td.tagName === "TH" || col === 0;
      cell(x,y,w,boxHeight,matrix || input ? "" : td.textContent || "", printed,
        printed ? (td.rowSpan > 1 ? 18 : 14) : Math.min(h*.82,17), col === 1);
      if (matrix) {
        if (weights[col - 7] > matrixEnd) {
          const edge = x + matrixEnd * unitWidth;
          ctx.beginPath();
          ctx.moveTo(edge, y);
          ctx.lineTo(edge, y + boxHeight);
          ctx.stroke();
        }
        const top = y;
        marks.push(() => {
          for (const svg of td.querySelectorAll("svg")) {
            const wave = svg.classList.contains("batter-change-wave");
            drawSvg(ctx, svg, x, top, wave ? 60 * unitWidth : w, boxHeight);
          }
        });
      }
      if (input?.value) drawNote(input.value, x, y, w, boxHeight, 15);
      col += td.colSpan;
    }
    y += h;
  }
  paintRow(grid.tHead!.rows[0], 28);
  let slotRows = 3;
  for (const row of rows) {
    const startsSlot = row.cells[0].classList.contains("output-col-order");
    if (startsSlot) slotRows = row.cells[0].rowSpan;
    paintRow(row, slotHeight/slotRows, !startsSlot);
  }
  paintRow(grid.tFoot!.rows[0],26);
  marks.forEach(draw=>draw());
  y += 12;
  const split = pitchers.rows[0].querySelector<HTMLTableCellElement>("[data-inning]")!.cellIndex;
  const leftWidth = Math.round(inner * .625);
  const rightWidth = inner - leftWidth - 10;
  const rightX = margin + leftWidth + 10;
  cell(margin,y,116,30,"投手成績",true,15);
  cell(margin+116,y,leftWidth-116,30,sheet.querySelector(".pitching p")?.textContent || "",true,13,true);
  cell(rightX,y,rightWidth,30,"回別投球数",true,15);
  const h = pitchHeight / pitchRows;
  for (const row of pitchers.rows) {
    let x = margin;
    for (const td of row.cells) {
      const i = td.cellIndex;
      if (i === split) x = rightX;
      const w = i === 0 ? 164 : i < split ? (leftWidth-164)/(split-1) : rightWidth/(row.cells.length-split);
      const printed = td.tagName === "TH";
      cell(x,y+30+row.rowIndex*h,w,h,td.textContent || "",printed,Math.min(h*.78,printed ? 14 : 17),i===0);
      x += w;
    }
  }
}

export async function downloadSheets(sheets: HTMLElement[], notes: Record<string,string>) {
  if (sheets.length !== 2) throw new Error("Expected two score sheets");
  const names = sheets.map(s=>s.dataset.name).join("対");
  const title = [notes.date, names].filter(Boolean).join("_").replace(/[\\/:*?"<>|]/g,"_");
  const letters = names + Object.values(notes).join("") + sheets.map(s => s.textContent).join("") + "0123456789KDP";
  await document.fonts.load("16px Yomogi", letters);
  await document.fonts.ready;
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const [h,w] = PageSizes.A4;
  const canvas = document.createElement("canvas");
  try {
    for (const [i,sheet] of sheets.entries()) {
      canvas.width = width * 2;
      canvas.height = height * 2;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(2,2);
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,width,height);
      renderSheet(ctx,sheet,i,notes);
      const jpeg = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) : reject(new Error("Canvas export failed")), "image/jpeg", .97));
      const image = await pdf.embedJpg(await jpeg.arrayBuffer());
      pdf.addPage([w,h]).drawImage(image,{x:0,y:0,width:w,height:h});
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  const blob = new Blob([new Uint8Array(await pdf.save())], { type:"application/pdf" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = title + ".pdf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href), 60000);
}
