import { auditSite } from './src/audit.js';
import { ConsentGate } from './src/consent.js';
import { AgentRuntime } from './src/runtime.js';
import { createOpenAIRouter, createScriptedRouter } from './src/router.js';
import { createDemoScript } from './demo-script.js';

const SETTINGS_KEY = 'agentlint.settings.v1';
const DEFAULT_SETTINGS = {
  baseUrl: 'https://api.otari.ai/api/v1',
  model: 'alibaba/qwen3.8-flash',
  apiKey: '',
};

const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const traceEl = $('trace');
const statusEl = $('status');
const runStateEl = $('run-state');
const promptEl = $('prompt');
const sendEl = $('send');
const reportEl = $('report');
const consentListEl = $('consent-list');
const routerStateEl = $('router-state');
const dialog = $('consent-dialog');

let siteBase = new URL('./', location.href).href;
let manifest = null;
let networkDoc = null;
let settings = loadSettings();
let busy = false;
let lastReport = null;

const consent = new ConsentGate({ confirm: askConsent });

const actions = [
  {
    name: 'audit_site',
    description:
      'Fetch the public agent files of a site in this browser and check them against the Worldwide Agentic Web MVP profile.',
    effect: 'read',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'A site base URL or a peer-network URL.' },
      },
      required: ['url'],
    },
    async handler({ url }) {
      // The profile asks for consent before a third-party manifest fetch, even
      // when the visitor typed the address. Same-origin reads need no consent.
      let targetOrigin = null;
      try {
        targetOrigin = new URL(url, siteBase).origin;
      } catch {
        targetOrigin = null;
      }
      if (targetOrigin && targetOrigin !== location.origin) {
        const decision = await consent.request({
          origin: targetOrigin,
          purpose: `Read the public agent files from ${targetOrigin} and check them against the MVP profile. Nothing is sent to that site except these reads.`,
          url,
        });
        if (!decision.allowed) {
          return `Not permitted: the visitor has not agreed to contact ${targetOrigin}. No request was made.`;
        }
      }

      const report = await auditSite(url, { origin: location.origin });
      lastReport = report;
      renderReport(report);
      return report.text;
    },
  },
];

// ---------------------------------------------------------------- boot

async function boot() {
  renderSettings();
  renderSuggestions();
  bindEvents();

  try {
    const manifestResponse = await fetch(new URL('agent-manifest.json', siteBase));
    manifest = await manifestResponse.json();
    const entry = (manifest.networks ?? []).find((item) => item && item.name === 'agent_lint') ?? manifest.networks?.[0];
    if (!entry) throw new Error('The manifest publishes no network.');
    const networkResponse = await fetch(new URL(entry.hocon, siteBase));
    networkDoc = await networkResponse.json();

    const removed = manifest.networks.filter((item) => item !== entry).map((item) => item.name);
    if (removed.length) addNote(`This page runs the "${entry.name}" network. Other published networks: ${removed.join(', ')}.`);
  } catch (cause) {
    setStatus('error', 'Could not load the published network');
    addMessage('agent', 'desk', `The page could not load its own published files. ${cause.message}`, { error: true });
  }
}

function bindEvents() {
  $('composer').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = promptEl.value.trim();
    if (text) send(text);
  });

  $('settings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    settings = {
      baseUrl: $('router-url').value.trim(),
      model: $('router-model').value.trim(),
      apiKey: $('router-key').value,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    renderSettings();
  });

  $('clear-settings').addEventListener('click', () => {
    localStorage.removeItem(SETTINGS_KEY);
    settings = { ...DEFAULT_SETTINGS };
    renderSettings();
  });

  $('clear-consent').addEventListener('click', () => {
    consent.clear();
    renderConsent();
  });

  $('suggestions').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-request]');
    if (button) send(button.dataset.request);
  });
}

// ---------------------------------------------------------------- sending

