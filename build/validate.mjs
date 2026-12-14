// Checks every built painting in docs/: npm run validate
//  - GLB, USDZ and poster exist; GLB and USDZ are under the size limit
//  - model width/height match paintings.json within 1 mm, and the model is flat on the wall plane
//  - GLB uses KHR_materials_unlit; USDZ is metres, Y-up, wall-anchored, 64-byte aligned
//  - USDZ faces +Y with the image top towards -Z (what Quick Look's vertical anchoring expects)

import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { MANIFEST, OUT_DIR, INCH_TO_M, MAX_FILE_BYTES, SIZE_TOLERANCE_M } from './config.mjs';

const mm = (m) => `${(m * 1000).toFixed(2)} mm`;

function extentOf(points) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max, size: max.map((v, i) => v - min[i]) };
}

// axes: which coordinate holds the painting's width, its height, and the wall normal.
const GLB_AXES = { width: 0, height: 1, normal: 2 };   // upright, facing +Z
const USDZ_AXES = { width: 0, height: 2, normal: 1 };  // lying in XZ, facing +Y

function checkExtent(errors, label, extent, widthM, heightM, axes) {
  const w = extent.size[axes.width];
  const h = extent.size[axes.height];
  const n = axes.normal;
  if (Math.abs(w - widthM) > SIZE_TOLERANCE_M) errors.push(`${label} width ${mm(w)} ≠ ${mm(widthM)}`);
  if (Math.abs(h - heightM) > SIZE_TOLERANCE_M) errors.push(`${label} height ${mm(h)} ≠ ${mm(heightM)}`);
  if (extent.size[n] > SIZE_TOLERANCE_M || Math.abs(extent.min[n]) > SIZE_TOLERANCE_M) {
    errors.push(`${label} is not flat on the wall plane (${'xyz'[n]} ${mm(extent.min[n])}…${mm(extent.max[n])})`);
  }
}

// USD "(a, b, c), (d, e, f)" → [[a, b, c], [d, e, f]]
const tuples = (list) => [...list.matchAll(/\(([^)]*)\)/g)].map(([, t]) => t.split(',').map(Number));

function checkGlb(errors, buf, widthM, heightM) {
  if (buf.toString('ascii', 0, 4) !== 'glTF') return errors.push('GLB: bad magic');
  const json = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));

  for (const node of json.nodes ?? []) {
    if (node.matrix || node.scale || node.rotation || node.translation) {
      errors.push(`GLB: node "${node.name}" has a transform; validator expects geometry in world space`);
    }
  }
  const positions = json.meshes.flatMap((m) => m.primitives.map((p) => json.accessors[p.attributes.POSITION]));
  const corners = positions.flatMap((a) => [a.min, a.max]);
  checkExtent(errors, 'GLB', extentOf(corners), widthM, heightM, GLB_AXES);

  if (!json.extensionsUsed?.includes('KHR_materials_unlit')) errors.push('GLB: material is not KHR_materials_unlit');
  if (json.extensionsRequired?.length) errors.push(`GLB: requires extensions ${json.extensionsRequired.join(', ')}`);
}

// USDZ files must be stored uncompressed with each file's data 64-byte aligned (Quick Look requirement).
function checkZipAlignment(errors, buf) {
  for (let offset = 0; buf.readUInt32LE(offset) === 0x04034b50;) {
    const method = buf.readUInt16LE(offset + 8);
    const size = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.toString('utf8', offset + 30, offset + 30 + nameLen);
    const dataStart = offset + 30 + nameLen + extraLen;
    if (method !== 0) errors.push(`USDZ: ${name} is compressed`);
    if (dataStart % 64 !== 0) errors.push(`USDZ: ${name} is not 64-byte aligned`);
    offset = dataStart + size;
  }
}

