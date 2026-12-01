/**
 * Convert a SSH/SCP git URL to a browser-openable HTTPS URL.
 *
 * Handles:
 *   git@host:path/repo.git            →  https://host/path/repo
 *   git@host:PORT/path/repo.git       →  https://host/path/repo  (port dropped)
 *   ssh://git@host/path.git           →  https://host/path
 *   ssh://git@host:PORT/path.git      →  https://host/path       (port dropped)
 *   ssh:git@host:PORT/path.git        →  https://host/path       (non-standard prefix)
 *   https://...                       →  unchanged
 *
 * Post-processing on the hostname:
 *   -git-  →  -   (e.g. my-git-server.example.com → my-server.example.com)
 */
export function sshToHttps(url: string): string {
  const trimmed = url ? url.trim() : '';
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;

  let host = '';
  let repoPath = '';

  // Match ssh:// or ssh: (with optional //) prefix, then optional user@, host, optional :port, /path
  const protoMatch = trimmed.match(/^ssh:\/{0,2}(?:[^@]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?$/);
  if (protoMatch) {
    host = protoMatch[1];
    repoPath = protoMatch[2];
  } else {
    // SCP format: [user@]host:path  or  [user@]host:PORT/path (port only when followed by /)
    const scpMatch = trimmed.match(/^(?:[^@]+@)?([^:]+):(?:\d+\/)?(.+?)(?:\.git)?$/);
    if (scpMatch) {
      host = scpMatch[1];
      repoPath = scpMatch[2];
    } else {
      return trimmed; // Unknown format, return as-is
    }
  }

  // Strip -git- from hostname → -
  host = host.replace(/-git-/g, '-');

  return `https://${host}/${repoPath}`;
}

/**
 * 解析面向浏览器点击的代码仓访问地址：优先使用显式 HTTP/HTTPS URL，缺失时将回退地址（如 SSH URL）转换为 HTTPS URL。
 */
export function resolveRepoWebUrl(httpUrl?: string | null, fallbackUrl?: string | null): string {
  const primary = (httpUrl || '').trim();
  if (primary) {
    return sshToHttps(primary);
  }
  const fallback = (fallbackUrl || '').trim();
  if (fallback) {
    return sshToHttps(fallback);
  }
  return '';
}
