// A small JSON fetch helper. It never throws for network or HTTP errors, so
// callers can report what happened instead of guessing.

/**
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, headers?: Record<string,string> }} options
 * @returns {Promise<{ok:boolean,status:number,url:string,json:any,text:string,error:string|null}>}
 */
export async function fetchJson(url, options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = 8000, headers = {} } = options;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 0, url, json: null, text: '', error: 'No fetch implementation is available.' };
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return { ok: false, status: 0, url: String(url), json: null, text: '', error: 'The URL is not valid.' };
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return { ok: false, status: 0, url, json: null, text: '', error: `Only http and https URLs are allowed, not ${parsedUrl.protocol}` };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', ...headers },
    });
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    let json = null;
    let error = null;
    if (!text.trim()) {
      error = 'The response body is empty.';
    } else {
      try {
        json = JSON.parse(text);
      } catch {
        error = 'The response is not JSON.';
      }
    }
    return {
      ok: response.ok && error === null,
      status: response.status,
      url: response.url || url,
      json,
      text,
      error: response.ok ? error : `HTTP ${response.status}`,
    };
  } catch (cause) {
    const aborted = cause && cause.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      url,
      json: null,
      text: '',
      error: aborted
        ? `No answer within ${timeoutMs} ms.`
        : `The request failed. ${cause && cause.message ? cause.message : 'The host may not allow this browser to read it (CORS).'}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
