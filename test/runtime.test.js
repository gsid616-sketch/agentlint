import test from 'node:test';
import assert from 'node:assert/strict';

import { AgentRuntime, RuntimeError, validateArguments } from '../src/runtime.js';
import { ConsentGate } from '../src/consent.js';
import { createScriptedRouter } from '../src/router.js';
import { makeFetch, twoAgentNetwork } from './helpers.js';

const auditAction = {
  name: 'audit_site',
  description: 'Audits one site.',
  effect: 'read',
  parameters: {
    type: 'object',
    properties: { url: { type: 'string' } },
    required: ['url'],
  },
  async handler({ url }) {
    return `REPORT for ${url}`;
  },
};

const peerUrl = 'https://peer.example/agents/transit';

function peerNetwork() {
  return {
    metadata: { description: 'Peer network.' },
    tools: [
      {
        name: 'ledger_desk',
        function: { description: 'Front desk of the peer.' },
        instructions: 'Pass the question to the helper.',
        tools: ['fare_helper'],
      },
      {
        name: 'fare_helper',
        function: { description: 'Answers the question.' },
        instructions: 'Use the table.',
        tools: [],
      },
    ],
  };
}

function peerRoutes() {
  return {
    'https://peer.example/agents/agent-manifest.json': {
      networks: [{ name: 'transit', front_man: 'ledger_desk', hocon: './transit.network.json' }],
    },
    'https://peer.example/agents/transit.network.json': peerNetwork(),
  };
}

test('a two-agent run calls an internal agent and a site action', async () => {
  const router = createScriptedRouter({
    pick: ({ agent }) => {
      if (agent === 'desk') return { name: 'helper', arguments: { request: 'audit https://site.example/x' } };
      if (agent === 'helper') return { name: 'website_audit_site', arguments: { url: 'https://site.example/x' } };
      return null;
    },
  });
  const runtime = new AgentRuntime({ router, actions: [auditAction] });
  const result = await runtime.run({
    network: twoAgentNetwork(),
    networkName: 'test',
    frontMan: 'desk',
    input: 'audit https://site.example/x',
  });

  assert.equal(result.answer, 'REPORT for https://site.example/x');
  const kinds = result.trace.map((event) => event.type);
  assert.ok(kinds.includes('agent'));
  assert.ok(kinds.includes('call'));
  assert.ok(kinds.includes('action'));
  assert.ok(kinds.includes('action-result'));
});

test('a peer call without consent fails closed and makes no request', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [peerUrl] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  const fetchImpl = makeFetch(peerRoutes());
  const pick = ({ agent, capabilities }) => {
    if (agent !== 'desk') return null;
    const peer = capabilities.find((capability) => capability.kind === 'peer');
    return peer ? { name: peer.name, arguments: { request: 'ferry times' } } : null;
  };
  const runtime = new AgentRuntime({
    router: createScriptedRouter({ pick }),
    fetchImpl,
    allowedPeers: ['*'],
    consent: new ConsentGate(),
  });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'ferry times', baseUrl: 'https://caller.example/' });
  assert.match(result.answer, /Not permitted/);
  assert.equal(fetchImpl.calls.length, 0);
  assert.ok(result.trace.some((event) => event.type === 'blocked' && event.reason === 'no-consent-handler'));
});

test('a consented peer network loads and runs in the caller browser', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [peerUrl] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  const asked = [];
  const consent = new ConsentGate({
    confirm: async (request) => {
      asked.push(request);
      return true;
    },
  });
  const fetchImpl = makeFetch(peerRoutes());
  const pick = ({ agent }) => {
    if (agent === 'desk') return { name: 'peer_transit', arguments: { request: 'ferry times' } };
    if (agent === 'ledger_desk') return { name: 'fare_helper', arguments: { request: 'ferry times' } };
    return null;
  };
  const router = createScriptedRouter({
    pick,
    replies: { fare_helper: 'FERRY TABLE: 06:40, 4.50' },
  });
  const runtime = new AgentRuntime({ router, fetchImpl, consent, allowedPeers: ['*'] });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'ferry times', baseUrl: 'https://caller.example/' });

  assert.equal(result.answer, 'FERRY TABLE: 06:40, 4.50');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].origin, 'https://peer.example');
  const peerEvent = result.trace.find((event) => event.type === 'peer');
  assert.ok(peerEvent);
  assert.equal(peerEvent.privateContext, 'withheld');
  assert.ok(fetchImpl.calls.includes('https://peer.example/agents/transit.network.json'));
});

