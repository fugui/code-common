import { AUTH_TOKEN_KEY } from './constants.ts';

export interface FetchInterceptorOptions {
  tokenKey?: string;
  appPrefix?: string;
  onAuthError?: () => void;
  onTokenRefresh?: (newToken: string) => void;
}

export interface DevApiOverrideRule {
  prefix: string;
  targetOrigin: string;
}

export interface DevOverrideAuthErrorDetail {
  prefix: string;
  url: string;
  status: number;
}

export const DEV_OVERRIDE_AUTH_ERROR_EVENT = 'dev-override-auth-error';

const DEFAULT_PREFIXES = ['shield', 'pipeline', 'pdm', 'proto'];
let isInterceptorInstalled = false;
const registeredPrefixes = new Set<string>(DEFAULT_PREFIXES);
const devApiOverrides = new Map<string, string>();

function normalizePrefix(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, '');
}

function normalizeTargetOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/g, '');
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

/**
 * 动态注册微前端子应用前缀，使嵌入式模式下相对 /api 与 /v1 请求能够自动补全前缀。
 */
export function registerModulePrefixes(prefixes: string[]): void {
  if (!Array.isArray(prefixes)) return;
  for (const raw of prefixes) {
    if (typeof raw !== 'string') continue;
    const clean = normalizePrefix(raw);
    if (clean) {
      registeredPrefixes.add(clean);
    }
  }
}

/**
 * 获取当前已注册的模块前缀快照。
 */
export function getRegisteredModulePrefixes(): string[] {
  return Array.from(registeredPrefixes);
}

/**
 * 设置本地调试 API 改写规则（模式 2A / Dev Override）。
 * 命中规则的 /<prefix>/api... 或 /<prefix>/v1... 请求会被改写至 ${targetOrigin}/<prefix>/...，
 * 并在返回 401 时隔离登出行为，仅派发 dev-override-auth-error 自定义事件。
 */
export function setDevApiOverrides(rules: DevApiOverrideRule[]): void {
  devApiOverrides.clear();
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    if (!rule || typeof rule.prefix !== 'string' || typeof rule.targetOrigin !== 'string') continue;
    const prefix = normalizePrefix(rule.prefix);
    const origin = normalizeTargetOrigin(rule.targetOrigin);
    if (!prefix || !origin) continue;
    devApiOverrides.set(prefix, origin);
    registeredPrefixes.add(prefix);
  }
}

/**
 * 获取当前生效的本地调试 API 改写规则快照。
 */
export function getDevApiOverrides(): DevApiOverrideRule[] {
  return Array.from(devApiOverrides.entries()).map(([prefix, targetOrigin]) => ({
    prefix,
    targetOrigin,
  }));
}

/**
 * 仅供单元测试重置模块内部状态使用。
 */
export function resetFetchInterceptorForTest(): void {
  isInterceptorInstalled = false;
  registeredPrefixes.clear();
  for (const p of DEFAULT_PREFIXES) {
    registeredPrefixes.add(p);
  }
  devApiOverrides.clear();
}

function getHeaderValue(headers: HeadersInit | undefined, targetName: string): string | null {
  if (!headers) return null;
  const lowerTarget = targetName.toLowerCase();
  if (headers instanceof Headers) {
    return headers.get(targetName);
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      if (k.toLowerCase() === lowerTarget) return v;
    }
    return null;
  }
  const hdrs = headers as Record<string, string>;
  for (const k of Object.keys(hdrs)) {
    if (k.toLowerCase() === lowerTarget) return hdrs[k];
  }
  return null;
}

function mergeAuthorizationHeader(headers: HeadersInit | undefined, token: string): HeadersInit {
  const bearer = `Bearer ${token}`;
  if (headers instanceof Headers) {
    const next = new Headers(headers);
    if (!next.has('Authorization')) {
      next.set('Authorization', bearer);
    }
    return next;
  }
  if (Array.isArray(headers)) {
    const hasAuth = headers.some(([k]) => k.toLowerCase() === 'authorization');
    if (hasAuth) return headers;
    return [...headers, ['Authorization', bearer]];
  }
  const obj: Record<string, string> = { ...(headers as Record<string, string> | undefined) };
  const hasAuth = Object.keys(obj).some((k) => k.toLowerCase() === 'authorization');
  if (!hasAuth) {
    obj.Authorization = bearer;
  }
  return obj;
}

function rewriteResource(resource: RequestInfo | URL, newUrl: string): RequestInfo | URL {
  if (typeof resource === 'string') {
    return newUrl;
  }
  if (typeof Request !== 'undefined' && resource instanceof Request) {
    return new Request(newUrl, resource);
  }
  if (typeof URL !== 'undefined' && resource instanceof URL) {
    return new URL(newUrl);
  }
  return newUrl;
}

function findMatchingActivePrefix(pathname: string): string | null {
  let bestMatch: string | null = null;
  for (const prefix of registeredPrefixes) {
    if (pathname === `/${prefix}` || pathname.startsWith(`/${prefix}/`)) {
      if (!bestMatch || prefix.length > bestMatch.length) {
        bestMatch = prefix;
      }
    }
  }
  return bestMatch ? `/${bestMatch}` : null;
}

function isRelativeApiOrV1Path(url: string): boolean {
  return /^\/(?:api|v1)(?:$|\/|\?)/.test(url);
}

