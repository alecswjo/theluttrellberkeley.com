// Floor plan builder: walls, doors, windows, floors, furniture and labels, all movable, resizable and rotatable.
// Plans are saved as layouts/<id>.json in the site's repo through the editor API, and can be exported as the
// website's floor plan image.

import {
  CATALOG,
  MATERIALS,
  bounds,
  dist,
  drawItem,
  drawLayout,
  isOpening,
  itemHit,
  labelSize,
  layoutBounds,
  loadSprites,
  pointInPoly,
  rad,
  renderToCanvas,
  segDist,
  size,
  toLocal,
  toWorld,
  WALL_COLOR,
} from "/admin/layouts/draw.js";

if (/^(www\.)?theluttrellberkeley\.com$/.test(location.hostname)) location.replace("https://admin.theluttrellberkeley.com/admin/layouts/");

const $ = (sel, root = document) => root.querySelector(sel);
const clone = (v) => structuredClone(v);
const uid = () => Math.random().toString(36).slice(2, 9);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/* ---------- units ---------- */

export function fmtLen(inches) {
  const neg = inches < 0;
  let v = Math.round(Math.abs(inches) * 2) / 2;
  let ft = Math.floor(v / 12);
  let inch = v - ft * 12;
  if (inch >= 12) {
    ft += 1;
    inch -= 12;
  }
  const s = ft ? `${ft}′ ${inch ? `${inch}″` : ""}`.trim() : `${inch}″`;
  return neg ? `−${s}` : s;
}
// Accepts 10' 6", 10'6, 10ft 6in, 126 (inches), 126", 10.5', 3m, 90cm.
export function parseLen(text) {
  const s = String(text).trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″”]/g, '"');
  if (!s) return null;
  let m = s.match(/^(-?\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?)?$/);
  if (m) return +m[1] * 12 + (m[2] ? +m[2] : 0);
  m = s.match(/^(-?\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?$/);
  if (m) return +m[1];
  m = s.match(/^(-?\d+(?:\.\d+)?)\s*cm$/);
  if (m) return +m[1] / 2.54;
  m = s.match(/^(-?\d+(?:\.\d+)?)\s*m$/);
  if (m) return (+m[1] * 100) / 2.54;
  return null;
}

/* ---------- server ---------- */

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: method === "GET" ? {} : { "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/login") {
    showSignIn(path === "/session" ? "" : "You've been signed out. Please sign in again.");
    throw Object.assign(new Error("signed out"), { quiet: true });
  }
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong."), { status: res.status, data });
  return data;
}

/* ---------- state ---------- */

const state = {
  editor: localStorage.getItem("luttrell-editor-name") || "",
  editors: [],
  list: [], // [{ id, name }]
  id: null,
  layout: null,
  version: null, // blob sha of the saved file, null for a plan that was never saved
  saved: "", // JSON of the last saved layout
  sel: new Set(),
  tool: "select",
  view: { scale: 3, ox: 40, oy: 40 },
  undo: [],
  redo: [],
  snap: true,
  gridStep: 1,
  dims: false,
  trace: false,
  clipboard: null,
};

const canvas = $("#canvas");
const ctx = canvas.getContext("2d");
let traceImg = null;

const draftKey = (id) => `luttrell-layout-draft:${id}`;
const items = () => state.layout.items;
const byId = (id) => items().find((i) => i.id === id);
const selected = () => items().filter((i) => state.sel.has(i.id));

function saveDraft() {
  try {
    const json = JSON.stringify(state.layout);
    if (json === state.saved) localStorage.removeItem(draftKey(state.id));
    else localStorage.setItem(draftKey(state.id), JSON.stringify({ version: state.version, layout: state.layout }));
  } catch {}
  updateSaveState();
}

function updateSaveState() {
  const dirty = JSON.stringify(state.layout) !== state.saved;
  const fresh = !state.version && !isSeed(state.id);
  $("#save-state").textContent = fresh ? "Not saved yet" : dirty ? "Unsaved changes" : "Saved";
  $("#save").disabled = !dirty && !fresh;
}

// Every edit goes through here so it can be undone.
let pendingSnapshot = null;
function beginChange() {
  if (pendingSnapshot === null) pendingSnapshot = JSON.stringify(state.layout);
}
function endChange() {
  if (pendingSnapshot === null) return;
  const now = JSON.stringify(state.layout);
  if (now !== pendingSnapshot) {
    state.undo.push(pendingSnapshot);
    if (state.undo.length > 300) state.undo.shift();
    state.redo = [];
    saveDraft();
  }
  pendingSnapshot = null;
}
function change(fn) {
  beginChange();
  fn();
  endChange();
  renderProps();
  draw();
}
function undo() {
  if (!state.undo.length) return;
  state.redo.push(JSON.stringify(state.layout));
  state.layout = JSON.parse(state.undo.pop());
  pruneSelection();
  saveDraft();
  renderProps();
  draw();
}
function redo() {
  if (!state.redo.length) return;
  state.undo.push(JSON.stringify(state.layout));
  state.layout = JSON.parse(state.redo.pop());
  pruneSelection();
  saveDraft();
  renderProps();
  draw();
}
function pruneSelection() {
  for (const id of [...state.sel]) if (!byId(id)) state.sel.delete(id);
}

/* ---------- view ---------- */

const toWorldPt = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left - state.view.ox) / state.view.scale, y: (e.clientY - r.top - state.view.oy) / state.view.scale };
};
const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.ox, y: p.y * state.view.scale + state.view.oy });

function fit() {
  const r = canvas.getBoundingClientRect();
  const b = layoutBounds(state.layout, ctx);
  const pad = 40;
  const scale = Math.min((r.width - 2 * pad) / (b.x1 - b.x0 || 1), (r.height - 2 * pad) / (b.y1 - b.y0 || 1));
  state.view.scale = Math.max(0.3, Math.min(scale, 12));
  state.view.ox = (r.width - (b.x1 - b.x0) * state.view.scale) / 2 - b.x0 * state.view.scale;
  state.view.oy = (r.height - (b.y1 - b.y0) * state.view.scale) / 2 - b.y0 * state.view.scale;
  draw();
}
function zoomAt(factor, sx, sy) {
  const v = state.view;
  const ns = Math.max(0.3, Math.min(v.scale * factor, 20));
  v.ox = sx - ((sx - v.ox) * ns) / v.scale;
  v.oy = sy - ((sy - v.oy) * ns) / v.scale;
  v.scale = ns;
  draw();
}

function resize() {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  draw();
}

/* ---------- drawing ---------- */

let raf = 0;
function draw() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    paint();
  });
}

