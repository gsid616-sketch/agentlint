// Rules for a published, data-only agent network (Neuro SAN data model), per
// section 2 of the MVP profile. A network is one JSON object with a top-level
// "tools" array; each entry is an agent.

const HTTP_URL = /^https?:\/\//i;
const RELATIVE_REF = /^(\.{1,2}\/|\/)/;

/** Classify one entry of an agent's tools array. */
export function classifyTarget(target, agents) {
  if (typeof target === 'string') {
    const value = target.trim();
    if (HTTP_URL.test(value)) return { kind: 'peer', url: value };
    if (RELATIVE_REF.test(value)) return { kind: 'peer', url: value, relative: true };
    if (agents.has(value)) return { kind: 'local', name: value };
    return { kind: 'unknown', ref: value };
  }
  if (target && typeof target === 'object' && typeof target.url === 'string') {
    const value = target.url.trim();
    if (HTTP_URL.test(value)) {
      return { kind: 'mcp', url: value, tools: Array.isArray(target.tools) ? target.tools : null };
    }
    if (RELATIVE_REF.test(value)) {
      return { kind: 'mcp', url: value, relative: true, tools: Array.isArray(target.tools) ? target.tools : null };
    }
    return { kind: 'unknown', ref: value };
  }
  return { kind: 'unknown', ref: typeof target === 'object' ? JSON.stringify(target) : String(target) };
}

/**
 * Links of one agent, split by kind.
 * @param {any} agent
 * @param {Map<string, any>} agents
 */
export function agentLinks(agent, agents) {
  const links = { local: [], peers: [], mcp: [], unknown: [] };
  const targets = Array.isArray(agent?.tools) ? agent.tools : [];
  for (const target of targets) {
    const item = classifyTarget(target, agents);
    if (item.kind === 'local') {
      links.local.push({ name: item.name, description: agents.get(item.name)?.function?.description ?? '' });
    } else if (item.kind === 'peer') {
      links.peers.push({ url: item.url, relative: Boolean(item.relative) });
    } else if (item.kind === 'mcp') {
      links.mcp.push({ url: item.url, tools: item.tools, relative: Boolean(item.relative) });
    } else {
      links.unknown.push(item.ref);
    }
  }
  // Keep the first peer address only once, so a repeated link cannot double-count.
  const seen = new Set();
  links.peers = links.peers.filter((peer) => {
    if (seen.has(peer.url)) return false;
    seen.add(peer.url);
    return true;
  });
  return links;
}

/**
 * Validate a resolved network document.
 * @param {any} document
 * @param {{ frontMan?: string|null, text?: string }} options
 */
