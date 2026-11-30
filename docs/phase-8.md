# Phase 8 — AI access, hosted (built 11-30; deploying waits on Isaac, section 10)

Isaac's OK came 11-30 ("start this and keep improving"). Built on Phase 7 (`packages/mcp`, PR #29),
which merges first. **What the build changed from the plan** (D-083): the JPEG decoder gives
sharp's pixels bit for bit, so a JPEG up to 2048 px is the app's exact picture too; a photo is
decoded a few rows at a time into the working copy (`strips.ts`), never whole; **measured Texture
is not hosted** (measuring took about 150 MB, over the Worker's 128; section 8); the hosted tool
list is the local one's, so a tool added there (v3's `auto_light`) comes here too.

## 1. The Worker
- Name **`studio-digilight-api`**. Folder **`packages/api/`**: `src/index.ts` (the Worker),
  `routes.ts`, `auth.ts`, `v1.ts` (render), `mcp.ts` + `tools.ts` (remote MCP), `hosted.ts` (a
  call's session), `photo.ts`, `jpeg.ts` + `meta.ts` + `wasm/` (decoder), `png.ts`, `strips.ts`,
  `picture.ts`; `wrangler.jsonc`, `test/`, `scripts/measure.ts`. Each file under 300 lines.
- `packages/mcp` gained one seam: `new Session(io)`, where io gives previews and, on a computer,
  files (`node-io.ts`, sharp); the Worker passes PNG previews and no files. The export's pure
  part moved to `render.ts`. Nothing else changed.

## 2. How it deploys
Workers Builds from `main`, like `studio-digilight`: a second Worker on the same repository, with
its own config (`packages/api/wrangler.jsonc`) and build watch paths, so only changes to `api`,
`mcp`, `core` or the lockfile rebuild it. Branch builds give preview addresses. The first deploy
is Isaac's (step 2 below). Dry run: 1,302 KB, 276 KB gzip (the decoder 312 KB of it).

## 3. Endpoints (all but `GET /` need the key)
- `GET /`: name and version.
- `POST /v1/render`: multipart (`photo` file, `document` JSON, `width`) or JSON
  `{ photoUrl | photoBase64, document, width }`. Returns a PNG (headers: its pixels' SHA-256,
  `server-timing`); with `Accept: application/json`, `{ image (base64), record (with
  photo.pixelsSha256, and photo.worked when a copy was used), metrics, warnings }`. Errors
  `{ error: { code, message } }`. `document`: a document of this photo (its crop moved onto the
  working copy and back), or settings, which go on as Paste settings does, Texture's mode kept.
- `POST /mcp`: remote MCP (Streamable HTTP, JSON replies, no streaming). **Stateless**: nothing is
  kept between calls, no photo is stored. Every tool takes the photo (`photoUrl` or
  `photoBase64`) and the `document`, and returns the new document (last text block and
  `structuredContent.document`, at the file's size, so the app opens it) plus its usual values
  and warnings. Phase 7's list minus `undo` (the agent keeps its earlier documents) and
  `measure_relief`; `open_image` checks the photo and returns its size and a starting document;
  `export_image` returns the PNG and its record. Same hand-written JSON-RPC: no MCP library.
- Photo by URL: https only, up to 25 MB, 10 s timeout, JPEG or PNG by its bytes.

## 4. Size and memory (128 MB per Worker; planned 11-23, measured 11-30)
- Largest render: **2048 px on the long side with the Light layer; 1024 px with Texture.**
  Files up to 25 MB, photos up to 40 MP.
- Why Texture is smaller: its shadow table is 32 bytes a pixel (`horizon.ts`, K = 32
  directions), so 100 MB at 2048 px (3.1 MP) before anything else; 25 MB at 1024 px. Node's peak
  grew by 365 MB for estimated Texture at 2048 px, 104 MB at 1024.
- **Built, measured (`packages/api/scripts/measure.ts`, Node 22, each request in its own process
  after a warm-up; the growth counts garbage not yet collected, so it is above what a request
  holds at once):** a 24 MP JPEG (7.5 MB) for the light at 2048 px grew the peak by 77 to 83 MB
  (multipart) and 77 to 98 MB (the same photo as base64 JSON); estimated Texture at 1024 px, 74
  to 88 MB. `test/memory.test.ts` holds it under 100 MB. The first request of an isolate also
  compiles the decoder (about 40 MB once).
- A large photo is never held at full size (24 MP is 96 MB as pixels). JPEG decodes straight to
  1/2, 1/4 or 1/8 size (the smallest at or above the target), PNG into blocks of 2, 4 or 8; both
  a few rows at a time into `strips.ts`, which makes the working copy with `core`'s own
  `resampleRegion` a strip of 32 rows at a time (its new `top` lets it take only the rows a
  strip reads): the pixels of one whole resample, holding about 1 MB of photo rows.
- Promise 5: a photo up to 2048 px (1024 with Texture) gives the app's pixels: PNG exactly, and
  JPEG exactly too, since the decoder is the same libjpeg-turbo sharp uses (tested on five
  fixtures and against `digilight render`). A larger photo is worked from the reduced copy, so
  its picture is close to the app's, not identical (Texture most of all: its maps come from that
  copy); the record names the copy's size (`photo.worked`) and `verify` says so.

## 5. JPEG and PNG without sharp
- **JPEG:** libjpeg-turbo 3.1.2 (C only, no SIMD) compiled to WebAssembly with clang and the
  WASI sysroot (312 KB, `packages/api/wasm/build.sh`; `decode.c` is the 90-line wrapper), using
  its built-in 1/2 to 1/8 scaling, a few rows at a time; the frame header, EXIF orientation and
  ICC profile read in TypeScript (`meta.ts`). The `.wasm` is committed, so Workers Builds needs
  no compiler. A damaged or cut-short JPEG is refused, as sharp refuses it; CMYK is refused.
- **PNG:** TypeScript on `DecompressionStream`: the five row filters; grey, palette, RGB, with or
  without alpha (dropped); 1 to 16 bits (16 to 8 by the high byte, as sharp); its iCCP and eXIf.
  Tested against sharp on every kind. Interlaced PNGs are refused with a clear message. Output
  PNG written with `CompressionStream`, the row filter chosen per row. No dependency.
- HEIC, WebP and JPEG output: not in Phase 8 ("send a JPEG or PNG"). A photo with a profile
  other than sRGB is worked in its own values (Display P3 as the app does) and its picture
  carries the photo's own profile; a profile neither sRGB nor Display P3 gets a warning (on a
  computer it is converted first).

