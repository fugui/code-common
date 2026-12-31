export type RepoSearchBadgeTone = 'primary' | 'success' | 'warning' | 'muted';

export interface RepoSearchOption {
  id: number;
  name: string;
  branch?: string;
  url?: string;
  httpUrl?: string;
  projectId?: string;
  groupPath?: string;
  badge?: string;
  badgeTone?: RepoSearchBadgeTone;
  description?: string;
  keywords?: string[];
  disabled?: boolean;
}

export interface FilteredRepoOptionsResult {
  items: RepoSearchOption[];
  totalMatched: number;
  truncated: boolean;
}

export const DEFAULT_REPO_SEARCH_MAX_DISPLAY = 80;

export function normalizeRepoValue(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  return str === '' ? '' : str;
}

function buildSearchHaystack(option: RepoSearchOption): string {
  const parts: string[] = [
    String(option.id),
    option.name,
    option.branch ?? '',
    option.projectId ?? '',
    option.url ?? '',
    option.httpUrl ?? '',
    option.groupPath ?? '',
    option.badge ?? '',
    option.description ?? '',
  ];
  if (Array.isArray(option.keywords) && option.keywords.length > 0) {
    parts.push(...option.keywords);
  }
  return parts.join(' ').toLowerCase();
}

export function tokenizeRepoQuery(rawQuery: string): string[] {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return [];
  return trimmed.split(/\s+/).filter(Boolean);
}

export function matchesRepoQuery(option: RepoSearchOption, rawQuery: string): boolean {
  const tokens = tokenizeRepoQuery(rawQuery);
  if (tokens.length === 0) return true;
  const haystack = buildSearchHaystack(option);
  return tokens.every((token) => haystack.includes(token));
}

function getRepoMatchRank(option: RepoSearchOption, normalizedQuery: string): number {
  const lowerName = option.name.trim().toLowerCase();
  if (lowerName === normalizedQuery) return 0;
  if (lowerName.startsWith(normalizedQuery)) return 1;
  if (lowerName.includes(normalizedQuery)) return 2;
  if ((option.projectId ?? '').trim().toLowerCase() === normalizedQuery) return 3;
  if (String(option.id) === normalizedQuery) return 4;
  return 5;
}

export function filterAndLimitRepoOptions(
  options: RepoSearchOption[],
  rawQuery: string,
  maxDisplay = DEFAULT_REPO_SEARCH_MAX_DISPLAY,
): FilteredRepoOptionsResult {
  const limit = maxDisplay > 0 ? maxDisplay : DEFAULT_REPO_SEARCH_MAX_DISPLAY;
  const normalizedQuery = rawQuery.trim().toLowerCase();

  if (!normalizedQuery) {
    const totalMatched = options.length;
    return {
      items: options.slice(0, limit),
      totalMatched,
      truncated: totalMatched > limit,
    };
  }

  const matchedWithIndex: Array<{ option: RepoSearchOption; rank: number; index: number }> = [];
  for (let i = 0; i < options.length; i += 1) {
    const option = options[i];
    if (!matchesRepoQuery(option, normalizedQuery)) continue;
    matchedWithIndex.push({
      option,
      rank: getRepoMatchRank(option, normalizedQuery),
      index: i,
    });
  }

  matchedWithIndex.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.index - b.index;
  });

  const totalMatched = matchedWithIndex.length;
  const items = matchedWithIndex.slice(0, limit).map((entry) => entry.option);
  return {
    items,
    totalMatched,
    truncated: totalMatched > limit,
  };
}

export function resolveSelectedRepoOption(
  value: number | string | null | undefined,
  options: RepoSearchOption[],
  fallback?: RepoSearchOption | null,
): RepoSearchOption | null {
  const strValue = normalizeRepoValue(value);
  if (!strValue) return null;

  const found = options.find((opt) => String(opt.id) === strValue);
  if (found) return found;

  if (fallback && String(fallback.id) === strValue) {
    return fallback;
  }

  return null;
}

function compactRepoURL(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const withoutProtocol = trimmed
    .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/\.git$/i, '');
  return withoutProtocol;
}

export function formatRepoSecondaryMeta(option: RepoSearchOption): string {
  if (option.groupPath && option.groupPath.trim()) {
    return option.groupPath.trim();
  }
  if (option.description && option.description.trim()) {
    return option.description.trim();
  }
  if (option.projectId && option.projectId.trim()) {
    return `ID: ${option.projectId.trim()}`;
  }
  if (option.httpUrl && option.httpUrl.trim()) {
    return compactRepoURL(option.httpUrl);
  }
  if (option.url && option.url.trim()) {
    return compactRepoURL(option.url);
  }
  return '';
}
