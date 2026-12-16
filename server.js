// Minimal local web server: browsers will not load JavaScript modules from a file.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8317;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp',
};
const url = `http://localhost:${port}`;
const openBrowser = () => { if (process.argv.includes('--open')) exec(`start "" ${url}`); };

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, url).pathname);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root + sep) || !types[extname(file)]) throw new Error('not served');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
})
  .on('error', err => {
    if (err.code !== 'EADDRINUSE') throw err;
    console.log(`Already running at ${url}`);
    openBrowser();
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Final Mile is running at ${url}  (close this window to stop)`);
    openBrowser();
  });
