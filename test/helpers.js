// Test helpers: a fake fetch, so no test needs a server.

export function makeFetch(routes = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const key = String(url);
    calls.push(key);
    const value = routes[key];
    if (value === undefined) {
      return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }
    if (typeof value === 'string') {
      return new Response(value, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (value && typeof value === 'object' && '__status' in value) {
      return new Response(value.body ?? '', {
        status: value.__status,
        headers: { 'content-type': 'text/plain' },
      });
    }
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

export function twoAgentNetwork(overrides = {}) {
  return {
    metadata: { description: 'A test network.' },
    tools: [
      {
        name: 'desk',
        function: { description: 'Front desk of the test network.' },
        instructions: 'Pass the request to the helper.',
        tools: ['helper'],
      },
      {
        name: 'helper',
        function: { description: 'Answers the request.' },
        instructions: 'Answer plainly.',
        tools: [],
      },
    ],
    ...overrides,
  };
}

/** Routes for a small conforming site at site.example/agents/. */
export function siteRoutes({ base = 'https://site.example/agents/', network = twoAgentNetwork(), manifestExtra = {} } = {}) {
  return {
    [`${base}agent-manifest.json`]: {
      brand: 'Test site',
      networks: [
        {
          name: 'transit',
          front_man: 'desk',
          hocon: './transit.network.json',
          description: 'A test network.',
        },
      ],
      allowed_peers: [],
      llm_router: { base_url: 'https://router.example/v1', model: 'test-model' },
      ...manifestExtra,
    },
    [`${base}transit.network.json`]: network,
    [`${base}links.json`]: { version: 1, networks: { transit: {} } },
  };
}
