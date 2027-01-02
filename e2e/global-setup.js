const DEFAULT_BASE_URL = 'http://127.0.0.1:3002';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_INTERVAL_MS = 500;
const PER_REQUEST_TIMEOUT_MS = 3_000;

function normalizeLoginUrl(baseURL) {
  return `${String(baseURL || DEFAULT_BASE_URL).replace(/\/+$/, '')}/login`;
}

function defaultDelay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerReady(baseURL, options = {}) {
  const targetUrl = normalizeLoginUrl(baseURL);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const delayImpl = options.delayImpl ?? defaultDelay;
  const nowImpl = options.nowImpl ?? Date.now;
  const deadline = nowImpl() + timeoutMs;
  let lastReason = 'no response';

  while (true) {
    try {
      const response = await fetchImpl(targetUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(PER_REQUEST_TIMEOUT_MS, Math.max(100, timeoutMs))),
      });
      if (response.status >= 200 && response.status < 400) {
        return { url: targetUrl, status: response.status };
      }
      lastReason = `HTTP ${response.status}`;
    } catch (error) {
      lastReason = error instanceof Error ? error.message : String(error);
    }

    const remaining = deadline - nowImpl();
    if (remaining <= 0) {
      throw new Error(
        `Redmine E2E server preflight failed for ${targetUrl} within ${timeoutMs}ms (last error: ${lastReason})`,
      );
    }
    await delayImpl(Math.min(intervalMs, remaining));
  }
}

async function globalSetup(config) {
  const baseURL = config?.projects?.[0]?.use?.baseURL
    || config?.use?.baseURL
    || process.env.REDMINE_BASE_URL
    || DEFAULT_BASE_URL;
  await waitForServerReady(baseURL);
}

module.exports = globalSetup;
module.exports.waitForServerReady = waitForServerReady;
module.exports.normalizeLoginUrl = normalizeLoginUrl;