async function send(text) {
  if (busy || !networkDoc) return;
  busy = true;
  sendEl.disabled = true;
  promptEl.value = '';
  addMessage('user', null, text);
  setStatus('working', 'Agents working in this tab');
  traceEl.replaceChildren();
  routerStateEl.textContent = routerLabel();

  const router = buildRouter();
  const runtime = new AgentRuntime({
    router,
    actions,
    consent,
    allowedPeers: Array.isArray(manifest?.allowed_peers) ? manifest.allowed_peers : null,
    limits: { maxAgentCalls: 16, maxDepth: 3, maxStepsPerAgent: 6 },
    onEvent: onTrace,
  });

  try {
    const result = await runtime.run({
      network: networkDoc,
      networkName: 'agent_lint',
      frontMan: 'desk',
      input: text,
      baseUrl: siteBase,
    });
    addMessage('agent', 'desk', result.answer, { error: Boolean(result.error) });
    setStatus(result.error ? 'error' : 'done', result.error ? 'Run stopped' : `Done in ${elapsed(result)}`);
  } catch (cause) {
    addMessage('agent', 'desk', cause.message, { error: true });
    setStatus('error', 'Run stopped');
  } finally {
    busy = false;
    sendEl.disabled = false;
    renderConsent();
    promptEl.focus();
  }
}

function elapsed(result) {
  const last = result.trace.at(-1);
  const ms = last ? last.at : 0;
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function buildRouter() {
  if (settings.apiKey && settings.baseUrl && settings.model) {
    return createOpenAIRouter({
      baseUrl: settings.baseUrl,
      model: settings.model,
      apiKey: settings.apiKey,
    });
  }
  return createScriptedRouter(createDemoScript());
}

function routerLabel() {
  return settings.apiKey
    ? `Active router: ${settings.baseUrl} · ${settings.model}`
    : 'Active router: demo router (scripted, no key)';
}

function setStatus(state, text) {
  runStateEl.dataset.state = state;
  statusEl.textContent = text;
}

// ---------------------------------------------------------------- messages

function addMessage(kind, who, text, options = {}) {
  const article = document.createElement('article');
  article.className = `msg msg-${kind}${options.error ? ' msg-error' : ''}`;
  if (who) {
    const header = document.createElement('header');
    const name = document.createElement('span');
    name.className = 'who';
    name.textContent = who;
    header.append(name);
    article.append(header);
  }
  const body = document.createElement('div');
  body.className = 'body';
  body.append(renderRich(text));
  article.append(body);
  messagesEl.append(article);
  article.scrollIntoView({ block: 'end', behavior: 'smooth' });
  return article;
}

function addNote(text) {
  addMessage('agent', 'system', text);
}

/** Very small renderer: paragraphs, "- " lists, **bold** and `code`. Escapes first. */
function renderRich(text) {
  const fragment = document.createDocumentFragment();
  const blocks = String(text ?? '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const isList = lines.every((line) => /^\s*[-*]\s+/.test(line));
    if (isList && lines.length) {
      const list = document.createElement('ul');
      for (const line of lines) list.append(inline(line.replace(/^\s*[-*]\s+/, ''), 'li'));
      fragment.append(list);
      continue;
    }
    // A long report keeps its line breaks: a monospace block reads better.
    const looksLikeReport = lines.length > 3 && lines.some((line) => /^- (PASS|FAIL|WARN|NOTE)/.test(line));
    if (looksLikeReport) {
      const pre = document.createElement('pre');
      pre.className = 'report-inline';
      pre.textContent = block;
      fragment.append(pre);
      continue;
    }
    for (const line of lines) if (line.trim()) fragment.append(inline(line, 'p'));
  }
  if (!fragment.childNodes.length) fragment.append(document.createElement('p'));
  return fragment;
}

function inline(text, tagName) {
  const node = document.createElement(tagName);
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > index) node.append(document.createTextNode(text.slice(index, match.index)));
    const token = match[0];
    if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      node.append(strong);
    } else {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      node.append(code);
    }
    index = match.index + token.length;
  }
  if (index < text.length) node.append(document.createTextNode(text.slice(index)));
  return node;
}

// ---------------------------------------------------------------- trace

const TRACE_LABELS = {
  start: (event) => `start · ${event.network ?? 'network'} · ${event.router}`,
  agent: (event) => `agent ${event.agent} (depth ${event.depth})`,
  call: (event) => `${event.from} → ${event.to}`,
  action: (event) => `action ${event.action} (${event.effect})`,
  'action-result': (event) => `receipt ${event.receipt} · ${event.bytes} bytes`,
  peer: (event) => `peer ${event.network} · ${event.origin} · private context ${event.privateContext}`,
  blocked: (event) => `blocked ${event.origin ?? event.action} · ${event.reason}`,
  error: (event) => `error ${event.message}`,
  answer: (event) => `answer from ${event.agent}`,
};

