// Floor plan model + renderer, shared by the on-screen builder and the PNG export.
// Every length is in inches. An item's (x, y) is its centre; rot is degrees clockwise.

export const WALL_COLOR = "rgb(58,61,66)";
export const INK = "rgb(44,47,52)";

export const MATERIALS = {
  wood: { label: "Wood floor" },
  tile: { label: "Bathroom tile" },
  porch: { label: "Porch boards" },
  carpet: { label: "Carpet" },
  concrete: { label: "Concrete" },
  plain: { label: "Plain colour" },
};

/* ---------- small geometry helpers ---------- */

export const rad = (d) => (d * Math.PI) / 180;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function toLocal(it, p) {
  const c = Math.cos(rad(-it.rot || 0));
  const s = Math.sin(rad(-it.rot || 0));
  const dx = p.x - it.x;
  const dy = p.y - it.y;
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}
export function toWorld(it, p) {
  const c = Math.cos(rad(it.rot || 0));
  const s = Math.sin(rad(it.rot || 0));
  return { x: it.x + p.x * c - p.y * s, y: it.y + p.x * s + p.y * c };
}

export function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/* ---------- the catalogue ---------- */
// Each type has a default size (w across, h deep; the "back" is the top edge) and a draw(ctx, w, h, it) in local
// coordinates centred on 0,0.

// Canvas shadows are in device pixels whatever the transform is, so scale them by it.
const pxPerUnit = (ctx) => {
  const m = ctx.getTransform();
  return Math.hypot(m.a, m.b);
};
const shadow = (ctx, blur = 6, y = 2, a = 0.18, x = 0) => {
  const k = pxPerUnit(ctx);
  ctx.shadowColor = `rgba(40,32,24,${a})`;
  ctx.shadowBlur = blur * k;
  ctx.shadowOffsetX = x * k;
  ctx.shadowOffsetY = y * k;
};
const noShadow = (ctx) => {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
};
function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function lin(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}
function woodBlock(ctx, w, h, it, base = "#e8d2b0", edge = "#c9ab82") {
  shadow(ctx, 5, 1.5, 0.22);
  ctx.fillStyle = lin(ctx, -w / 2, 0, w / 2, 0, [
    [0, base],
    [0.5, shade(base, 6)],
    [1, base],
  ]);
  ctx.fillRect(-w / 2, -h / 2, w, h);
  noShadow(ctx);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 0.6;
  ctx.strokeRect(-w / 2 + 0.3, -h / 2 + 0.3, w - 0.6, h - 0.6);
  // grain
  ctx.save();
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  ctx.clip();
  ctx.strokeStyle = "rgba(160,120,70,.10)";
  ctx.lineWidth = 0.35;
  const rnd = rng(Math.round(w * 13 + h * 7));
  const vertical = h > w;
  const n = Math.round((vertical ? w : h) / 1.6);
  for (let i = 0; i < n; i++) {
    const o = -((vertical ? w : h) / 2) + (i + rnd()) * 1.6;
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(o, -h / 2);
      ctx.bezierCurveTo(o + rnd() - 0.5, -h / 6, o + rnd() - 0.5, h / 6, o, h / 2);
    } else {
      ctx.moveTo(-w / 2, o);
      ctx.bezierCurveTo(-w / 6, o + rnd() - 0.5, w / 6, o + rnd() - 0.5, w / 2, o);
    }
    ctx.stroke();
  }
  ctx.restore();
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function bed(ctx, w, h, it) {
  // frame
  woodBlock(ctx, w, h, it, "#dcc19b", "#b8996f");
  const m = Math.min(3, w * 0.06);
  const mw = w - 2 * m;
  const top = -h / 2 + Math.min(4, h * 0.05);
  const mh = h / 2 - m - top;
  shadow(ctx, 3, 1, 0.2);
  ctx.fillStyle = "#f4f3f1";
  rr(ctx, -mw / 2, top, mw, mh, 2.5);
  ctx.fill();
  noShadow(ctx);
  // pillows
  const pillows = w > 46 ? 2 : 1;
  const pw = (mw - 4) / pillows - 2;
  for (let i = 0; i < pillows; i++) {
    const px = -mw / 2 + 2 + i * (pw + 2) + 1;
    shadow(ctx, 3, 1, 0.18);
    ctx.fillStyle = lin(ctx, 0, top + 2, 0, top + 15, [
      [0, "#f7f6f4"],
      [1, "#e7e5e1"],
    ]);
    rr(ctx, px, top + 2, pw, Math.min(14, mh * 0.2), 4);
    ctx.fill();
    noShadow(ctx);
  }
  // duvet (lower part) + folded throw
  const fold = top + mh * 0.46;
  ctx.fillStyle = lin(ctx, 0, fold, 0, h / 2, [
    [0, "#ffffff"],
    [1, "#eeedeb"],
  ]);
  rr(ctx, -mw / 2, fold, mw, h / 2 - m - fold, 2.5);
  ctx.fill();
  const band = Math.min(16, mh * 0.2);
  shadow(ctx, 4, 1.5, 0.25);
  ctx.fillStyle = lin(ctx, 0, fold + 4, 0, fold + 4 + band, [
    [0, "#b2a697"],
    [0.5, "#a69a8b"],
    [1, "#9d9182"],
  ]);
  rr(ctx, -mw / 2 - 1.5, fold + 4, mw + 3, band, 2);
  ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(255,255,255,.18)";
  ctx.lineWidth = 0.5;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(-mw / 2, fold + 4 + (band * i) / 4);
    ctx.lineTo(mw / 2, fold + 4 + (band * i) / 4 + (i % 2 ? 0.8 : -0.8));
    ctx.stroke();
  }
}