function paint() {
  if (!state.layout) return;
  const dpr = window.devicePixelRatio || 1;
  const { scale, ox, oy } = state.view;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#e9ebef";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);

  // paper
  const b = layoutBounds(state.layout, ctx);
  const m = 24;
  ctx.fillStyle = state.layout.background || "#fff";
  ctx.shadowColor = "rgba(0,0,0,.12)";
  ctx.shadowBlur = 12;
  ctx.fillRect(b.x0 - m, b.y0 - m, b.x1 - b.x0 + 2 * m, b.y1 - b.y0 + 2 * m);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  // grid, one line per foot
  if (scale > 1.2) {
    const x0 = Math.floor((-ox / scale) / 12) * 12;
    const y0 = Math.floor((-oy / scale) / 12) * 12;
    const x1 = (canvas.width / dpr - ox) / scale;
    const y1 = (canvas.height / dpr - oy) / scale;
    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = "rgba(42,110,230,.07)";
    ctx.beginPath();
    for (let x = x0; x < x1; x += 12) {
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    for (let y = y0; y < y1; y += 12) {
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
    }
    ctx.stroke();
  }

  const hide = new Set();
  drawLayout(ctx, state.layout, { hide });

  const tr = state.layout.trace;
  if (state.trace && tr && traceImg?.complete) {
    ctx.globalAlpha = 0.45;
    ctx.drawImage(traceImg, tr.x, tr.y, tr.w, tr.h);
    ctx.globalAlpha = 1;
  }

  // overlays in screen pixels
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (state.dims) for (const w of items()) if (w.kind === "wall" && !state.sel.has(w.id)) wallDim(w, "rgba(29,44,74,.55)");
  for (const it of selected()) outline(it);
  const one = selected().length === 1 ? selected()[0] : null;
  if (one) for (const hd of handles(one)) drawHandle(hd);
  drawToolPreview();
  $("#zoom-label").textContent = `${Math.round((state.view.scale / 3) * 100)}%`;
}

function outline(it) {
  ctx.save();
  ctx.strokeStyle = "#2a6ee6";
  ctx.lineWidth = 1.5;
  if (it.kind === "wall") {
    const a = toScreen({ x: it.x1, y: it.y1 });
    const b = toScreen({ x: it.x2, y: it.y2 });
    const t = it.t * state.view.scale;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    ctx.translate(a.x, a.y);
    ctx.rotate(ang);
    ctx.strokeRect(-t / 2, -t / 2, Math.hypot(b.x - a.x, b.y - a.y) + t, t);
    ctx.restore();
    wallDim(it, "#2a6ee6");
    return;
  }
  if (it.kind === "floor") {
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    it.points.forEach(([x, y], i) => {
      const p = toScreen({ x, y });
      i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    return;
  }
  const { w, h } = size(it, ctx);
  const c = toScreen(it);
  ctx.translate(c.x, c.y);
  ctx.rotate(rad(it.rot || 0));
  const s = state.view.scale;
  ctx.strokeRect((-w / 2) * s, (-h / 2) * s, w * s, h * s);
  ctx.restore();
  if (it.kind !== "label" && selected().length === 1) {
    tag(`${fmtLen(it.w)}${isOpening(it) ? "" : ` × ${fmtLen(it.h)}`}`, toScreen(toWorld(it, { x: 0, y: -h / 2 })), 0, -14);
  }
}

function wallDim(w, color) {
  const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
  if (L * state.view.scale < 40) return;
  const mid = toScreen({ x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2 });
  tag(fmtLen(L), mid, 0, 0, color);
}

function tag(text, p, dx = 0, dy = 0, color = "#2a6ee6") {
  ctx.save();
  ctx.font = "600 11px system-ui, sans-serif";
  const tw = ctx.measureText(text).width + 8;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(p.x + dx - tw / 2, p.y + dy - 8, tw, 16, 4);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, p.x + dx, p.y + dy + 0.5);
  ctx.restore();
}

function drawHandle(hd) {
  const p = toScreen(hd);
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#2a6ee6";
  ctx.fillStyle = hd.kind === "add" ? "rgba(255,255,255,.7)" : "#fff";
  ctx.beginPath();
  if (hd.kind === "rotate") {
    const c = toScreen(hd.from);
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
  } else if (hd.kind === "add") ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
  else ctx.rect(p.x - 5, p.y - 5, 10, 10);
  ctx.fill();
  ctx.stroke();
  if (hd.kind === "add") {
    ctx.beginPath();
    ctx.moveTo(p.x - 2.5, p.y);
    ctx.lineTo(p.x + 2.5, p.y);
    ctx.moveTo(p.x, p.y - 2.5);
    ctx.lineTo(p.x, p.y + 2.5);
    ctx.stroke();
  }
  ctx.restore();
}

/* ---------- handles and hit testing ---------- */

function handles(it) {
  const out = [];
  const s = state.view.scale;
  if (it.kind === "wall") {
    out.push({ kind: "wall-end", end: 1, x: it.x1, y: it.y1 }, { kind: "wall-end", end: 2, x: it.x2, y: it.y2 });
    return out;
  }
  if (it.kind === "floor") {
    it.points.forEach(([x, y], i) => {
      out.push({ kind: "vertex", i, x, y });
      const [nx, ny] = it.points[(i + 1) % it.points.length];
      out.push({ kind: "add", i, x: (x + nx) / 2, y: (y + ny) / 2 });
    });
    return out;
  }
  const { w, h } = size(it, ctx);
  if (isOpening(it)) {
    out.push({ kind: "open-end", sx: -1, ...toWorld(it, { x: -w / 2, y: 0 }) }, { kind: "open-end", sx: 1, ...toWorld(it, { x: w / 2, y: 0 }) });
    return out;
  }
  const pts = it.kind === "label" ? [[1, 1], [-1, -1], [1, -1], [-1, 1]] : [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  for (const [sx, sy] of pts) out.push({ kind: "resize", sx, sy, ...toWorld(it, { x: (sx * w) / 2, y: (sy * h) / 2 }) });
  out.push({ kind: "rotate", from: toWorld(it, { x: 0, y: -h / 2 }), ...toWorld(it, { x: 0, y: -h / 2 - 22 / s }) });
  return out;
}

function handleAt(p) {
  const one = selected().length === 1 ? selected()[0] : null;
  if (!one) return null;
  const r = 8 / state.view.scale;
  // vertices before the "add" points so they win when both overlap
  const hs = handles(one).sort((a, b) => (a.kind === "add") - (b.kind === "add"));
  return hs.find((hd) => Math.hypot(hd.x - p.x, hd.y - p.y) <= r) || null;
}

function hitItem(it, p, slop) {
  if (it.kind === "wall") return segDist(p, { x: it.x1, y: it.y1 }, { x: it.x2, y: it.y2 }) <= it.t / 2 + slop;
  if (it.kind === "floor") return pointInPoly(p, it.points);
  const { w, h } = size(it, ctx);
  const l = toLocal(it, p);
  const pad = isOpening(it) ? slop + 2 : slop;
  if (!(Math.abs(l.x) <= w / 2 + slop && Math.abs(l.y) <= h / 2 + pad)) return false;
  // furniture: only the drawn shape counts, so the chair beside a round table is the chair
  if (it.kind === "item" && Math.min(w, h) > 8) {
    return itemHit(it, Math.max(-w / 2, Math.min(w / 2, l.x)), Math.max(-h / 2, Math.min(h / 2, l.y)));
  }
  return true;
}

function hitTest(p, { includeFloors = true } = {}) {
  const slop = 3 / state.view.scale;
  const list = items();
  const order = [
    (i) => i.kind === "label",
    (i) => isOpening(i),
    (i) => i.kind === "item",
    (i) => i.kind === "wall",
  ];
  for (const f of order) for (let k = list.length - 1; k >= 0; k--) if (f(list[k]) && hitItem(list[k], p, slop)) return list[k];
  if (includeFloors) for (let k = list.length - 1; k >= 0; k--) if (list[k].kind === "floor" && hitItem(list[k], p, slop)) return list[k];
  return null;
}

/* ---------- snapping ---------- */

const grid = () => (state.snap ? state.gridStep : 0);
const snapV = (v, step = grid()) => (step ? Math.round(v / step) * step : v);

function nearestWall(p, maxDist) {
  let best = null;
  for (const w of items()) {
    if (w.kind !== "wall") continue;
    const d = segDist(p, { x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 });
    if (d <= Math.max(maxDist, w.t / 2 + 1) && (!best || d < best.d)) best = { w, d };
  }
  return best?.w || null;
}

// Put an opening on the nearest wall: centre on its line, same angle and thickness.
function attachOpening(op, p, keepRot = true) {
  const w = nearestWall(p, 14 / state.view.scale);
  if (!w) {
    op.x = snapV(p.x);
    op.y = snapV(p.y);
    return false;
  }
  const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
  const ux = (w.x2 - w.x1) / L;
  const uy = (w.y2 - w.y1) / L;
  let along = (p.x - w.x1) * ux + (p.y - w.y1) * uy;
  along = Math.max(op.w / 2, Math.min(L - op.w / 2, snapV(along)));
  op.x = w.x1 + ux * along;
  op.y = w.y1 + uy * along;
  const ang = (Math.atan2(uy, ux) * 180) / Math.PI;
  if (keepRot) {
    // keep whichever of the two directions is closer, so the door keeps opening to the same side
    const d0 = Math.abs(((ang - (op.rot || 0) + 540) % 360) - 180);
    op.rot = norm(d0 <= 90 ? ang : ang + 180);
  } else op.rot = norm(ang);
  op.t = w.t;
  return true;
}
const norm = (a) => Math.round((((a % 360) + 360) % 360) * 1000) / 1000;

// Flush furniture against wall faces when an edge comes close.
function snapToWalls(it, tol) {
  if (!state.snap || it.kind !== "item") return;
  const r = ((it.rot || 0) % 180 + 180) % 180;
  if (r !== 0 && r !== 90) return;
  const hw = (r === 0 ? it.w : it.h) / 2;
  const hh = (r === 0 ? it.h : it.w) / 2;
  let bestX = null;
  let bestY = null;
  for (const w of items()) {
    if (w.kind !== "wall") continue;
    if (Math.abs(w.x1 - w.x2) < 0.01) {
      const y0 = Math.min(w.y1, w.y2) - w.t / 2;
      const y1 = Math.max(w.y1, w.y2) + w.t / 2;
      if (it.y + hh < y0 || it.y - hh > y1) continue;
      for (const face of [w.x1 - w.t / 2, w.x1 + w.t / 2]) {
        for (const edge of [-hw, hw]) {
          const d = face - (it.x + edge);
          if (Math.abs(d) < tol && (!bestX || Math.abs(d) < Math.abs(bestX))) bestX = d;
        }
      }
    } else if (Math.abs(w.y1 - w.y2) < 0.01) {
      const x0 = Math.min(w.x1, w.x2) - w.t / 2;
      const x1 = Math.max(w.x1, w.x2) + w.t / 2;
      if (it.x + hw < x0 || it.x - hw > x1) continue;
      for (const face of [w.y1 - w.t / 2, w.y1 + w.t / 2]) {
        for (const edge of [-hh, hh]) {
          const d = face - (it.y + edge);
          if (Math.abs(d) < tol && (!bestY || Math.abs(d) < Math.abs(bestY))) bestY = d;
        }
      }
    }
  }
  if (bestX) it.x += bestX;
  if (bestY) it.y += bestY;
}

// Snap a point to wall ends (and the ortho lines through them) while drawing.
function snapPoint(p, from, free) {
  const tol = 10 / state.view.scale;
  let q = { x: p.x, y: p.y };
  if (!free) {
    for (const w of items()) {
      if (w.kind !== "wall") continue;
      for (const e of [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]) if (dist(e, p) < tol) return { ...e, snapped: true };
    }
    if (from) {
      const dx = p.x - from.x;
      const dy = p.y - from.y;
      if (Math.abs(dx) > Math.abs(dy) * 3) q.y = from.y;
      else if (Math.abs(dy) > Math.abs(dx) * 3) q.x = from.x;
    }
    if (!from || q.x !== from.x) q.x = snapV(q.x);
    if (!from || q.y !== from.y) q.y = snapV(q.y);
    if (from && (q.x === from.x || q.y === from.y)) {
      // keep the length on the grid
      if (q.x === from.x) q.y = from.y + snapV(q.y - from.y);
      else q.x = from.x + snapV(q.x - from.x);
    }
  }
  return q;
}

/* ---------- adding things ---------- */

function newItem(type, p) {
  const def = CATALOG[type];
  return { id: uid(), kind: "item", type, x: snapV(p.x), y: snapV(p.y), w: def.w, h: def.h, rot: 0 };
}

function addAt(kind, type, p) {
  let it;
  if (kind === "item") it = newItem(type, p);
  else if (kind === "door") {
    it = { id: uid(), kind: "door", style: type || "single", x: p.x, y: p.y, w: type === "double" ? 60 : type === "sliding" ? 60 : 32, t: 5, rot: 0, side: 1, hinge: "left" };
    attachOpening(it, p, false);
  } else if (kind === "window") {
    it = { id: uid(), kind: "window", x: p.x, y: p.y, w: 36, t: 6, rot: 0 };
    attachOpening(it, p, false);
  } else if (kind === "label") it = { id: uid(), kind: "label", text: "Room", x: snapV(p.x), y: snapV(p.y), size: 9, rot: 0 };
  else if (kind === "floor") {
    const s = 60;
    it = { id: uid(), kind: "floor", material: type || "wood", points: [[p.x - s, p.y - s], [p.x + s, p.y - s], [p.x + s, p.y + s], [p.x - s, p.y + s]].map(([x, y]) => [snapV(x), snapV(y)]) };
  } else if (kind === "wall") {
    it = { id: uid(), kind: "wall", x1: snapV(p.x - 48), y1: snapV(p.y), x2: snapV(p.x + 48), y2: snapV(p.y), t: 5 };
  }
  change(() => {
    if (it.kind === "floor") {
      // floors go under everything else
      const firstNonFloor = items().findIndex((i) => i.kind !== "floor");
      items().splice(firstNonFloor < 0 ? items().length : firstNonFloor, 0, it);
    } else items().push(it);
    state.sel = new Set([it.id]);
  });
  return it;
}

function viewCenter() {
  const r = canvas.getBoundingClientRect();
  return { x: (r.width / 2 - state.view.ox) / state.view.scale, y: (r.height / 2 - state.view.oy) / state.view.scale };
}

/* ---------- moving ---------- */

// Wall endpoints that touch the given point (other than `skip`), so connected walls stretch together.
function connectedEnds(pt, skip) {
  const out = [];
  for (const w of items()) {
    if (w.kind !== "wall" || skip.has(w.id)) continue;
    if (Math.hypot(w.x1 - pt.x, w.y1 - pt.y) < 0.6) out.push({ w, end: 1 });
    if (Math.hypot(w.x2 - pt.x, w.y2 - pt.y) < 0.6) out.push({ w, end: 2 });
  }
  return out;
}

// Openings sitting on a wall, so they ride along when the wall moves.
function openingsOn(wall) {
  const L = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) || 1;
  const ux = (wall.x2 - wall.x1) / L;
  const uy = (wall.y2 - wall.y1) / L;
  return items().filter((op) => {
    if (!isOpening(op)) return false;
    const rx = op.x - wall.x1;
    const ry = op.y - wall.y1;
    const along = rx * ux + ry * uy;
    const perp = -rx * uy + ry * ux;
    return Math.abs(perp) <= wall.t / 2 + 1 && along >= -1 && along <= L + 1;
  });
}

function startMove(p, e) {
  const sel = selected();
  const ids = new Set(sel.map((i) => i.id));
  const orig = new Map(sel.map((i) => [i.id, clone(i)]));
  const stretch = [];
  const riders = new Map();
  if (!e.altKey) {
    for (const w of sel) {
      if (w.kind !== "wall") continue;
      for (const [end, pt] of [[1, { x: w.x1, y: w.y1 }], [2, { x: w.x2, y: w.y2 }]]) {
        void end;
        for (const c of connectedEnds(pt, ids)) stretch.push({ ...c, ox: c.end === 1 ? c.w.x1 : c.w.x2, oy: c.end === 1 ? c.w.y1 : c.w.y2 });
      }
      for (const op of openingsOn(w)) if (!ids.has(op.id)) riders.set(op.id, { op, ox: op.x, oy: op.y });
    }
  }
  const anchor = sel.length === 1 && sel[0].kind !== "wall" && sel[0].kind !== "floor" ? { x: sel[0].x, y: sel[0].y } : null;
  drag = {
    mode: "move",
    start: p,
    update(q, ev) {
      let dx = q.x - p.x;
      let dy = q.y - p.y;
      if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      const free = ev.altKey || !state.snap;
      if (!free) {
        if (anchor) {
          dx = snapV(anchor.x + dx) - anchor.x;
          dy = snapV(anchor.y + dy) - anchor.y;
        } else {
          dx = snapV(dx);
          dy = snapV(dy);
        }
      }
      for (const it of sel) {
        const o = orig.get(it.id);
        if (it.kind === "wall") Object.assign(it, { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy });
        else if (it.kind === "floor") it.points = o.points.map(([x, y]) => [x + dx, y + dy]);
        else if (isOpening(it) && sel.length === 1 && !free) attachOpening(it, { x: o.x + dx, y: o.y + dy });
        else Object.assign(it, { x: o.x + dx, y: o.y + dy });
      }
      if (sel.length === 1 && !free) snapToWalls(sel[0], 6 / state.view.scale + 1);
      for (const s of stretch) {
        if (s.end === 1) Object.assign(s.w, { x1: s.ox + dx, y1: s.oy + dy });
        else Object.assign(s.w, { x2: s.ox + dx, y2: s.oy + dy });
      }
      for (const r of riders.values()) Object.assign(r.op, { x: r.ox + dx, y: r.oy + dy });
      setHint(`Moved ${fmtLen(Math.hypot(dx, dy))}${ev.altKey ? "" : " · hold Alt/Option to move without snapping or stretching connected walls"}`);
    },
  };
}

function startHandle(hd, p, e) {
  const it = selected()[0];
  const o = clone(it);
  if (hd.kind === "wall-end") {
    const pt = hd.end === 1 ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 };
    const linked = e.altKey ? [] : connectedEnds(pt, new Set([it.id]));
    const other = hd.end === 1 ? { x: o.x2, y: o.y2 } : { x: o.x1, y: o.y1 };
    drag = {
      mode: "handle",
      update(q, ev) {
        const s = snapPoint(q, other, ev.altKey || !state.snap);
        if (ev.shiftKey) {
          // keep the wall's angle, change only its length
          const L = Math.hypot(pt.x - other.x, pt.y - other.y) || 1;
          const ux = (pt.x - other.x) / L;
          const uy = (pt.y - other.y) / L;
          const along = snapV((q.x - other.x) * ux + (q.y - other.y) * uy);
          s.x = other.x + ux * along;
          s.y = other.y + uy * along;
        }
        if (hd.end === 1) Object.assign(it, { x1: s.x, y1: s.y });
        else Object.assign(it, { x2: s.x, y2: s.y });
        for (const c of linked) {
          if (c.end === 1) Object.assign(c.w, { x1: s.x, y1: s.y });
          else Object.assign(c.w, { x2: s.x, y2: s.y });
        }
        setHint(`Wall ${fmtLen(Math.hypot(it.x2 - it.x1, it.y2 - it.y1))} · Shift keeps the angle · Alt/Option detaches it from connected walls`);
      },
    };
  } else if (hd.kind === "vertex") {
    drag = {
      mode: "handle",
      update(q, ev) {
        const prev = it.points[(hd.i - 1 + it.points.length) % it.points.length];
        const s = snapPoint(q, ev.shiftKey ? { x: prev[0], y: prev[1] } : null, ev.altKey || !state.snap);
        it.points[hd.i] = [s.x, s.y];
      },
    };
  } else if (hd.kind === "add") {
    beginChange();
    it.points.splice(hd.i + 1, 0, [hd.x, hd.y]);
    const i = hd.i + 1;
    drag = {
      mode: "handle",
      update(q, ev) {
        const s = snapPoint(q, null, ev.altKey || !state.snap);
        it.points[i] = [s.x, s.y];
      },
    };
  } else if (hd.kind === "open-end") {
    const fixed = toWorld(o, { x: (-hd.sx * o.w) / 2, y: 0 });
    drag = {
      mode: "handle",
      update(q, ev) {
        const l = toLocal({ ...o, x: fixed.x, y: fixed.y }, q);
        let w = Math.max(12, hd.sx * l.x);
        if (!ev.altKey && state.snap) w = Math.max(12, Math.round(w));
        it.w = w;
        const c = toWorld({ ...o, x: fixed.x, y: fixed.y }, { x: (hd.sx * w) / 2, y: 0 });
        it.x = c.x;
        it.y = c.y;
        setHint(`Width ${fmtLen(w)}`);
      },
    };
  } else if (hd.kind === "resize") {
    const ratio = o.kind === "label" ? null : o.w / o.h;
    const base = o.kind === "label" ? labelSize(ctx, o) : { w: o.w, h: o.h };
    // the opposite corner/edge stays put
    const fixed = toWorld(o, { x: (-hd.sx * base.w) / 2, y: (-hd.sy * base.h) / 2 });
    drag = {
      mode: "handle",
      update(q, ev) {
        const l = toLocal({ ...o, x: fixed.x, y: fixed.y }, q);
        let w = hd.sx ? Math.max(2, hd.sx * l.x) : base.w;
        let hh = hd.sy ? Math.max(2, hd.sy * l.y) : base.h;
        if (o.kind === "label") {
          const k = Math.max(w / base.w, hh / base.h);
          it.size = Math.max(3, Math.round(o.size * k * 2) / 2);
          const ns = labelSize(ctx, it);
          const c = toWorld({ ...o, x: fixed.x, y: fixed.y }, { x: (hd.sx * ns.w) / 2, y: (hd.sy * ns.h) / 2 });
          it.x = c.x;
          it.y = c.y;
          return;
        }
        if (ev.shiftKey && hd.sx && hd.sy) {
          if (w / hh > ratio) hh = w / ratio;
          else w = hh * ratio;
        }
        if (!ev.altKey && state.snap) {
          w = Math.max(1, Math.round(w));
          hh = Math.max(1, Math.round(hh));
        }
        it.w = w;
        it.h = hh;
        const c = toWorld({ ...o, x: fixed.x, y: fixed.y }, { x: hd.sx ? (hd.sx * w) / 2 : 0, y: hd.sy ? (hd.sy * hh) / 2 : 0 });
        if (!hd.sx) {
          const c2 = toWorld(o, { x: 0, y: (-hd.sy * base.h) / 2 });
          const c3 = toWorld({ ...o, x: c2.x, y: c2.y }, { x: 0, y: (hd.sy * hh) / 2 });
          it.x = c3.x;
          it.y = c3.y;
        } else if (!hd.sy) {
          const c2 = toWorld(o, { x: (-hd.sx * base.w) / 2, y: 0 });
          const c3 = toWorld({ ...o, x: c2.x, y: c2.y }, { x: (hd.sx * w) / 2, y: 0 });
          it.x = c3.x;
          it.y = c3.y;
        } else {
          it.x = c.x;
          it.y = c.y;
        }
        setHint(`${fmtLen(w)} × ${fmtLen(hh)} · Shift keeps the proportions`);
      },
    };
  } else if (hd.kind === "rotate") {
    drag = {
      mode: "handle",
      update(q, ev) {
        let a = (Math.atan2(q.y - o.y, q.x - o.x) * 180) / Math.PI + 90;
        if (!ev.altKey && state.snap) a = Math.round(a / 15) * 15;
        it.rot = norm(a);
        setHint(`${Math.round(it.rot)}° · hold Alt/Option for any angle`);
      },
    };
  }
}

/* ---------- tools ---------- */

let drag = null;
let draft = null; // in-progress wall chain / floor polygon / measurement
let hover = null;

function setHint(text) {
  $("#hint").textContent = text || "";
}

function setTool(tool) {
  finishDraft();
  state.tool = tool;
  document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
  canvas.style.cursor = tool === "select" ? "default" : "crosshair";
  setHint(
    {
      select: "",
      wall: "Click to start a wall, click again for each corner. Double-click or Esc to finish. Shift for any angle.",
      floor: "Drag a rectangle, or click each corner and double-click to finish.",
      door: "Click on a wall to put a door there.",
      window: "Click on a wall to put a window there.",
      label: "Click where the text should go.",
      measure: "Drag between two points to measure.",
    }[tool],
  );
  draw();
}

function finishDraft() {
  if (!draft) return;
  if (draft.kind === "wall" && draft.walls.length) {
    state.sel = new Set(draft.walls.map((w) => w.id));
    endChange();
  } else if (draft.kind === "floor-poly" && draft.points.length >= 3) {
    change(() => {
      const it = { id: uid(), kind: "floor", material: "wood", points: draft.points.map((p) => [p.x, p.y]) };
      const i = items().findIndex((x) => x.kind !== "floor");
      items().splice(i < 0 ? items().length : i, 0, it);
      state.sel = new Set([it.id]);
    });
  } else endChange();
  draft = null;
  renderProps();
  draw();
}

function drawToolPreview() {
  const s = state.view.scale;
  if (draft?.kind === "wall" && draft.from && hover) {
    const a = toScreen(draft.from);
    const b = toScreen(hover);
    ctx.save();
    ctx.strokeStyle = "rgba(57,61,67,.55)";
    ctx.lineWidth = 5 * s;
    ctx.lineCap = "square";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    tag(fmtLen(dist(draft.from, hover)), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 0, -16);
  }
  if (draft?.kind === "floor-poly" && draft.points.length) {
    ctx.save();
    ctx.strokeStyle = "#2a6ee6";
    ctx.fillStyle = "rgba(42,110,230,.12)";
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    [...draft.points, hover].filter(Boolean).forEach((p, i) => {
      const q = toScreen(p);
      i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (draft?.kind === "rect" || draft?.kind === "marquee") {
    const a = toScreen(draft.a);
    const b = toScreen(draft.b);
    ctx.save();
    ctx.strokeStyle = "#2a6ee6";
    ctx.fillStyle = "rgba(42,110,230,.1)";
    ctx.setLineDash([5, 4]);
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.restore();
    if (draft.kind === "rect") tag(`${fmtLen(Math.abs(draft.b.x - draft.a.x))} × ${fmtLen(Math.abs(draft.b.y - draft.a.y))}`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  if (draft?.kind === "measure") {
    const a = toScreen(draft.a);
    const b = toScreen(draft.b);
    ctx.save();
    ctx.strokeStyle = "#d9480f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    tag(fmtLen(dist(draft.a, draft.b)), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 0, -14, "#d9480f");
  }
  if ((state.tool === "door" || state.tool === "window") && hover) {
    const w = nearestWall(hover, 14 / s);
    if (w) {
      const a = toScreen({ x: w.x1, y: w.y1 });
      const b = toScreen({ x: w.x2, y: w.y2 });
      ctx.save();
      ctx.strokeStyle = "rgba(42,110,230,.6)";
      ctx.lineWidth = w.t * s + 4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
  }
}

/* ---------- pointer input ---------- */

let pan = null;
let spaceDown = false;
let lastClick = { t: 0, x: 0, y: 0 };

canvas.addEventListener("pointerdown", (e) => {
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  const p = toWorldPt(e);
  if (e.button === 1 || e.button === 2 || spaceDown) {
    pan = { x: e.clientX, y: e.clientY, ox: state.view.ox, oy: state.view.oy };
    canvas.style.cursor = "grabbing";
    return;
  }
  const now = performance.now();
  const dbl = now - lastClick.t < 350 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 6;
  lastClick = { t: now, x: e.clientX, y: e.clientY };

  const tool = state.tool;
  if (tool === "wall") {
    if (dbl) return finishDraft();
    const s = snapPoint(p, draft?.from, e.shiftKey || !state.snap);
    if (!draft) {
      beginChange();
      draft = { kind: "wall", from: s, walls: [], start: s };
    } else {
      if (dist(s, draft.from) < 0.5) return;
      const w = { id: uid(), kind: "wall", x1: draft.from.x, y1: draft.from.y, x2: s.x, y2: s.y, t: draft.walls.at(-1)?.t || 5 };
      items().push(w);
      draft.walls.push(w);
      draft.from = s;
      if (dist(s, draft.start) < 0.5) finishDraft();
    }
    draw();
    return;
  }
  if (tool === "floor") {
    if (draft?.kind === "floor-poly") {
      if (dbl) return finishDraft();
      const s = snapPoint(p, draft.points.at(-1), e.shiftKey || !state.snap);
      if (draft.points.length >= 3 && dist(s, draft.points[0]) < 8 / state.view.scale) return finishDraft();
      draft.points.push(s);
      draw();
      return;
    }
    const s = snapPoint(p, null, !state.snap);
    draft = { kind: "rect", a: s, b: s };
    return;
  }
  if (tool === "door" || tool === "window") {
    addAt(tool, "single", p);
    setTool("select");
    return;
  }
  if (tool === "label") {
    addAt("label", null, p);
    setTool("select");
    renderProps();
    setTimeout(() => $("#prop-text")?.select(), 0);
    return;
  }
  if (tool === "measure") {
    const s = snapPoint(p, null, true);
    draft = { kind: "measure", a: s, b: s };
    return;
  }

  // select tool
  const hd = handleAt(p);
  if (hd) {
    beginChange();
    startHandle(hd, p, e);
    return;
  }
  const hit = hitTest(p);
  if (hit) {
    if (dbl && hit.kind === "label") {
      renderProps();
      setTimeout(() => $("#prop-text")?.select(), 0);
      return;
    }
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      state.sel.has(hit.id) ? state.sel.delete(hit.id) : state.sel.add(hit.id);
      renderProps();
      draw();
      return;
    }
    if (!state.sel.has(hit.id)) state.sel = new Set([hit.id]);
    if (hit.locked) {
      renderProps();
      draw();
      return;
    }
    beginChange();
    startMove(p, e);
    renderProps();
    draw();
    return;
  }
  if (!e.shiftKey) state.sel.clear();
  draft = { kind: "marquee", a: p, b: p, add: e.shiftKey };
  renderProps();
  draw();
});

canvas.addEventListener("pointermove", (e) => {
  if (pan) {
    state.view.ox = pan.ox + e.clientX - pan.x;
    state.view.oy = pan.oy + e.clientY - pan.y;
    draw();
    return;
  }
  const p = toWorldPt(e);
  if (drag) {
    drag.update(p, e);
    draw();
    return;
  }
  if (draft?.kind === "rect") {
    draft.b = snapPoint(p, null, !state.snap);
    draw();
    return;
  }
  if (draft?.kind === "marquee" || draft?.kind === "measure") {
    draft.b = draft.kind === "measure" ? snapPoint(p, draft.a, e.altKey) : p;
    draw();
    return;
  }
  if (state.tool === "wall") hover = snapPoint(p, draft?.from, e.shiftKey || !state.snap);
  else if (state.tool === "floor") hover = draft?.kind === "floor-poly" ? snapPoint(p, draft.points.at(-1), e.shiftKey || !state.snap) : null;
  else hover = p;
  if (state.tool === "select") {
    const hd = handleAt(p);
    const hit = !hd && hitTest(p, { includeFloors: false });
    canvas.style.cursor = hd ? (hd.kind === "rotate" ? "grab" : "pointer") : hit ? "move" : "default";
  }
  if (state.tool !== "select") draw();
});

function endPointer(e) {
  if (pan) {
    pan = null;
    canvas.style.cursor = state.tool === "select" ? "default" : "crosshair";
    return;
  }
  if (drag) {
    drag = null;
    endChange();
    setHint("");
    renderProps();
    draw();
    return;
  }
  if (draft?.kind === "rect") {
    const { a, b } = draft;
    if (Math.abs(b.x - a.x) < 3 && Math.abs(b.y - a.y) < 3) {
      // a click, not a drag: start a polygon instead
      draft = { kind: "floor-poly", points: [a] };
      setHint("Click each corner. Click the first corner or double-click to finish.");
      draw();
      return;
    }
    draft = null;
    change(() => {
      const it = { id: uid(), kind: "floor", material: "wood", points: [[a.x, a.y], [b.x, a.y], [b.x, b.y], [a.x, b.y]] };
      const i = items().findIndex((x) => x.kind !== "floor");
      items().splice(i < 0 ? items().length : i, 0, it);
      state.sel = new Set([it.id]);
    });
    setTool("select");
    return;
  }
  if (draft?.kind === "marquee") {
    const { a, b } = draft;
    const r = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    if (r.x1 - r.x0 > 1 || r.y1 - r.y0 > 1) {
      for (const it of items()) {
        if (it.kind === "floor" || it.locked) continue;
        const bb = bounds(it, ctx);
        if (bb.x0 >= r.x0 && bb.x1 <= r.x1 && bb.y0 >= r.y0 && bb.y1 <= r.y1) state.sel.add(it.id);
      }
    }
    draft = null;
    renderProps();
    draw();
    return;
  }
  if (draft?.kind === "measure") {
    setHint(`Measured ${fmtLen(dist(draft.a, draft.b))}`);
    draft = null;
    draw();
  }
  void e;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    else {
      state.view.ox -= e.deltaX;
      state.view.oy -= e.deltaY;
      draw();
    }
  },
  { passive: false },
);

// Dropping from the library
canvas.addEventListener("dragover", (e) => e.preventDefault());
canvas.addEventListener("drop", (e) => {
  e.preventDefault();
  const data = e.dataTransfer.getData("text/x-layout");
  if (!data) return;
  const { kind, type } = JSON.parse(data);
  if (state.tool !== "select") setTool("select");
  addAt(kind, type, toWorldPt(e));
  renderProps();
});

/* ---------- keyboard ---------- */

const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);

document.addEventListener("keydown", (e) => {
  if ($("#app").hidden || $("#dialog").open) return;
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === " " && !typing()) {
    spaceDown = true;
    canvas.style.cursor = "grab";
    e.preventDefault();
    return;
  }
  if (typing()) {
    if (e.key === "Escape") document.activeElement.blur();
    return;
  }
  const k = e.key.toLowerCase();
  if (mod && k === "z") {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if (mod && k === "y") {
    e.preventDefault();
    redo();
  } else if (mod && k === "s") {
    e.preventDefault();
    save();
  } else if (mod && k === "a") {
    e.preventDefault();
    state.sel = new Set(items().filter((i) => i.kind !== "floor" && !i.locked).map((i) => i.id));
    renderProps();
    draw();
  } else if (mod && k === "d") {
    e.preventDefault();
    duplicate();
  } else if (mod && k === "c") {
    state.clipboard = clone(selected());
  } else if (mod && k === "x") {
    state.clipboard = clone(selected());
    removeSelected();
  } else if (mod && k === "v") {
    paste();
  } else if (k === "delete" || k === "backspace") {
    e.preventDefault();
    removeSelected();
  } else if (k === "escape") {
    if (draft) finishDraft();
    else if (state.tool !== "select") setTool("select");
    else {
      state.sel.clear();
      renderProps();
      draw();
    }
  } else if (k === "enter" && draft) finishDraft();
  else if (k.startsWith("arrow") && state.sel.size) {
    e.preventDefault();
    const step = e.shiftKey ? 12 : 1;
    const dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0;
    const dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
    nudge(dx, dy);
  } else if (!mod && k === "r" && state.sel.size) rotateSelected(e.shiftKey ? -90 : 90);
  else if (!mod && k === "f" && state.sel.size === 1 && selected()[0].kind === "door") flipDoor("side");
  else if (!mod && k === "h" && state.sel.size === 1 && selected()[0].kind === "door") flipDoor("hinge");
  else if (!mod && k === "[") reorder(-1);
  else if (!mod && k === "]") reorder(1);
  else if (!mod && k === "0") fit();
  else if (!mod && (k === "=" || k === "+")) zoomAt(1.25, canvas.clientWidth / 2, canvas.clientHeight / 2);
  else if (!mod && k === "-") zoomAt(0.8, canvas.clientWidth / 2, canvas.clientHeight / 2);
  else if (!mod) {
    const tool = { v: "select", w: "wall", f: "floor", d: "door", n: "window", t: "label", m: "measure" }[k];
    if (tool) setTool(tool);
  }
});
document.addEventListener("keyup", (e) => {
  if (e.key === " ") {
    spaceDown = false;
    canvas.style.cursor = state.tool === "select" ? "default" : "crosshair";
  }
});

/* ---------- edit commands ---------- */

function removeSelected() {
  if (!state.sel.size) return;
  const n = state.sel.size;
  change(() => {
    state.layout.items = items().filter((i) => !state.sel.has(i.id));
    state.sel.clear();
  });
  toast(`Deleted ${n === 1 ? "1 thing" : `${n} things`}.`, { action: "Undo", onAction: undo });
}

function shifted(it, dx, dy) {
  const c = clone(it);
  c.id = uid();
  if (c.kind === "wall") Object.assign(c, { x1: c.x1 + dx, y1: c.y1 + dy, x2: c.x2 + dx, y2: c.y2 + dy });
  else if (c.kind === "floor") c.points = c.points.map(([x, y]) => [x + dx, y + dy]);
  else Object.assign(c, { x: c.x + dx, y: c.y + dy });
  return c;
}

function duplicate() {
  if (!state.sel.size) return;
  change(() => {
    const copies = selected().map((i) => shifted(i, 12, 12));
    items().push(...copies);
    state.sel = new Set(copies.map((c) => c.id));
  });
}

function paste() {
  if (!state.clipboard?.length) return;
  change(() => {
    const copies = state.clipboard.map((i) => shifted(i, 12, 12));
    items().push(...copies);
    state.sel = new Set(copies.map((c) => c.id));
    state.clipboard = copies.map(clone);
  });
}

function nudge(dx, dy) {
  change(() => {
    for (const it of selected()) Object.assign(it, shifted(it, dx, dy), { id: it.id });
  });
}

function rotateSelected(deg) {
  const sel = selected();
  if (!sel.length) return;
  change(() => {
    if (sel.length === 1 && sel[0].kind !== "wall" && sel[0].kind !== "floor") {
      sel[0].rot = norm((sel[0].rot || 0) + deg);
      return;
    }
    // rotate the group around its centre
    let b = null;
    for (const it of sel) {
      const r = bounds(it, ctx);
      b = b ? { x0: Math.min(b.x0, r.x0), y0: Math.min(b.y0, r.y0), x1: Math.max(b.x1, r.x1), y1: Math.max(b.y1, r.y1) } : r;
    }
    const c = { x: snapV((b.x0 + b.x1) / 2), y: snapV((b.y0 + b.y1) / 2) };
    const rot = (p) => {
      const a = rad(deg);
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      return { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) };
    };
    for (const it of sel) {
      if (it.kind === "wall") {
        const a = rot({ x: it.x1, y: it.y1 });
        const z = rot({ x: it.x2, y: it.y2 });
        Object.assign(it, { x1: a.x, y1: a.y, x2: z.x, y2: z.y });
      } else if (it.kind === "floor") it.points = it.points.map(([x, y]) => rot({ x, y })).map((p) => [p.x, p.y]);
      else {
        const p = rot(it);
        Object.assign(it, { x: p.x, y: p.y, rot: norm((it.rot || 0) + deg) });
      }
    }
  });
}

function flipDoor(what) {
  const d = selected()[0];
  change(() => {
    if (what === "side") d.side = d.side === -1 ? 1 : -1;
    else d.hinge = d.hinge === "right" ? "left" : "right";
  });
}

function reorder(dir) {
  const sel = selected();
  if (!sel.length) return;
  change(() => {
    const list = items();
    if (dir === "front" || dir === "back") {
      const rest = list.filter((i) => !state.sel.has(i.id));
      state.layout.items = dir === "front" ? [...rest, ...sel] : [...sel, ...rest];
      return;
    }
    const idx = sel.map((i) => list.indexOf(i)).sort((a, b) => (dir > 0 ? b - a : a - b));
    for (const i of idx) {
      const j = i + dir;
      if (j < 0 || j >= list.length || state.sel.has(list[j].id)) continue;
      [list[i], list[j]] = [list[j], list[i]];
    }
  });
}

/* ---------- properties panel ---------- */

const KIND_NAME = { wall: "Wall", door: "Door", window: "Window", floor: "Floor area", label: "Text", item: "Furniture" };

function lenField(label, value, onSet, { min = 0.5 } = {}) {
  const input = h("input", { type: "text", value: fmtLen(value), inputMode: "decimal" });
  const commit = () => {
    const v = parseLen(input.value);
    if (v == null || v < min) {
      input.value = fmtLen(value);
      return;
    }
    change(() => onSet(v));
  };
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (e) => e.key === "Enter" && input.blur());
  return h("label", { class: "prop" }, h("span", {}, label), input);
}
function numField(label, value, onSet, { step = 1, suffix = "", id } = {}) {
  const input = h("input", { type: "number", value: Math.round(value * 100) / 100, step });
  if (id) input.id = id;
  input.addEventListener("change", () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v)) change(() => onSet(v));
  });
  return h("label", { class: "prop" }, h("span", {}, label + suffix), input);
}
function selectField(label, value, options, onSet, id, viewOnly) {
  const sel = h("select", {}, ...Object.entries(options).map(([k, v]) => h("option", { value: k, selected: k === value }, v)));
  if (id) sel.id = id;
  sel.addEventListener("change", () => (viewOnly ? onSet(sel.value) : change(() => onSet(sel.value))));
  return h("label", { class: "prop" }, h("span", {}, label), sel);
}
function segField(options, value, onSet) {
  return h(
    "div",
    { class: "seg-row" },
    ...Object.entries(options).map(([k, v]) => h("button", { type: "button", "aria-pressed": String(k === value), onclick: () => change(() => onSet(k)) }, v)),
  );
}
const row = (...c) => h("div", { class: "prop-row" }, ...c);
const btn = (text, onclick, cls = "btn") => h("button", { type: "button", class: cls, onclick }, text);

