// Agent-site manifest rules from the Worldwide Agentic Web MVP profile (0.2),
// section 3.3: a public agent-manifest.json lists networks by name, front agent
// and the location of the resolved network definition.

import { fetchJson } from './fetch-json.js';

const REQUIRED_NETWORK_FIELDS = ['name', 'front_man', 'hocon'];

export function ensureSlash(value) {
  return value.endsWith('/') ? value : `${value}/`;
}

/** The manifest URL for a site base. */
export function manifestUrlFor(siteBase) {
  return new URL('agent-manifest.json', ensureSlash(siteBase)).href;
}

/**
 * Check the shape of an agent-manifest.json. Shape only: no network fetch.
 * @returns {{ok:boolean,errors:string[],warnings:string[],networks:any[]}}
 */
export function validateManifest(manifest) {
  const errors = [];
  const warnings = [];
  const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, errors: ['The manifest is not a JSON object.'], warnings, networks };
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push('The manifest has no "networks" array with at least one network.');
  }

  networks.forEach((network, index) => {
    const at = `networks[${index}]`;
    if (!network || typeof network !== 'object' || Array.isArray(network)) {
      errors.push(`${at} is not an object.`);
      return;
    }
    for (const field of REQUIRED_NETWORK_FIELDS) {
      if (typeof network[field] !== 'string' || !network[field].trim()) {
        errors.push(`${at}.${field} is required and must be a non-empty string.`);
      }
    }
    if (typeof network.hocon === 'string' && network.hocon.trim()) {
      const isAbsolute = /^https?:\/\//i.test(network.hocon);
      if (!isAbsolute && !network.hocon.startsWith('./') && !network.hocon.startsWith('/')) {
        warnings.push(`${at}.hocon is a relative path without "./". Resolve it against the site base.`);
      }
      if (isAbsolute && !/^https:/i.test(network.hocon)) {
        warnings.push(`${at}.hocon is not an https URL. Production sites should use https.`);
      }
    }
  });

  const names = networks.map((network) => network?.name).filter((name) => typeof name === 'string');
  if (names.length !== new Set(names).size) {
    errors.push('Two or more networks use the same name.');
  }

  if (!manifest.llm_router) {
    warnings.push('No llm_router. This is a hint only: the caller decides the router and the model.');
  }
  if (manifest.allowed_peers !== undefined && !Array.isArray(manifest.allowed_peers)) {
    errors.push('allowed_peers must be an array of origins, or ["*"] for any origin.');
  }
  if (manifest.actions !== undefined && !Array.isArray(manifest.actions?.agentTools)) {
    warnings.push('actions exists but actions.agentTools is missing, so no site action is offered to agents.');
  }

  return { ok: errors.length === 0, errors, warnings, networks };
}

/**
 * Exact name match only. The profile says a runtime MUST fail rather than select
 * a different network.
 */
export function selectNetwork(manifest, requestedName) {
  if (typeof requestedName !== 'string' || !requestedName) return null;
  const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];
  return networks.find((network) => network && network.name === requestedName) || null;
}

/** Resolve a published path (relative or absolute) against a site base. */
export function resolvePublishedUrl(siteBase, value) {
  try {
    return new URL(value, ensureSlash(siteBase)).href;
  } catch {
    return null;
  }
}

/**
 * Split a peer-network URL into its site base and network name.
 * "https://peer.example/agents/transit" -> base "https://peer.example/agents/", name "transit".
 */
export function baseFromPeerUrl(peerUrl) {
  const url = new URL(peerUrl);
  const segments = url.pathname.split('/').filter(Boolean);
  const name = segments.pop() ?? '';
  const prefix = segments.length ? `/${segments.join('/')}/` : '/';
  url.pathname = prefix;
  url.search = '';
  url.hash = '';
  return { base: url.href, name: decodeURIComponent(name) };
}

/**
 * Look up one published network: fetch the site's agent-manifest.json, select the
 * network by exact name, and resolve the definition URL.
 * Throws an Error with a plain reason when the peer cannot be used.
 */
export async function discoverNetwork({ peerUrl, base, fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  let siteBase = base;
  let requestedName = null;

  if (peerUrl) {
    const parts = baseFromPeerUrl(peerUrl);
    siteBase = parts.base;
    requestedName = parts.name;
  }
  if (!siteBase) throw new Error('A peer-network URL or a site base is required.');

  siteBase = ensureSlash(siteBase);
  const manifestUrl = manifestUrlFor(siteBase);
  const response = await fetchJson(manifestUrl, { fetchImpl, timeoutMs });
  if (!response.ok || !response.json) {
    throw new Error(`The manifest is not readable at ${manifestUrl}. ${response.error ?? ''}`.trim());
  }

  const check = validateManifest(response.json);
  if (!check.ok) throw new Error(`The manifest is invalid: ${check.errors.join(' ')}`);

  let entry = response.json.networks[0];
  if (requestedName) {
    entry = selectNetwork(response.json, requestedName);
    if (!entry) {
      const published = check.networks.map((network) => network?.name).join(', ');
      throw new Error(
        `The site at ${siteBase} publishes no network named "${requestedName}". Published names: ${published}.`,
      );
    }
  }

  const networkUrl = resolvePublishedUrl(siteBase, entry.hocon);
  if (!networkUrl) throw new Error(`The network "${entry.name}" has an unusable hocon value: ${entry.hocon}`);

  return {
    siteBase,
    manifestUrl,
    manifest: response.json,
    manifestCheck: check,
    entry,
    networkUrl,
    requestedName,
  };
}
