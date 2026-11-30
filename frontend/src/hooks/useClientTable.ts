import { useCallback, useEffect, useMemo, useState } from 'react';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../utils/constants';
import {
  filterAndPaginateItems,
  type ClientTableFilterRecord,
} from './clientTableUtils';

export interface UseClientTableOptions<
  T,
  F extends ClientTableFilterRecord = Record<string, never>,
> {
  defaultPageSize?: number;
  defaultSearch?: string;
  externalSearch?: string;
  defaultFilters?: F;
  searchFields?: (item: T) => Array<string | number | null | undefined>;
  filterPredicates?: Partial<{ [K in keyof F]: (item: T, value: F[K]) => boolean }>;
  /** 当 Tab、宿主实体等上下文切换时自动将页码归 1 */
  resetKey?: string | number | null | undefined;
  pageSizeOptions?: number[];
}

export interface ClientTablePaginationProps {
  totalItems: number;
  page: number;
  pageSize: number;
  pageSizeOptions: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

export interface UseClientTableReturn<
  T,
  F extends ClientTableFilterRecord = Record<string, never>,
> {
  search: string;
  setSearch: (value: string) => void;
  filters: F;
  setFilter: <K extends keyof F>(key: K, value: F[K]) => void;
  setFilters: (next: F | ((prev: F) => F)) => void;
  resetFilters: () => void;
  hasActiveFilter: boolean;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  resetPage: () => void;
  filteredItems: T[];
  pageItems: T[];
  totalItems: number;
  filteredTotal: number;
  totalPages: number;
  paginationProps: ClientTablePaginationProps;
}

/**
 * 面向客户端集合型表格的通用状态 Hook：
 * 统一封装关键字搜索、多维枚举筛选、变更回第 1 页、越界页码自动钳位与 Pagination 透传。
 */
export function useClientTable<
  T,
  F extends ClientTableFilterRecord = Record<string, never>,
>(
  items: readonly T[],
  options: UseClientTableOptions<T, F> = {}
): UseClientTableReturn<T, F> {
  const {
    defaultPageSize = DEFAULT_PAGE_SIZE,
    defaultSearch = '',
    externalSearch,
    defaultFilters,
    searchFields,
    filterPredicates,
    resetKey,
    pageSizeOptions = PAGE_SIZE_OPTIONS,
  } = options;

  const initialFilters = useMemo<F>(
    () => ({ ...(defaultFilters ?? ({} as F)) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [internalSearch, setInternalSearch] = useState<string>(defaultSearch);
  const [filters, setFiltersState] = useState<F>(initialFilters);
  const [page, setPageState] = useState<number>(1);
  const [pageSize, setPageSizeState] = useState<number>(defaultPageSize);

  const effectiveSearch = externalSearch !== undefined ? externalSearch : internalSearch;

  useEffect(() => {
    setPageState(1);
  }, [resetKey, externalSearch]);

  const setSearch = useCallback((value: string) => {
    setInternalSearch(value);
    setPageState(1);
  }, []);

  const setFilter = useCallback(<K extends keyof F>(key: K, value: F[K]) => {
    setFiltersState((prev) => ({ ...prev, [key]: value }));
    setPageState(1);
  }, []);

  const setFilters = useCallback((next: F | ((prev: F) => F)) => {
    setFiltersState(next);
    setPageState(1);
  }, []);

  const resetFilters = useCallback(() => {
    setInternalSearch(defaultSearch);
    setFiltersState({ ...(defaultFilters ?? ({} as F)) });
    setPageState(1);
  }, [defaultFilters, defaultSearch]);

  const setPage = useCallback((nextPage: number) => {
    setPageState(Math.max(1, nextPage));
  }, []);

  const setPageSize = useCallback((nextPageSize: number) => {
    setPageSizeState(nextPageSize);
    setPageState(1);
  }, []);

  const resetPage = useCallback(() => {
    setPageState(1);
  }, []);

  const result = useMemo(
    () =>
      filterAndPaginateItems(items, {
        search: effectiveSearch,
        searchFields,
        filters,
        filterPredicates,
        page,
        pageSize,
      }),
    [items, effectiveSearch, searchFields, filters, filterPredicates, page, pageSize]
  );

  useEffect(() => {
    if (result.safePage !== page) {
      setPageState(result.safePage);
    }
  }, [result.safePage, page]);

  const hasActiveFilter = useMemo(() => {
    if (effectiveSearch.trim() !== '') return true;
    for (const key of Object.keys(filters) as Array<keyof F>) {
      const current = filters[key];
      const def = defaultFilters?.[key] ?? '';
      if (current !== def && current !== '' && current !== 'ALL') {
        return true;
      }
    }
    return false;
  }, [effectiveSearch, filters, defaultFilters]);

  const paginationProps = useMemo<ClientTablePaginationProps>(
    () => ({
      totalItems: result.filteredTotal,
      page: result.safePage,
      pageSize,
      pageSizeOptions,
      onPageChange: setPage,
      onPageSizeChange: setPageSize,
    }),
    [result.filteredTotal, result.safePage, pageSize, pageSizeOptions, setPage, setPageSize]
  );

  return {
    search: effectiveSearch,
    setSearch,
    filters,
    setFilter,
    setFilters,
    resetFilters,
    hasActiveFilter,
    page: result.safePage,
    pageSize,
    setPage,
    setPageSize,
    resetPage,
    filteredItems: result.filteredItems,
    pageItems: result.pageItems,
    totalItems: result.totalItems,
    filteredTotal: result.filteredTotal,
    totalPages: result.totalPages,
    paginationProps,
  };
}

export default useClientTable;