function nightstand(ctx, w, h, it) {
  woodBlock(ctx, w, h, it);
  const r = Math.min(w, h) * 0.2;
  shadow(ctx, 3, 1, 0.25);
  ctx.fillStyle = "#fbfbfa";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  noShadow(ctx);
}

function wardrobe(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#e4cba6", "#c2a47a");
  ctx.strokeStyle = "rgba(90,70,45,.5)";
  ctx.lineWidth = 0.7;
  const y = h / 2 - 1.8;
  ctx.beginPath();
  ctx.moveTo(-3.2, y);
  ctx.lineTo(-0.8, y);
  ctx.moveTo(0.8, y);
  ctx.lineTo(3.2, y);
  ctx.stroke();
}

function dresser(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#e4cba6", "#c2a47a");
  ctx.strokeStyle = "rgba(90,70,45,.35)";
  ctx.lineWidth = 0.5;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(-w / 2 + (w * i) / 3, -h / 2 + 1);
    ctx.lineTo(-w / 2 + (w * i) / 3, h / 2 - 1);
    ctx.stroke();
  }
}

function desk(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#ead5b4", "#cdb08a");
}

function deskChair(ctx, w, h) {
  const r = Math.min(w, h) * 0.36;
  // casters
  ctx.strokeStyle = "#2c2c2e";
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  for (let i = 0; i < 5; i++) {
    const a = rad(90 + i * 72);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05 + h * 0.06);
    ctx.lineTo(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3 + h * 0.06);
    ctx.stroke();
  }
  // arms
  ctx.fillStyle = "#9c9893";
  rr(ctx, -w / 2 + 0.5, -h * 0.18, 2.2, h * 0.5, 1.1);
  ctx.fill();
  rr(ctx, w / 2 - 2.7, -h * 0.18, 2.2, h * 0.5, 1.1);
  ctx.fill();
  // back
  shadow(ctx, 4, 1.5, 0.3);
  ctx.strokeStyle = "#a7a39e";
  ctx.lineWidth = Math.max(2.4, h * 0.11);
  ctx.beginPath();
  ctx.arc(0, h * 0.06, r * 1.08, rad(205), rad(335));
  ctx.stroke();
  // seat
  ctx.fillStyle = lin(ctx, -r, -r, r, r, [
    [0, "#8f8a85"],
    [1, "#6f6b67"],
  ]);
  ctx.beginPath();
  ctx.arc(0, h * 0.06, r * 0.92, 0, Math.PI * 2);
  ctx.fill();
  noShadow(ctx);
}

function diningChair(ctx, w, h) {
  shadow(ctx, 4, 1.5, 0.25);
  ctx.fillStyle = lin(ctx, 0, -h / 2, 0, h / 2, [
    [0, "#e4dfd7"],
    [1, "#cfc8bd"],
  ]);
  rr(ctx, -w / 2 + 1, -h / 2 + 3, w - 2, h - 3.5, Math.min(w, h) * 0.3);
  ctx.fill();
  ctx.strokeStyle = "#e9e5df";
  ctx.lineWidth = Math.max(2, h * 0.1);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(0, h * 0.1, Math.min(w, h) * 0.52, rad(210), rad(330));
  ctx.stroke();
  noShadow(ctx);
}

function roundTable(ctx, w, h) {
  shadow(ctx, 6, 2, 0.25);
  ctx.fillStyle = lin(ctx, -w / 2, -h / 2, w / 2, h / 2, [
    [0, "#e9cfa4"],
    [1, "#d9b88a"],
  ]);
  ctx.beginPath();
  ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  noShadow(ctx);
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(150,110,60,.13)";
  ctx.lineWidth = 0.4;
  for (let i = -w / 2; i < w / 2; i += 1.3) {
    ctx.beginPath();
    ctx.moveTo(i, -h / 2);
    ctx.lineTo(i + 1, h / 2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = "#c9a677";
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.ellipse(0, 0, w / 2 - 0.3, h / 2 - 0.3, 0, 0, Math.PI * 2);
  ctx.stroke();
}

function rectTable(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#e3c79c", "#c6a273");
}

function sofa(ctx, w, h, it) {
  const c = it.color || "#a9a49e";
  shadow(ctx, 6, 2, 0.28);
  ctx.fillStyle = c;
  rr(ctx, -w / 2, -h / 2, w, h, 4);
  ctx.fill();
  noShadow(ctx);
  const arm = Math.min(6, w * 0.08);
  const back = Math.min(8, h * 0.25);
  ctx.fillStyle = shade(c.startsWith("#") ? c : "#a9a49e", 14);
  const n = Math.max(1, Math.round((w - 2 * arm) / 26));
  const cw = (w - 2 * arm) / n;
  for (let i = 0; i < n; i++) {
    shadow(ctx, 2, 0.8, 0.22);
    rr(ctx, -w / 2 + arm + i * cw + 0.6, -h / 2 + back + 0.5, cw - 1.2, h - back - 1.5, 2.5);
    ctx.fill();
  }
  noShadow(ctx);
  ctx.fillStyle = shade(c.startsWith("#") ? c : "#a9a49e", -10);
  rr(ctx, -w / 2 + 0.5, -h / 2 + 0.5, arm, h - 1, 2.5);
  ctx.fill();
  rr(ctx, w / 2 - arm - 0.5, -h / 2 + 0.5, arm, h - 1, 2.5);
  ctx.fill();
}

function coffeeTable(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#d8b88c", "#b8956a");
}

function rug(ctx, w, h, it) {
  ctx.fillStyle = it.color || "#e8e1d6";
  rr(ctx, -w / 2, -h / 2, w, h, 1);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.08)";
  ctx.lineWidth = 1.5;
  rr(ctx, -w / 2 + 3, -h / 2 + 3, w - 6, h - 6, 1);
  ctx.stroke();
}

function plant(ctx, w, h) {
  const r = Math.min(w, h) / 2;
  shadow(ctx, 4, 1.5, 0.25);
  ctx.fillStyle = "#c9b79d";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.6, 0, Math.PI * 2);
  ctx.fill();
  noShadow(ctx);
  const rnd = rng(7);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    ctx.fillStyle = i % 2 ? "#6f8f5e" : "#5b7a4c";
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, r * 0.45, r * 0.22, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#7ea06b";
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.3 + rnd(), 0, Math.PI * 2);
  ctx.fill();
}

