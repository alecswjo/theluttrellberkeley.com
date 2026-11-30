// End-to-end test of the floor plan builder (/admin/layouts/) against tests/fake-backend.mjs.
// Needs: fake backend on :8899 and `wrangler pages dev . --port 8788` with the test .dev.vars (see README).
// Usage: node tests/layouts-e2e.mjs <playwright index.mjs path> <screenshot dir> [password]

const [pwPath, shotDir, password = "local-test-password"] = process.argv.slice(2);
const { chromium } = await import(pwPath);

const BASE = "http://localhost:8788";
const FAKE = "http://127.0.0.1:8899";
let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? "  ok" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
};
const state = () => fetch(`${FAKE}/test/state`).then((r) => r.json());
const file = (path) => fetch(`${FAKE}/test/file?path=${encodeURIComponent(path)}`).then((r) => (r.ok ? r.text() : null));

await fetch(`${FAKE}/test/reset`, { method: "POST" });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/401|Failed to load resource/.test(m.text()) && errors.push(m.text()));
const shot = (name) => page.screenshot({ path: `${shotDir}/layouts-${name}.png` });
const lb = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__lbState().layout)));
const screen = (x, y) =>
  page.evaluate(([x, y]) => {
    const r = document.querySelector("#canvas").getBoundingClientRect();
    const v = window.__lbView();
    return { x: r.left + x * v.scale + v.ox, y: r.top + y * v.scale + v.oy };
  }, [x, y]);

// --- sign in ---
await page.goto(`${BASE}/admin/layouts/`);
await page.fill("#password", password);
await page.click("#signin-btn");
await page.click("text=Alec");
await page.waitForFunction(() => window.__lbState().layout);
await page.evaluate(() => document.fonts.ready);
const ids = await page.$$eval("#layout-select option", (o) => o.map((x) => x.value));
check(ids.length === 6 && ids.includes("layout-1") && ids.includes("luttrell-house-2"), "all six website plans are listed");
check((await page.textContent("#save-state")).includes("Saved"), "a freshly opened plan has nothing unsaved");
await shot("open");

// --- move a bed ---
let L = await lb();
const bed = L.items.find((i) => i.type === "bed-full");
let p = await screen(bed.x, bed.y);
await page.mouse.click(p.x, p.y);
check((await page.textContent("#props h2")) === "Full bed", "clicking a bed selects it");
await page.mouse.move(p.x, p.y);
await page.mouse.down();
const to = await screen(bed.x + 24, bed.y + 12);
await page.mouse.move(to.x, to.y, { steps: 10 });
await page.mouse.up();
L = await lb();
let moved = L.items.find((i) => i.id === bed.id);
check(Math.abs(moved.x - bed.x - 24) < 7 && Math.abs(moved.y - bed.y - 12) < 7, "dragging moves the bed about 2 ft right and 1 ft down");
await page.keyboard.press("r");
check((await lb()).items.find((i) => i.id === bed.id).rot === (bed.rot + 90) % 360, "R rotates it 90°");

// --- resize from the panel ---
await page.fill("#props .prop:has-text('Width') input", "5'");
await page.press("#props .prop:has-text('Width') input", "Enter");
check((await lb()).items.find((i) => i.id === bed.id).w === 60, "typing 5' sets the width to 60 inches");

// --- add furniture from the library ---
const before = (await lb()).items.length;
await page.click(".lib-item:has-text('Armchair')");
check((await lb()).items.length === before + 1 && (await page.textContent("#props h2")) === "Armchair", "clicking the library adds and selects it");
await page.keyboard.press("Delete");
check((await lb()).items.length === before, "Delete removes it");
await page.keyboard.press("Control+z");
check((await lb()).items.length === before + 1, "undo brings it back");

// --- draw a wall, then put a door on it ---
await page.keyboard.press("w");
const a = await screen(30, 220);
const b = await screen(102, 220);
await page.mouse.click(a.x, a.y);
await page.mouse.click(b.x, b.y);
await page.keyboard.press("Escape");
L = await lb();
const wall = L.items.filter((i) => i.kind === "wall").at(-1);
check(wall && wall.y1 === wall.y2 && Math.abs(wall.x2 - wall.x1 - 72) < 2, "the wall tool draws a straight 6 ft wall");
await page.keyboard.press("d");
const c = await screen(66, 221);
await page.mouse.click(c.x, c.y);
L = await lb();
const door = L.items.filter((i) => i.kind === "door").at(-1);
check(door && Math.abs(door.y - 220) < 0.01 && door.t === wall.t && door.rot % 180 === 0, "a door clicked onto a wall snaps into it");
await page.keyboard.press("f");
check((await lb()).items.find((i) => i.id === door.id).side === -1, "F flips which way the door opens");
await shot("edited");

