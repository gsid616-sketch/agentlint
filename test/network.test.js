import test from 'node:test';
import assert from 'node:assert/strict';

import {
  agentLinks,
  classifyTarget,
  findCycles,
  originAllowed,
  peerUrls,
  reachableFrom,
  validateNetwork,
} from '../src/network.js';
import { twoAgentNetwork } from './helpers.js';

test('validateNetwork accepts a two-agent network with a published front agent', () => {
  const result = validateNetwork(twoAgentNetwork(), { frontMan: 'desk' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.agents.size, 2);
  assert.equal(result.frontMan, 'desk');
});

test('validateNetwork rejects a network without agents', () => {
  const result = validateNetwork({ metadata: { description: 'x' }, tools: [] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('no "tools" array')));
});

test('validateNetwork rejects unresolved includes', () => {
  const result = validateNetwork({ metadata: {}, include: ['base.hocon'], tools: [{ name: 'a' }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('unresolved includes')));
});

test('validateNetwork rejects a duplicate agent name', () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'a' }, tools: [] },
      { name: 'desk', function: { description: 'b' }, tools: [] },
    ],
  });
  const result = validateNetwork(network);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('more than once')));
});

test('validateNetwork rejects a target that is neither an agent nor a URL', () => {
  const network = twoAgentNetwork({
    tools: [{ name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['ghost'] }],
  });
  const result = validateNetwork(network);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('"ghost"')));
});

test('validateNetwork rejects a front_man that is not published', () => {
  const result = validateNetwork(twoAgentNetwork(), { frontMan: 'nobody' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('"nobody"')));
});

test('validateNetwork rejects a cycle between agents', () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['helper'] },
      { name: 'helper', function: { description: 'b' }, instructions: 'x', tools: ['desk'] },
    ],
  });
  const result = validateNetwork(network);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('cycle')));
});

test('reachableFrom follows local agent links only', () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'a' }, tools: ['helper', 'https://peer.example/x'] },
      { name: 'helper', function: { description: 'b' }, tools: [] },
      { name: 'orphan', function: { description: 'c' }, tools: [] },
    ],
  });
  const result = validateNetwork(network);
  const reached = reachableFrom(result.agents, 'desk');
  assert.deepEqual([...reached].sort(), ['desk', 'helper']);
  assert.ok(!reached.has('orphan'));
});

test('findCycles finds a two-agent loop and reports it once', () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'a', function: { description: 'a' }, tools: ['b'] },
      { name: 'b', function: { description: 'b' }, tools: ['a'] },
    ],
  });
  const result = validateNetwork(network);
  const cycles = findCycles(result.agents);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0], ['a', 'b', 'a']);
});

test('agentLinks separates local agents, peer networks and MCP servers', () => {
  const network = twoAgentNetwork({
    tools: [
      {
        name: 'desk',
        function: { description: 'a' },
        tools: ['helper', 'https://peer.example/agents/transit', './peer/harbor_ledger', { url: 'https://tools.example/mcp', tools: ['search'] }],
      },
      { name: 'helper', function: { description: 'b' }, tools: [] },
    ],
  });
  const result = validateNetwork(network);
  const links = agentLinks(result.agents.get('desk'), result.agents);
  assert.equal(links.local.length, 1);
  assert.deepEqual(links.peers.map((peer) => peer.url), [
    'https://peer.example/agents/transit',
    './peer/harbor_ledger',
  ]);
  assert.equal(links.mcp.length, 1);
  assert.deepEqual(links.mcp[0].tools, ['search']);
  assert.deepEqual(links.unknown, []);
});

test('classifyTarget marks relative peer paths as peers', () => {
  assert.equal(classifyTarget('./peer/site', new Map()).kind, 'peer');
  assert.equal(classifyTarget('/agents/site', new Map()).kind, 'peer');
  assert.equal(classifyTarget('ftp://x/y', new Map()).kind, 'unknown');
});

test('peerUrls lists each external network once', () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'a' }, tools: ['https://peer.example/a', 'https://peer.example/a'] },
      { name: 'helper', function: { description: 'b' }, tools: ['https://peer.example/b'] },
    ],
  });
  assert.deepEqual(peerUrls(network), ['https://peer.example/a', 'https://peer.example/b']);
});

test('originAllowed follows the publisher list and the wildcard', () => {
  assert.equal(originAllowed(['https://peer.example'], 'https://peer.example'), true);
  assert.equal(originAllowed(['https://peer.example/path'], 'https://peer.example'), true);
  assert.equal(originAllowed(['https://other.example'], 'https://peer.example'), false);
  assert.equal(originAllowed(['*'], 'https://anything.example'), true);
  assert.equal(originAllowed(undefined, 'https://peer.example'), false);
});