function fridge(ctx, w, h) {
  shadow(ctx, 5, 2, 0.3);
  ctx.fillStyle = lin(ctx, -w / 2, 0, w / 2, 0, [
    [0, "#9a9da1"],
    [0.25, "#d7d9dc"],
    [0.55, "#b5b8bc"],
    [0.8, "#e3e5e7"],
    [1, "#a2a5a9"],
  ]);
  rr(ctx, -w / 2, -h / 2, w, h, 1.5);
  ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = "rgba(60,62,66,.55)";
  ctx.fillRect(-w / 2 + 1, h / 2 - 2.2, w - 2, 1.2);
  ctx.strokeStyle = "rgba(70,72,76,.45)";
  ctx.lineWidth = 0.5;
  ctx.strokeRect(-w / 2 + 0.25, -h / 2 + 0.25, w - 0.5, h - 0.5);
}

function counter(ctx, w, h, it) {
  shadow(ctx, 1.44, 0.6, 0.22, 0.36);
  ctx.fillStyle = it.color || "rgb(241,239,234)";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  noShadow(ctx);
  const rnd = rng(Math.round(w * 3 + h));
  ctx.fillStyle = "rgba(120,110,100,.07)";
  for (let i = 0; i < Math.min(4000, (w * h) / 3); i++) ctx.fillRect(-w / 2 + rnd() * w, -h / 2 + rnd() * h, 0.3, 0.3);
  ctx.strokeStyle = "rgb(196,194,188)";
  ctx.lineWidth = 0.23;
  ctx.strokeRect(-w / 2 + 0.12, -h / 2 + 0.12, w - 0.24, h - 0.24);
}

function cooktop(ctx, w, h, it) {
  counter(ctx, w, h, it);
  const m = 1.2;
  ctx.fillStyle = "#121214";
  rr(ctx, -w / 2 + m, -h / 2 + m, w - 2 * m, h - 2 * m, 1);
  ctx.fill();
  ctx.strokeStyle = "#5a5a5e";
  ctx.lineWidth = 0.4;
  ctx.strokeRect(-w / 2 + m, -h / 2 + m, w - 2 * m, h - 2 * m);
  const rx = (w - 2 * m) / 4;
  const ry = (h - 2 * m) / 4;
  const r = Math.min(rx, ry) * 0.75;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    ctx.strokeStyle = "#6b6b70";
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.arc(sx * rx, sy * ry, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#c0392b";
    ctx.beginPath();
    ctx.arc(sx * rx, sy * ry, r, rad(-100), rad(-80));
    ctx.stroke();
  }
}

function kitchenSink(ctx, w, h, it) {
  counter(ctx, w, h, it);
  const bw = w * 0.78;
  const bh = h * 0.68;
  shadow(ctx, 2, 0.8, 0.25);
  ctx.fillStyle = lin(ctx, -bw / 2, -bh / 2, bw / 2, bh / 2, [
    [0, "#d5d7da"],
    [1, "#a9acb0"],
  ]);
  rr(ctx, -bw / 2, -bh / 2 + h * 0.06, bw, bh, 2.5);
  ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = lin(ctx, 0, -bh / 2, 0, bh / 2, [
    [0, "#9ea1a6"],
    [1, "#cdd0d3"],
  ]);
  rr(ctx, -bw / 2 + 2, -bh / 2 + h * 0.06 + 2, bw - 4, bh - 4, 2);
  ctx.fill();
  ctx.fillStyle = "#6d7075";
  ctx.beginPath();
  ctx.arc(0, h * 0.06, 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c5c8cc";
  ctx.fillRect(-0.6, -h / 2 + 0.6, 1.2, h * 0.22);
}

function tub(ctx, w, h) {
  shadow(ctx, 4, 1.5, 0.22);
  ctx.fillStyle = "#fbfbfb";
  rr(ctx, -w / 2, -h / 2, w, h, 3);
  ctx.fill();
  noShadow(ctx);
  const m = Math.min(w, h) * 0.12;
  ctx.fillStyle = lin(ctx, -w / 2, 0, w / 2, 0, [
    [0, "#e7e8ea"],
    [0.5, "#f7f7f8"],
    [1, "#e2e3e5"],
  ]);
  rr(ctx, -w / 2 + m, -h / 2 + m * 1.3, w - 2 * m, h - 2.3 * m, Math.min(w, h) * 0.28);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.08)";
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.fillStyle = "#a7aaae";
  ctx.beginPath();
  ctx.arc(0, -h / 2 + m * 0.7, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(-0.4, -h / 2 + m * 0.7, 0.8, m * 0.9);
}

function shower(ctx, w, h) {
  ctx.fillStyle = "#f1f2f3";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = "rgba(0,0,0,.18)";
  ctx.lineWidth = 0.6;
  ctx.strokeRect(-w / 2 + 0.3, -h / 2 + 0.3, w - 0.6, h - 0.6);
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, h / 2);
  ctx.moveTo(w / 2, -h / 2);
  ctx.lineTo(-w / 2, h / 2);
  ctx.strokeStyle = "rgba(0,0,0,.08)";
  ctx.stroke();
  ctx.fillStyle = "#9da0a4";
  ctx.beginPath();
  ctx.arc(0, 0, 1.2, 0, Math.PI * 2);
  ctx.fill();
}

