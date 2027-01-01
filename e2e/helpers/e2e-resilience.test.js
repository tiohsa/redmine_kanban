const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { waitForServerReady } = require('../global-setup');
const { loginAs } = require('./kanban');

function createFakeClock(stepMs = 500) {
  let now = 0;
  return {
    nowImpl: () => now,
    delayImpl: async (ms) => {
      now += ms ?? stepMs;
    },
  };
}

function createFakePage(gotoImpl) {
  const gotoCalls = [];
  const filled = [];
  return {
    gotoCalls,
    filled,
    page: {
      goto: async (url, options) => {
        gotoCalls.push({ url, options });
        return gotoImpl(url, options, gotoCalls.length);
      },
      locator: (selector) => ({
        fill: async (value) => {
          filled.push({ selector, value });
        },
        isVisible: async () => false,
      }),
      getByRole: () => ({
        click: async () => {},
      }),
      waitForURL: async () => {},
    },
  };
}

describe('waitForServerReady', () => {
  it('succeeds immediately for HTTP 200 and 302 responses', async () => {
    const clock = createFakeClock();
    const okResult = await waitForServerReady('http://127.0.0.1:3002/', {
      fetchImpl: async () => ({ status: 200 }),
      ...clock,
    });
    const redirectResult = await waitForServerReady('http://127.0.0.1:3002', {
      fetchImpl: async () => ({ status: 302 }),
      ...clock,
    });
    assert.deepEqual(okResult, { url: 'http://127.0.0.1:3002/login', status: 200 });
    assert.deepEqual(redirectResult, { url: 'http://127.0.0.1:3002/login', status: 302 });
  });

  it('retries until the server returns a healthy response', async () => {
    const clock = createFakeClock();
    let attempts = 0;
    const result = await waitForServerReady('http://127.0.0.1:3002', {
      timeoutMs: 2_000,
      intervalMs: 500,
      fetchImpl: async () => {
        attempts += 1;
        if (attempts < 3) throw new Error('ECONNREFUSED');
        return { status: 200 };
      },
      ...clock,
    });
    assert.equal(attempts, 3);
    assert.equal(result.status, 200);
  });

  it('fails fast with target URL and reason on persistent 500 or network error', async () => {
    const clock500 = createFakeClock();
    await assert.rejects(
      () => waitForServerReady('http://127.0.0.1:3002', {
        timeoutMs: 1_000,
        intervalMs: 500,
        fetchImpl: async () => ({ status: 500 }),
        ...clock500,
      }),
      /http:\/\/127\.0\.0\.1:3002\/login.*HTTP 500/,
    );

    const clockNet = createFakeClock();
    await assert.rejects(
      () => waitForServerReady('http://127.0.0.1:3002', {
        timeoutMs: 1_000,
        intervalMs: 500,
        fetchImpl: async () => {
          throw new Error('fetch failed');
        },
        ...clockNet,
      }),
      /http:\/\/127\.0\.0\.1:3002\/login.*fetch failed/,
    );
  });
});

describe('loginAs navigation resilience', () => {
  it('uses domcontentloaded and retries once on transient ERR_ABORTED', async () => {
    const fake = createFakePage((_url, _options, attempt) => {
      if (attempt === 1) {
        throw new Error('page.goto: net::ERR_ABORTED; maybe frame was detached?');
      }
    });

    await loginAs(fake.page, 'http://127.0.0.1:3002', 'admin', 'secret-value');

    assert.equal(fake.gotoCalls.length, 2);
    assert.deepEqual(fake.gotoCalls[0], {
      url: 'http://127.0.0.1:3002/login',
      options: { waitUntil: 'domcontentloaded' },
    });
    assert.equal(fake.filled.length, 2);
  });

  it('rethrows after the second consecutive transient abort without leaking password', async () => {
    const fake = createFakePage(() => {
      throw new Error('page.goto: net::ERR_ABORTED; maybe frame was detached?');
    });

    await assert.rejects(
      () => loginAs(fake.page, 'http://127.0.0.1:3002', 'admin', 'super-secret-password'),
      (error) => {
        assert.match(error.message, /ERR_ABORTED/);
        assert.doesNotMatch(error.message, /super-secret-password/);
        return true;
      },
    );
    assert.equal(fake.gotoCalls.length, 2);
  });

  it('does not retry on non-transient navigation errors', async () => {
    const fake = createFakePage(() => {
      throw new Error('page.goto: Timeout 15000ms exceeded.');
    });

    await assert.rejects(
      () => loginAs(fake.page, 'http://127.0.0.1:3002', 'admin', 'secret-value'),
      /Timeout 15000ms exceeded/,
    );
    assert.equal(fake.gotoCalls.length, 1);
  });
});
