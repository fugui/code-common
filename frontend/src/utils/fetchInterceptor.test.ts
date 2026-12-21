import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEV_OVERRIDE_AUTH_ERROR_EVENT,
  getDevApiOverrides,
  getRegisteredModulePrefixes,
  registerModulePrefixes,
  resetFetchInterceptorForTest,
  setDevApiOverrides,
  setupFetchInterceptor,
  type DevOverrideAuthErrorDetail,
} from './fetchInterceptor.ts';
import { AUTH_TOKEN_KEY } from './constants.ts';

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

function createMockWindow(pathname: string, embedded = true) {
  const events: Array<{ type: string; detail?: unknown }> = [];
  const win: Record<string, unknown> = {
    __POWERED_BY_PORTAL__: embedded,
    location: {
      pathname,
      origin: 'https://portal.example.com',
    },
    dispatchEvent(evt: Event) {
      events.push({
        type: evt.type,
        detail: (evt as CustomEvent).detail,
      });
      return true;
    },
    fetch: async () => new Response('{}', { status: 200 }),
  };
  return { win, events };
}

function getHeader(init: RequestInit | undefined, name: string): string | null {
  if (!init?.headers) return null;
  const h = init.headers;
  const target = name.toLowerCase();
  if (h instanceof Headers) return h.get(name);
  if (Array.isArray(h)) {
    const found = h.find(([k]) => k.toLowerCase() === target);
    return found ? found[1] : null;
  }
  const obj = h as Record<string, string>;
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === target) return obj[k];
  }
  return null;
}