function toilet(ctx, w, h) {
  const tankH = h * 0.3;
  shadow(ctx, 4, 1.5, 0.22);
  ctx.fillStyle = "#f8f8f8";
  rr(ctx, -w / 2, -h / 2, w, tankH, 1.8);
  ctx.fill();
  ctx.fillStyle = lin(ctx, 0, -h / 2 + tankH, 0, h / 2, [
    [0, "#ffffff"],
    [1, "#eceded"],
  ]);
  ctx.beginPath();
  ctx.ellipse(0, -h / 2 + tankH + (h - tankH) * 0.48, w * 0.42, (h - tankH) * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(0,0,0,.1)";
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.ellipse(0, -h / 2 + tankH + (h - tankH) * 0.5, w * 0.3, (h - tankH) * 0.36, 0, 0, Math.PI * 2);
  ctx.stroke();
}

function vanity(ctx, w, h, it) {
  counter(ctx, w, h, { ...it, color: "#efebe4" });
  const bw = Math.min(w * 0.45, 17);
  const bh = h * 0.55;
  ctx.fillStyle = "#fdfdfd";
  shadow(ctx, 2, 0.6, 0.15);
  rr(ctx, -bw / 2, -bh / 2 + h * 0.08, bw, bh, 1.5);
  ctx.fill();
  noShadow(ctx);
  ctx.fillStyle = "#b9bcc0";
  ctx.fillRect(-0.45, -h / 2 + 0.6, 0.9, h * 0.2);
}

function washer(ctx, w, h) {
  shadow(ctx, 4, 1.5, 0.22);
  ctx.fillStyle = "#f6f6f6";
  rr(ctx, -w / 2, -h / 2, w, h, 1.5);
  ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(0,0,0,.14)";
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.arc(0, h * 0.06, Math.min(w, h) * 0.32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#d6d8db";
  ctx.fillRect(-w / 2 + 1, -h / 2 + 1, w - 2, h * 0.14);
}

function bookshelf(ctx, w, h, it) {
  woodBlock(ctx, w, h, it, "#dcc19b", "#b8996f");
  const cols = ["#7d8b9a", "#b8775b", "#d8c7a0", "#6c7d63", "#9b8fa8"];
  const rnd = rng(Math.round(w));
  let x = -w / 2 + 1;
  while (x < w / 2 - 2) {
    const bw = 0.9 + rnd() * 1.4;
    ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
    ctx.fillRect(x, -h / 2 + 1, Math.min(bw, w / 2 - 1 - x), h - 2 - rnd() * 3);
    x += bw + 0.2;
  }
}

function stairs(ctx, w, h, it) {
  ctx.fillStyle = "rgb(214,186,150)";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = "rgb(120,110,98)";
  ctx.lineWidth = 0.35;
  ctx.strokeRect(-w / 2, -h / 2, w, h);
  const n = it.steps || Math.max(3, Math.round(h / 10.2));
  ctx.strokeStyle = "rgb(150,132,110)";
  ctx.beginPath();
  for (let i = 1; i < n; i++) {
    const y = -h / 2 + (h * i) / n;
    ctx.moveTo(-w / 2, y);
    ctx.lineTo(w / 2, y);
  }
  ctx.stroke();
  // arrow points up the stairs, towards the top edge
  const a = h / 2 - 6;
  const b = -h / 2 + 7.2;
  ctx.strokeStyle = "rgb(90,84,76)";
  ctx.fillStyle = "rgb(90,84,76)";
  ctx.lineWidth = 0.46;
  ctx.beginPath();
  ctx.moveTo(0, a);
  ctx.lineTo(0, b);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, b);
  ctx.lineTo(-2.52, b + 4.2);
  ctx.lineTo(2.52, b + 4.2);
  ctx.closePath();
  ctx.fill();
}

function spiral(ctx, w, h) {
  const r = Math.min(w, h) / 2;
  ctx.fillStyle = "rgb(214,186,150)";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgb(120,110,98)";
  ctx.lineWidth = 0.35;
  ctx.stroke();
  ctx.strokeStyle = "rgb(150,132,110)";
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = rad(i * 30);
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.stroke();
  ctx.fillStyle = "rgb(110,100,90)";
  ctx.beginPath();
  ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
  ctx.fill();
}

function box(ctx, w, h, it) {
  ctx.fillStyle = it.color || "#ece9e2";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = "rgb(190,186,178)";
  ctx.lineWidth = 0.35;
  ctx.strokeRect(-w / 2, -h / 2, w, h);
}
function disc(ctx, w, h, it) {
  ctx.fillStyle = it.color || "#d8d4cc";
  ctx.beginPath();
  ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.25)";
  ctx.lineWidth = 0.5;
  ctx.stroke();
}

