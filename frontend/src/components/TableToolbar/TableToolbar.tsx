import React from 'react';
import './table-toolbar.css';

export interface TableToolbarFilterOption {
  value: string;
  label: string;
}

export interface TableToolbarFilter {
  key: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: TableToolbarFilterOption[];
  testId?: string;
}

export interface TableToolbarProps {
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchTestId?: string;
  searchAriaLabel?: string;
  filters?: TableToolbarFilter[];
  extraLeft?: React.ReactNode;
  extraRight?: React.ReactNode;
  totalCount?: number;
  filteredCount?: number;
  hasActiveFilter?: boolean;
  onReset?: () => void;
  compact?: boolean;
  className?: string;
  testId?: string;
}

export const TableToolbar: React.FC<TableToolbarProps> = ({
  search,
  onSearchChange,
  searchPlaceholder = '输入关键字搜索...',
  searchTestId,
  searchAriaLabel = '关键字搜索',
  filters = [],
  extraLeft,
  extraRight,
  totalCount,
  filteredCount,
  hasActiveFilter = false,
  onReset,
  compact = false,
  className = '',
  testId,
}) => {
  const showSearch = onSearchChange !== undefined;
  const showCount = totalCount !== undefined;
  const effectiveFiltered = filteredCount ?? totalCount ?? 0;

  return (
    <div
      className={`code-table-toolbar ${compact ? 'code-table-toolbar--compact' : ''} ${className}`.trim()}
      data-testid={testId}
    >
      <div className="code-table-toolbar__left">
        {extraLeft && <div className="code-table-toolbar__extra-left">{extraLeft}</div>}

        <div className="code-table-toolbar__filters">
          {showSearch && (
            <div className="code-table-toolbar__search-wrap">
              <svg
                className="code-table-toolbar__search-icon"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                className="code-table-toolbar__search"
                value={search ?? ''}
                onChange={(e) => onSearchChange?.(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchAriaLabel}
                data-testid={searchTestId}
              />
              {search && (
                <button
                  type="button"
                  className="code-table-toolbar__search-clear"
                  aria-label="清空搜索"
                  onClick={() => onSearchChange?.('')}
                >
                  ×
                </button>
              )}
            </div>
          )}

          {filters.map((f) => (
            <label key={f.key} className="code-table-toolbar__filter-item">
              {f.label && <span className="code-table-toolbar__filter-label">{f.label}</span>}
              <select
                className="code-table-toolbar__select"
                value={f.value}
                onChange={(e) => f.onChange(e.target.value)}
                aria-label={f.ariaLabel || f.label || f.key}
                data-testid={f.testId}
              >
                {f.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          ))}

          {hasActiveFilter && onReset && (
            <button
              type="button"
              className="code-table-toolbar__reset"
              onClick={onReset}
              title="重置筛选条件"
            >
              重置筛选
            </button>
          )}
        </div>
      </div>

      {(showCount || extraRight) && (
        <div className="code-table-toolbar__right">
          {showCount && (
            <span className="code-table-toolbar__meta">
              {hasActiveFilter || effectiveFiltered !== totalCount ? (
                <>
                  匹配 <strong>{effectiveFiltered}</strong> / 共 {totalCount} 条
                </>
              ) : (
                <>
                  共 <strong>{totalCount}</strong> 条
                </>
              )}
            </span>
          )}
          {extraRight}
        </div>
      )}
    </div>
  );
};

export default TableToolbar;
