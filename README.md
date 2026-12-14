# viewInMyRoomAR

"View on your wall" AR for paintings. Every painting becomes a flat, true-to-size 3D model
that customers can place on their own wall with their phone camera (ARKit on iPhone, ARCore on Android).
Everything runs on the phone. The site is static files on GitHub Pages, with no server.

```
paintings/                 ← source: images + paintings.json
docs/                      ← generated: models/, posters/, catalogue.json, AR page (served by GitHub Pages)
build/import-csv.mjs       inventory spreadsheet (CSV) → paintings/ (downloads images, sizes)
build/build.mjs            image → three.js plane → GLB + USDZ + poster + catalogue.json
build/exporter.html        three.js page the build runs in headless Chromium
build/validate.mjs         checks size (±1 mm), file size, GLB + USDZ present
build/serve.mjs            local static server for docs/
build/config.mjs           texture size, file-size limit, tolerances
site/ar.html, ar.css, ar.js   the AR page (<model-viewer>)
.github/workflows/build.yml   build → validate → commit docs/ to main
```

## Importing from the inventory spreadsheet

Export the sheet as CSV (File → Download → CSV), then:

```sh
node build/import-csv.mjs path/to/inventory.csv --rows 2,5,8   # row numbers as shown in Sheets
node build/import-csv.mjs path/to/inventory.csv --limit 5      # first 5 importable rows
npm run build
```

It downloads each image from Cloudinary as JPEG (HEIC/PNG are converted by Cloudinary), adds the entry to
`paintings.json`, and keeps `artist`, `medium` and `sourceRow` for reference. Re-importing a row updates it in place.

- **Width vs height:** the sheet's "A x B inches" isn't consistently W × H, so the importer picks the
  reading that matches the photo's shape. A square listing (48 × 48) is used as is.
- **Skipped:** rows without an image URL, and sizes that aren't a flat "A x B" (3D works, diptychs, sets, diameters).
- **⚠ photo shape is N% off:** the photo probably includes the frame, wall or perspective. AR size follows
  the listed inches, so the image gets stretched slightly. Use a straight-on photo cropped to the painted area.

Don't commit the CSV. This repo is public.

## Adding a painting by hand

1. Put the image in `paintings/` (JPEG/PNG/WebP, any size; it's scaled to max 2048 px).
   Crop it to the painted area only. The model is the exact size of the image's edges.
2. Add an entry to `paintings/paintings.json`:
   ```json
   {
     "slug": "golden-hour",
     "title": "Golden Hour",
     "widthIn": 36,
     "heightIn": 30,
     "image": "golden-hour.jpg"
   }
   ```
   `slug`: lowercase letters, digits and hyphens. It's the id in the link, so don't change it once shared.
   `widthIn` / `heightIn`: the real painted size in inches (decimals OK).
3. Run `npm run build` and commit `paintings/` and `docs/`. Or just push `paintings/`: the GitHub Action builds,
   validates and commits `docs/` for you.

Removing an entry removes its models on the next build. Only new or changed paintings are rebuilt
(image bytes or size). To rebuild everything: Actions → *Build AR models* → *Run workflow* → tick *force*.

## Link for the shop button

```
https://chokoskoder.github.io/viewInMyRoomAR/ar.html?id=<slug>
```

For a Wix dynamic item page, link the button to that URL with the item's slug appended.

## How the models are made

- A single `PlaneGeometry` the exact painted size (inches × 0.0254 m), facing +Z, centred at the origin,
  so the back of the painting is the wall plane. There are no sides and no frame.
- **GLB** (Android / WebXR / desktop preview): three.js `GLTFExporter`, `MeshBasicMaterial` →
  `KHR_materials_unlit`, so lighting never changes the colours. JPEG texture.
- **USDZ** (iPhone AR Quick Look): three.js `USDZExporter` with `planeAnchoring: vertical` (wall placement)
  and `metersPerUnit = 1`. USD has no unlit material, so the image is the emissive colour on a black,
  fully rough surface. That's the standard way to get photo-accurate colour in Quick Look. JPEG texture,
  pre-generated so iOS doesn't convert at tap time.
- The exporters need browser canvas APIs, so the build runs them in headless Chromium (Playwright).
- Size budget: each file must be ≤ 1 MB. The build starts at 2048 px / JPEG 0.9 and lowers quality, then
  resolution (down to 1024 px), until both fit.

## Run locally

Requires Node 20+.

```sh
npm install
npm run setup        # downloads headless Chromium (once)
npm run build        # → docs/   (FORCE=1 npm run build to ignore the cache)
npm run validate
npm run serve        # http://localhost:8080/ar.html?id=test-grid  (index.html lists all)
```

`npm run serve` also prints a LAN address for a phone on the same Wi-Fi. That's good enough for the
3D preview and usually iPhone Quick Look. Android Scene Viewer and WebXR need HTTPS, so test those on
the deployed GitHub Pages URL.

## Deploy (one-time setup)

1. Settings → Pages → Source: **Deploy from a branch** → `main` / **`/docs`**.
2. Settings → Actions → General → Workflow permissions → **Read and write** (so the Action can commit `docs/`).
3. Open `https://chokoskoder.github.io/viewInMyRoomAR/` (list of all paintings) or `…/ar.html?id=<slug>`.

`docs/` is generated, so don't edit it by hand: change `site/` or `paintings/` and rebuild.
`docs/build-cache.json` records what's already built so unchanged paintings are skipped.

## Settings to fill in later

- `site/ar.js` → `SHOP_URL`: where "Back to the shop" goes (currently `https://example.com/`).
- `site/ar.js` → `track()`: analytics stub; pushes to `window.dataLayer` if one exists.
- Branding (colours/fonts) lives in the `:root` variables at the top of `site/ar.css`.

## Test painting

`test-grid` is a 36 × 30 in ruler grid (1-inch squares, heavy line every 6 in, red outer border, colour
swatches). Use it to check true size with a tape measure and orientation. Remove it from
`paintings.json` before going live.
