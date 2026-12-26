import test from 'node:test';
import assert from 'node:assert/strict';

import {
  baseFromPeerUrl,
  discoverNetwork,
  manifestUrlFor,
  resolvePublishedUrl,
  selectNetwork,
  validateManifest,
} from '../src/manifest.js';
import { makeFetch } from './helpers.js';

const goodManifest = {
  brand: 'Example',
  networks: [{ name: 'transit', front_man: 'desk', hocon: './transit.network.json' }],
  allowed_peers: ['https://peer.example'],
};

test('validateManifest accepts a manifest with name, front_man and hocon', () => {
  const result = validateManifest(goodManifest);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test('validateManifest reports every missing required field', () => {
  const result = validateManifest({ networks: [{ name: 'x' }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('front_man')));
  assert.ok(result.errors.some((error) => error.includes('hocon')));
});

test('validateManifest rejects duplicate network names and a non-array allowed_peers', () => {
  const result = validateManifest({
    networks: [
      { name: 'a', front_man: 'x', hocon: './a.json' },
      { name: 'a', front_man: 'y', hocon: './b.json' },
    ],
    allowed_peers: 'https://peer.example',
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes('same name')));
  assert.ok(result.errors.some((error) => error.includes('allowed_peers')));
});

test('selectNetwork uses an exact name match only', () => {
  assert.equal(selectNetwork(goodManifest, 'transit')?.front_man, 'desk');
  assert.equal(selectNetwork(goodManifest, 'Transit'), null);
  assert.equal(selectNetwork(goodManifest, 'transit '), null);
  assert.equal(selectNetwork(goodManifest, ''), null);
});

test('baseFromPeerUrl splits a peer-network URL into base and name', () => {
  assert.deepEqual(baseFromPeerUrl('https://peer.example/agents/transit'), {
    base: 'https://peer.example/agents/',
    name: 'transit',
  });
  assert.deepEqual(baseFromPeerUrl('https://peer.example/transit'), {
    base: 'https://peer.example/',
    name: 'transit',
  });
  assert.deepEqual(baseFromPeerUrl('https://peer.example/'), { base: 'https://peer.example/', name: '' });
});

test('resolvePublishedUrl and manifestUrlFor keep the base path', () => {
  assert.equal(resolvePublishedUrl('https://peer.example/agents/', 'transit.json'), 'https://peer.example/agents/transit.json');
  assert.equal(resolvePublishedUrl('https://peer.example/agents/', 'https://cdn.example/x.json'), 'https://cdn.example/x.json');
  assert.equal(manifestUrlFor('https://peer.example/agents'), 'https://peer.example/agents/agent-manifest.json');
});

test('discoverNetwork finds the exact network and resolves its definition URL', async () => {
  const fetchImpl = makeFetch({
    'https://peer.example/agents/agent-manifest.json': {
      networks: [{ name: 'transit', front_man: 'desk', hocon: './transit.network.json' }],
    },
  });
  const found = await discoverNetwork({ peerUrl: 'https://peer.example/agents/transit', fetchImpl });
  assert.equal(found.entry.name, 'transit');
  assert.equal(found.networkUrl, 'https://peer.example/agents/transit.network.json');
  assert.equal(found.requestedName, 'transit');
});

test('discoverNetwork fails instead of choosing a different network', async () => {
  const fetchImpl = makeFetch({
    'https://peer.example/agents/agent-manifest.json': {
      networks: [{ name: 'transit', front_man: 'desk', hocon: './transit.network.json' }],
    },
  });
  await assert.rejects(
    () => discoverNetwork({ peerUrl: 'https://peer.example/agents/bus', fetchImpl }),
    /publishes no network named "bus"/,
  );
});

test('discoverNetwork fails with a clear reason when the manifest is missing', async () => {
  const fetchImpl = makeFetch({});
  await assert.rejects(() => discoverNetwork({ base: 'https://empty.example/', fetchImpl }), /not readable/);
});
