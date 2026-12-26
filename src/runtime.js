// The browser agent runtime: one JSON network in, one answer out.
//
// It follows the MVP profile: the graph runs in JavaScript here; peers load only
// after consent and run locally with the caller's router; errors fail closed;
// budgets stop runaway composition; private context does not cross origins.

import { fetchJson } from './fetch-json.js';
import { discoverNetwork } from './manifest.js';
import { ConsentGate, isSameOrigin, originOf } from './consent.js';
import { agentLinks, originAllowed, validateNetwork } from './network.js';

export const DEFAULT_LIMITS = Object.freeze({
  maxStepsPerAgent: 8,
  maxAgentCalls: 24,
  maxDepth: 4,
  maxElapsedMs: 90_000,
});

export class RuntimeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeError';
  }
}

function safeOrigin(url) {
  return originOf(url);
}

function peerToolName(url, used) {
  const tail = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? 'peer');
  const base = `peer_${tail.replace(/[^a-zA-Z0-9_]/g, '_') || 'peer'}`;
  let name = base;
  let index = 2;
  while (used.has(name)) name = `${base}_${index++}`;
  used.add(name);
  return name;
}

/** Validate model arguments against a JSON Schema subset: required keys and types. */
export function validateArguments(schema, args) {
  const problems = [];
  if (!schema || typeof schema !== 'object') return problems;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return ['The arguments are not an object.'];
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (!(key in args)) problems.push(`"${key}" is required.`);
  }
  const types = { string: 'string', number: 'number', integer: 'number', boolean: 'boolean', object: 'object', array: 'object' };
  for (const [key, property] of Object.entries(schema.properties ?? {})) {
    if (!(key in args) || !property || typeof property !== 'object') continue;
    const expected = types[property.type];
    if (!expected) continue;
    const value = args[key];
    const actual = property.type === 'array' ? (Array.isArray(value) ? 'object' : typeof value) : typeof value;
    if (actual !== expected) problems.push(`"${key}" must be of type ${property.type}.`);
    if (property.type === 'array' && !Array.isArray(value)) problems.push(`"${key}" must be an array.`);
  }
  return problems;
}

export class AgentRuntime {
  /**
   * @param {{
   *   router: { chat: Function, label?: string },
   *   actions?: Array<{name:string,description:string,parameters?:any,effect?:'read'|'write'|'irreversible',handler:Function}>,
   *   consent?: ConsentGate|null,
   *   confirmAction?: ((request:{name:string,args:any,effect:string}) => Promise<boolean>|boolean)|null,
   *   allowedPeers?: string[]|null,
   *   fetchImpl?: typeof fetch,
   *   limits?: Partial<typeof DEFAULT_LIMITS>,
   *   onEvent?: (event:any) => void,
   * }} options
   */
  constructor(options = {}) {
    if (!options.router || typeof options.router.chat !== 'function') {
      throw new Error('A router with a chat() function is required.');
    }
    this.router = options.router;
    this.actions = new Map((options.actions ?? []).map((action) => [action.name, action]));
    this.consent = options.consent ?? new ConsentGate();
    this.confirmAction = typeof options.confirmAction === 'function' ? options.confirmAction : null;
    this.allowedPeers = Array.isArray(options.allowedPeers) ? options.allowedPeers : null;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
  }