// --- dragging a wall stretches the walls joined to it ---
L = await lb();
const outer = L.items.filter((i) => i.kind === "wall").find((w) => w.x1 === w.x2 && Math.max(w.y1, w.y2) - Math.min(w.y1, w.y2) > 200);
const joined = L.items.filter((w) => w.kind === "wall" && w.id !== outer.id && ((w.x1 === outer.x1 && (w.y1 === outer.y1 || w.y1 === outer.y2)) || (w.x2 === outer.x1 && (w.y2 === outer.y1 || w.y2 === outer.y2))));
p = await screen(outer.x1, (outer.y1 + outer.y2) / 2);
await page.mouse.click(p.x, p.y);
await page.mouse.move(p.x, p.y);
await page.mouse.down();
const p2 = await screen(outer.x1 + 12, (outer.y1 + outer.y2) / 2);
await page.mouse.move(p2.x, p2.y, { steps: 6 });
await page.mouse.up();
L = await lb();
const outer2 = L.items.find((i) => i.id === outer.id);
const joined2 = joined.map((j) => L.items.find((i) => i.id === j.id));
check(outer2.x1 === outer.x1 + 12, "a wall drags 1 ft sideways");
check(joined.length > 0 && joined2.every((j) => j.x1 === outer2.x1 || j.x2 === outer2.x1), "walls joined to it stretch to stay connected");

// --- save ---
await page.click("#save");
await page.waitForFunction(() => document.querySelector("#save-state").textContent === "Saved");
let s = await state();
check(s.commits[0].message.startsWith("Floor plan saved by Alec: Type 1"), "Save makes one commit credited to the editor");
const saved = JSON.parse(await file("layouts/layout-1.json"));
check(saved.items.some((i) => i.id === door.id), "the saved file has the new door");

// --- use it on the website ---
await page.click("#use-on-site");
await page.waitForSelector("dialog .slot-select");
check((await page.$eval("dialog .slot-select", (e) => e.value)) === "0.image", "the dialog picks the Type 1 image for the Type 1 plan");
await shot("use-on-site");
await page.click("dialog .btn.primary");
await page.waitForFunction(() => /Done/.test(document.querySelector("#toast").textContent), null, { timeout: 15000 });
s = await state();
const img = s.content.rooms.plans[0].image;
check(/^assets\/floorplans\/layout-1-[a-z0-9]+\.(webp|png)$/.test(img.src), "content.json points Type 1 at the new drawing");
check(s.commits[0].files.includes(img.src) && s.indexHtml.includes(img.src), "the image is committed and index.html is rebuilt with it");
check(s.content.rooms.plans[4].image2?.src === "assets/floorplans/luttrell-house-2.webp", "the House's second drawing is kept");
check(JSON.parse(await file("layouts/layout-1.json")).target === "layout-1", "the saved plan remembers which drawing it is for");
check(s.notifications.some((n) => n.subject === "Website updated by Alec"), "the 'website updated' email is sent");

// --- reload: the saved plan comes back, nothing unsaved ---
await page.reload();
await page.waitForFunction(() => window.__lbState().layout);
check((await page.textContent("#save-state")).includes("Saved"), "after reloading, the plan has no unsaved changes");
check((await lb()).items.some((i) => i.id === door.id), "after reloading, the new door is still there");

// --- reset a website plan back to the original ---
await page.click("#layout-menu-btn");
await page.click("[data-act=delete]");
await page.click("dialog .btn-danger-solid");
await page.waitForFunction(() => window.__lbState().id === "layout-1" && !window.__lbState().version);
check(!(await lb()).items.some((i) => i.id === door.id) && !(await file("layouts/layout-1.json")), "Reset removes the saved copy and brings back the original drawing");

// --- a new blank plan ---
page.once("dialog", () => {});
await page.click("#layout-menu-btn");
await page.click("[data-act=new]");
await page.fill("dialog input", "Studio idea");
await page.click("dialog .btn.primary");
await page.waitForFunction(() => window.__lbState().id === "studio-idea");
check((await page.textContent("#save-state")).includes("Not saved"), "a new plan starts unsaved");
await page.click("#save");
await page.waitForFunction(() => document.querySelector("#save-state").textContent === "Saved");
check(!!(await file("layouts/studio-idea.json")), "saving a new plan adds layouts/studio-idea.json");

