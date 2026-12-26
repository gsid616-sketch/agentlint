// AgentLint's audit: check one published agentic website against the
// Worldwide Agentic Web MVP profile. Everything runs in the visitor's browser,
// so a pass means "another site's browser can read these files", not "a server
// somewhere trusts this host".

import { fetchJson } from './fetch-json.js';
import {
  baseFromPeerUrl,
  ensureSlash,
  resolvePublishedUrl,
  selectNetwork,
  validateManifest,
} from './manifest.js';
import { peerUrls, reachableFrom, validateNetwork } from './network.js';

export const SPEC_LABEL = 'Worldwide Agentic Web MVP Profile 0.2';

const MAX_REDIRECT_NOTE = 'The browser follows redirects. A different final origin is a new destination.';

function candidatesFor(input) {
  const url = new URL(input);
  const path = url.pathname.replace(/\/+$/, '');
  const looksLikeBase = url.pathname.endsWith('/');
  const plainUrl = new URL(url.href);
  plainUrl.search = '';
  plainUrl.hash = '';
  plainUrl.pathname = path ? `${path}/` : '/';
  const plain = { base: ensureSlash(plainUrl.href), name: null, form: 'site-base' };

  const list = [];
  if (looksLikeBase || !path) {
    list.push(plain);
  } else {
    const parts = baseFromPeerUrl(url.href);
    list.push({ base: parts.base, name: parts.name, form: 'peer-network' });
  }
  if (!list.some((item) => item.base === plain.base)) list.push(plain);
  return list;
}

/**
 * Audit a site or a peer-network URL.
 *
 * @param {string} input a site base ("https://site.example/agents/") or a
 *   peer-network URL ("https://site.example/agents/transit")
 * @param {{ fetchImpl?: typeof fetch, origin?: string|null, timeoutMs?: number, now?: () => Date }} options
 *   origin: the origin of the auditing page. It decides whether a fetch proves CORS.
 */