test('private context never reaches a peer request', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [peerUrl] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  const seen = [];
  const inner = createScriptedRouter({
    pick: ({ agent }) => {
      if (agent === 'desk') return { name: 'peer_transit', arguments: { request: 'ferry times' } };
      if (agent === 'ledger_desk') return { name: 'fare_helper', arguments: { request: 'ferry times' } };
      return null;
    },
    replies: { fare_helper: 'OK' },
  });
  const router = {
    ...inner,
    async chat(args) {
      seen.push(JSON.stringify(args.messages));
      return inner.chat(args);
    },
  };
  const runtime = new AgentRuntime({
    router,
    fetchImpl: makeFetch(peerRoutes()),
    consent: new ConsentGate({ confirm: () => true }),
    allowedPeers: ['*'],
  });

  await runtime.run({
    network,
    frontMan: 'desk',
    input: 'ferry times',
    baseUrl: 'https://caller.example/',
    privateContext: { sessionToken: 'secret-token-value' },
  });

  assert.ok(seen.length > 0);
  assert.ok(seen.every((messages) => !messages.includes('secret-token-value')));
});

test('the publisher peer policy blocks an origin before consent is asked', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [peerUrl] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  let asked = 0;
  const fetchImpl = makeFetch(peerRoutes());
  const runtime = new AgentRuntime({
    router: createScriptedRouter({
      pick: ({ agent, capabilities }) => {
        if (agent !== 'desk') return null;
        const peer = capabilities.find((capability) => capability.kind === 'peer');
        return peer ? { name: peer.name, arguments: { request: 'ferry times' } } : null;
      },
    }),
    fetchImpl,
    allowedPeers: ['https://other.example'],
    consent: new ConsentGate({ confirm: () => { asked += 1; return true; } }),
  });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'ferry times', baseUrl: 'https://caller.example/' });
  assert.match(result.answer, /peer policy/);
  assert.equal(asked, 0);
  assert.equal(fetchImpl.calls.length, 0);
});

test('a peer network with an invalid front agent fails closed', async () => {
  const routes = peerRoutes();
  routes['https://peer.example/agents/agent-manifest.json'] = {
    networks: [{ name: 'transit', front_man: 'ghost', hocon: './transit.network.json' }],
  };
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [peerUrl] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  const runtime = new AgentRuntime({
    router: createScriptedRouter({
      pick: ({ agent }) => {
        if (agent === 'desk') return { name: 'peer_transit', arguments: { request: 'ferry times' } };
        if (agent === 'ledger_desk') return { name: 'fare_helper', arguments: { request: 'ferry times' } };
        return null;
      },
    }),
    fetchImpl: makeFetch(routes),
    consent: new ConsentGate({ confirm: () => true }),
    allowedPeers: ['*'],
  });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'ferry times', baseUrl: 'https://caller.example/' });
  assert.match(result.answer, /peer network is not valid/);
});

test('a write action needs the visitor to confirm it', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [] },
    ],
  });
  const writeAction = {
    name: 'send_order',
    description: 'Sends a demo order.',
    effect: 'write',
    parameters: { type: 'object', properties: {}, additionalProperties: true },
    async handler() {
      throw new Error('the handler must not run without confirmation');
    },
  };
  const runtime = new AgentRuntime({
    router: createScriptedRouter({
      pick: ({ agent }) => (agent === 'desk' ? { name: 'website_send_order', arguments: { item: 'pizza' } } : null),
    }),
    actions: [writeAction],
    confirmAction: () => false,
  });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'order a pizza', baseUrl: 'https://site.example/' });
  assert.match(result.did ? result.answer : result.answer, /did not confirm/);
  assert.ok(result.trace.some((event) => event.type === 'blocked' && event.reason === 'no-confirmation'));
});

test('an action rejects arguments that do not match its schema', async () => {
  const network = twoAgentNetwork({
    tools: [{ name: 'desk', function: { description: 'front' }, instructions: 'x', tools: [] }],
  });
  const runtime = new AgentRuntime({
    router: createScriptedRouter({
      pick: ({ agent }) => (agent === 'desk' ? { name: 'website_audit_site', arguments: {} } : null),
    }),
    actions: [auditAction],
  });

  const result = await runtime.run({ network, frontMan: 'desk', input: 'audit', baseUrl: 'https://site.example/' });
  assert.match(result.answer, /do not match the action schema/);
});