// Default sizes are the furniture kit every plan on the website uses (in inches).
export const CATALOG = {
  "bed-full": { name: "Full bed", group: "Bedroom", w: 57.6, h: 80.4, draw: bed, sprite: "bed" },
  "bed-twin": { name: "Twin XL bed", group: "Bedroom", w: 44, h: 84, draw: bed, sprite: "bed" },
  "bed-queen": { name: "Queen bed", group: "Bedroom", w: 64, h: 84, draw: bed, sprite: "bed" },
  nightstand: { name: "Nightstand", group: "Bedroom", w: 17.4, h: 17.4, draw: nightstand, sprite: "nightstand" },
  desk: { name: "Desk", group: "Bedroom", w: 43.2, h: 19.8, draw: desk, sprite: "desk_top" },
  "desk-chair": { name: "Desk chair", group: "Bedroom", w: 22.2, h: 25.8, draw: deskChair, sprite: "ochair" },
  wardrobe: { name: "Wardrobe", group: "Bedroom", w: 39.6, h: 21, draw: wardrobe, sprite: "wardrobe_top" },
  dresser: { name: "Dresser", group: "Bedroom", w: 48, h: 18, draw: dresser },
  bookshelf: { name: "Bookshelf", group: "Bedroom", w: 32, h: 12, draw: bookshelf },

  "table-round": { name: "Round table", group: "Kitchen & dining", w: 36, h: 36, draw: roundTable, sprite: "table" },
  "table-rect": { name: "Dining table", group: "Kitchen & dining", w: 60, h: 36, draw: rectTable },
  "dining-chair": { name: "Dining chair", group: "Kitchen & dining", w: 18.6, h: 19.8, draw: diningChair, sprite: "dchair" },
  fridge: { name: "Fridge", group: "Kitchen & dining", w: 31.2, h: 30.6, draw: fridge, sprite: "fridge" },
  counter: { name: "Counter", group: "Kitchen & dining", w: 48, h: 24.6, draw: counter, color: true },
  cooktop: { name: "Cooktop", group: "Kitchen & dining", w: 23.4, h: 23.4, draw: cooktop, sprite: "cooktop", flat: true },
  "kitchen-sink": { name: "Kitchen sink", group: "Kitchen & dining", w: 27.6, h: 18.6, draw: kitchenSink, sprite: "sink", flat: true },
  island: { name: "Island", group: "Kitchen & dining", w: 34.8, h: 79.2, draw: counter, color: true },

  sofa: { name: "Sofa", group: "Living", w: 86.4, h: 31.2, draw: sofa, sprite: "sofa" },
  armchair: { name: "Armchair", group: "Living", w: 32, h: 32, draw: sofa, color: true },
  "coffee-table": { name: "Coffee table", group: "Living", w: 42, h: 22, draw: coffeeTable },
  rug: { name: "Rug", group: "Living", w: 72, h: 48, draw: rug, color: true, flat: true },
  plant: { name: "Plant", group: "Living", w: 18, h: 18, draw: plant },

  tub: { name: "Bathtub", group: "Bath & laundry", w: 60, h: 30.6, draw: tub, sprite: "tub", flat: true },
  shower: { name: "Shower", group: "Bath & laundry", w: 36, h: 36, draw: shower },
  toilet: { name: "Toilet", group: "Bath & laundry", w: 16.8, h: 29.4, draw: toilet, sprite: "toilet" },
  vanity: { name: "Vanity", group: "Bath & laundry", w: 36, h: 19.2, draw: vanity, sprite: "vanity" },
  washer: { name: "Washer / dryer", group: "Bath & laundry", w: 27, h: 27, draw: washer },

  stairs: { name: "Stairs", group: "Structure", w: 40, h: 100, draw: stairs, flat: true },
  "spiral-stair": { name: "Spiral stair", group: "Structure", w: 60, h: 60, draw: spiral, flat: true },
  box: { name: "Rectangle", group: "Shapes", w: 24, h: 24, draw: box, color: true, flat: true },
  disc: { name: "Circle", group: "Shapes", w: 24, h: 24, draw: disc, color: true, flat: true },
};

// The photoreal top-down furniture (the same sprites as the website's plans), in admin/layouts/sprites/.
const spriteCache = new Map();
let woodImage = null;
export function loadSprites(base) {
  const names = [...new Set(Object.values(CATALOG).map((d) => d.sprite).filter(Boolean)), "wood"];
  return Promise.all(
    names.map(
      (name) =>
        new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            if (name === "wood") {
              woodImage = img;
              patterns.clear();
            } else spriteCache.set(name, img);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = `${base}${name}.webp`;
        }),
    ),
  );
}

/* ---------- floor textures ---------- */
// Colours and sizes follow the compositor that drew the website's plans (PR #2), so exports match them.