function renderProps() {
  const panel = $("#props");
  const sel = selected();
  if (!state.layout) return panel.replaceChildren();
  if (!sel.length) {
    const L = state.layout;
    const name = h("input", { id: "plan-name", type: "text", value: L.name || "" });
    name.addEventListener("change", () => {
      const v = name.value.trim();
      if (v && v !== L.name) {
        change(() => (L.name = v));
        renderSelect();
      }
    });
    panel.replaceChildren(
      ...[
      h("h2", {}, "Plan settings"),
      h("label", { class: "prop prop-full" }, h("span", {}, "Name"), name),
      row(
        h("label", { class: "prop" }, h("span", {}, "Wall colour"), colorInput(L.wallColor || "#3a3d42", (v) => (L.wallColor = v.toLowerCase() === "#3a3d42" ? undefined : v), "plan-wall-color")),
        h("label", { class: "prop" }, h("span", {}, "Background"), colorInput(L.background || "#ffffff", (v) => (L.background = v.toLowerCase() === "#ffffff" ? undefined : v), "plan-bg")),
      ),
      L.wallColor || L.background ? h("div", { class: "prop-actions" }, btn("Reset colours", () => change(() => { delete L.wallColor; delete L.background; }))) : null,
      selectField("Snap grid", String(state.gridStep), { 1: "1 inch", 3: "3 inches", 6: "6 inches", 12: "1 foot" }, (v) => (state.gridStep = +v), "plan-grid", true),
      h("p", { class: "muted" }, "Click anything to move, resize or rotate it. Drag furniture in from the left."),
      h(
        "div",
        { class: "keys" },
        h("div", {}, h("b", {}, "Drag"), " move · ", h("b", {}, "handles"), " resize / rotate"),
        h("div", {}, h("b", {}, "R"), " rotate 90° · ", h("b", {}, "⌘D"), " duplicate"),
        h("div", {}, h("b", {}, "Delete"), " remove · ", h("b", {}, "⌘Z"), " undo"),
        h("div", {}, h("b", {}, "Arrows"), " nudge 1″ (Shift 1′)"),
        h("div", {}, h("b", {}, "Space-drag"), " or two fingers to pan"),
        h("div", {}, h("b", {}, "⌘ + scroll"), " or pinch to zoom"),
        h("div", {}, h("b", {}, "Alt/Option"), " while dragging: no snapping"),
        h("div", {}, h("b", {}, "W F D N T M"), " wall, floor, door, window, text, measure"),
      ),
      ].filter(Boolean),
    );
    return;
  }
  if (sel.length > 1) {
    const allLocked = sel.every((i) => i.locked);
    const tintable = sel.filter((i) => i.kind === "item");
    panel.replaceChildren(
      ...[
      h("h2", {}, `${sel.length} selected`),
      h(
        "div",
        { class: "prop-actions" },
        btn("Rotate 90°", () => rotateSelected(90)),
        btn("Duplicate", duplicate),
        btn("Bring to front", () => reorder("front")),
        btn("Send to back", () => reorder("back")),
        btn("Delete", removeSelected, "btn btn-danger"),
      ),
      h("h3", { class: "prop-sub" }, "Line up"),
      h(
        "div",
        { class: "prop-actions align-btns" },
        btn("Left", () => align("left")),
        btn("Centre", () => align("cx")),
        btn("Right", () => align("right")),
        btn("Top", () => align("top")),
        btn("Middle", () => align("cy")),
        btn("Bottom", () => align("bottom")),
        sel.length > 2 ? btn("Space across", () => distribute("x")) : null,
        sel.length > 2 ? btn("Space down", () => distribute("y")) : null,
      ),
      tintable.length
        ? h("label", { class: "prop prop-full" }, h("span", {}, "Tint the furniture"), colorInput(tintable[0].tint || "#ffffff", (v) => tintable.forEach((i) => (i.tint = v.toLowerCase() === "#ffffff" ? undefined : v))))
        : null,
      h("label", { class: "check" }, Object.assign(h("input", { type: "checkbox", checked: allLocked }), { onchange: (e) => change(() => sel.forEach((i) => (i.locked = e.target.checked || undefined))) }), " Lock all of these"),
      h("p", { class: "muted" }, "Drag any of them to move them together. Connected walls stretch to follow."),
      ].filter(Boolean),
    );
    return;
  }
  const it = sel[0];
  const title = it.kind === "item" ? CATALOG[it.type]?.name || "Furniture" : it.kind === "door" ? `${{ single: "Door", double: "Double door", sliding: "Sliding door", pocket: "Pocket door", opening: "Opening" }[it.style || "single"]}` : KIND_NAME[it.kind];
  const body = [h("h2", {}, title)];

  if (it.kind === "wall") {
    const L = Math.hypot(it.x2 - it.x1, it.y2 - it.y1);
    const ang = (Math.atan2(it.y2 - it.y1, it.x2 - it.x1) * 180) / Math.PI;
    body.push(
      row(
        lenField("Length", L, (v) => {
          const k = v / (L || 1);
          it.x2 = it.x1 + (it.x2 - it.x1) * k;
          it.y2 = it.y1 + (it.y2 - it.y1) * k;
        }),
        lenField("Thickness", it.t, (v) => (it.t = v), { min: 1 }),
      ),
      row(
        numField("Angle", norm(ang), (v) => {
          it.x2 = it.x1 + L * Math.cos(rad(v));
          it.y2 = it.y1 + L * Math.sin(rad(v));
        }, { suffix: " (°)" }),
      ),
      segField({ 5: "Interior 5″", 8: "Exterior 8″" }, String(it.t), (v) => (it.t = +v)),
      h("label", { class: "prop prop-full" }, h("span", {}, "Colour"), colorInput(it.color || state.layout.wallColor || "#3a3d42", (v) => (it.color = v), "prop-wall-color")),
      it.color ? h("div", { class: "prop-actions" }, btn("Use the plan's wall colour", () => change(() => delete it.color))) : null,
      h("p", { class: "muted" }, "Drag the square ends to reshape. Walls that meet at a corner move together; hold Alt/Option to pull one away."),
    );
  } else if (it.kind === "floor") {
    body.push(
      selectField("Material", it.material || "wood", Object.fromEntries(Object.entries(MATERIALS).map(([k, v]) => [k, v.label])), (v) => (it.material = v)),
      (it.material === "plain" || it.material === "carpet") &&
        h("label", { class: "prop prop-full" }, h("span", {}, "Colour"), colorInput(it.color || (it.material === "carpet" ? "#ddd6ca" : "#f1ede6"), (v) => (it.color = v))),
      it.material === "wood" && segField({ 0: "Planks across", 90: "Planks down" }, String(it.angle || 0), (v) => (it.angle = +v)),
      it.material !== "plain" &&
        row(
          numField("Pattern size", Math.round((it.scale || 1) * 100), (v) => (it.scale = Math.min(4, Math.max(0.25, v / 100)) === 1 ? undefined : Math.min(4, Math.max(0.25, v / 100))), { suffix: " (%)", step: 10, id: "prop-scale" }),
          it.material !== "wood" ? numField("Pattern angle", it.angle || 0, (v) => (it.angle = norm(v) || undefined), { suffix: " (°)", step: 15 }) : null,
        ),
      h("p", { class: "muted" }, "Drag the corners to reshape. Drag a + to add a corner. Alt/Option-click a corner to remove it."),
    );
  } else if (it.kind === "label") {
    const ta = h("textarea", { id: "prop-text", value: it.text || "" });
    ta.addEventListener("input", () => {
      beginChange();
      it.text = ta.value;
      draw();
    });
    ta.addEventListener("change", () => endChange());
    body.push(
      h("label", { class: "prop prop-full" }, h("span", {}, "Text"), ta),
      row(numField("Size", it.size || 9, (v) => (it.size = Math.max(2, v)), { step: 0.5 }), numField("Rotation", it.rot || 0, (v) => (it.rot = norm(v)), { suffix: " (°)" })),
      segField({ 400: "Regular", 500: "Medium", 600: "Bold" }, String(it.weight || 500), (v) => (it.weight = +v)),
      h("label", { class: "prop prop-full" }, h("span", {}, "Colour"), colorInput(it.color || "#2b2f36", (v) => (it.color = v))),
    );
  } else if (isOpening(it)) {
    body.push(row(lenField("Width", it.w, (v) => (it.w = v), { min: 6 }), lenField("Wall thickness", it.t || 5, (v) => (it.t = v), { min: 1 })));
    if (it.kind === "door") {
      body.push(
        segField({ single: "Single", double: "Double", sliding: "Sliding", pocket: "Pocket", opening: "Opening" }, it.style || "single", (v) => (it.style = v)),
        h("div", { class: "prop-actions" }, btn("Flip side (F)", () => flipDoor("side")), it.style === "single" || !it.style ? btn("Flip hinge (H)", () => flipDoor("hinge")) : null),
      );
    }
    body.push(row(numField("Rotation", it.rot || 0, (v) => (it.rot = norm(v)), { suffix: " (°)" })), h("p", { class: "muted" }, "Drag along a wall to slide it; it cuts its own gap. Drag the ends to change the width."));
  } else {
    const def = CATALOG[it.type] || {};
    body.push(
      selectField("Type", it.type, Object.fromEntries(Object.entries(CATALOG).map(([k, v]) => [k, v.name])), (v) => (it.type = v)),
      row(lenField("Width", it.w, (v) => (it.w = v)), lenField("Depth", it.h, (v) => (it.h = v))),
      row(numField("Rotation", it.rot || 0, (v) => (it.rot = norm(v)), { suffix: " (°)" }), h("label", { class: "prop" }, h("span", {}, "Mirror"), Object.assign(h("input", { type: "checkbox", checked: !!it.flip }), { onchange: (e) => change(() => (it.flip = e.target.checked || undefined)) }))),
      def.color ? h("label", { class: "prop prop-full" }, h("span", {}, "Colour"), colorInput(it.color || "#d8d4cc", (v) => (it.color = v))) : null,
      it.type === "stairs" ? row(numField("Steps", it.steps || Math.max(3, Math.round(it.h / 10.2)), (v) => (it.steps = Math.max(2, Math.min(40, Math.round(v)))), { id: "prop-steps" })) : null,
      row(
        h("label", { class: "prop" }, h("span", {}, "Tint"), colorInput(it.tint || "#ffffff", (v) => (it.tint = v.toLowerCase() === "#ffffff" ? undefined : v), "prop-tint")),
        numField("Opacity", Math.round((it.opacity ?? 1) * 100), (v) => (it.opacity = Math.max(5, Math.min(100, v)) >= 100 ? undefined : Math.max(5, Math.min(100, v)) / 100), { suffix: " (%)", step: 10, id: "prop-opacity" }),
      ),
      it.tint ? h("div", { class: "prop-actions" }, btn("Remove tint", () => change(() => delete it.tint))) : null,
      def.w && (it.w !== def.w || it.h !== def.h) ? h("div", { class: "prop-actions" }, btn(`Reset size (${fmtLen(def.w)} × ${fmtLen(def.h)})`, () => change(() => Object.assign(it, { w: def.w, h: def.h })))) : null,
    );
  }
  if (it.kind !== "wall" && it.kind !== "floor") {
    body.splice(1, 0, row(lenField("X", it.x, (v) => (it.x = v), { min: -1e6 }), lenField("Y", it.y, (v) => (it.y = v), { min: -1e6 })));
  }
  body.push(
    h("label", { class: "check" }, Object.assign(h("input", { id: "prop-lock", type: "checkbox", checked: !!it.locked }), { onchange: (e) => change(() => (it.locked = e.target.checked || undefined)) }), " Lock (can't be dragged by accident)"),
    h(
      "div",
      { class: "prop-actions" },
      it.kind !== "floor" && it.kind !== "wall" ? btn("Rotate 90°", () => rotateSelected(90)) : null,
      btn("Duplicate", duplicate),
      btn("Forward", () => reorder(1)),
      btn("Backward", () => reorder(-1)),
      btn("Delete", removeSelected, "btn btn-danger"),
    ),
  );
  panel.replaceChildren(...body.filter(Boolean));
}