test('the agent-call budget stops a chain', async () => {
  const router = createScriptedRouter({
    pick: ({ agent }) => {
      if (agent === 'desk') return { name: 'helper', arguments: { request: 'again' } };
      if (agent === 'helper') return { name: 'website_audit_site', arguments: { url: 'https://site.example/x' } };
      return null;
    },
  });
  const runtime = new AgentRuntime({ router, actions: [auditAction], limits: { maxAgentCalls: 1 } });
  const result = await runtime.run({ network: twoAgentNetwork(), frontMan: 'desk', input: 'go' });
  // The budget error becomes a tool result, so the front agent reports it instead
  // of pretending the chain worked.
  assert.match(result.answer, /budget/);
  assert.ok(result.trace.some((event) => event.type === 'error' && /budget/.test(event.message)));
});

test('run throws on a network that cannot run, such as a cycle', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'a' }, instructions: 'x', tools: ['helper'] },
      { name: 'helper', function: { description: 'b' }, instructions: 'x', tools: ['desk'] },
    ],
  });
  const runtime = new AgentRuntime({ router: createScriptedRouter({}) });
  await assert.rejects(() => runtime.run({ network, frontMan: 'desk', input: 'go' }), RuntimeError);
});

test('validateArguments checks required keys and types', () => {
  const schema = {
    type: 'object',
    properties: { url: { type: 'string' }, limit: { type: 'number' }, tags: { type: 'array' } },
    required: ['url'],
  };
  assert.deepEqual(validateArguments(schema, { url: 'https://x.example' }), []);
  assert.equal(validateArguments(schema, {}).length, 1);
  assert.ok(validateArguments(schema, { url: 4 }).some((problem) => problem.includes('url')));
  assert.ok(validateArguments(schema, { url: 'x', tags: 'nope' }).some((problem) => problem.includes('tags')));
});

test('a same-origin peer needs no consent', async () => {
  const network = twoAgentNetwork({
    tools: [
      { name: 'desk', function: { description: 'front' }, instructions: 'x', tools: ['/peer/site'] },
      { name: 'helper', function: { description: 'helper' }, instructions: 'x', tools: [] },
    ],
  });
  let asked = 0;
  const fetchImpl = makeFetch({
    'https://caller.example/peer/agent-manifest.json': {
      networks: [{ name: 'site', front_man: 'ledger_desk', hocon: './site.network.json' }],
    },
    'https://caller.example/peer/site.network.json': peerNetwork(),
  });
  const runtime = new AgentRuntime({
    router: createScriptedRouter({
      pick: ({ agent }) => {
        if (agent === 'desk') return { name: 'peer_site', arguments: { request: 'ferry times' } };
        if (agent === 'ledger_desk') return { name: 'fare_helper', arguments: { request: 'ferry times' } };
        return null;
      },
      replies: { fare_helper: 'LOCAL PEER OK' },
    }),
    fetchImpl,
    allowedPeers: [],
    consent: new ConsentGate({ confirm: () => { asked += 1; return true; } }),
  });

  const result = await runtime.run({
    network,
    frontMan: 'desk',
    input: 'ferry times',
    baseUrl: 'https://caller.example/',
  });
  assert.equal(result.answer, 'LOCAL PEER OK');
  assert.equal(asked, 0);
});

test('consent decisions are scoped to one origin and can be forgotten', async () => {
  let asked = 0;
  const gate = new ConsentGate({ confirm: ({ origin }) => { asked += 1; return origin === 'https://a.example'; } });
  assert.equal((await gate.request({ origin: 'https://a.example', purpose: 'p', url: 'https://a.example/x' })).allowed, true);
  assert.equal((await gate.request({ origin: 'https://a.example', purpose: 'p', url: 'https://a.example/y' })).allowed, true);
  assert.equal(asked, 1);
  assert.equal((await gate.request({ origin: 'https://b.example', purpose: 'p', url: 'https://b.example/x' })).allowed, false);
  assert.equal(asked, 2);
  gate.forget('https://a.example');
  assert.equal(gate.decisionFor('https://a.example'), null);
  assert.equal(gate.decisionFor('https://b.example'), 'deny');
});