export function validateNetwork(document, options = {}) {
  const errors = [];
  const warnings = [];
  const agents = new Map();

  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return { ok: false, errors: ['The network definition is not a JSON object.'], warnings, agents, frontMan: null };
  }
  if ('include' in document || 'includes' in document || 'substitutions' in document) {
    errors.push('The network has unresolved includes or substitutions. Publish a resolved document.');
  }
  if (!document.metadata || typeof document.metadata !== 'object') {
    warnings.push('No metadata object. A short description helps callers and discovery.');
  } else if (typeof document.metadata.description !== 'string' || !document.metadata.description.trim()) {
    warnings.push('metadata.description is empty. Callers use it to decide when to use the network.');
  }
  if (!Array.isArray(document.tools) || document.tools.length === 0) {
    errors.push('The network has no "tools" array of agents.');
  }

  const entries = Array.isArray(document.tools) ? document.tools : [];
  entries.forEach((agent, index) => {
    const at = `tools[${index}]`;
    if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
      errors.push(`${at} is not an object.`);
      return;
    }
    if (typeof agent.name !== 'string' || !agent.name.trim()) {
      errors.push(`${at}.name is required.`);
      return;
    }
    if (agents.has(agent.name)) {
      errors.push(`The agent name "${agent.name}" is used more than once.`);
      return;
    }
    if (typeof agent.function?.description !== 'string' || !agent.function.description.trim()) {
      errors.push(`The agent "${agent.name}" has no function.description.`);
    }
    if (agent.function?.parameters !== undefined) {
      const parameters = agent.function.parameters;
      if (!parameters || typeof parameters !== 'object' || parameters.type !== 'object') {
        errors.push(`The agent "${agent.name}" has function.parameters that is not a JSON Schema object.`);
      }
    }
    if (typeof agent.instructions !== 'string' || !agent.instructions.trim()) {
      warnings.push(`The agent "${agent.name}" has no instructions, so a model cannot reason with it.`);
    }
    if (agent.tools !== undefined && !Array.isArray(agent.tools)) {
      errors.push(`The agent "${agent.name}" has a tools value that is not an array.`);
    }
    agents.set(agent.name, agent);
  });

  // Second pass: every target must resolve. Unknown local names are errors.
  for (const [name, agent] of agents) {
    for (const missing of agentLinks(agent, agents).unknown) {
      errors.push(`The agent "${name}" lists the target "${missing}", which is neither an agent in this network nor an http(s) URL.`);
    }
  }

  const frontMan = options.frontMan ?? null;
  if (frontMan !== null) {
    if (typeof frontMan !== 'string' || !frontMan.trim()) {
      errors.push('The manifest entry names no front_man.');
    } else if (!agents.has(frontMan)) {
      errors.push(`The front agent "${frontMan}" is not one of the published agents.`);
    }
  }

  const cycles = findCycles(agents);
  for (const cycle of cycles) {
    errors.push(`The agents form a cycle: ${cycle.join(' -> ')}. A runtime cannot stop such a call path.`);
  }

  return { ok: errors.length === 0, errors, warnings, agents, frontMan: frontMan && agents.has(frontMan) ? frontMan : null };
}

/** Agent names reachable from a front agent, following local references only. */
export function reachableFrom(agents, start) {
  const reached = new Set();
  const queue = [start];
  while (queue.length) {
    const name = queue.shift();
    if (reached.has(name) || !agents.has(name)) continue;
    reached.add(name);
    for (const link of agentLinks(agents.get(name), agents).local) queue.push(link.name);
  }
  return reached;
}

/** All local-reference cycles in a network. */
export function findCycles(agents) {
  const cycles = [];
  const state = new Map(); // 0 = new, 1 = on stack, 2 = done
  const stack = [];

  const visit = (name) => {
    const current = state.get(name) ?? 0;
    if (current === 2) return;
    if (current === 1) {
      const start = stack.indexOf(name);
      if (start !== -1) cycles.push([...stack.slice(start), name]);
      return;
    }
    state.set(name, 1);
    stack.push(name);
    const agent = agents.get(name);
    if (agent) {
      for (const link of agentLinks(agent, agents).local) visit(link.name);
    }
    stack.pop();
    state.set(name, 2);
  };

  for (const name of agents.keys()) visit(name);
  return cycles;
}

/** Every external agent-network address in a network, in order, once each. */
export function peerUrls(document) {
  const agents = new Map(
    (Array.isArray(document?.tools) ? document.tools : [])
      .filter((agent) => agent && typeof agent.name === 'string')
      .map((agent) => [agent.name, agent]),
  );
  const urls = [];
  for (const agent of agents.values()) {
    for (const peer of agentLinks(agent, agents).peers) {
      if (!urls.includes(peer.url)) urls.push(peer.url);
    }
  }
  return urls;
}

/** Does an origin policy allow this origin? "*" allows every origin. */
export function originAllowed(allowedPeers, origin) {
  if (!Array.isArray(allowedPeers)) return false;
  if (allowedPeers.includes('*')) return true;
  return allowedPeers.some((entry) => {
    try {
      return new URL(entry).origin === origin;
    } catch {
      return false;
    }
  });
}