function matchRelativePrefixedApi(url: string): { prefix: string } | null {
  const m = url.match(/^\/([^/?#]+)\/(?:api|v1)(?:$|\/|\?)/);
  if (!m) return null;
  return { prefix: m[1] };
}

function matchAbsoluteDevOverrideUrl(url: string): { prefix: string } | null {
  for (const [prefix, targetOrigin] of devApiOverrides.entries()) {
    const base = `${targetOrigin}/${prefix}`;
    if (!url.startsWith(base + '/')) continue;
    const rest = url.slice(base.length);
    if (isRelativeApiOrV1Path(rest)) {
      return { prefix };
    }
  }
  return null;
}

/**
 * setupFetchInterceptor 安装全局 fetch 拦截器：
 * 1. 在微前端模式下，自动识别子系统路由环境并重写相对 /api、/v1 请求为 /{prefix}/api/...；
 * 2. 自动防止已携带前缀或绝对路径的请求发生二次拼接（幂等性保障）；
 * 3. 在 Dev Override 模式下将 /<prefix>/api... 与 /<prefix>/v1... 改写至本地调试目标地址；
 * 4. 为所有 /api 与 /v1 请求自动注入 Bearer Token；
 * 5. 自动捕获响应头中的 X-Refresh-Token 进行无感续期（Dev Override 请求跳过续期以防污染门户凭证）；
 * 6. 拦截 401 状态码：普通请求自动清理本地登录态并触发 auth-change；Dev Override 请求仅派发 dev-override-auth-error 告警事件，绝不清退门户；
 * 7. 支持 Portal 内部代理请求旁路（X-Portal-Request: true）。
 */
export function setupFetchInterceptor(options: FetchInterceptorOptions = {}) {
  if (options.appPrefix) {
    const clean = normalizePrefix(options.appPrefix);
    if (clean) registeredPrefixes.add(clean);
  }

  if (isInterceptorInstalled) {
    return;
  }
  isInterceptorInstalled = true;

  const {
    tokenKey = AUTH_TOKEN_KEY,
    onAuthError,
    onTokenRefresh,
  } = options;

  const originalFetch = window.fetch;

  window.fetch = async (...args) => {
    let [resource, config] = args;
    let url = typeof resource === 'string'
      ? resource
      : (typeof Request !== 'undefined' && resource instanceof Request
        ? resource.url
        : (typeof URL !== 'undefined' && resource instanceof URL ? resource.href : String(resource)));

    // 检查是否为 Portal 代理请求，以旁路子应用的拦截器
    const portalHeader = getHeaderValue(config?.headers, 'x-portal-request')
      ?? (typeof Request !== 'undefined' && resource instanceof Request ? resource.headers.get('x-portal-request') : null);
    if (portalHeader === 'true') {
      return originalFetch(resource, config);
    }

    const isEmbeddedMode = !!(window as any).__POWERED_BY_PORTAL__;
    let isDevOverrideRequest = false;
    let matchedDevPrefix = '';

    // 微前端模式下，如果处于子应用路由中，自动补全 API 前缀并应用 Dev Override 改写
    if (isEmbeddedMode) {
      const pathname = window.location.pathname;
      const activePrefix = findMatchingActivePrefix(pathname);

      // Step A: 相对 /api、/v1 自动补全子应用前缀（幂等）
      if (activePrefix && isRelativeApiOrV1Path(url)) {
        const newUrl = `${activePrefix}${url}`;
        url = newUrl;
        resource = rewriteResource(resource, newUrl);
      }

      // Step B: 命中本地调试规则时改写至 targetOrigin（幂等）
      if (devApiOverrides.size > 0) {
        const relMatch = matchRelativePrefixedApi(url);
        if (relMatch && devApiOverrides.has(relMatch.prefix)) {
          const targetOrigin = devApiOverrides.get(relMatch.prefix)!;
          const newUrl = `${targetOrigin}${url}`;
          url = newUrl;
          resource = rewriteResource(resource, newUrl);
          isDevOverrideRequest = true;
          matchedDevPrefix = relMatch.prefix;
        } else {
          const absMatch = matchAbsoluteDevOverrideUrl(url);
          if (absMatch) {
            isDevOverrideRequest = true;
            matchedDevPrefix = absMatch.prefix;
          }
        }
      }
    }

    const isApiUrl = url.includes('/api') || /\/v1(?:\/|\?|$)/.test(url);
    const token = localStorage.getItem(tokenKey);

    let res: Response;
    if (token && isApiUrl) {
      res = await originalFetch(resource, {
        ...config,
        headers: mergeAuthorizationHeader(config?.headers, token),
      });
    } else {
      res = await originalFetch(resource, config);
    }

    // 处理无感 Token 自动续期（Dev Override 目标服务严禁覆写门户 Token）
    if (res.ok && isApiUrl && !isDevOverrideRequest) {
      const newToken = res.headers.get('X-Refresh-Token');
      if (newToken) {
        localStorage.setItem(tokenKey, newToken);
        if (onTokenRefresh) {
          onTokenRefresh(newToken);
        }
        window.dispatchEvent(new Event('auth-change'));
      }
    }

    // 拦截 401 Unauthorized 状态（仅针对系统的 /api 或 /v1 请求）
    if (res.status === 401 && isApiUrl) {
      if (isDevOverrideRequest) {
        // Dev Override 401 登出隔离：绝不清退门户全局登录态
        const detail: DevOverrideAuthErrorDetail = {
          prefix: matchedDevPrefix,
          url,
          status: 401,
        };
        window.dispatchEvent(new CustomEvent<DevOverrideAuthErrorDetail>(DEV_OVERRIDE_AUTH_ERROR_EVENT, { detail }));
      } else {
        localStorage.removeItem(tokenKey);
        if (onAuthError) {
          onAuthError();
        }
        window.dispatchEvent(new Event('auth-change'));
      }
    }

    return res;
  };
}