const patterns = new Map();
function texture(material, color) {
  const key = material + (color || "");
  if (patterns.has(key)) return patterns.get(key);
  let c;
  let S = 8; // texture pixels per inch
  if (material === "wood" && woodImage) {
    // 16 ft × 8 ft of oak planks at 104 px/ft
    c = woodImage;
    S = 104 / 12;
  } else if (material === "wood") {
    c = canvasOf(240 * S, 60 * S);
    const g = c.getContext("2d");
    g.scale(S, S);
    const rnd = rng(42);
    const tones = ["#e3bf98", "#dfb991", "#e6c39c", "#dab38b", "#e1bc93", "#e8c7a2"];
    for (let row = 0; row < 60 / 7.44; row++) {
      let x = -rnd() * 40;
      while (x < 240) {
        const len = 42 + rnd() * 48;
        g.fillStyle = tones[Math.floor(rnd() * tones.length)];
        g.fillRect(x, row * 7.44, len, 7.44);
        g.fillStyle = "rgba(140,95,55,.18)";
        g.fillRect(x, row * 7.44, 0.25, 7.44);
        x += len;
      }
      g.fillStyle = "rgba(140,95,55,.14)";
      g.fillRect(0, row * 7.44, 240, 0.25);
    }
  } else if (material === "tile") {
    // 1 ft tiles
    S = 104 / 12;
    c = canvasOf(104, 104);
    const g = c.getContext("2d");
    g.fillStyle = "rgb(229,230,228)";
    g.fillRect(0, 0, 104, 104);
    const rnd = rng(3);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? "0,0,0" : "255,255,255"},${rnd() * 0.035})`;
      g.fillRect(Math.floor(rnd() * 104), Math.floor(rnd() * 104), 1, 1);
    }
    g.fillStyle = "rgb(205,207,204)";
    g.fillRect(0, 0, 104, 2);
    g.fillRect(0, 0, 2, 104);
  } else if (material === "porch") {
    // pale grey boards every 0.45 ft
    S = 104 / 12;
    c = canvasOf(104, 47);
    const g = c.getContext("2d");
    g.fillStyle = "rgb(222,220,215)";
    g.fillRect(0, 0, 104, 47);
    g.fillStyle = "rgb(204,202,197)";
    g.fillRect(0, 0, 104, 2);
  } else if (material === "carpet") {
    c = canvasOf(16 * S, 16 * S);
    const g = c.getContext("2d");
    g.fillStyle = color || "#ddd6ca";
    g.fillRect(0, 0, 16 * S, 16 * S);
    const rnd = rng(3);
    g.fillStyle = "rgba(0,0,0,.035)";
    for (let i = 0; i < 2500; i++) g.fillRect(rnd() * 16 * S, rnd() * 16 * S, 2, 2);
  } else if (material === "concrete") {
    c = canvasOf(32 * S, 32 * S);
    const g = c.getContext("2d");
    g.fillStyle = "#d4d3d0";
    g.fillRect(0, 0, 32 * S, 32 * S);
    const rnd = rng(9);
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(0,0,0,${rnd() * 0.05})`;
      g.fillRect(rnd() * 32 * S, rnd() * 32 * S, 3, 3);
    }
  } else {
    c = canvasOf(4, 4);
    const g = c.getContext("2d");
    g.fillStyle = color || "#f1ede6";
    g.fillRect(0, 0, 4, 4);
  }
  const entry = { canvas: c, S };
  patterns.set(key, entry);
  return entry;
}
function canvasOf(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(Math.ceil(w), Math.ceil(h));
  const c = document.createElement("canvas");
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c;
}

/* ---------- walls and openings ---------- */

export const isOpening = (it) => it.kind === "door" || it.kind === "window";

// The part of each wall an opening cuts away, as [from, to] distances along the wall.
export function wallCuts(wall, items) {
  const dx = wall.x2 - wall.x1;
  const dy = wall.y2 - wall.y1;
  const L = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / L;
  const uy = dy / L;
  const cuts = [];
  for (const op of items) {
    if (!isOpening(op)) continue;
    const ox = Math.cos(rad(op.rot || 0));
    const oy = Math.sin(rad(op.rot || 0));
    if (Math.abs(ux * oy - uy * ox) > 0.06) continue;
    const rx = op.x - wall.x1;
    const ry = op.y - wall.y1;
    const along = rx * ux + ry * uy;
    const perp = -rx * uy + ry * ux;
    if (Math.abs(perp) > wall.t / 2 + 1.5) continue;
    if (along < -op.w / 2 - wall.t / 2 || along > L + op.w / 2 + wall.t / 2) continue;
    cuts.push([along - op.w / 2, along + op.w / 2]);
  }
  return cuts.sort((a, b) => a[0] - b[0]);
}

export function wallPieces(wall, items) {
  const L = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
  const ends = wall.cap === false ? 0 : wall.t / 2;
  let start = -ends;
  const pieces = [];
  for (const [a, b] of wallCuts(wall, items)) {
    if (a > start) pieces.push([start, Math.min(a, L + ends)]);
    start = Math.max(start, b);
  }
  if (start < L + ends) pieces.push([start, L + ends]);
  return pieces;
}

function drawWalls(ctx, walls, items, color) {
  // One path per colour, filled once, so overlapping corners don't double up at the edges.
  const groups = new Map();
  for (const w of walls) {
    const c = w.color || color || WALL_COLOR;
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(w);
  }
  for (const [c, list] of groups) wallPath(ctx, list, items, c);
}
function wallPath(ctx, walls, items, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const w of walls) {
    const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    if (L < 0.01) continue;
    const ux = (w.x2 - w.x1) / L;
    const uy = (w.y2 - w.y1) / L;
    const nx = -uy * (w.t / 2);
    const ny = ux * (w.t / 2);
    for (const [a, b] of wallPieces(w, items)) {
      const p = { x: w.x1 + ux * a, y: w.y1 + uy * a };
      const q = { x: w.x1 + ux * b, y: w.y1 + uy * b };
      ctx.moveTo(p.x + nx, p.y + ny);
      ctx.lineTo(q.x + nx, q.y + ny);
      ctx.lineTo(q.x - nx, q.y - ny);
      ctx.lineTo(p.x - nx, p.y - ny);
      ctx.closePath();
    }
  }
  ctx.fill("nonzero");
}

const LINE = "rgb(150,154,160)";

function drawWindow(ctx, it) {
  const t = (it.t || 7.44) * 0.78;
  const w = it.w;
  ctx.fillStyle = "rgb(236,238,240)";
  ctx.fillRect(-w / 2, -t / 2, w, t);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.42;
  ctx.strokeRect(-w / 2, -t / 2, w, t);
  ctx.strokeStyle = "rgb(165,170,176)";
  ctx.lineWidth = 0.24;
  ctx.beginPath();
  ctx.moveTo(-w / 2, -0.84);
  ctx.lineTo(w / 2, -0.84);
  ctx.moveTo(-w / 2, 0.84);
  ctx.lineTo(w / 2, 0.84);
  ctx.stroke();
}

