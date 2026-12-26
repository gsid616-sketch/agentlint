// Two routers with one interface, so a site can offer a working demo with no key
// and a real model with a key (MVP profile, section 4).
//
// chat({ messages, tools, capabilities, agent, signal })
//   -> { content: string, tool_calls: [{ id, name, arguments }], model: string }

export class RouterError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'RouterError';
    this.details = details;
  }
}

function trimSlash(value) {
  return String(value ?? '').replace(/\/+$/, '');
}

function asToolCalls(rawCalls) {
  return (Array.isArray(rawCalls) ? rawCalls : []).map((call, index) => ({
    id: call?.id || `call_${index}_${Math.random().toString(36).slice(2, 8)}`,
    name: call?.function?.name ?? call?.name ?? '',
    arguments:
      typeof call?.function?.arguments === 'string'
        ? call.function.arguments
        : JSON.stringify(call?.function?.arguments ?? call?.arguments ?? {}),
  }));
}

/**
 * An OpenAI-compatible router: Otari, OpenAI, a local server, or any gateway
 * that speaks /chat/completions. The key goes only to this base URL.
 */
export function createOpenAIRouter({ baseUrl, model, apiKey = null, fetchImpl = globalThis.fetch, headers = {} } = {}) {
  if (!baseUrl) throw new RouterError('A router base URL is required.');
  if (!model) throw new RouterError('A model name is required.');

  return {
    id: 'openai-compatible',
    label: `Router ${baseUrl} / ${model}`,
    model,
    baseUrl,

    async chat({ messages, tools = [], signal }) {
      const url = `${trimSlash(baseUrl)}/chat/completions`;
      const body = {
        model,
        messages,
        temperature: 0.2,
      };
      if (tools.length) {
        body.tools = tools;
        body.tool_choice = 'auto';
      }

      let response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          signal,
          headers: {
            'content-type': 'application/json',
            ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            ...headers,
          },
          body: JSON.stringify(body),
        });
      } catch (cause) {
        throw new RouterError(
          `Cannot reach the router at ${url}. ${cause?.message ?? ''} The router must allow this browser origin (CORS).`.trim(),
        );
      }

      const text = await response.text();
      if (!response.ok) {
        const hint = response.status === 401 ? ' Check the key.' : '';
        throw new RouterError(`The router returned HTTP ${response.status}.${hint} ${text.slice(0, 300)}`.trim(), {
          status: response.status,
        });
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new RouterError('The router did not return JSON.');
      }
      const message = data?.choices?.[0]?.message;
      if (!message) throw new RouterError('The router returned no message. Check the model name.');

      return {
        content: typeof message.content === 'string' ? message.content : '',
        tool_calls: asToolCalls(message.tool_calls),
        model: data?.model ?? model,
      };
    },
  };
}

/**
 * A deterministic router for the demo: no network, no key, no model.
 * `pick()` is the script. It receives the agent, the visitor's text and the
 * capabilities that agent can call, and returns { name, arguments } or null.
 */
export function createScriptedRouter({ pick = null, replies = {}, label = 'Demo router (scripted, no key)' } = {}) {
  let counter = 0;

  return {
    id: 'scripted',
    label,
    model: 'scripted',
    scripted: true,

    async chat({ messages, capabilities = [], agent }) {
      const list = Array.isArray(messages) ? messages : [];
      const last = list.at(-1);

      // After a tool result, return that result as the answer. This is how the
      // demo passes an audit report up from the auditor to the front desk.
      if (last?.role === 'tool') {
        return { content: String(last.content ?? '').trim(), tool_calls: [], model: 'scripted' };
      }

      const userText = [...list].reverse().find((message) => message.role === 'user')?.content ?? '';
      const choice = typeof pick === 'function' ? pick({ agent, userText, capabilities, messages: list }) : null;

      if (choice && choice.name && capabilities.some((capability) => capability.name === choice.name)) {
        counter += 1;
        return {
          content: '',
          tool_calls: [
            {
              id: `script_${counter}`,
              name: choice.name,
              arguments: JSON.stringify(choice.arguments ?? {}),
            },
          ],
          model: 'scripted',
        };
      }

      const reply =
        typeof replies[agent] === 'function' ? replies[agent]({ userText, capabilities }) : replies[agent];
      return {
        content:
          reply ??
          'This demo runs on a scripted router, so it can only follow its script. Open AI model settings and add a router and a key for open questions.',
        tool_calls: [],
        model: 'scripted',
      };
    },
  };
}