function colorInput(value, onSet, id) {
  const input = h("input", { type: "color", value: toHex(value) });
  if (id) input.id = id;
  input.addEventListener("input", () => {
    beginChange();
    onSet(input.value);
    draw();
  });
  input.addEventListener("change", () => {
    endChange();
    renderProps();
  });
  return input;
}

function toHex(c) {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  const m = /rgb\((\d+),\s*(\d+),\s*(\d+)/.exec(c || "");
  return m ? "#" + m.slice(1).map((n) => (+n).toString(16).padStart(2, "0")).join("") : "#000000";
}

// Line up the selection by its bounding boxes.
function align(edge) {
  const sel = selected().filter((i) => !i.locked);
  if (sel.length < 2) return;
  const bs = sel.map((i) => ({ i, b: bounds(i, ctx) }));
  const X0 = Math.min(...bs.map((e) => e.b.x0));
  const X1 = Math.max(...bs.map((e) => e.b.x1));
  const Y0 = Math.min(...bs.map((e) => e.b.y0));
  const Y1 = Math.max(...bs.map((e) => e.b.y1));
  change(() => {
    for (const { i, b } of bs) {
      let dx = 0;
      let dy = 0;
      if (edge === "left") dx = X0 - b.x0;
      if (edge === "right") dx = X1 - b.x1;
      if (edge === "cx") dx = (X0 + X1) / 2 - (b.x0 + b.x1) / 2;
      if (edge === "top") dy = Y0 - b.y0;
      if (edge === "bottom") dy = Y1 - b.y1;
      if (edge === "cy") dy = (Y0 + Y1) / 2 - (b.y0 + b.y1) / 2;
      shiftItem(i, dx, dy);
    }
  });
}
// Even gaps between the selected things, left to right or top to bottom.
function distribute(axis) {
  const sel = selected().filter((i) => !i.locked);
  if (sel.length < 3) return;
  const lo = axis === "x" ? "x0" : "y0";
  const hi = axis === "x" ? "x1" : "y1";
  const bs = sel.map((i) => ({ i, b: bounds(i, ctx) })).sort((a, c) => a.b[lo] - c.b[lo]);
  const total = bs.reduce((s, e) => s + e.b[hi] - e.b[lo], 0);
  const gap = (Math.max(...bs.map((e) => e.b[hi])) - bs[0].b[lo] - total) / (bs.length - 1);
  change(() => {
    let at = bs[0].b[lo];
    for (const { i, b } of bs) {
      const d = at - b[lo];
      shiftItem(i, axis === "x" ? d : 0, axis === "y" ? d : 0);
      at += b[hi] - b[lo] + gap;
    }
  });
}
function shiftItem(i, dx, dy) {
  if (i.kind === "wall") {
    i.x1 += dx;
    i.x2 += dx;
    i.y1 += dy;
    i.y2 += dy;
  } else if (i.kind === "floor") i.points = i.points.map(([x, y]) => [x + dx, y + dy]);
  else {
    i.x += dx;
    i.y += dy;
  }
}

/* ---------- library ---------- */

const STRUCTURE = [
  { kind: "wall", name: "Wall", icon: "wall" },
  { kind: "door", type: "single", name: "Door" },
  { kind: "door", type: "double", name: "Double door" },
  { kind: "door", type: "sliding", name: "Sliding door" },
  { kind: "door", type: "opening", name: "Opening" },
  { kind: "window", name: "Window" },
  { kind: "floor", type: "wood", name: "Wood floor" },
  { kind: "floor", type: "tile", name: "Tile floor" },
  { kind: "floor", type: "porch", name: "Porch" },
  { kind: "floor", type: "carpet", name: "Carpet" },
  { kind: "label", name: "Text" },
];

function libraryEntries() {
  const groups = new Map([["Structure", STRUCTURE.slice()]]);
  for (const [type, def] of Object.entries(CATALOG)) {
    if (!groups.has(def.group)) groups.set(def.group, []);
    groups.get(def.group).push({ kind: "item", type, name: def.name });
  }
  return groups;
}

function iconFor(entry) {
  const c = h("canvas", { width: 128, height: 96 });
  const g = c.getContext("2d");
  g.translate(64, 48);
  if (entry.kind === "item") {
    const def = CATALOG[entry.type];
    const k = Math.min(110 / def.w, 80 / def.h);
    g.scale(k, k);
    drawItem(g, { kind: "item", type: entry.type, x: 0, y: 0, w: def.w, h: def.h, rot: 0 });
  } else {
    const k = 1.2;
    g.scale(k, k);
    const demo = { items: [] };
    if (entry.kind === "wall") demo.items.push({ kind: "wall", x1: -40, y1: 10, x2: 40, y2: 10, t: 8 }, { kind: "wall", x1: -40, y1: -25, x2: -40, y2: 10, t: 8 });
    else if (entry.kind === "door" || entry.kind === "window") {
      demo.items.push({ kind: "wall", x1: -48, y1: 18, x2: 48, y2: 18, t: 7 });
      demo.items.push(entry.kind === "door" ? { kind: "door", style: entry.type, x: 0, y: 18, w: entry.type === "single" || entry.type === "opening" ? 34 : 52, t: 7, rot: 0, side: -1 } : { kind: "window", x: 0, y: 18, w: 52, t: 7, rot: 0 });
    } else if (entry.kind === "floor") demo.items.push({ kind: "floor", material: entry.type, points: [[-48, -32], [48, -32], [48, 32], [-48, 32]] });
    else demo.items.push({ kind: "label", text: "Aa", x: 0, y: 0, size: 26 });
    drawLayout(g, demo);
  }
  return c;
}

function renderLibrary(filter = "") {
  const q = filter.trim().toLowerCase();
  const out = [];
  for (const [group, list] of libraryEntries()) {
    const shown = list.filter((e) => !q || e.name.toLowerCase().includes(q) || group.toLowerCase().includes(q));
    if (!shown.length) continue;
    out.push(
      h(
        "div",
        { class: "lib-group" },
        h("h3", {}, group),
        h(
          "div",
          { class: "lib-grid" },
          ...shown.map((e) => {
            const b = h("button", { type: "button", class: "lib-item", draggable: true, title: `Add ${e.name.toLowerCase()} (or drag it onto the plan)` }, iconFor(e), e.name);
            b.addEventListener("click", () => {
              if (e.kind === "wall") return setTool("wall");
              if (state.tool !== "select") setTool("select");
              addAt(e.kind, e.type, viewCenter());
              renderProps();
            });
            b.addEventListener("dragstart", (ev) => ev.dataTransfer.setData("text/x-layout", JSON.stringify({ kind: e.kind, type: e.type })));
            return b;
          }),
        ),
      ),
    );
  }
  $("#library").replaceChildren(...out);
}
$("#lib-search").addEventListener("input", (e) => renderLibrary(e.target.value));

/* ---------- loading and saving ---------- */

function blankLayout(id, name) {
  return {
    id,
    name,
    items: [
      { id: uid(), kind: "floor", material: "wood", points: [[0, 0], [240, 0], [240, 180], [0, 180]] },
      { id: uid(), kind: "wall", x1: 0, y1: 0, x2: 240, y2: 0, t: 8 },
      { id: uid(), kind: "wall", x1: 240, y1: 0, x2: 240, y2: 180, t: 8 },
      { id: uid(), kind: "wall", x1: 240, y1: 180, x2: 0, y2: 180, t: 8 },
      { id: uid(), kind: "wall", x1: 0, y1: 180, x2: 0, y2: 0, t: 8 },
    ],
  };
}

// The website's own plans ship with the builder (admin/layouts/seeds/); a saved copy in the repo replaces one.
let seeds = [];
async function loadList() {
  const [{ layouts }, s] = await Promise.all([api("GET", "/layouts"), fetch("/admin/layouts/seeds/index.json").then((r) => (r.ok ? r.json() : []))]);
  seeds = s;
  const saved = new Map(layouts.map((l) => [l.id, l]));
  state.list = [...seeds.map((l) => saved.get(l.id) || l), ...layouts.filter((l) => !seeds.some((x) => x.id === l.id))];
  renderSelect();
}
const isSeed = (id) => seeds.some((s) => s.id === id);

function renderSelect() {
  const s = $("#layout-select");
  const names = new Map(state.list.map((l) => [l.id, l.name]));
  if (state.id && !names.has(state.id)) names.set(state.id, state.layout?.name || state.id);
  s.replaceChildren(...[...names].map(([id, name]) => h("option", { value: id, selected: id === state.id }, `${name}${hasDraft(id) && id !== state.id ? " •" : ""}`)));
}
const hasDraft = (id) => {
  try {
    return !!localStorage.getItem(draftKey(id));
  } catch {
    return false;
  }
};

async function open(id) {
  if (id === state.id) return;
  let layout;
  let version = null;
  try {
    const res = await api("GET", `/layout?id=${encodeURIComponent(id)}`);
    layout = res.layout;
    version = res.version;
  } catch (err) {
    if (err.status !== 404) throw err;
    if (isSeed(id)) {
      const r = await fetch(`/admin/layouts/seeds/${id}.json`);
      if (r.ok) layout = await r.json();
    }
  }
  let draftLayout = null;
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(id)) || "null");
    if (d && d.layout) draftLayout = d;
  } catch {}
  if (!layout && !draftLayout) return toast("That plan couldn't be found.");
  state.id = id;
  state.saved = layout ? JSON.stringify(layout) : "";
  state.version = version;
  state.layout = draftLayout ? draftLayout.layout : layout;
  if (draftLayout && layout && draftLayout.version !== version) toast("Someone saved this plan since you last edited it here. Your unsaved changes are shown; use ⋯ → Discard to see theirs.");
  for (const it of state.layout.items) it.id ||= uid();
  state.undo = [];
  state.redo = [];
  state.sel.clear();
  try {
    localStorage.setItem("luttrell-layout-last", id);
  } catch {}
  traceImg = null;
  if (state.layout.trace?.src) {
    traceImg = new Image();
    traceImg.onload = draw;
    traceImg.src = `/${state.layout.trace.src}`;
  }
  $("#trace").parentElement.hidden = !state.layout.trace;
  $("#delete-act").textContent = isSeed(id) ? "Reset to the website's original…" : "Delete this plan…";
  renderSelect();
  renderProps();
  updateSaveState();
  fit();
}

