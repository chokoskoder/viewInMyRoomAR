// Builds AR models for every painting in paintings/paintings.json.
//
//   npm run build            build new/changed paintings into docs/
//   FORCE=1 npm run build    rebuild everything
//
// Output (docs/, served by GitHub Pages): models/<slug>.glb, models/<slug>.usdz, posters/<slug>.webp,
// catalogue.json, build-cache.json, plus the static site from site/.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { chromium } from 'playwright';
import {
  ROOT, PAINTINGS_DIR, MANIFEST, SITE_DIR, OUT_DIR, INCH_TO_M,
  MAX_TEXTURE_PX, MIN_TEXTURE_PX, JPEG_QUALITY_START, JPEG_QUALITY_MIN,
  MAX_FILE_BYTES, POSTER_PX, BUILD_VERSION,
} from './config.mjs';

const CACHE_FILE = path.join(OUT_DIR, 'build-cache.json');
const EXPORTER_ORIGIN = 'http://exporter.local';

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function checkManifest(paintings) {
  if (!Array.isArray(paintings)) throw new Error('paintings.json must be an array');
  const seen = new Set();
  const errors = [];
  for (const [i, p] of paintings.entries()) {
    const where = `paintings.json[${i}]${p.slug ? ` (${p.slug})` : ''}`;
    if (typeof p.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) {
      errors.push(`${where}: slug must be lowercase letters, digits and hyphens`);
    } else if (seen.has(p.slug)) {
      errors.push(`${where}: duplicate slug`);
    }
    seen.add(p.slug);
    if (typeof p.title !== 'string' || !p.title.trim()) errors.push(`${where}: missing title`);
    if (p.artist !== undefined && typeof p.artist !== 'string') errors.push(`${where}: artist must be text`);
    for (const key of ['widthIn', 'heightIn']) {
      if (typeof p[key] !== 'number' || !(p[key] > 0)) errors.push(`${where}: ${key} must be a positive number`);
    }
    if (typeof p.image !== 'string') errors.push(`${where}: missing image`);
  }
  if (errors.length) throw new Error('Invalid manifest:\n  ' + errors.join('\n  '));
}

function hashPainting(p, imageBytes) {
  return crypto.createHash('sha256')
    .update(JSON.stringify({ v: BUILD_VERSION, w: p.widthIn, h: p.heightIn, MAX_TEXTURE_PX, MAX_FILE_BYTES }))
    .update(imageBytes)
    .digest('hex');
}

async function exists(file) {
  return fs.access(file).then(() => true, () => false);
}