function onTrace(event) {
  const item = document.createElement('li');
  item.dataset.kind = event.type;
  const label = TRACE_LABELS[event.type]?.(event) ?? event.type;
  item.textContent = `${String(event.at).padStart(5, ' ')}ms  ${label}`;
  traceEl.append(item);
  traceEl.scrollTop = traceEl.scrollHeight;
}

// ---------------------------------------------------------------- report

function renderReport(report) {
  lastReport = report;
  reportEl.replaceChildren();

  const verdict = document.createElement('div');
  verdict.className = `verdict ${report.conforming ? 'pass' : 'fail'}`;
  verdict.textContent = report.conforming ? 'Conforming — no failed check' : 'Not conforming — a required check failed';
  reportEl.append(verdict);

  const counts = document.createElement('p');
  counts.className = 'counts';
  counts.textContent = `${report.counts.pass} pass · ${report.counts.fail} fail · ${report.counts.warn} warn · ${report.counts.info} note`;
  reportEl.append(counts);

  const list = document.createElement('ul');
  list.className = 'checks';
  for (const check of report.checks) {
    const item = document.createElement('li');
    item.className = `check ${check.status}`;
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.textContent = check.status.toUpperCase();
    const text = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = check.title;
    const detail = document.createElement('p');
    detail.className = 'detail';
    detail.textContent = check.detail;
    text.append(title, detail);
    item.append(mark, text);
    list.append(item);
  }
  reportEl.append(list);

  if (report.agents.length) {
    const agents = document.createElement('div');
    agents.className = 'agents';
    const label = document.createElement('span');
    label.textContent = 'Agents:';
    agents.append(label);
    for (const agent of report.agents) {
      const tag = document.createElement('span');
      tag.className = `agent-tag${agent.front ? ' front' : ''}`;
      tag.textContent = agent.name;
      agents.append(tag);
    }
    reportEl.append(agents);
  }
}

// ---------------------------------------------------------------- settings

function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    return stored && typeof stored === 'object' ? { ...DEFAULT_SETTINGS, ...stored } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function renderSettings() {
  $('router-url').value = settings.baseUrl ?? '';
  $('router-model').value = settings.model ?? '';
  $('router-key').value = settings.apiKey ?? '';
  routerStateEl.textContent = routerLabel();
}

// ---------------------------------------------------------------- consent

function askConsent({ origin, purpose }) {
  $('consent-origin').textContent = origin;
  $('consent-purpose').textContent = purpose;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        resolve(dialog.returnValue === 'allow');
      },
      { once: true },
    );
  });
}

function renderConsent() {
  const entries = consent.entries();
  consentListEl.replaceChildren();
  if (!entries.length) {
    const item = document.createElement('li');
    item.className = 'empty';
    item.textContent = 'No third-party contact yet.';
    consentListEl.append(item);
    return;
  }
  for (const entry of entries) {
    const item = document.createElement('li');
    const origin = document.createElement('span');
    origin.textContent = entry.origin;
    const decision = document.createElement('span');
    decision.className = entry.decision;
    decision.textContent = entry.decision;
    item.append(origin, decision);
    consentListEl.append(item);
  }
}

// ---------------------------------------------------------------- suggestions

function renderSuggestions() {
  const peerSameOrigin = new URL('peer/harbor_ledger', siteBase).href;
  const localHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);
  const requests = [
    { label: 'Audit the sample peer site', request: `Audit ${peerSameOrigin}` },
    { label: 'Audit this site', request: `Audit ${siteBase}` },
    { label: 'Ask the peer about ferry fares', request: 'Ask Harbor Ledger how much a return ticket with a bicycle costs.' },
  ];
  if (localHost) {
    requests.push({
      label: 'Audit the peer on another origin',
      request: `Audit ${location.protocol}//${location.hostname}:3001/harbor_ledger`,
    });
  }

  const wrap = $('suggestions');
  wrap.replaceChildren();
  for (const item of requests) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.request = item.request;
    button.textContent = item.label;
    button.title = item.request;
    wrap.append(button);
  }
}

boot();