async function save() {
  if (!state.layout) return;
  const btnEl = $("#save");
  btnEl.disabled = true;
  $("#save-state").textContent = "Saving…";
  try {
    const res = await api("POST", "/layout", { id: state.id, layout: state.layout, baseVersion: state.version, editor: state.editor });
    state.version = res.version;
    state.saved = JSON.stringify(state.layout);
    saveDraft();
    if (!state.list.some((l) => l.id === state.id)) state.list.push({ id: state.id, name: state.layout.name });
    else state.list.find((l) => l.id === state.id).name = state.layout.name;
    renderSelect();
    toast("Saved. Everyone with the editor password sees this version now.");
  } catch (err) {
    if (err.status === 409) {
      const ok = await dialog({
        title: "Someone else saved this plan",
        body: h("p", {}, "This plan was changed by someone else while you were working. Save yours over theirs, or cancel and use ⋯ → Discard to load their version."),
        ok: "Save mine anyway",
        cancel: "Cancel",
      });
      if (ok) {
        state.version = err.data?.version ?? null;
        btnEl.disabled = false;
        return save();
      }
    } else if (!err.quiet) toast(err.message);
  } finally {
    updateSaveState();
  }
}

function slug(name) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "plan"
  );
}
function freshId(name) {
  const base = slug(name);
  let id = base;
  let n = 2;
  const taken = new Set(state.list.map((l) => l.id));
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

async function ask(title, label, value) {
  const input = h("input", { type: "text", value });
  const ok = await dialog({ title, body: h("label", { class: "field" }, h("span", { class: "field-label" }, label), input), ok: "OK", cancel: "Cancel", focus: input });
  return ok ? input.value.trim() : null;
}

async function layoutMenu(act) {
  $("#layout-menu").hidden = true;
  if (act === "new" || act === "duplicate") {
    const name = await ask(act === "new" ? "New floor plan" : "Duplicate floor plan", "Name", act === "new" ? "New plan" : `${state.layout.name} copy`);
    if (!name) return;
    const id = freshId(name);
    const layout = act === "new" ? blankLayout(id, name) : { ...clone(state.layout), id, name };
    try {
      localStorage.setItem(draftKey(id), JSON.stringify({ version: null, layout }));
    } catch {}
    state.list.push({ id, name });
    await open(id);
    toast("Created. Press Save to keep it for everyone.");
  } else if (act === "rename") {
    const name = await ask("Rename floor plan", "Name", state.layout.name);
    if (!name) return;
    change(() => (state.layout.name = name));
    renderSelect();
  } else if (act === "revert") {
    if (!state.saved) return toast("This plan has never been saved.");
    change(() => (state.layout = JSON.parse(state.saved)));
    try {
      localStorage.removeItem(draftKey(state.id));
    } catch {}
    updateSaveState();
    fit();
  } else if (act === "export-json") {
    download(new Blob([JSON.stringify(state.layout, null, 2)], { type: "application/json" }), `${state.id}.json`);
  } else if (act === "import") {
    $("#import-file").click();
  } else if (act === "delete") {
    const seed = isSeed(state.id);
    const ok = await dialog({
      title: seed ? `Reset “${state.layout.name}” to the original?` : `Delete “${state.layout.name}”?`,
      body: h(
        "p",
        {},
        seed
          ? "This throws away every saved change to this plan, for everyone, and starts again from the drawing the website had when the builder was added. The website's image is not changed."
          : "This removes the plan from the builder for everyone. The website's floor plan image is not changed.",
      ),
      ok: seed ? "Reset" : "Delete",
      cancel: "Cancel",
      danger: true,
    });
    if (!ok) return;
    try {
      if (state.version) await api("POST", "/layout/delete", { id: state.id, baseVersion: state.version, editor: state.editor });
      localStorage.removeItem(draftKey(state.id));
      if (seed) {
        const id = state.id;
        state.id = null;
        await loadList();
        return open(id);
      }
      state.list = state.list.filter((l) => l.id !== state.id);
      state.id = null;
      if (state.list.length) await open(state.list[0].id);
      else layoutMenu("new");
    } catch (err) {
      if (!err.quiet) toast(err.message);
    }
  }
}
$("#layout-menu-btn").addEventListener("click", () => ($("#layout-menu").hidden = !$("#layout-menu").hidden));
document.addEventListener("click", (e) => {
  if (!e.target.closest("#layout-menu, #layout-menu-btn")) $("#layout-menu").hidden = true;
});
$("#layout-menu").addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act) layoutMenu(act);
});
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.items)) throw new Error();
    change(() => {
      state.layout.items = data.items.map((i) => ({ ...i, id: i.id || uid() }));
      if (data.trace) state.layout.trace = data.trace;
    });
    fit();
  } catch {
    toast("That file isn't a floor plan JSON.");
  }
});
$("#layout-select").addEventListener("change", (e) => open(e.target.value).catch((err) => toast(err.message)));

