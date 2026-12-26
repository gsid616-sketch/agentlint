import test from 'node:test';
import assert from 'node:assert/strict';

import { auditSite, formatReport } from '../src/audit.js';
import { makeFetch, siteRoutes } from './helpers.js';

test('a conforming site passes every required check', async () => {
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(siteRoutes()),
    origin: 'https://other.example',
  });
  assert.equal(report.conforming, true);
  assert.equal(report.counts.fail, 0);
  assert.equal(report.networkName, 'transit');
  assert.ok(report.checks.some((check) => check.id === 'manifest.cors' && check.status === 'pass'));
  assert.ok(report.text.includes('Conforming to Worldwide Agentic Web MVP Profile 0.2'));
});

test('a same-origin audit does not claim CORS', async () => {
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(siteRoutes()),
    origin: 'https://site.example',
  });
  const cors = report.checks.find((check) => check.id === 'manifest.cors');
  assert.equal(cors.status, 'info');
  assert.match(cors.detail, /same origin/);
});

test('a site without a manifest fails closed', async () => {
  const report = await auditSite('https://empty.example/', { fetchImpl: makeFetch({}) });
  assert.equal(report.conforming, false);
  const reachable = report.checks.find((check) => check.id === 'manifest.reachable');
  assert.equal(reachable.status, 'fail');
});

test('a peer URL with an unpublished network name fails instead of guessing', async () => {
  const report = await auditSite('https://site.example/agents/bus', {
    fetchImpl: makeFetch(siteRoutes()),
    origin: 'https://other.example',
  });
  assert.equal(report.conforming, false);
  const match = report.checks.find((check) => check.id === 'manifest.network-match');
  assert.equal(match.status, 'fail');
  assert.match(match.detail, /must fail here/);
});

test('an invalid network makes the verdict fail', async () => {
  const network = {
    metadata: { description: 'broken' },
    tools: [{ name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['ghost'] }],
  };
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(siteRoutes({ network })),
    origin: 'https://other.example',
  });
  assert.equal(report.conforming, false);
  assert.ok(report.checks.some((check) => check.id === 'network.agents' && check.status === 'fail'));
});

test('unresolved substitutions fail the resolved-data check', async () => {
  const routes = siteRoutes();
  routes['https://site.example/agents/transit.network.json'] = {
    metadata: { description: '${DESC}' },
    tools: [
      { name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['helper'] },
      { name: 'helper', function: { description: 'b' }, instructions: 'x', tools: [] },
    ],
  };
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(routes),
    origin: 'https://other.example',
  });
  const resolved = report.checks.find((check) => check.id === 'network.resolved');
  assert.equal(resolved.status, 'fail');
  assert.equal(report.conforming, false);
});

test('an undeclared peer origin is a warning, not a failure', async () => {
  const network = {
    metadata: { description: 'peer user' },
    tools: [
      { name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['https://other.example/agents/x'] },
    ],
  };
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(siteRoutes({ network, manifestExtra: { allowed_peers: [] } })),
    origin: 'https://auditor.example',
  });
  const policy = report.checks.find((check) => check.id === 'peers.policy');
  assert.equal(policy.status, 'warn');
  assert.equal(report.conforming, true);
});

test('the text report keeps every check and its status', async () => {
  const report = await auditSite('https://site.example/agents/', {
    fetchImpl: makeFetch(siteRoutes()),
    origin: 'https://other.example',
  });
  for (const check of report.checks) {
    assert.ok(report.text.includes(check.title), check.title);
  }
  assert.equal(formatReport(report), report.text);
});
