// Imports paintings from the inventory spreadsheet (CSV export) into paintings/.
//
//   node build/import-csv.mjs <inventory.csv> --rows 2,5,8      import those spreadsheet rows
//   node build/import-csv.mjs <inventory.csv> --limit 5         first 5 rows that can be imported
//   node build/import-csv.mjs <inventory.csv> --dry-run ...     report only, download nothing
//
// Row numbers are as shown in Google Sheets (header = row 1).
// Downloads each image to paintings/<slug>.jpg and adds/updates its entry in paintings.json.
// Only flat 2D works with a "A x B inches" size are imported; others are skipped with a reason.

import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { PAINTINGS_DIR, MANIFEST } from './config.mjs';

// Download at most this size; the build scales down further for the models.
const DOWNLOAD_MAX_PX = 3000;
// If the photo's aspect ratio differs from the listed size by more than this, warn:
// the photo probably isn't cropped to the painting, so the AR size would be off.
const ASPECT_WARN = 0.05;

const COL = {
  artist: 'Artist Name',
  title: 'Title',
  dimensions: 'Dimensions',
  medium: 'Medium',
  image: 'Image URL- App',
};

// Minimal RFC 4180 parser: quoted fields, escaped quotes, newlines inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.map((cells, i) => ({
    rowNumber: i + 2,
    ...Object.fromEntries(header.map((h, j) => [h.trim(), (cells[j] ?? '').trim()])),
  }));
}

// "30 x 36 inches", "30x36", "45.5 X 47 in" → [30, 36]. Anything else (3D, diptych, sets, diameter) → null.
function parseDimensions(text) {
  const m = text.toLowerCase().match(/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:inches|inch|in|")?\.?$/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function slugify(text) {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Ask Cloudinary for a JPEG (converts HEIC/PNG) no bigger than DOWNLOAD_MAX_PX.
function downloadUrl(url) {
  return url.replace('/image/upload/', `/image/upload/f_jpg,q_95,c_limit,w_${DOWNLOAD_MAX_PX},h_${DOWNLOAD_MAX_PX}/`);
}

function reasonToSkip(row) {
  if (!/^https?:\/\//.test(row[COL.image])) return `no image URL ("${row[COL.image]}")`;
  if (!parseDimensions(row[COL.dimensions])) return `unsupported dimensions ("${row[COL.dimensions]}")`;
  return null;
}

// Spreadsheets mix "W x H" and "H x W". Pick the reading that matches the photo's shape.
function orient([a, b], imgW, imgH) {
  const photo = imgW / imgH;
  const asWxH = Math.abs(Math.log((a / b) / photo));
  const asHxW = Math.abs(Math.log((b / a) / photo));
  const [widthIn, heightIn] = asWxH <= asHxW ? [a, b] : [b, a];
  return { widthIn, heightIn, mismatch: Math.exp(Math.min(asWxH, asHxW)) - 1 };
}

function parseArgs(argv) {
  const args = { csv: null, rows: null, limit: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--rows') args.rows = argv[++i].split(',').map(Number);
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else args.csv = argv[i];
  }
  if (!args.csv || (!args.rows && !args.limit)) {
    console.error('Usage: node build/import-csv.mjs <inventory.csv> (--rows 2,5,8 | --limit 5) [--dry-run]');
    process.exit(1);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = parseCsv(await fs.readFile(args.csv, 'utf8'));
  const manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8').catch(() => '[]'));
  const taken = new Set(manifest.map((p) => p.slug));

  let selected = args.rows ? all.filter((r) => args.rows.includes(r.rowNumber)) : all;
  for (const r of selected) r.skip = reasonToSkip(r);
  if (args.rows) {
    for (const r of selected.filter((r) => r.skip)) console.log(`- row ${r.rowNumber}: skipped, ${r.skip}`);
  }
  selected = selected.filter((r) => !r.skip).slice(0, args.limit ?? Infinity);

  for (const row of selected) {
    const artist = row[COL.artist];
    const title = row[COL.title] || 'Untitled';
    // Most works are "Untitled", so the artist name keeps slugs readable and unique.
    const base = slugify(`${artist} ${title}`) || `row-${row.rowNumber}`;
    const existing = manifest.find((p) => p.sourceRow === row.rowNumber);
    let slug = existing?.slug ?? base;
    for (let n = 2; !existing && taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);

    if (args.dryRun) {
      console.log(`· row ${row.rowNumber}: ${slug}  ${row[COL.dimensions]}`);
      continue;
    }

    const res = await fetch(downloadUrl(row[COL.image]));
    if (!res.ok) {
      console.log(`✗ row ${row.rowNumber}: download failed (${res.status}) ${row[COL.image]}`);
      continue;
    }
    const image = `${slug}.jpg`;
    const bytes = Buffer.from(await res.arrayBuffer());
    // rotate() bakes in EXIF orientation so the stored file is upright.
    const jpeg = await sharp(bytes).rotate().jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
    await fs.writeFile(path.join(PAINTINGS_DIR, image), jpeg.data);

    const { widthIn, heightIn, mismatch } = orient(parseDimensions(row[COL.dimensions]), jpeg.info.width, jpeg.info.height);
    const entry = { slug, title, artist, widthIn, heightIn, image, medium: row[COL.medium] || undefined, sourceRow: row.rowNumber };
    if (existing) Object.assign(existing, entry);
    else manifest.push(entry);

    const warn = mismatch > ASPECT_WARN
      ? `  ⚠ photo shape is ${(mismatch * 100).toFixed(0)}% off the listed size; check it's cropped to the painting`
      : '';
    console.log(`✓ row ${row.rowNumber}: ${slug}  ${widthIn} w × ${heightIn} h in  (${jpeg.info.width}×${jpeg.info.height}px)${warn}`);
  }

  if (!args.dryRun) {
    await fs.writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`\npaintings.json now has ${manifest.length} painting(s). Next: npm run build`);
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
