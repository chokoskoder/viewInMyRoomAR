// Serves docs/ for local testing: npm run serve [-- --port 8080]
// Binds to all interfaces so a phone on the same Wi-Fi can open it.

import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OUT_DIR } from './config.mjs';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.usdz': 'model/vnd.usdz+zip',
  '.webp': 'image/webp',
};

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = path.join(OUT_DIR, path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, ''));
  try {
    const body = await fs.readFile(file.endsWith(path.sep) ? path.join(file, 'ar.html') : file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
  console.log(`http://localhost:${port}/ar.html?id=test-grid`);
  if (lan) console.log(`http://${lan.address}:${port}/ar.html?id=test-grid  (phone on same Wi-Fi)`);
});
