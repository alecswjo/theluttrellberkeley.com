# theluttrellberkeley.com

One-page site for The Luttrell, 2328 Channing Way, Berkeley. The public site is static HTML on GitHub Pages; push to `main` to deploy.

## The page

- `content.json` — every word, price, photo and video on the page. This is the source of truth.
- `render.mjs` — turns `content.json` into `index.html`. `node build.mjs` rebuilds `index.html` after a hand edit to `content.json`.
- `styles.css`, `site.js` — the "Postcard" design. `index.html` is generated; don't edit it by hand.
- `contact.js` — inquiry form. Posts to a Google Apps Script web app ("Luttrell Inquiry Form", owned by leasing@theluttrellberkeley.com) that appends a row to the "Luttrell Inquiries" Google Sheet and emails leasing@.
- `assets/` — logo SVGs, hero video + poster, floor plans, photos. `assets/uploads/` holds files added through the editor.

## The website editor

`https://admin.theluttrellberkeley.com` — a password-protected, click-to-edit copy of the page, hosted on Cloudflare Pages from this same repo.

- `admin/` — the editor (plain JS modules, no build step). `admin/vendor/` holds Mediabunny (video conversion) and heic2any (iPhone photos).
- `functions/api/[[route]].js` + `server/` — the editor's API (Cloudflare Pages Functions): sign-in, read content, publish, history.
- Publishing makes one commit to `main` (content.json + index.html + new uploads), credited to whoever is editing. GitHub Pages and Cloudflare both redeploy from it. Every published version is in the editor's History tab and can be restored.
- The "website updated" email goes through the inquiry Apps Script (`admin-notify` action, guarded by its `ADMIN_KEY` script property; run `createEditorKey` in the Apps Script editor to print it). The Inquiries tab was removed on 2026-11-09; its `admin-list`/`admin-status` actions remain in the Apps Script, unused.

## The floor plan builder

`https://admin.theluttrellberkeley.com/admin/layouts/` (the "Floor plans" tab in the editor, same password). A drag-and-drop editor for the unit floor plans: walls, doors, windows, floor areas, furniture and labels can all be moved, resized, rotated, added and removed.

- `admin/layouts/` — the builder. `draw.js` holds the furniture catalogue and the renderer (shared by the screen and the image export); `app.js` is the editing UI. `sprites/` holds the photoreal top-down furniture and the oak floor texture, the same ones the website's plans were drawn with.
- What can be changed: every wall (ends, length, angle, thickness, colour), door (width, style, swing side, hinge), window (width, position on the wall), floor area (corners, material, colour, plank direction, pattern size and angle), piece of furniture (type, size, rotation, mirror, colour, tint, opacity, stair steps) and label (text, size, weight, colour). With nothing selected, the side panel sets the plan's name, wall colour, background and snap grid; with several selected it lines them up or spaces them evenly. Anything can be locked.
- `admin/layouts/seeds/` — the six plans on the website (`layout-1` … `luttrell-house-2`), converted from the generator that drew the current images. They ship with the builder.
- `layouts/<id>.json` — saved plans, one file per plan, written by the builder's Save (one commit each). A saved copy replaces the seed of the same name; "Reset to the website's original" deletes it. Units are inches (origin top-left, +y down, rotation in degrees clockwise).
- **Use on website** renders the plan (52 px per foot, at most 1800 px wide, like the existing drawings), commits it as a new `assets/floorplans/<plan>-<stamp>.webp`, points that floor plan in `content.json` at it, and rebuilds `index.html`, all in one commit (named after the drawing it replaces) that shows up in the editor's History.
- API: `GET /api/layouts`, `GET /api/layout?id=`, `POST /api/layout`, `POST /api/layout/delete`, `POST /api/layout/publish` (all need the editor sign-in). Checks are in `server/layouts.js`.
- Test: `node tests/layouts-e2e.mjs <playwright index.mjs> <screenshot dir>` with the same fake backend and wrangler setup as below.

Cloudflare Pages settings: production branch `main`, no build command, output directory `/`. Environment (Settings → Variables and secrets):

| Name | Kind | Value |
| --- | --- | --- |
| `ADMIN_PASSWORD` | secret | the shared editor password (changing it signs everyone out) |
| `GITHUB_TOKEN` | secret | fine-grained token: this repo only, Contents read & write |
| `ADMIN_KEY` | secret | from the Apps Script's `createEditorKey` |
| `GITHUB_REPO` | text | `alecswjo/theluttrellberkeley.com` |
| `SITE_URL` | text | `https://theluttrellberkeley.com` |
| `APPS_SCRIPT_URL` | text | the inquiry web app URL in `contact.js` |
| `EDITORS` | text (optional) | names on the "Who's editing?" screen, default `Mom,Dad,Alec` |

## Testing the editor locally

```bash
node tests/fake-backend.mjs 8899        # fake GitHub, live site and Apps Script
npx wrangler@4.151.2 pages dev . --port 8788   # needs .dev.vars pointing at the fakes
node tests/e2e.mjs <playwright index.mjs> <media dir> <screenshot dir>
node tests/layouts-e2e.mjs <playwright index.mjs> <screenshot dir>
```

`.dev.vars` (not committed): `ADMIN_PASSWORD`, `GITHUB_TOKEN=test-gh-token`, `GITHUB_REPO`, `GITHUB_API=http://127.0.0.1:8899/gh`, `SITE_URL=http://127.0.0.1:8899/live`, `APPS_SCRIPT_URL=http://127.0.0.1:8899/apps`, `ADMIN_KEY=test-admin-key`.

DNS is at Porkbun: apex A/AAAA → GitHub Pages, `www` → `alecswjo.github.io`, `admin` → Cloudflare Pages, mail → Google Workspace.
