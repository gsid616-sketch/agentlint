#!/usr/bin/env node
// A dependency-free static server for local work. It sends the headers a real
// host must send, so a second origin can read the public agent files, and it
// serves the sample peer site on a second port.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

const port = Number(arg('port', process.env.PORT ?? 3000));
const peerPort = Number(arg('peer-port', process.env.PEER_PORT ?? 3001));
const host = arg('host', '0.0.0.0');

function handler(baseDir) {
  return async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      response.writeHead(400).end('Bad request');
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';

    const filePath = normalize(join(baseDir, pathname));
    if (!filePath.startsWith(baseDir + sep) && filePath !== baseDir) {
      response.writeHead(403).end('Forbidden');
      return;
    }

    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new Error('not a file');
      const body = await readFile(filePath);
      response.writeHead(200, {
        'content-type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type, authorization, accept',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`Not found: ${pathname}`);
    }
  };
}

createServer(handler(root)).listen(port, host, () => {
  console.log(`AgentLint       http://localhost:${port}/`);
  console.log(`Harbor Ledger   http://localhost:${peerPort}/  (root: peer/)`);
});

createServer(handler(join(root, 'peer'))).listen(peerPort, host, () => {
  console.log(`Sample peer on a second origin: http://localhost:${peerPort}/harbor_ledger`);
});