function checkUsdz(errors, buf, widthM, heightM) {
  checkZipAlignment(errors, buf);
  const files = unzipSync(new Uint8Array(buf));
  const names = Object.keys(files);
  if (names[0] !== 'model.usda') errors.push('USDZ: first file must be model.usda');
  const model = strFromU8(files['model.usda'] ?? new Uint8Array());

  if (!/metersPerUnit = 1\b/.test(model)) errors.push('USDZ: metersPerUnit is not 1');
  if (!/upAxis = "Y"/.test(model)) errors.push('USDZ: upAxis is not Y');
  if (!/preliminary:anchoring:type = "plane"/.test(model)) errors.push('USDZ: missing plane anchoring');
  if (!/preliminary:planeAnchoring:alignment = "vertical"/.test(model)) errors.push('USDZ: not wall (vertical) anchored');
  for (const [, matrix] of model.matchAll(/xformOp:transform = (\(.*\))/g)) {
    if (matrix.replace(/\s/g, '') !== '((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,0,0,1))') {
      errors.push('USDZ: object has a transform; validator expects geometry in world space');
    }
  }
  if (!names.some((n) => /^textures\/.+\.(jpg|png)$/.test(n))) errors.push('USDZ: no JPEG/PNG texture');

  const meshes = names.filter((n) => n.endsWith('.usda')).map((n) => strFromU8(files[n]));
  const field = (re) => meshes.flatMap((m) => [...m.matchAll(re)]).flatMap(([, list]) => tuples(list));
  const points = field(/point3f\[\] points = \[([^\]]*)\]/g);
  const normals = field(/normal3f\[\] normals = \[([^\]]*)\]/g);
  const st = field(/texCoord2f\[\] primvars:st = \[([^\]]*)\]/g);
  if (!points.length) return errors.push('USDZ: no geometry points found');
  checkExtent(errors, 'USDZ', extentOf(points), widthM, heightM, USDZ_AXES);

  // Orientation: facing into the room (+Y) and upright (image top, st v = 0 after three's flipY, at -Z).
  if (!normals.length || normals.some(([x, y, z]) => Math.abs(x) > 1e-3 || Math.abs(y - 1) > 1e-3 || Math.abs(z) > 1e-3)) {
    errors.push('USDZ: normals must all be +Y (facing out of the wall)');
  }
  if (st.length !== points.length || points.some((p, i) => (st[i][1] < 0.5) !== (p[2] < 0))) {
    errors.push('USDZ: image is not upright (top edge must be at -Z)');
  }
}

async function main() {
  const paintings = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
  const catalogue = JSON.parse(await fs.readFile(path.join(OUT_DIR, 'catalogue.json'), 'utf8')).paintings;
  let failed = 0;

  const extra = Object.keys(catalogue).filter((slug) => !paintings.some((p) => p.slug === slug));
  if (extra.length) {
    console.log(`✗ catalogue.json has paintings not in the manifest: ${extra.join(', ')}`);
    failed++;
  }

  for (const p of paintings) {
    const errors = [];
    const entry = catalogue[p.slug];
    const widthM = p.widthIn * INCH_TO_M;
    const heightM = p.heightIn * INCH_TO_M;
    const sizes = {};

    if (!entry) {
      errors.push('missing from catalogue.json');
    } else {
      for (const kind of ['glb', 'usdz', 'poster']) {
        const file = path.join(OUT_DIR, entry[kind].split('?')[0]);
        const buf = await fs.readFile(file).catch(() => null);
        if (!buf) {
          errors.push(`${kind} missing: ${path.relative(OUT_DIR, file)}`);
          continue;
        }
        sizes[kind] = buf.length;
        if (kind !== 'poster' && buf.length > MAX_FILE_BYTES) {
          errors.push(`${kind} is ${(buf.length / 1024).toFixed(0)} KB (limit ${(MAX_FILE_BYTES / 1024).toFixed(0)} KB)`);
        }
        try {
          if (kind === 'glb') checkGlb(errors, buf, widthM, heightM);
          if (kind === 'usdz') checkUsdz(errors, buf, widthM, heightM);
        } catch (err) {
          errors.push(`${kind} could not be parsed: ${err.message}`);
        }
      }
    }

    if (errors.length) {
      failed++;
      console.log(`✗ ${p.slug}\n    ${errors.join('\n    ')}`);
    } else {
      console.log(`✓ ${p.slug}  ${p.widthIn}×${p.heightIn} in  glb ${(sizes.glb / 1024).toFixed(0)} KB  usdz ${(sizes.usdz / 1024).toFixed(0)} KB`);
    }
  }

  console.log(failed ? `\n${failed} problem(s) found.` : `\nAll ${paintings.length} painting(s) OK.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
