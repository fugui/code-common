/**
 * 提取用户头像首字符（英文自动转大写）
 */
export function getUserInitial(name?: string | null, fallback?: string | null): string {
  const raw = (name || fallback || '?').trim();
  return raw ? raw.charAt(0).toUpperCase() : '?';
}

/**
 * 解析用户主展示名称
 */
export function resolveUserDisplayName(
  name?: string | null,
  username?: string | null,
  fallbackId?: number | string | null,
): string {
  const trimmedName = (name || '').trim();
  if (trimmedName) return trimmedName;
  const trimmedUser = (username || '').trim();
  if (trimmedUser) return trimmedUser;
  if (fallbackId !== undefined && fallbackId !== null && String(fallbackId).trim() !== '') {
    return `User #${fallbackId}`;
  }
  return '未知用户';
}

/**
 * 组装用户副行元信息（工号/账号 · 邮箱）
 */
export function formatUserMeta(
  employeeId?: string | null,
  username?: string | null,
  email?: string | null,
  fallbackId?: number | string | null,
): string {
  const account = (employeeId || '').trim() || (username || '').trim();
  const primaryMeta =
    account ||
    (fallbackId !== undefined && fallbackId !== null && String(fallbackId).trim() !== ''
      ? `ID: #${fallbackId}`
      : '');
  const trimmedEmail = (email || '').trim();
  if (primaryMeta && trimmedEmail) {
    return `${primaryMeta} · ${trimmedEmail}`;
  }
  return primaryMeta || trimmedEmail;
}
