/**
 * 微前端跨模路由路径解析工具（纯函数，无框架依赖）。
 *
 * 兼容两类运行模式：
 * - 嵌入宿主门户（CodeBench）：宿主 BrowserRouter 无 basename，子应用挂在 /<module_key>/* 下，
 *   模块内部路由需要幂等拼接 /<module_key> 前缀，避免跳出子应用。
 * - 独立开发/部署模式：子应用自带 BrowserRouter(basename="/<module_key>" 或 "/")，
 *   内部路由保持模块相对根路径（如 /managed-repos/hub），不重复拼接前缀。
 */

interface PortalWindow {
  __POWERED_BY_PORTAL__?: boolean;
}

const EXTERNAL_PROTOCOL_RE = /^(?:[a-zA-Z][a-zA-Z\d+.-]*:|\/\/)/;

/**
 * 探测当前运行环境是否处于 CodeBench 宿主门户嵌入模式。
 */
export function detectPortalEmbedded(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return Boolean((window as unknown as PortalWindow).__POWERED_BY_PORTAL__);
}

/**
 * 计算子应用入口的最终嵌入状态：props 显式传入 isEmbedded 或宿主全局标识任一为真即视为嵌入态。
 */
export function resolveEffectiveEmbedded(isEmbedded?: boolean): boolean {
  return Boolean(isEmbedded) || detectPortalEmbedded();
}

/**
 * 规范化模块基础路径：
 * - 空串 / 空白 / "/" -> ""
 * - "pipeline/" / "/pipeline/" -> "/pipeline"
 */
export function normalizeBasePath(basePath?: string): string {
  if (!basePath) {
    return '';
  }
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === '/') {
    return '';
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  if (!withoutTrailing) {
    return '';
  }
  return withoutTrailing.startsWith('/') ? withoutTrailing : `/${withoutTrailing}`;
}

/**
 * 规范化站内路径：确保以单个 "/" 开头（外部协议 URL 原样返回）。
 */
function normalizeInternalPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) {
    return '/';
  }
  if (EXTERNAL_PROTOCOL_RE.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('?') || trimmed.startsWith('#')) {
    return `/${trimmed}`;
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * 严格按路径段边界判断 path 是否已携带 base 前缀。
 * 例：base="/pipeline" 时：
 * - "/pipeline"、"/pipeline/"、"/pipeline/hub"、"/pipeline?a=1"、"/pipeline#top" -> true
 * - "/pipeline-config" -> false（不同路径段，必须继续拼接为 "/pipeline/pipeline-config"）
 */
function hasPathPrefix(normalizedPath: string, normalizedBase: string): boolean {
  if (!normalizedBase) {
    return false;
  }
  if (normalizedPath === normalizedBase) {
    return true;
  }
  const nextChar = normalizedPath.charAt(normalizedBase.length);
  return (
    normalizedPath.startsWith(normalizedBase) &&
    (nextChar === '/' || nextChar === '?' || nextChar === '#')
  );
}

/**
 * 解析模块内部路由路径：
 * - 外部协议 URL（http/https/mailto 等）原样透传；
 * - 嵌入态自动拼接规范化后的 basePath，并具备严格段边界幂等防重（不会拼成 /pipeline/pipeline/...）；
 * - 独立态保持模块内部根相对路径（如 /managed-repos/hub）；
 * - 显式传入 isEmbedded 时优先使用该参数（便于 Context 注入与单测），省略时自动探测 window.__POWERED_BY_PORTAL__。
 */
export function resolveModulePath(
  path: string,
  basePath: string = '',
  isEmbedded?: boolean,
): string {
  const normalizedPath = normalizeInternalPath(path);
  if (EXTERNAL_PROTOCOL_RE.test(normalizedPath)) {
    return normalizedPath;
  }

  const embedded = isEmbedded !== undefined ? isEmbedded : detectPortalEmbedded();
  const normalizedBase = normalizeBasePath(basePath);
  if (!embedded || !normalizedBase) {
    return normalizedPath;
  }

  if (hasPathPrefix(normalizedPath, normalizedBase)) {
    return normalizedPath;
  }

  return `${normalizedBase}${normalizedPath}`;
}

/**
 * 解析 CodeBench 宿主级路由路径（如 /admin/teams/repositories）：
 * 显式不追加模块前缀，仅做路径规范化，与 resolveModulePath 语义隔离。
 */
export function resolveHostPath(path: string): string {
  return normalizeInternalPath(path);
}

/**
 * 兼容旧版导出名称：等价于 resolveModulePath。
 */
export function appNavigatePath(
  path: string,
  basePath: string = '',
  isEmbedded?: boolean,
): string {
  return resolveModulePath(path, basePath, isEmbedded);
}