function leaf(ctx, hx, s, len, dirX, t) {
  // A door leaf standing open at 90°, hinged on the wall face at (hx, s·t/2), with its swing arc.
  const th = 1.56;
  const cy = s * (t / 2);
  ctx.strokeStyle = "rgb(140,144,150)";
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  const a0 = s > 0 ? Math.PI / 2 : -Math.PI / 2;
  const a1 = dirX > 0 ? 0 : Math.PI;
  ctx.arc(hx, cy, len, a0, a1, (s > 0) === dirX > 0);
  ctx.stroke();
  ctx.fillStyle = "rgb(250,250,249)";
  ctx.strokeStyle = "rgb(120,124,130)";
  ctx.lineWidth = 0.15;
  const x = dirX > 0 ? hx : hx - th;
  const y = s > 0 ? cy : cy - len;
  ctx.fillRect(x, y, th, len);
  ctx.strokeRect(x, y, th, len);
}

function drawDoor(ctx, it) {
  const t = it.t || 4.8;
  const w = it.w;
  const s = it.side === -1 ? -1 : 1; // which side of the wall it opens to
  const style = it.style || "single";
  ctx.fillStyle = "rgb(250,250,249)";
  ctx.strokeStyle = "rgb(120,124,130)";
  ctx.lineWidth = 0.15;
  if (style === "single") {
    const hingeLeft = it.hinge !== "right";
    leaf(ctx, hingeLeft ? -w / 2 : w / 2, s, w, hingeLeft ? 1 : -1, t);
  } else if (style === "double") {
    leaf(ctx, -w / 2, s, w / 2, 1, t);
    leaf(ctx, w / 2, s, w / 2, -1, t);
  } else if (style === "sliding") {
    ctx.fillRect(-w / 2, -1.6, w / 2 + 2, 1.4);
    ctx.strokeRect(-w / 2, -1.6, w / 2 + 2, 1.4);
    ctx.fillRect(-2, 0.2, w / 2 + 2, 1.4);
    ctx.strokeRect(-2, 0.2, w / 2 + 2, 1.4);
  } else if (style === "pocket") {
    ctx.fillRect(-w / 2, -0.7, w * 0.35, 1.4);
    ctx.strokeRect(-w / 2, -0.7, w * 0.35, 1.4);
  }
  // "opening" draws nothing: just the gap in the wall
}

const FONT = (it) => `${it.weight || 500} ${it.size || 9.4}px Inter, "Helvetica Neue", Arial, sans-serif`;

function drawLabel(ctx, it) {
  const size = it.size || 9.4;
  ctx.font = FONT(it);
  ctx.textAlign = it.align || "center";
  ctx.textBaseline = "middle";
  const lines = String(it.text || "").split("\n");
  const k = pxPerUnit(ctx);
  // a soft warm halo keeps labels readable over wood, as on the website's plans
  ctx.shadowColor = "rgba(248,241,230,.9)";
  ctx.shadowBlur = 1.1 * 2 * k;
  ctx.fillStyle = it.color || INK;
  for (let pass = 0; pass < 2; pass++) {
    lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * size * 1.2));
    noShadow(ctx);
  }
}

export function labelSize(ctx, it) {
  const size = it.size || 9.4;
  ctx.font = FONT(it);
  const lines = String(it.text || "").split("\n");
  const w = Math.max(4, ...lines.map((l) => ctx.measureText(l).width));
  return { w: w + 2, h: lines.length * size * 1.2 };
}

function drawFloor(ctx, f) {
  if (!f.points || f.points.length < 3) return;
  ctx.beginPath();
  f.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  const tex = texture(f.material || "wood", f.color);
  const pat = ctx.createPattern(tex.canvas, "repeat");
  pat.setTransform(new DOMMatrix().rotate(f.angle || 0).scale((f.scale || 1) / tex.S));
  ctx.fillStyle = pat;
  ctx.fill();
}

function paintItem(g, it, def) {
  const sprite = def.sprite && spriteCache.get(def.sprite);
  if (sprite) g.drawImage(sprite, -it.w / 2, -it.h / 2, it.w, it.h);
  else def.draw(g, it.w, it.h, it);
}