## 6. The key
One secret, `DIGILIGHT_API_KEY` (32+ random characters, set by Isaac). Requests send
`Authorization: Bearer <key>`. The Worker hashes both and compares with
`crypto.subtle.timingSafeEqual`; missing or wrong is 401. No secret set: every call is 503 (it
fails closed). Changing the secret revokes the old key. Sign-in replaces it in Phase 9.

## 7. CPU time and cost
- Needs **Workers Paid** ($5 a month; Free allows 10 ms of CPU a request). Included: 10 million
  requests and 30 million CPU ms a month; beyond, $0.30 per million requests and $0.02 per
  million CPU ms. The default CPU limit (30 s) is enough now that measured Texture is not hosted.
- **Built, 11-30:** in `wrangler dev` (the Worker's own runtime), `painting.jpg` (worked at
  1536 x 2048) with a lamp, a whole request with the PNG: **1.4 s** best of three (e2e gate:
  under 2 s); about 0.5 s decoding and the document, the rest rendering and the PNG (0.6 s of
  it). In Node, a 24 MP photo: the light at 2048 px, 2.0 s of CPU; estimated Texture at
  1024 px, 4.5 to 5.5 s. The deployed Worker's numbers go here after the first deploy.
- Measured 11-23 in Node 22 (Phase 7's session, `painting.jpg` and the door), a whole request:
  decode, a look, render, PNG, before the build:

| Request | CPU | Beyond the included amount |
|---|---|---|
| Light, 1024 px | 0.3 s | $0.000006 |
| Light, 2048 px | 1.3 s | $0.000026 |
| Texture estimated, 1024 px | 5.1 s | $0.0001 |
| Texture estimated, 2048 px (does not fit in memory) | 20 s | |
| Texture measured, one side-lit photo, 1024 px | 15.9 s | $0.00032 |
| Texture measured, 1805 px (does not fit in memory) | 36.6 s | |

- The included 30 million ms is about 23,000 light renders at 2048 px, 5,900 estimated Texture
  renders or 1,900 measured ones a month. If the account is already on Workers Paid (Studio
  Platform), there is no new monthly cost. (The plan's first estimate, 2 to 4 s for Texture at
  2048 px, was wrong: building the maps grows with the pixels, 5 s at 0.8 MP, 20 s at 3.1 MP.)

## 8. Texture
- **Estimated:** works, up to 1024 px. Stateless, so its maps are built on every call (about
  5 s); the reply says so, and the server instructions tell agents to adjust with the light
  alone, then add Texture. Wider, the error says: 1024 px, or the local MCP server (Phase 7),
  which keeps its maps and works at full size.
- **Measured: not hosted (D-083).** `gate:relief`'s scores hold at 1024 px (`node
  bench/relief-gate.ts --size 1024`: door 0.81 / 0.70, lintel 0.78 / 0.89, lamps 0.80 to 0.88,
  every row passes; at 768 px two axis rows fail by 1 to 2 degrees), but measuring the door at
  1024 px grew Node's peak by about 150 MB (lining up and measuring hold 40 and 46 MB at once on
  top of the photos), over the Worker's 128. So a document with a measured Texture is kept as
  given on the calls that do not render, and the calls that render say to use DigiLight on a
  computer, or to switch Texture off or to estimated. Hosting it later needs a smaller measure
  (core's work) or a bigger machine (a container), Isaac's call.

## Open questions (the defaults are what got built)
1. Texture hosted up to 1024 px only. Default: yes. (Keeping maps between calls would allow more,
   but needs storage: a Durable Object or R2, another resource.)
2. Photos over 2048 px: a close picture, not the app's exact one, and the record says so.
   Default: yes.
3. Stateless, nothing stored. Default: yes.

## 9. Gate (passes 11-30, but for the deployed part)
`e2e/api.spec.ts` against `wrangler dev`: a PNG fixture renders with the same pixel SHA-256 as the
Node reference; a full MCP session through every tool; 401 without the key; a 2048 px light
render in under 2 s (1.4 s); peak memory under 100 MB (`packages/api/test/memory.test.ts`: 74 to
98 MB). Then, deployed: one `curl` Isaac runs.

## 10. Isaac's steps in the Cloudflare dashboard (after I say the code is on `main`)
1. **Billing:** Account home → Billing → Subscriptions: is Workers Paid on? If not, Workers &
   Pages → Plans → Workers Paid ($5/month). Then Notifications → Add → Usage Based Billing:
   alert above, say, 60 million Workers CPU ms.
2. **Create the Worker:** Workers & Pages → Create → Import a repository → GitHub →
   `yitzhach/digilight`. Name `studio-digilight-api`; production branch `main`; root directory
   `/`; build command `pnpm install --frozen-lockfile`; deploy command
   `pnpm --dir packages/api exec wrangler deploy -c wrangler.jsonc`. Save and Deploy (the first
   deploy).
3. **Watch paths:** the new Worker → Settings → Build → Build watch paths → include
   `packages/api/*`, `packages/mcp/*`, `packages/core/*`, `pnpm-lock.yaml`.
4. **The key:** the new Worker → Settings → Variables and Secrets → Add → Type: Secret, Name
   `DIGILIGHT_API_KEY`, Value: a long random password from your password manager → Deploy.
   Keep it only there; never paste it in a chat.
5. Tell me "deployed" and the address. I check it answers and refuses without the key; you run
   one `curl` I give you, with the key.
6. To use it: Claude Code: `claude mcp add --transport http digilight <address>/mcp --header
   "Authorization: Bearer <key>"`. claude.ai connectors may need sign-in (OAuth), so Phase 9.
   The check after deploying (with the key in a shell variable, never in a chat):
   `curl -s -H "Authorization: Bearer $KEY" -F photo=@fixtures/painting.jpg <address>/v1/render -o lit.png -w '%{http_code} %{time_total}s\n'`
   gives 200, the time and `lit.png`. (Its `server-timing` header reads about 0 there: a
   deployed Worker's clock moves only between network calls. The dashboard's CPU time is the
   number to write in section 7.)