export async function auditSite(input, options = {}) {
  const { fetchImpl = globalThis.fetch, origin = null, timeoutMs = 6000, now = () => new Date() } = options;

  const report = {
    spec: SPEC_LABEL,
    requested: String(input ?? ''),
    origin,
    startedAt: now().toISOString(),
    siteBase: null,
    networkName: null,
    manifestUrl: null,
    networkUrl: null,
    linksUrl: null,
    manifest: null,
    network: null,
    agents: [],
    peers: [],
    checks: [],
    counts: { pass: 0, fail: 0, warn: 0, info: 0 },
    conforming: false,
  };

  const add = (id, title, status, detail) => {
    report.checks.push({ id, title, status, detail });
    return status;
  };

  let requestedUrl;
  try {
    requestedUrl = new URL(report.requested.trim());
  } catch {
    add('url.valid', 'The URL is valid', 'fail', 'Give a full http(s) URL, for example https://site.example/agents/transit.');
    return finish(report);
  }
  if (requestedUrl.protocol !== 'http:' && requestedUrl.protocol !== 'https:') {
    add('url.valid', 'The URL is valid', 'fail', `Only http and https URLs can be audited, not ${requestedUrl.protocol}`);
    return finish(report);
  }
  add('url.valid', 'The URL is valid', 'pass', requestedUrl.href);

  // 1. Find the manifest. A peer-network URL and a site base are both accepted.
  const candidates = candidatesFor(requestedUrl.href);
  let manifestResponse = null;
  let chosen = null;
  const attempts = [];
  for (const candidate of candidates) {
    const url = new URL('agent-manifest.json', ensureSlash(candidate.base)).href;
    const response = await fetchJson(url, { fetchImpl, timeoutMs });
    attempts.push({ url, status: response.status, error: response.error });
    if (response.json && typeof response.json === 'object') {
      manifestResponse = response;
      chosen = { ...candidate, manifestUrl: url };
      break;
    }
  }

  if (!manifestResponse || !chosen) {
    const last = attempts.at(-1);
    add(
      'manifest.reachable',
      'agent-manifest.json is public',
      'fail',
      `No readable agent-manifest.json. Tried: ${attempts.map((item) => `${item.url} (${item.error ?? item.status})`).join('; ')}. ${last?.error ?? ''}`.trim(),
    );
    return finish(report);
  }

  report.siteBase = chosen.base;
  report.networkName = chosen.name;
  report.manifestUrl = chosen.manifestUrl;
  report.manifest = manifestResponse.json;
  add('manifest.reachable', 'agent-manifest.json is public', 'pass', chosen.manifestUrl);

  // A cross-origin read that worked proves the host sends a CORS header that
  // permits this origin. Same-origin reads prove nothing about CORS.
  if (!origin) {
    add('manifest.cors', 'Other origins can read the manifest', 'info', 'Not exercised: no auditing origin was given.');
  } else if (new URL(chosen.base).origin === origin) {
    add('manifest.cors', 'Other origins can read the manifest', 'info', 'Not exercised: this audit ran on the same origin.');
  } else {
    add(
      'manifest.cors',
      'Other origins can read the manifest',
      'pass',
      `The browser at ${origin} read ${new URL(chosen.base).origin}, so cross-origin reads are allowed. ${MAX_REDIRECT_NOTE}`,
    );
  }

  const manifestCheck = validateManifest(report.manifest);
  add(
    'manifest.shape',
    'The manifest has networks, front_man and hocon',
    manifestCheck.ok ? (manifestCheck.warnings.length ? 'warn' : 'pass') : 'fail',
    [...manifestCheck.errors, ...manifestCheck.warnings].join(' ') || `${manifestCheck.networks.length} network(s) declared.`,
  );

  // 2. Select the exact network name. A peer URL names one network.
  let entry;
  if (chosen.name) {
    entry = selectNetwork(report.manifest, chosen.name);
    if (!entry) {
      const published = manifestCheck.networks.map((network) => network?.name).filter(Boolean).join(', ') || 'none';
      add(
        'manifest.network-match',
        `The site publishes the network "${chosen.name}"`,
        'fail',
        `No exact match for "${chosen.name}". Published names: ${published}. The profile says a runtime must fail here, not pick another network.`,
      );
      return finish(report);
    }
    add('manifest.network-match', `The site publishes the network "${chosen.name}"`, 'pass', `front_man: ${entry.front_man}`);
  } else {
    entry = manifestCheck.networks[0];
    add(
      'manifest.network-match',
      'A network is declared',
      entry ? 'pass' : 'fail',
      entry ? `Selected the first network: "${entry.name}". A peer-network URL names one exactly.` : 'No network entry.',
    );
    if (!entry) return finish(report);
  }
  report.networkName = entry.name;

  // 3. Fetch the resolved network definition.
  const networkUrl = resolvePublishedUrl(chosen.base, entry.hocon);
  report.networkUrl = networkUrl;
  if (!networkUrl) {
    add('network.reachable', 'The network definition is public', 'fail', `The hocon value "${entry.hocon}" does not make a URL.`);
    return finish(report);
  }
  const networkResponse = await fetchJson(networkUrl, { fetchImpl, timeoutMs });
  if (!networkResponse.json || typeof networkResponse.json !== 'object') {
    add(
      'network.reachable',
      'The network definition is public',
      'fail',
      `${networkUrl} did not return JSON. ${networkResponse.error ?? ''}`.trim(),
    );
    return finish(report);
  }
  report.network = networkResponse.json;
  add('network.reachable', 'The network definition is public', 'pass', networkUrl);

  const unresolved = /\$\{/.test(networkResponse.text);
  add(
    'network.resolved',
    'The definition is resolved data',
    unresolved ? 'fail' : 'pass',
    unresolved
      ? 'The document still contains ${...} substitutions. Publish the resolved document.'
      : 'No includes, substitutions or local paths to expand.',
  );

  // 4. Validate the agents, the front agent, reachability and cycles.
  const networkCheck = validateNetwork(report.network, { frontMan: entry.front_man });
  const detail = [...networkCheck.errors, ...networkCheck.warnings].join(' ');
  add(
    'network.agents',
    'Every agent has a name, a description and resolvable targets',
    networkCheck.ok ? (networkCheck.warnings.length ? 'warn' : 'pass') : 'fail',
    detail || `${networkCheck.agents.size} agent(s): ${[...networkCheck.agents.keys()].join(', ')}.`,
  );
  add(
    'network.front_man',
    'The front agent is published',
    networkCheck.agents.has(entry.front_man) ? 'pass' : 'fail',
    networkCheck.agents.has(entry.front_man)
      ? `"${entry.front_man}" is the entry point.`
      : `front_man is "${entry.front_man}", which is not in the network.`,
  );

  const reachable = reachableFrom(networkCheck.agents, entry.front_man);
  const unreachable = [...networkCheck.agents.keys()].filter((name) => !reachable.has(name));
  add(
    'network.reachable-agents',
    'Every agent is reachable from the front agent',
    unreachable.length === 0 ? 'pass' : 'warn',
    unreachable.length === 0
      ? `${reachable.size} agent(s) reachable.`
      : `How to reach: ${unreachable.join(', ')}. Published but unused agents confuse callers.`,
  );

  report.agents = [...networkCheck.agents.values()].map((agent) => ({
    name: agent.name,
    description: agent.function?.description ?? '',
    targets: Array.isArray(agent.tools) ? agent.tools.length : 0,
    front: agent.name === entry.front_man,
  }));

  // 5. Peer links and the publisher's peer policy.
  const peers = peerUrls(report.network);
  report.peers = peers;
  if (peers.length === 0) {
    add('peers.policy', 'Peer links follow a peer policy', 'info', 'The network calls no other agent networks.');
  } else {
    const allowed = report.manifest.allowed_peers;
    const open = Array.isArray(allowed) && allowed.includes('*');
    const offending = [];
    for (const peer of peers) {
      let peerOrigin = null;
      try {
        peerOrigin = new URL(peer, chosen.base).origin;
      } catch {
        offending.push(`${peer} (not a URL)`);
        continue;
      }
      if (new URL(chosen.base).origin === peerOrigin) continue; // same-origin: no consent needed
      const listed = Array.isArray(allowed) && allowed.some((item) => {
        try {
          return new URL(item).origin === peerOrigin;
        } catch {
          return item === '*';
        }
      });
      if (!listed) offending.push(`${peerOrigin} (not in allowed_peers)`);
    }
    add(
      'peers.policy',
      'Peer links follow a peer policy',
      offending.length === 0 ? 'pass' : 'warn',
      offending.length === 0
        ? open
          ? 'The publisher allows any peer origin. The runtime still asks the visitor before each contact.'
          : `Declared peers: ${peers.join(', ')}.`
        : `These peer origins are not declared in allowed_peers: ${offending.join('; ')}. A runtime that enforces the policy will refuse them.`,
    );
  }

  // 6. Optional files. Missing ones are not conformance failures.
  const linksUrl = new URL('links.json', ensureSlash(chosen.base)).href;
  report.linksUrl = linksUrl;
  const linksResponse = await fetchJson(linksUrl, { fetchImpl, timeoutMs });
  add(
    'links.published',
    'links.json (optional)',
    linksResponse.json && typeof linksResponse.json === 'object' ? 'pass' : 'warn',
    linksResponse.json && typeof linksResponse.json === 'object'
      ? `${linksUrl} is public.`
      : `No readable links.json at ${linksUrl}. It is optional; symbolic peer names then need a visitor-supplied address.`,
  );

  const cardResponse = await fetchJson(new URL('.well-known/agent-card.json', ensureSlash(chosen.base)).href, {
    fetchImpl,
    timeoutMs,
  });
  add(
    'a2a.card',
    'A2A Agent Card (optional)',
    cardResponse.json && typeof cardResponse.json === 'object' ? 'pass' : 'info',
    cardResponse.json && typeof cardResponse.json === 'object'
      ? 'An A2A Agent Card is published for A2A clients.'
      : 'No A2A Agent Card. Optional: the MVP runtime uses agent-manifest.json, not the card.',
  );

  return finish(report);
}

function finish(report) {
  const counts = { pass: 0, fail: 0, warn: 0, info: 0 };
  for (const check of report.checks) counts[check.status] += 1;
  report.counts = counts;
  report.conforming = counts.fail === 0 && report.checks.some((check) => check.status === 'pass');
  report.text = formatReport(report);
  return report;
}

/** Plain-text report. The model sees this text, so it is complete but short. */
export function formatReport(report) {
  const verdict = report.conforming
    ? `Conforming to ${SPEC_LABEL}`
    : `Not conforming to ${SPEC_LABEL}`;
  const lines = [
    `AgentLint report for ${report.requested}`,
    `Verdict: ${verdict}.`,
    `${report.counts.pass} passed, ${report.counts.fail} failed, ${report.counts.warn} warnings, ${report.counts.info} notes.`,
  ];
  if (report.manifestUrl) lines.push(`Manifest: ${report.manifestUrl}`);
  if (report.networkUrl) lines.push(`Network: ${report.networkName} (${report.networkUrl})`);
  if (report.agents.length) {
    lines.push(`Agents: ${report.agents.map((agent) => `${agent.name}${agent.front ? ' (front)' : ''}`).join(', ')}`);
  }
  if (report.peers.length) lines.push(`Peer networks: ${report.peers.join(', ')}`);

  lines.push('', 'Checks:');
  const mark = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', info: 'NOTE' };
  for (const check of report.checks) {
    lines.push(`- ${mark[check.status] ?? check.status} ${check.title}: ${check.detail}`);
  }
  return lines.join('\n');
}
