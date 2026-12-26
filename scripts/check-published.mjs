#!/usr/bin/env node
// Check the files in this repository the way a browser on another origin would
// read them. Runs offline: a local file system stands in for the network.

import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSite } from '../src/audit.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

async function localFetch(url) {
  const parsed = new URL(url);
  if (parsed.host !== 'local.test') return new Response('not found', { status: 404 });
  const filePath = join(root, decodeURIComponent(parsed.pathname));
  try {
    const body = await readFile(filePath);
    const type = extname(filePath) === '.json' ? 'application/json' : 'text/plain';
    return new Response(body, { status: 200, headers: { 'content-type': type } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

const targets = ['https://local.test/', 'https://local.test/peer/harbor_ledger'];
let failed = 0;

for (const target of targets) {
  const report = await auditSite(target, { fetchImpl: localFetch, origin: null });
  console.log(report.text);
  console.log('');
  if (!report.conforming) failed += 1;
}

if (failed) {
  console.error(`FAIL: ${failed} published site(s) are not conforming.`);
  process.exit(1);
}
console.log('OK: every published site in this repository passes the required checks.');
