// Floor plan builder files: layouts/<id>.json in the repo. Checks a submitted plan and keeps only known fields.

import { InvalidContent } from "./validate.js";

export const LAYOUT_DIR = "layouts";
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_ITEMS = 3000;
const MAX_BYTES = 900 * 1024;

export function layoutId(id) {
  if (typeof id !== "string" || !ID.test(id)) throw new InvalidContent("That plan name isn't valid");
  return id;
}
export const layoutPath = (id) => `${LAYOUT_DIR}/${layoutId(id)}.json`;

const num = (v, path) => {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e6) throw new InvalidContent(`${path} is not a number`);
  return Math.round(v * 1000) / 1000;
};
const str = (v, path, max = 500) => {
  if (typeof v !== "string" || v.length > max) throw new InvalidContent(`${path} is not valid text`);
  return v;
};
const color = (v, path) => {
  if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) throw new InvalidContent(`${path} is not a colour`);
  return v;
};
const word = (v, path) => {
  if (typeof v !== "string" || !/^[a-z0-9-]{1,40}$/.test(v)) throw new InvalidContent(`${path} is not valid`);
  return v;
};

// field -> checker; fields not listed are dropped.
const FIELDS = {
  id: (v, p) => str(v, p, 40),
  x: num,
  y: num,
  x1: num,
  y1: num,
  x2: num,
  y2: num,
  w: num,
  h: num,
  t: num,
  rot: num,
  size: num,
  angle: num,
  weight: num,
  steps: num,
  scale: num,
  opacity: num,
  side: num,
  type: word,
  style: word,
  material: word,
  hinge: word,
  align: word,
  text: (v, p) => str(v, p, 300),
  color,
  tint: color,
  flip: (v) => Boolean(v),
  locked: (v) => Boolean(v),
  cap: (v) => Boolean(v),
  points: (v, p) => {
    if (!Array.isArray(v) || v.length < 3 || v.length > 200) throw new InvalidContent(`${p} needs 3 to 200 corners`);
    return v.map((pt, i) => {
      if (!Array.isArray(pt) || pt.length !== 2) throw new InvalidContent(`${p}.${i} is not a point`);
      return [num(pt[0], p), num(pt[1], p)];
    });
  },
};
const KINDS = new Set(["wall", "door", "window", "floor", "item", "label"]);

export function validateLayout(layout, id) {
  if (!layout || typeof layout !== "object" || !Array.isArray(layout.items)) throw new InvalidContent("That isn't a floor plan");
  if (layout.items.length > MAX_ITEMS) throw new InvalidContent("The plan has too many things in it");
  const out = { id, name: str(layout.name || id, "name", 80) };
  if (layout.target) out.target = layoutId(layout.target);
  if (layout.wallColor) out.wallColor = color(layout.wallColor, "wallColor");
  if (layout.background) out.background = color(layout.background, "background");
  if (layout.trace) {
    const t = layout.trace;
    if (typeof t.src !== "string" || !/^assets\/[A-Za-z0-9._/-]+\.(webp|png|jpe?g)$/.test(t.src) || t.src.includes("..")) throw new InvalidContent("trace is not valid");
    out.trace = { src: t.src, x: num(t.x, "trace.x"), y: num(t.y, "trace.y"), w: num(t.w, "trace.w"), h: num(t.h, "trace.h") };
  }
  out.items = layout.items.map((it, i) => {
    if (!it || !KINDS.has(it.kind)) throw new InvalidContent(`items.${i} is not a known kind of thing`);
    const clean = { kind: it.kind };
    for (const [k, check] of Object.entries(FIELDS)) if (it[k] !== undefined && it[k] !== null) clean[k] = check(it[k], `items.${i}.${k}`);
    return clean;
  });
  const text = `${JSON.stringify(out, null, 1)}\n`;
  if (text.length > MAX_BYTES) throw new InvalidContent("The plan is too large to save");
  return { layout: out, text };
}

// A plan image going onto the website.
export function validatePlanImage(image) {
  if (!image || typeof image.base64 !== "string" || !["webp", "png"].includes(image.ext)) throw new InvalidContent("The image is not valid");
  if (image.base64.length * 0.75 > 12 * 1024 * 1024) throw new InvalidContent("The image is too large");
  const width = Number(image.width);
  const height = Number(image.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 50 || height < 50 || width > 6000 || height > 6000)
    throw new InvalidContent("The image size is not valid");
  return { base64: image.base64, ext: image.ext, width, height };
}