/* ---------- export ---------- */

function download(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));

$("#export-png").addEventListener("click", async () => {
  state.sel.clear();
  await document.fonts.ready;
  const c = renderToCanvas(state.layout, { ppi: 104 / 12, margin: 7 });
  download(await toBlob(c, "image/png"), `${state.id}.png`);
  renderProps();
  draw();
});

async function useOnSite() {
  await document.fonts.ready;
  let content;
  try {
    content = (await api("GET", "/content")).content;
  } catch (err) {
    if (!err.quiet) toast(err.message);
    return;
  }
  const slots = [];
  content.rooms.plans.forEach((p, i) => {
    for (const key of ["image", "image2"]) if (p[key]) slots.push({ slot: `${i}.${key}`, src: p[key].src, label: `${p.name}${p.image2 ? (key === "image" ? " · first drawing" : " · second drawing") : ""}` });
  });
  const target = state.layout.target;
  const guess = slots.find((s) => target && new RegExp(`^assets/floorplans/${target}(-[a-z0-9]+)?\\.(webp|png)$`).test(s.src)) || null;
  // Website images are at most 1800 px wide, the same as the drawings there now.
  const c = renderToCanvas(state.layout, { ppi: 52 / 12, margin: 7, maxWidth: 1800 });
  let blob = await toBlob(c, "image/webp", 0.9);
  let ext = "webp";
  if (!blob || blob.type !== "image/webp") {
    blob = await toBlob(c, "image/png");
    ext = "png";
  }
  const url = URL.createObjectURL(blob);
  const picker = h(
    "select",
    { class: "slot-select" },
    ...slots.map((s) => h("option", { value: s.slot, selected: guess ? s === guess : s === slots[0] }, s.label)),
  );
  const ok = await dialog({
    title: "Use this drawing on the website",
    body: h(
      "div",
      {},
      h("img", { class: "site-preview", src: url, alt: "" }),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "Replace the floor plan image for"), picker),
      h(
        "p",
        { class: "muted" },
        `${c.width} × ${c.height} px. It goes live on the website in about a minute and shows up in the website editor's History, so it can be undone. This plan is saved too.`,
      ),
    ),
    ok: "Put it on the website",
    cancel: "Cancel",
  });
  URL.revokeObjectURL(url);
  if (!ok) return;
  const slot = picker.value;
  if (!slot) return;
  const base64 = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(",")[1]);
    fr.readAsDataURL(blob);
  });
  const s = slots.find((x) => x.slot === slot);
  try {
    $("#use-on-site").disabled = true;
    toast("Putting it on the website…");
    const res = await api("POST", "/layout/publish", {
      id: state.id,
      layout: state.layout,
      baseVersion: state.version,
      editor: state.editor,
      slot,
      expectSrc: s.src,
      image: { base64, ext, width: c.width, height: c.height },
    });
    state.layout.target = res.target;
    state.version = res.version;
    state.saved = JSON.stringify(state.layout);
    saveDraft();
    toast("Done. The website will show the new drawing in about a minute.");
  } catch (err) {
    if (err.status === 409) toast("Someone changed the website or this plan just now. Reload the page and try again.");
    else if (!err.quiet) toast(err.message);
  } finally {
    $("#use-on-site").disabled = false;
  }
}
$("#use-on-site").addEventListener("click", useOnSite);

