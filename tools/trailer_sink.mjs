// Catches the video the game films of itself (?trailer&record) and writes it to the trailer folder.
// Run:  node tools/trailer_sink.mjs      (listens on localhost:8318 only)
import { createServer } from 'node:http';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'trailer');
mkdirSync(out, { recursive: true });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': '*' };

createServer((req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  if (req.method !== 'POST') return res.writeHead(405, cors).end();
  const name = basename(new URL(req.url, 'http://localhost').pathname);
  if (!/^trailer-raw\.(webm|mp4)$/.test(name)) return res.writeHead(400, cors).end();
  const file = createWriteStream(join(out, name));
  req.pipe(file);
  file.on('finish', () => { console.log('saved', name, file.bytesWritten); res.writeHead(200, cors).end('ok'); });
  file.on('error', () => res.writeHead(500, cors).end());
}).listen(8318, '127.0.0.1', () => console.log('Waiting for the trailer on http://localhost:8318'));