// A tinted copy of an item (multiply, keeping its own shape), cached until it changes.
const tintCache = new Map();
function tinted(it, def, k) {
  const key = `${it.type}|${it.tint}|${it.w}|${it.h}|${it.color || ""}|${it.steps || ""}|${k}`;
  let c = tintCache.get(key);
  if (c) return c;
  c = canvasOf(it.w * k, it.h * k);
  const g = c.getContext("2d");
  g.setTransform(k, 0, 0, k, (it.w * k) / 2, (it.h * k) / 2);
  paintItem(g, it, def);
  const shape = canvasOf(c.width, c.height);
  shape.getContext("2d").drawImage(c, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "multiply";
  g.fillStyle = it.tint;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(shape, 0, 0);
  if (tintCache.size > 200) tintCache.clear();
  tintCache.set(key, c);
  return c;
}

export function drawItem(ctx, it) {
  const def = CATALOG[it.type];
  if (!def) return;
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(rad(it.rot || 0));
  if (it.flip) ctx.scale(-1, 1);
  if (it.opacity != null && it.opacity < 1) ctx.globalAlpha = Math.max(0.05, it.opacity);
  const sprite = def.sprite && spriteCache.get(def.sprite);
  if (it.tint) {
    // render at the current zoom (capped), then draw it like a sprite
    const k = Math.min(16, Math.max(2, Math.ceil(pxPerUnit(ctx))));
    if (!def.flat) shadow(ctx, 2.4, 0.96, 0.32, 0.6);
    ctx.drawImage(tinted(it, def, k), -it.w / 2, -it.h / 2, it.w, it.h);
    noShadow(ctx);
  } else if (sprite) {
    if (!def.flat) shadow(ctx, 2.4, 0.96, 0.32, 0.6);
    ctx.drawImage(sprite, -it.w / 2, -it.h / 2, it.w, it.h);
    noShadow(ctx);
  } else def.draw(ctx, it.w, it.h, it);
  ctx.restore();
}

// Whether a point in an item's own frame lands on the item itself, not on the transparent corners
// around a chair or a round table.
const ROUND = new Set(["table-round", "disc", "spiral-stair", "plant"]);
const alphaCache = new Map();
export function itemHit(it, lx, ly) {
  const def = CATALOG[it.type];
  if (!def) return true;
  if (it.flip) lx = -lx;
  const u = lx / it.w + 0.5;
  const v = ly / it.h + 0.5;
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  if (ROUND.has(it.type)) return (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25;
  const img = def.sprite && spriteCache.get(def.sprite);
  if (!img) return true;
  let a = alphaCache.get(def.sprite);
  if (!a) {
    const W = Math.min(160, img.naturalWidth);
    const H = Math.round((W * img.naturalHeight) / img.naturalWidth);
    const c = canvasOf(W, H);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    a = { W, H, data: g.getImageData(0, 0, W, H).data };
    alphaCache.set(def.sprite, a);
  }
  const x = Math.min(a.W - 1, Math.floor(u * a.W));
  const y = Math.min(a.H - 1, Math.floor(v * a.H));
  return a.data[(y * a.W + x) * 4 + 3] > 40;
}

// Draws a whole layout in world units (the caller sets the transform).
export function drawLayout(ctx, layout, opts = {}) {
  const items = layout.items;
  const walls = items.filter((i) => i.kind === "wall");
  for (const f of items) if (f.kind === "floor") drawFloor(ctx, f);
  for (const it of items) if (it.kind === "item" && !opts.hide?.has(it.id)) drawItem(ctx, it);
  drawWalls(ctx, walls, items, layout.wallColor);
  for (const pass of ["opening", "label"]) {
    for (const it of items) {
      if (pass === "opening" ? !isOpening(it) : it.kind !== "label") continue;
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.rotate(rad(it.rot || 0));
      if (it.kind === "window") drawWindow(ctx, it);
      else if (it.kind === "door") drawDoor(ctx, it);
      else drawLabel(ctx, it);
      ctx.restore();
    }
  }
}

// World-space bounding box of an item, ignoring rotation for floors/walls (they use their own points).
export function bounds(it, ctx) {
  if (it.kind === "wall") {
    const r = it.t / 2;
    return {
      x0: Math.min(it.x1, it.x2) - r,
      y0: Math.min(it.y1, it.y2) - r,
      x1: Math.max(it.x1, it.x2) + r,
      y1: Math.max(it.y1, it.y2) + r,
    };
  }
  if (it.kind === "floor") {
    const xs = it.points.map((p) => p[0]);
    const ys = it.points.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  const { w, h } = size(it, ctx);
  const pts = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => toWorld(it, { x, y }));
  if (it.kind === "door") {
    // include the swing
    const s = it.side === -1 ? -1 : 1;
    const len = it.style === "double" ? it.w / 2 : it.w;
    pts.push(toWorld(it, { x: -w / 2, y: s * ((it.t || 5) / 2 + len) }), toWorld(it, { x: w / 2, y: s * ((it.t || 5) / 2 + len) }));
  }
  return {
    x0: Math.min(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)),
    y1: Math.max(...pts.map((p) => p.y)),
  };
}

// The box used for selecting and resizing an item, in its own frame.
export function size(it, ctx) {
  if (it.kind === "label") return labelSize(ctx, it);
  if (isOpening(it)) return { w: it.w, h: it.t || 5 };
  return { w: it.w, h: it.h };
}

export function layoutBounds(layout, ctx) {
  let b = null;
  for (const it of layout.items) {
    const r = bounds(it, ctx);
    b = b ? { x0: Math.min(b.x0, r.x0), y0: Math.min(b.y0, r.y0), x1: Math.max(b.x1, r.x1), y1: Math.max(b.y1, r.y1) } : r;
  }
  return b || { x0: 0, y0: 0, x1: 240, y1: 180 };
}

// Renders the layout to a canvas for download / the website: white background, `ppi` pixels per inch.
export function renderToCanvas(layout, { ppi = 4, margin = 8, maxWidth = 0 } = {}) {
  const probe = canvasOf(2, 2).getContext("2d");
  const b = layoutBounds(layout, probe);
  let scale = ppi;
  const wIn = b.x1 - b.x0 + 2 * margin;
  const hIn = b.y1 - b.y0 + 2 * margin;
  if (maxWidth && wIn * scale > maxWidth) scale = maxWidth / wIn;
  const c = document.createElement("canvas");
  c.width = Math.round(wIn * scale);
  c.height = Math.round(hIn * scale);
  const ctx = c.getContext("2d");
  ctx.fillStyle = layout.background || "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(scale, 0, 0, scale, (margin - b.x0) * scale, (margin - b.y0) * scale);
  drawLayout(ctx, layout);
  return c;
}