/* ---------- toolbar ---------- */

document.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
$("#undo").addEventListener("click", undo);
$("#redo").addEventListener("click", redo);
$("#save").addEventListener("click", save);
$("#zoom-fit").addEventListener("click", fit);
$("#zoom-in").addEventListener("click", () => zoomAt(1.25, canvas.clientWidth / 2, canvas.clientHeight / 2));
$("#zoom-out").addEventListener("click", () => zoomAt(0.8, canvas.clientWidth / 2, canvas.clientHeight / 2));
$("#snap").addEventListener("change", (e) => (state.snap = e.target.checked));
$("#show-dims").addEventListener("change", (e) => {
  state.dims = e.target.checked;
  draw();
});
$("#trace").addEventListener("change", (e) => {
  state.trace = e.target.checked;
  draw();
});
new ResizeObserver(resize).observe($("#canvas-wrap"));
// Alt/Option-click a floor corner removes it.
canvas.addEventListener(
  "pointerdown",
  (e) => {
    if (!e.altKey || state.tool !== "select") return;
    const one = selected().length === 1 ? selected()[0] : null;
    if (one?.kind !== "floor" || one.points.length <= 3) return;
    const hd = handleAt(toWorldPt(e));
    if (hd?.kind === "vertex") {
      e.stopImmediatePropagation();
      change(() => one.points.splice(hd.i, 1));
    }
  },
  { capture: true },
);

