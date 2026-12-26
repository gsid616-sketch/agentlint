import test from 'node:test';
import assert from 'node:assert/strict';

import { auditSite, formatReport } from '../src/audit.js';
import { makeFetch, siteRoutes, twoAgentNetwork } from './helpers.js';

const byId = (report, id) => report.checks.find((check) => check.id === id);

test('auditSite passes a conforming site and names the agents', async () => {
  const fetchImpl = makeFetch(siteRoutes());
  const report = await auditSite('https://site.example/agents/transit', {
    fetchImpl,
    origin: 'https://caller.example',
  });

  assert.equal(report.conforming, true);
  assert.equal(report.counts.fail, 0);
  assert.equal(report.networkName, 'transit');
  assert.deepEqual(report.agents.map((agent) => agent.name), ['desk', 'helper']);
  assert.equal(byId(report, 'manifest.cors').status, 'pass');
  assert.equal(byId(report, 'network.front_man').status, 'pass');
  assert.equal(byId(report, 'links.published').status, 'pass');
  assert.match(report.text, /Verdict: Conforming/);
});

test('auditSite does not claim CORS from a same-origin read', async () => {
  const report = await auditSite('https://site.example/agents/transit', {
    fetchImpl: makeFetch(siteRoutes()),
    origin: 'https://site.example',
  });
  assert.equal(byId(report, 'manifest.cors').status, 'info');
});

test('auditSite refuses a network name the site does not publish', async () => {
  const report = await auditSite('https://site.example/agents/bus', { fetchImpl: makeFetch(siteRoutes()) });
  assert.equal(report.conforming, false);
  const check = byId(report, 'manifest.network-match');
  assert.equal(check.status, 'fail');
  assert.match(check.detail, /Published names: transit/);
});

test('auditSite fails when the manifest is missing', async () => {
  const report = await auditSite('https://empty.example/agents/transit', { fetchImpl: makeFetch({}) });
  assert.equal(report.conforming, false);
  assert.equal(byId(report, 'manifest.reachable').status, 'fail');
});

test('auditSite fails when front_man is not in the network', async () => {
  const routes = siteRoutes();
  routes['https://site.example/agents/agent-manifest.json'] = {
    networks: [{ name: 'transit', front_man: 'ghost', hocon: './transit.network.json' }],
  };
  const report = await auditSite('https://site.example/agents/transit', { fetchImpl: makeFetch(routes) });
  assert.equal(report.conforming, false);
  assert.equal(byId(report, 'network.front_man').status, 'fail');
});

test('auditSite fails on a network with unresolved substitutions', async () => {
  const routes = siteRoutes();
  routes['https://site.example/agents/transit.network.json'] =
    '{"metadata":{"description":"x"},"tools":[{"name":"desk","function":{"description":"Model ${MODEL}"},"tools":[]}]}';
  const report = await auditSite('https://site.example/agents/transit', { fetchImpl: makeFetch(routes) });
  assert.equal(report.conforming, false);
  assert.equal(byId(report, 'network.resolved').status, 'fail');
});

test('auditSite warns when a peer origin is not declared in allowed_peers', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: ['https://other.example/agents/x'] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  const report = await auditSite('https://site.example/agents/transit', {
    fetchImpl: makeFetch(siteRoutes({ network })),
  });
  const check = byId(report, 'peers.policy');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /other\.example/);
});

test('auditSite accepts a site base URL and a missing links.json as a warning', async () => {
  const routes = siteRoutes();
  delete routes['https://site.example/agents/links.json'];
  const report = await auditSite('https://site.example/agents/', { fetchImpl: makeFetch(routes) });
  assert.equal(report.conforming, true);
  assert.equal(byId(report, 'links.published').status, 'warn');
});

test('auditSite rejects a non-http URL without a fetch', async () => {
  const fetchImpl = makeFetch({});
  const report = await auditSite('javascript:alert(1)', { fetchImpl });
  assert.equal(report.conforming, false);
  assert.equal(byId(report, 'url.valid').status, 'fail');
  assert.equal(fetchImpl.calls.length, 0);
});

test('formatReport marks each check and states the verdict', async () => {
  const report = await auditSite('https://site.example/agents/transit', { fetchImpl: makeFetch(siteRoutes()) });
  const text = formatReport(report);
  assert.match(text, /^AgentLint report for https:\/\/site\.example\/agents\/transit/);
  assert.match(text, /- PASS agent-manifest\.json is public/);
  assert.match(text, /- PASS links\.json \(optional\)/);
});
