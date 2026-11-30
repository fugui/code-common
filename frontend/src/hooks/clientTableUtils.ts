export type ClientTableFilterRecord = Record<string, string>;

export interface FilterAndPaginateOptions<
  T,
  F extends ClientTableFilterRecord = Record<string, never>,
> {
  search?: string;
  searchFields?: (item: T) => Array<string | number | null | undefined>;
  filters?: F;
  filterPredicates?: Partial<{ [K in keyof F]: (item: T, value: F[K]) => boolean }>;
  page: number;
  pageSize: number;
}

export interface FilterAndPaginateResult<T> {
  filteredItems: T[];
  pageItems: T[];
  totalItems: number;
  filteredTotal: number;
  totalPages: number;
  safePage: number;
  startIndex: number;
  endIndex: number;
}

/**
 * 对客户端数据集合执行关键字模糊匹配、多维筛选与安全分页切片。
 * 当筛选结果缩短导致当前页码越界时，自动钳位回合法尾页，避免呈现假空页。
 */
export function filterAndPaginateItems<
  T,
  F extends ClientTableFilterRecord = Record<string, never>,
>(
  items: readonly T[],
  options: FilterAndPaginateOptions<T, F>
): FilterAndPaginateResult<T> {
  const {
    search = '',
    searchFields,
    filters,
    filterPredicates,
    page,
    pageSize,
  } = options;

  const kw = search.trim().toLowerCase();
  const safePageSize = pageSize > 0 ? pageSize : 25;

  const activeFilterEntries: Array<[keyof F, F[keyof F]]> = [];
  if (filters && filterPredicates) {
    for (const key of Object.keys(filters) as Array<keyof F>) {
      const val = filters[key];
      if (val && val !== 'ALL' && filterPredicates[key]) {
        activeFilterEntries.push([key, val]);
      }
    }
  }

  const filteredItems: T[] = [];
  for (const item of items) {
    let passed = true;
    for (const [key, val] of activeFilterEntries) {
      const predicate = filterPredicates?.[key];
      if (predicate && !predicate(item, val)) {
        passed = false;
        break;
      }
    }
    if (!passed) continue;

    if (kw && searchFields) {
      const fields = searchFields(item);
      const hit = fields.some(
        (field) => field !== null && field !== undefined && String(field).toLowerCase().includes(kw)
      );
      if (!hit) continue;
    }

    filteredItems.push(item);
  }

  const filteredTotal = filteredItems.length;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / safePageSize));
  const safePage = Math.min(Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1), totalPages);
  const startIndex = filteredTotal === 0 ? 0 : (safePage - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, filteredTotal);
  const pageItems = filteredItems.slice(startIndex, endIndex);

  return {
    filteredItems,
    pageItems,
    totalItems: items.length,
    filteredTotal,
    totalPages,
    safePage,
    startIndex,
    endIndex,
  };
}