describe('fetchInterceptor 动态前缀注册、Dev Override 改写与 401 隔离', () => {
  let storage: MemoryStorage;
  let calls: RecordedCall[];
  let events: Array<{ type: string; detail?: unknown }>;
  let mockResponseFactory: (url: string, init?: RequestInit) => Response;

  beforeEach(() => {
    resetFetchInterceptorForTest();
    storage = new MemoryStorage();
    calls = [];
    mockResponseFactory = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

    const created = createMockWindow('/monitor/dashboard', true);
    events = created.events;
    created.win.fetch = async (resource: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof resource === 'string'
        ? resource
        : (resource instanceof Request ? resource.url : resource.href);
      calls.push({ url, init });
      return mockResponseFactory(url, init);
    };

    (globalThis as Record<string, unknown>).window = created.win;
    (globalThis as Record<string, unknown>).localStorage = storage;
    storage.setItem(AUTH_TOKEN_KEY, 'portal-jwt-token');
  });

  afterEach(() => {
    resetFetchInterceptorForTest();
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  it('registerModulePrefixes 支持动态注册新模块前缀并自动补全 /api 与 /v1', async () => {
    registerModulePrefixes([' /monitor/ ', 'archdoc', '']);
    const prefixes = getRegisteredModulePrefixes();
    assert.ok(prefixes.includes('monitor'));
    assert.ok(prefixes.includes('archdoc'));

    setupFetchInterceptor();
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    await w.fetch('/api/tasks?page=1');
    await w.fetch('/v1/chat');
    // 幂等性：已包含前缀不应重复拼接
    await w.fetch('/monitor/api/tasks?page=2');

    assert.deepEqual(calls.map((c) => c.url), [
      '/monitor/api/tasks?page=1',
      '/monitor/v1/chat',
      '/monitor/api/tasks?page=2',
    ]);
    for (const c of calls) {
      assert.equal(getHeader(c.init, 'Authorization'), 'Bearer portal-jwt-token');
    }
  });

  it('setDevApiOverrides 透明改写请求至 targetOrigin 且满足幂等性', async () => {
    setDevApiOverrides([
      { prefix: '/monitor/', targetOrigin: 'http://127.0.0.1:8090/' },
      { prefix: 'bad', targetOrigin: 'ftp://invalid.local' },
    ]);
    assert.deepEqual(getDevApiOverrides(), [
      { prefix: 'monitor', targetOrigin: 'http://127.0.0.1:8090' },
    ]);

    setupFetchInterceptor();
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    await w.fetch('/api/tasks?foo=bar');
    await w.fetch('/monitor/api/metrics');
    await w.fetch('/monitor/v1/completions');
    // 已改写为绝对地址时严禁重复拼接
    await w.fetch('http://127.0.0.1:8090/monitor/api/already');

    assert.deepEqual(calls.map((c) => c.url), [
      'http://127.0.0.1:8090/monitor/api/tasks?foo=bar',
      'http://127.0.0.1:8090/monitor/api/metrics',
      'http://127.0.0.1:8090/monitor/v1/completions',
      'http://127.0.0.1:8090/monitor/api/already',
    ]);
    for (const c of calls) {
      assert.equal(getHeader(c.init, 'Authorization'), 'Bearer portal-jwt-token');
    }
  });

  it('Dev Override 请求返回 401 时严禁清退门户登录态并派发 dev-override-auth-error', async () => {
    let authErrorCalled = false;
    setDevApiOverrides([{ prefix: 'monitor', targetOrigin: 'http://127.0.0.1:8090' }]);
    mockResponseFactory = () => new Response(JSON.stringify({ error: 'bad secret' }), { status: 401 });

    setupFetchInterceptor({
      onAuthError: () => {
        authErrorCalled = true;
      },
    });
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    const res = await w.fetch('/api/tasks');
    assert.equal(res.status, 401);
    assert.equal(storage.getItem(AUTH_TOKEN_KEY), 'portal-jwt-token');
    assert.equal(authErrorCalled, false);
    assert.equal(events.some((e) => e.type === 'auth-change'), false);

    const devErr = events.find((e) => e.type === DEV_OVERRIDE_AUTH_ERROR_EVENT);
    assert.ok(devErr);
    const detail = devErr.detail as DevOverrideAuthErrorDetail;
    assert.equal(detail.prefix, 'monitor');
    assert.equal(detail.status, 401);
    assert.equal(detail.url, 'http://127.0.0.1:8090/monitor/api/tasks');
  });

  it('Dev Override 响应携带 X-Refresh-Token 时不会覆写门户 Token', async () => {
    setDevApiOverrides([{ prefix: 'monitor', targetOrigin: 'http://127.0.0.1:8090' }]);
    mockResponseFactory = () => new Response('{}', {
      status: 200,
      headers: { 'X-Refresh-Token': 'local-evil-token' },
    });

    setupFetchInterceptor();
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    await w.fetch('/api/tasks');
    assert.equal(storage.getItem(AUTH_TOKEN_KEY), 'portal-jwt-token');
    assert.equal(events.some((e) => e.type === 'auth-change'), false);
  });

  it('普通正式模块请求返回 401 时正常清除 Token 并触发 auth-change', async () => {
    const created = createMockWindow('/shield/reports', true);
    events = created.events;
    created.win.fetch = async (resource: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof resource === 'string'
        ? resource
        : (resource instanceof Request ? resource.url : resource.href);
      calls.push({ url, init });
      return new Response('{}', { status: 401 });
    };
    (globalThis as Record<string, unknown>).window = created.win;

    let authErrorCalled = false;
    setupFetchInterceptor({
      onAuthError: () => {
        authErrorCalled = true;
      },
    });
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    const res = await w.fetch('/api/reports');
    assert.equal(res.status, 401);
    assert.equal(calls[0].url, '/shield/api/reports');
    assert.equal(storage.getItem(AUTH_TOKEN_KEY), null);
    assert.equal(authErrorCalled, true);
    assert.equal(events.some((e) => e.type === 'auth-change'), true);
    assert.equal(events.some((e) => e.type === DEV_OVERRIDE_AUTH_ERROR_EVENT), false);
  });

  it('X-Portal-Request: true 请求完全旁路重写与 401 退登拦截', async () => {
    setDevApiOverrides([{ prefix: 'monitor', targetOrigin: 'http://127.0.0.1:8090' }]);
    mockResponseFactory = () => new Response('{}', { status: 401 });

    setupFetchInterceptor();
    const w = (globalThis as Record<string, unknown>).window as { fetch: typeof fetch };

    await w.fetch('/api/modules', { headers: { 'X-Portal-Request': 'true' } });
    assert.equal(calls[0].url, '/api/modules');
    assert.equal(storage.getItem(AUTH_TOKEN_KEY), 'portal-jwt-token');
    assert.equal(events.length, 0);
  });
});