window.addEventListener("beforeunload", (e) => {
  if (state.layout && JSON.stringify(state.layout) !== state.saved) {
    saveDraft();
    e.preventDefault();
  }
});

/* ---------- dialogs, toasts ---------- */

function dialog({ title, body, ok = "OK", cancel, danger, focus }) {
  return new Promise((resolve) => {
    const d = $("#dialog");
    const done = (v) => {
      d.close();
      resolve(v);
    };
    d.replaceChildren(
      h("h2", {}, title),
      h("div", { class: "dialog-body" }, body),
      h(
        "div",
        { class: "dialog-actions" },
        cancel ? h("button", { type: "button", class: "btn", onclick: () => done(false) }, cancel) : null,
        h("button", { type: "button", class: `btn ${danger ? "btn-danger-solid" : "primary"}`, onclick: () => done(true) }, ok),
      ),
    );
    d.onkeydown = (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT") {
        e.preventDefault();
        done(true);
      }
    };
    d.oncancel = () => resolve(false);
    d.showModal();
    if (focus) setTimeout(() => focus.select(), 0);
  });
}

let toastTimer;
function toast(text, { action, onAction } = {}) {
  const t = $("#toast");
  t.replaceChildren(h("span", {}, text), ...(action ? [h("button", { type: "button", onclick: () => ((t.hidden = true), onAction()) }, action)] : []));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action ? 7000 : 4500);
}

/* ---------- sign-in and start-up ---------- */

function showScreen(id) {
  for (const s of ["signin", "who", "app"]) $(`#${s}`).hidden = s !== id;
}
function showSignIn(message) {
  showScreen("signin");
  $("#signin-error").textContent = message || "";
  setTimeout(() => $("#password").focus(), 0);
}
function showWho(editors) {
  showScreen("who");
  $("#who-list").replaceChildren(
    ...editors.map((name) =>
      h("button", { class: "who-btn", type: "button", onclick: () => {
        state.editor = name;
        localStorage.setItem("luttrell-editor-name", name);
        start();
      } }, name),
    ),
  );
}

async function start() {
  showScreen("app");
  $("#who-name").textContent = state.editor;
  renderLibrary();
  resize();
  await loadList();
  let last = null;
  try {
    last = localStorage.getItem("luttrell-layout-last");
  } catch {}
  const first = state.list.find((l) => l.id === last) || state.list[0];
  if (first) await open(first.id);
  else await layoutMenu("new");
  setTool("select");
}

async function boot() {
  loadSprites("/admin/layouts/sprites/").then(draw);
  document.fonts?.load('500 12px "Inter"').then(draw).catch(() => {});
  try {
    const s = await api("GET", "/session");
    state.editors = s.editors;
    if (state.editor && s.editors.includes(state.editor)) await start();
    else showWho(s.editors);
  } catch (err) {
    if (!err.quiet) showSignIn(err.status === 503 ? "The editor isn't set up yet." : err.message);
  }
}

$("#signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = $("#signin-btn");
  b.disabled = true;
  $("#signin-error").textContent = "";
  try {
    await api("POST", "/login", { password: $("#password").value });
    $("#password").value = "";
    await boot();
  } catch (err) {
    $("#signin-error").textContent = err.message;
  } finally {
    b.disabled = false;
  }
});

// for the end-to-end test
window.__lbState = () => state;
window.__lbView = () => state.view;

boot();
