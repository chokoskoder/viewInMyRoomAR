// Shared settings for build.mjs and validate.mjs.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PAINTINGS_DIR = path.join(ROOT, 'paintings');
export const MANIFEST = path.join(PAINTINGS_DIR, 'paintings.json');
export const SITE_DIR = path.join(ROOT, 'site');
export const OUT_DIR = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : path.join(ROOT, 'docs');

export const INCH_TO_M = 0.0254;

// Texture: longest side in px. Quality starts high and steps down until both files fit.
export const MAX_TEXTURE_PX = 2048;
export const MIN_TEXTURE_PX = 1024;
export const JPEG_QUALITY_START = 0.9;
export const JPEG_QUALITY_MIN = 0.6;

// Per-file limit for each GLB and USDZ.
export const MAX_FILE_BYTES = 1024 * 1024;

// Dimension tolerance used by validate.mjs (metres).
export const SIZE_TOLERANCE_M = 0.001;

export const POSTER_PX = 1024;

// Bump this whenever the model output changes, so every painting gets rebuilt.
export const BUILD_VERSION = 1;