  /**
   * Run one network.
   * @param {{
   *   network: any, networkName?: string, frontMan?: string, input: string,
   *   baseUrl?: string, privateContext?: Record<string, unknown>|null
   * }} request
   */
  async run({ network, networkName = null, frontMan = null, input, baseUrl = null, privateContext = null }) {
    const check = validateNetwork(network, { frontMan });
    if (!check.ok) throw new RuntimeError(`The network cannot run: ${check.errors.join(' ')}`);

    const entry = frontMan ?? check.frontMan ?? [...check.agents.keys()][0];
    if (!check.agents.has(entry)) throw new RuntimeError(`The front agent "${entry}" is not in the network.`);

    const ctx = {
      startedAt: Date.now(),
      calls: 0,
      base:
        baseUrl ??
        (typeof location !== 'undefined' ? new URL('./', location.href).href : 'http://localhost/'),
      trace: [],
      emitted: 0,
      privateContext,
      lastCall: null,
      repeats: 0,
    };

    await this.emit(ctx, {
      type: 'start',
      network: networkName,
      frontMan: entry,
      router: this.router.label ?? this.router.id ?? 'router',
      privateContextKeys: privateContext && typeof privateContext === 'object' ? Object.keys(privateContext) : [],
    });

    try {
      const result = await this.invoke(ctx, network, entry, String(input ?? ''), 0, {
        actionsAllowed: true,
        caller: null,
        depth: 0,
      });
      await this.emit(ctx, { type: 'answer', agent: entry, answer: result.answer });
      return { answer: result.answer, frontMan: entry, network: networkName, trace: ctx.trace };
    } catch (cause) {
      const message = cause instanceof RuntimeError ? cause.message : `The run stopped: ${cause?.message ?? cause}`;
      await this.emit(ctx, { type: 'error', message });
      return { answer: `Run stopped. ${message}`, frontMan: entry, network: networkName, trace: ctx.trace, error: message };
    }
  }

  async emit(ctx, event) {
    const record = { at: Date.now() - ctx.startedAt, ...event };
    ctx.trace.push(record);
    if (this.onEvent) {
      try {
        await this.onEvent(record);
      } catch {
        // A broken listener must not break a run.
      }
    }
    return record;
  }

  /** Capabilities one agent can call right now. */
  capabilitiesFor(ctx, network, agent, { actionsAllowed }) {
    const agents = new Map(
      (Array.isArray(network.tools) ? network.tools : [])
        .filter((item) => item && typeof item.name === 'string')
        .map((item) => [item.name, item]),
    );
    const links = agentLinks(agent, agents);
    const capabilities = [];
    const usedNames = new Set();

    for (const local of links.local) {
      capabilities.push({
        kind: 'local',
        name: local.name,
        description: `${local.description || `Agent "${local.name}" in this network.`} (Send everything the agent needs in "request".)`,
        parameters: {
          type: 'object',
          properties: { request: { type: 'string', description: 'The request, with all facts the agent needs.' } },
          required: ['request'],
        },
      });
    }

    for (const peer of links.peers) {
      let absolute;
      try {
        absolute = new URL(peer.url, ctx.base).href;
      } catch {
        continue;
      }
      capabilities.push({
        kind: 'peer',
        name: peerToolName(absolute, usedNames),
        peerUrl: absolute,
        origin: safeOrigin(absolute),
        description: `Call the agent network published at ${absolute}. This is another origin. The visitor must agree before contact. The peer runs in this browser with the caller's router.`,
        parameters: {
          type: 'object',
          properties: { request: { type: 'string', description: 'The request for the peer network.' } },
          required: ['request'],
        },
      });
    }

    for (const mcp of links.mcp) {
      capabilities.push({
        kind: 'mcp',
        name: `mcp_${(mcp.tools?.[0] ?? 'tools').replace(/[^a-zA-Z0-9_]/g, '_')}`,
        url: mcp.url,
        description: `MCP server ${mcp.url}. This runtime does not transport MCP calls, so this capability fails closed.`,
        parameters: { type: 'object', properties: {}, additionalProperties: true },
      });
    }

    if (actionsAllowed) {
      for (const action of this.actions.values()) {
        capabilities.push({
          kind: 'action',
          name: `website_${action.name}`,
          action: action.name,
          effect: action.effect ?? 'write',
          description: `${action.description} (Action on this website. Effect: ${action.effect ?? 'write'}.)`,
          parameters: action.parameters ?? { type: 'object', properties: {}, additionalProperties: true },
        });
      }
    }

    return capabilities;
  }