async function startExporter() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') console.log(`  [browser ${msg.type()}] ${msg.text()}`);
  });
  await page.route(`${EXPORTER_ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = pathname === '/exporter.html'
      ? path.join(ROOT, 'build/exporter.html')
      : pathname.startsWith('/three/')
        ? path.join(ROOT, 'node_modules', pathname)
        : null;
    if (!file) return route.fulfill({ status: 404 });
    const contentType = file.endsWith('.html') ? 'text/html' : 'text/javascript';
    await route.fulfill({ body: await fs.readFile(file), contentType });
  });
  await page.goto(`${EXPORTER_ORIGIN}/exporter.html`);
  await page.waitForFunction(() => window.exporterReady === true);
  return { browser, page };
}

// Exports GLB + USDZ, lowering JPEG quality and then texture size until both fit the budget.
async function exportModels(page, p, imagePath) {
  const widthM = p.widthIn * INCH_TO_M;
  const heightM = p.heightIn * INCH_TO_M;
  let result;
  for (let px = MAX_TEXTURE_PX; px >= MIN_TEXTURE_PX; px = Math.round(px * 0.75)) {
    const jpeg = await sharp(imagePath)
      .rotate()
      .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 95 })
      .toBuffer();
    for (let q = JPEG_QUALITY_START; q >= JPEG_QUALITY_MIN - 1e-9; q -= 0.1) {
      const out = await page.evaluate((args) => window.exportPainting(args), {
        name: p.slug.replace(/-/g, '_'),
        widthM,
        heightM,
        jpegBase64: jpeg.toString('base64'),
        quality: q,
        maxTexturePx: px,
      });
      result = { glb: Buffer.from(out.glb, 'base64'), usdz: Buffer.from(out.usdz, 'base64'), px, q };
      if (result.glb.length <= MAX_FILE_BYTES && result.usdz.length <= MAX_FILE_BYTES) return result;
    }
  }
  console.warn(`  ! ${p.slug}: still over ${MAX_FILE_BYTES} bytes at the lowest settings`);
  return result;
}

async function writePoster(imagePath, outPath) {
  await sharp(imagePath)
    .rotate()
    .resize({ width: POSTER_PX, height: POSTER_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toFile(outPath);
}

async function removeOrphans(dir, keepSlugs) {
  for (const file of await fs.readdir(dir)) {
    const slug = file.replace(/\.(glb|usdz|webp)$/, '');
    if (slug !== file && !keepSlugs.has(slug)) {
      await fs.rm(path.join(dir, file));
      console.log(`  removed ${path.relative(OUT_DIR, path.join(dir, file))}`);
    }
  }
}

async function main() {
  const paintings = await readJson(MANIFEST);
  checkManifest(paintings);

  await fs.mkdir(path.join(OUT_DIR, 'models'), { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'posters'), { recursive: true });
  const cache = process.env.FORCE ? {} : await readJson(CACHE_FILE, {});
  const nextCache = {};
  const catalogue = {};
  let exporter;
  let built = 0;

  try {
    for (const p of paintings) {
      const imagePath = path.join(PAINTINGS_DIR, p.image);
      const hash = hashPainting(p, await fs.readFile(imagePath));
      const files = {
        glb: `models/${p.slug}.glb`,
        usdz: `models/${p.slug}.usdz`,
        poster: `posters/${p.slug}.webp`,
      };
      const upToDate = cache[p.slug] === hash
        && (await Promise.all(Object.values(files).map((f) => exists(path.join(OUT_DIR, f))))).every(Boolean);

      if (upToDate) {
        console.log(`= ${p.slug} (unchanged)`);
      } else {
        exporter ??= await startExporter();
        const { glb, usdz, px, q } = await exportModels(exporter.page, p, imagePath);
        await fs.writeFile(path.join(OUT_DIR, files.glb), glb);
        await fs.writeFile(path.join(OUT_DIR, files.usdz), usdz);
        await writePoster(imagePath, path.join(OUT_DIR, files.poster));
        built++;
        console.log(`+ ${p.slug}: ${p.widthIn}×${p.heightIn} in, texture ${px}px q${q.toFixed(1)}, `
          + `glb ${(glb.length / 1024).toFixed(0)} KB, usdz ${(usdz.length / 1024).toFixed(0)} KB`);
      }

      nextCache[p.slug] = hash;
      // ?v= busts browser/CDN caches when a painting is rebuilt under the same slug.
      const v = hash.slice(0, 10);
      catalogue[p.slug] = {
        title: p.title,
        artist: p.artist,
        widthIn: p.widthIn,
        heightIn: p.heightIn,
        glb: `${files.glb}?v=${v}`,
        usdz: `${files.usdz}?v=${v}`,
        poster: `${files.poster}?v=${v}`,
      };
    }
  } finally {
    await exporter?.browser.close();
  }

  const slugs = new Set(Object.keys(catalogue));
  await removeOrphans(path.join(OUT_DIR, 'models'), slugs);
  await removeOrphans(path.join(OUT_DIR, 'posters'), slugs);

  await fs.cp(SITE_DIR, OUT_DIR, { recursive: true });
  await fs.writeFile(path.join(OUT_DIR, '.nojekyll'), '');
  await fs.writeFile(path.join(OUT_DIR, 'catalogue.json'), JSON.stringify({ paintings: catalogue }, null, 2) + '\n');
  await fs.writeFile(CACHE_FILE, JSON.stringify(nextCache, null, 2) + '\n');

  console.log(`\nBuilt ${built}, unchanged ${paintings.length - built}. Output: ${path.relative(ROOT, OUT_DIR) || '.'}/`);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