// --- customization on the new plan ---
const setColor = (sel, v) =>
  page.$eval(sel, (e, v) => {
    e.value = v;
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
  }, v);
const field = (label) => `#props .prop:has(> span:text-is("${label}")) input`;
const setField = async (label, v) => {
  await page.fill(field(label), String(v));
  await page.press(field(label), "Enter");
};
const sel1 = async () => {
  const id = await page.evaluate(() => [...window.__lbState().sel][0]);
  return (await lb()).items.find((i) => i.id === id);
};
const addLib = async (name, x, y) => {
  await page.click(`.lib-item:has-text("${name}")`);
  if (x != null) {
    await setField("X", `${x}"`);
    await setField("Y", `${y}"`);
  }
  return sel1();
};
await page.keyboard.press("Escape");
await setColor("#plan-wall-color", "#7a2e2e");
await setColor("#plan-bg", "#fbf7ef");
L = await lb();
check(L.wallColor === "#7a2e2e" && L.background === "#fbf7ef", "plan settings set the wall and background colours");
await page.selectOption("#plan-grid", "12");
check((await page.evaluate(() => window.__lbState().gridStep)) === 12, "the snap grid can be set to 1 ft");
await page.selectOption("#plan-grid", "1");

const counter = await addLib("Counter", 60, 60);
const sink = await addLib("Kitchen sink", 60, 60);
const chair = await addLib("Dining chair", 135, 45);
const table = await addLib("Round table", 150, 60);
const click = async (x, y) => {
  const q = await screen(x, y);
  await page.mouse.click(q.x, q.y);
  return sel1();
};
check((await click(60, 60)).id === sink.id, "clicking a sink on a counter selects the sink");
check((await click(80, 66)).id === counter.id, "clicking the counter beside it selects the counter");
check((await click(60, 60)).id === sink.id, "with the counter selected, clicking the sink still selects the sink");
check((await click(135, 45)).id === chair.id, "a chair in the corner of a round table's box is the chair, not the table");
check((await click(150, 60)).id === table.id, "the table itself is still the table");

await setColor("#prop-tint", "#4a7bd0");
await setField("Opacity (%)", 50);
let t2 = (await lb()).items.find((i) => i.id === table.id);
check(t2.tint === "#4a7bd0" && t2.opacity === 0.5, "furniture takes a tint colour and opacity");
await page.keyboard.down("Shift");
await click(135, 45);
await page.keyboard.up("Shift");
await page.click("#props .align-btns button:has-text('Left')");
L = await lb();
const bx = (i) => (i.type === "table-round" ? i.x - i.w / 2 : i.x - i.w / 2);
check(Math.abs(bx(L.items.find((i) => i.id === table.id)) - bx(L.items.find((i) => i.id === chair.id))) < 0.01, "Line up › Left aligns two things' left edges");

await page.keyboard.press("Escape");
await addLib("Stairs", 220, 80);
await setField("Steps", 8);
check((await sel1()).steps === 8, "stairs take a number of steps");
await page.check("#prop-lock");
const st = await sel1();
let q1 = await screen(st.x, st.y);
await page.mouse.move(q1.x, q1.y);
await page.mouse.down();
await page.mouse.move(q1.x + 80, q1.y, { steps: 5 });
await page.mouse.up();
check((await sel1()).locked && (await sel1()).x === st.x, "a locked item can't be dragged");

await page.keyboard.press("Escape");
await page.click(".lib-item:has-text('Tile floor')");
await setField("Pattern size (%)", 200);
check((await sel1()).scale === 2, "floor patterns can be scaled");

await page.keyboard.press("w");
const w1 = await screen(0, 150);
const w2 = await screen(96, 150);
await page.mouse.click(w1.x, w1.y);
await page.mouse.click(w2.x, w2.y);
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");
await click(48, 150);
await setColor("#prop-wall-color", "#2e5e3a");
check((await sel1()).color === "#2e5e3a", "a single wall can have its own colour");
await shot("customized");

await page.click("#save");
await page.waitForFunction(() => document.querySelector("#save-state").textContent === "Saved");
const sv = JSON.parse(await file("layouts/studio-idea.json"));
check(
  sv.wallColor === "#7a2e2e" && sv.background === "#fbf7ef" && sv.items.some((i) => i.tint === "#4a7bd0" && i.opacity === 0.5) && sv.items.some((i) => i.steps === 8 && i.locked) && sv.items.some((i) => i.scale === 2) && sv.items.some((i) => i.kind === "wall" && i.color === "#2e5e3a"),
  "every customization is kept when the plan is saved",
);

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