  async invoke(ctx, network, agentName, request, depth, { actionsAllowed, caller }) {
    if (depth > this.limits.maxDepth) throw new RuntimeError(`The composition depth limit of ${this.limits.maxDepth} is reached.`);
    if (Date.now() - ctx.startedAt > this.limits.maxElapsedMs) throw new RuntimeError('The time limit for this run is reached.');

    const agent = network.tools.find((item) => item.name === agentName);
    if (!agent) throw new RuntimeError(`The agent "${agentName}" is not in the network.`);

    ctx.calls += 1;
    if (ctx.calls > this.limits.maxAgentCalls) {
      throw new RuntimeError(`The agent-call budget of ${this.limits.maxAgentCalls} is reached.`);
    }
    await this.emit(ctx, { type: 'agent', agent: agentName, depth, caller });

    const capabilities = this.capabilitiesFor(ctx, network, agent, { actionsAllowed });
    const tools = capabilities.map((capability) => ({
      type: 'function',
      function: {
        name: capability.name,
        description: capability.description,
        parameters: capability.parameters,
      },
    }));

    const messages = [
      { role: 'system', content: systemPrompt(agent) },
      { role: 'user', content: request },
    ];

    for (let step = 0; step < this.limits.maxStepsPerAgent; step += 1) {
      const reply = await this.router.chat({ messages, tools, capabilities, agent: agentName });
      const toolCalls = Array.isArray(reply?.tool_calls) ? reply.tool_calls : [];

      if (toolCalls.length === 0) {
        const answer = String(reply?.content ?? '').trim();
        await this.emit(ctx, { type: 'answer', agent: agentName, answer });
        return { answer, agent: agentName };
      }

      messages.push({
        role: 'assistant',
        content: reply.content ?? '',
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      });

      for (const call of toolCalls) {
        const result = await this.runCapability(ctx, network, agent, capabilities, call, depth, {
          actionsAllowed,
        });
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.name,
          content: result.ok ? result.content : `ERROR: ${result.content}`,
        });
      }
    }

    throw new RuntimeError(`The agent "${agentName}" used ${this.limits.maxStepsPerAgent} model steps without an answer.`);
  }

  async runCapability(ctx, network, agent, capabilities, call, depth, { actionsAllowed }) {
    const capability = capabilities.find((item) => item.name === call.name);
    if (!capability) {
      return { ok: false, content: `There is no capability named "${call.name}".` };
    }

    let args;
    try {
      args = typeof call.arguments === 'string' ? JSON.parse(call.arguments || '{}') : (call.arguments ?? {});
    } catch {
      return { ok: false, content: 'The arguments are not valid JSON.' };
    }

    // A repeated identical call means the model is looping. Stop it.
    const fingerprint = `${agent.name}:${capability.name}:${JSON.stringify(args)}`;
    if (ctx.lastCall === fingerprint) {
      ctx.repeats += 1;
    } else {
      ctx.lastCall = fingerprint;
      ctx.repeats = 0;
    }
    if (ctx.repeats >= 2) {
      return { ok: false, content: 'The same call was made three times. Stop and report what you have.' };
    }

    try {
      if (capability.kind === 'local') {
        const request =
          typeof args.request === 'string' && args.request.trim() ? args.request : JSON.stringify(args);
        await this.emit(ctx, { type: 'call', from: agent.name, kind: 'local', to: capability.name, request });
        const out = await this.invoke(ctx, network, capability.name, request, depth + 1, {
          actionsAllowed,
          caller: agent.name,
        });
        return { ok: true, content: out.answer };
      }

      if (capability.kind === 'peer') {
        return await this.callPeer(ctx, agent, capability, args, depth);
      }

      if (capability.kind === 'action') {
        return await this.callAction(ctx, agent, capability, args);
      }

      if (capability.kind === 'mcp') {
        return {
          ok: false,
          content: `The capability at ${capability.url} is an MCP server. This runtime does not transport MCP calls, so the call did not happen.`,
        };
      }

      return { ok: false, content: `The capability kind "${capability.kind}" is not supported.` };
    } catch (cause) {
      const message = cause?.message ?? String(cause);
      await this.emit(ctx, { type: 'error', message, agent: agent.name, capability: capability.name });
      return { ok: false, content: message };
    }
  }

  async callPeer(ctx, agent, capability, args, depth) {
    const origin = capability.origin;
    if (this.allowedPeers && !originAllowed(this.allowedPeers, origin) && !isSameOrigin(capability.peerUrl, ctx.base)) {
      await this.emit(ctx, { type: 'blocked', origin, reason: 'peer-policy' });
      return {
        ok: false,
        content: `The publisher's peer policy does not allow ${origin}, so this runtime did not contact it.`,
      };
    }

    if (!isSameOrigin(capability.peerUrl, ctx.base)) {
      const decision = await this.consent.request({
        origin,
        purpose: `Load and run the agent network at ${capability.peerUrl} in this browser. The peer gets the request text below. It does not get your key or your private context.`,
        url: capability.peerUrl,
      });
      if (!decision.allowed) {
        await this.emit(ctx, { type: 'blocked', origin, reason: decision.reason });
        return {
          ok: false,
          content: `Not permitted: the visitor has not agreed to contact ${origin}. Do not try another address in its place.`,
        };
      }
    }

    const request =
      typeof args.request === 'string' && args.request.trim() ? args.request : JSON.stringify(args);

    const discovered = await discoverNetwork({ peerUrl: capability.peerUrl, fetchImpl: this.fetchImpl });
    const response = await fetchJson(discovered.networkUrl, { fetchImpl: this.fetchImpl });
    if (!response.json || typeof response.json !== 'object') {
      return {
        ok: false,
        content: `The peer definition at ${discovered.networkUrl} is not readable. ${response.error ?? ''}`.trim(),
      };
    }
    const peerCheck = validateNetwork(response.json, { frontMan: discovered.entry.front_man });
    if (!peerCheck.ok) {
      return { ok: false, content: `The peer network is not valid: ${peerCheck.errors.join(' ')}` };
    }

    await this.emit(ctx, {
      type: 'peer',
      origin,
      network: discovered.entry.name,
      frontMan: discovered.entry.front_man,
      url: discovered.networkUrl,
      privateContext: 'withheld',
    });

    const out = await this.invoke(
      ctx,
      response.json,
      discovered.entry.front_man,
      request,
      depth + 1,
      { actionsAllowed: false, caller: agent.name },
    );
    return { ok: true, content: out.answer };
  }

  async callAction(ctx, agent, capability, args) {
    const action = this.actions.get(capability.action);
    if (!action) return { ok: false, content: `The action "${capability.action}" is not registered.` };

    const problems = validateArguments(capability.parameters, args);
    if (problems.length) {
      return { ok: false, content: `The arguments do not match the action schema: ${problems.join(' ')}` };
    }

    const effect = capability.effect ?? 'write';
    if (effect !== 'read') {
      const agreed = this.confirmAction
        ? await this.confirmAction({ name: capability.action, args, effect, origin: ctx.base })
        : false;
      if (!agreed) {
        await this.emit(ctx, { type: 'blocked', action: capability.action, reason: 'no-confirmation' });
        return { ok: false, content: `The visitor did not confirm the ${effect} action "${capability.action}".` };
      }
    }

    await this.emit(ctx, { type: 'action', agent: agent.name, action: capability.action, effect, args });
    try {
      const result = await action.handler(args);
      const content = typeof result === 'string' ? result : JSON.stringify(result);
      await this.emit(ctx, {
        type: 'action-result',
        action: capability.action,
        bytes: content.length,
        receipt: `action:${capability.action}:${Date.now()}`,
      });
      return { ok: true, content };
    } catch (cause) {
      return { ok: false, content: `The action "${capability.action}" failed: ${cause?.message ?? cause}` };
    }
  }
}

export function systemPrompt(agent) {
  const lines = [
    `You are "${agent.name}".`,
    agent.function?.description ? `Your role: ${agent.function.description}` : '',
    agent.instructions ?? '',
    'Use the tools you are given. Never claim a result you did not get from a tool. If a tool returns an error, say so plainly and stop.',
  ];
  return lines.filter(Boolean).join('\n\n');
}
