import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { escManager, zIndexManager } from '../../utils/overlay';
import {
  DEFAULT_REPO_SEARCH_MAX_DISPLAY,
  filterAndLimitRepoOptions,
  formatRepoSecondaryMeta,
  normalizeRepoValue,
  resolveSelectedRepoOption,
  type RepoSearchOption,
} from './repoSearchSelectUtils';
import './repo-search-select.css';

export interface RepoSearchSelectProps {
  value: number | string | '' | null;
  onChange: (repoId: number | '', selectedOption?: RepoSearchOption | null) => void;
  options?: RepoSearchOption[];
  onSearch?: (query: string) => Promise<RepoSearchOption[]>;
  selectedOptionHint?: RepoSearchOption | null;
  loading?: boolean;
  disabled?: boolean;
  allowClear?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  noMatchText?: string;
  maxDisplay?: number;
  size?: 'sm' | 'md' | 'lg';
  id?: string;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
}

interface DropdownPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  zIndex: number;
}

const DEFAULT_DEBOUNCE_MS = 250;
const FLIP_THRESHOLD_PX = 280;
const VIEWPORT_PADDING_PX = 8;

function badgeToneClass(tone: RepoSearchOption['badgeTone']): string {
  switch (tone) {
    case 'success':
      return 'code-repo-select-badge--success';
    case 'warning':
      return 'code-repo-select-badge--warning';
    case 'muted':
      return 'code-repo-select-badge--muted';
    default:
      return 'code-repo-select-badge--primary';
  }
}

export const RepoSearchSelect: React.FC<RepoSearchSelectProps> = ({
  value,
  onChange,
  options = [],
  onSearch,
  selectedOptionHint = null,
  loading = false,
  disabled = false,
  allowClear = true,
  placeholder = '请选择 Git 仓库',
  searchPlaceholder = '搜索仓库名、分支、Project ID 或地址...',
  emptyText = '暂无可选仓库',
  noMatchText = '未找到匹配的仓库',
  maxDisplay = DEFAULT_REPO_SEARCH_MAX_DISPLAY,
  size = 'md',
  id,
  ariaLabel,
  className = '',
  style,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [remoteOptions, setRemoteOptions] = useState<RepoSearchOption[] | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<DropdownPosition | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const debounceRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const zLevelRef = useRef<number | null>(null);
  const lastSelectedRef = useRef<RepoSearchOption | null>(null);

  const strValue = normalizeRepoValue(value);

  const clearDebounce = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  const releaseZIndex = useCallback(() => {
    if (zLevelRef.current !== null) {
      zIndexManager.release(zLevelRef.current);
      zLevelRef.current = null;
    }
  }, []);

  const updateDropdownPosition = useCallback(() => {
    const triggerEl = triggerRef.current?.parentElement || containerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;

    const rect = triggerEl.getBoundingClientRect();
    const minWidth = Math.max(rect.width, 280);
    const maxWidth = Math.max(200, window.innerWidth - VIEWPORT_PADDING_PX * 2);
    const width = Math.min(minWidth, maxWidth);

    let left = rect.left;
    if (left + width > window.innerWidth - VIEWPORT_PADDING_PX) {
      left = Math.max(VIEWPORT_PADDING_PX, window.innerWidth - VIEWPORT_PADDING_PX - width);
    }
    left = Math.max(VIEWPORT_PADDING_PX, left);

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < FLIP_THRESHOLD_PX && spaceAbove > spaceBelow;

    const zIndex = zLevelRef.current !== null ? zLevelRef.current + 5 : 500;
    if (openUpward) {
      setDropdownPos({
        left,
        width,
        bottom: Math.max(VIEWPORT_PADDING_PX, window.innerHeight - rect.top + 4),
        zIndex,
      });
    } else {
      setDropdownPos({
        left,
        width,
        top: Math.max(VIEWPORT_PADDING_PX, rect.bottom + 4),
        zIndex,
      });
    }
  }, []);

  const closeDropdown = useCallback(
    (restoreFocus = false) => {
      clearDebounce();
      setOpen(false);
      setQuery('');
      setActiveIndex(-1);
      setRemoteOptions(null);
      setRemoteLoading(false);
      setDropdownPos(null);
      releaseZIndex();
      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    },
    [clearDebounce, releaseZIndex],
  );

  const openDropdown = useCallback(() => {
    if (disabled) return;
    if (zLevelRef.current === null) {
      const levels = zIndexManager.acquire('popover');
      zLevelRef.current = levels.container;
    }
    setOpen(true);
    setQuery('');
    setRemoteOptions(null);
    setActiveIndex(0);
    updateDropdownPosition();
  }, [disabled, updateDropdownPosition]);

  // 同步定位与滚动跟随（忽略下拉列表自身内部滚动）
  useLayoutEffect(() => {
    if (!open) return;
    updateDropdownPosition();
    const handleScroll = (event: Event) => {
      if (dropdownRef.current && event.target instanceof Node && dropdownRef.current.contains(event.target)) {
        return;
      }
      updateDropdownPosition();
    };
    const handleResize = () => {
      updateDropdownPosition();
    };
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [open, updateDropdownPosition]);

  // 外部点击关闭（兼容 Portal 下拉面板）
  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      closeDropdown(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [open, closeDropdown]);

  // 接入全局 LIFO Esc 管理栈（在 Modal 内按 Esc 先关闭本下拉）
  useEffect(() => {
    if (!open) return;
    const handleEsc = () => {
      closeDropdown(true);
    };
    escManager.push(handleEsc);
    return () => {
      escManager.pop(handleEsc);
    };
  }, [open, closeDropdown]);

  // 打开时聚焦搜索框
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 卸载清理定时器与 z-index 栈
  useEffect(() => {
    return () => {
      clearDebounce();
      releaseZIndex();
    };
  }, [clearDebounce, releaseZIndex]);

  // 若外部变为 disabled，自动收起
  useEffect(() => {
    if (disabled && open) {
      closeDropdown(false);
    }
  }, [disabled, open, closeDropdown]);

  // 维护当前选中项缓存，保证远程搜索切换时触发器回显稳定
  const combinedLookupOptions = useMemo(() => {
    if (!remoteOptions || remoteOptions.length === 0) return options;
    const seen = new Set(options.map((o) => o.id));
    const extras = remoteOptions.filter((o) => !seen.has(o.id));
    return extras.length > 0 ? [...options, ...extras] : options;
  }, [options, remoteOptions]);

  const fallbackOption = selectedOptionHint ?? lastSelectedRef.current;
  const selectedOption = useMemo(
    () => resolveSelectedRepoOption(strValue, combinedLookupOptions, fallbackOption),
    [strValue, combinedLookupOptions, fallbackOption],
  );

  useEffect(() => {
    if (!strValue) {
      lastSelectedRef.current = null;
      return;
    }
    if (selectedOption) {
      lastSelectedRef.current = selectedOption;
    }
  }, [strValue, selectedOption]);

  // 远程搜索（可选防抖 + 请求序号防竞态）
  useEffect(() => {
    if (!open || !onSearch) return;
    const trimmed = query.trim();
    if (!trimmed) {
      clearDebounce();
      searchSeqRef.current += 1;
      setRemoteOptions(null);
      setRemoteLoading(false);
      return;
    }

    const seq = searchSeqRef.current + 1;
    searchSeqRef.current = seq;
    clearDebounce();
    debounceRef.current = window.setTimeout(() => {
      setRemoteLoading(true);
      void onSearch(trimmed)
        .then((res) => {
          if (searchSeqRef.current !== seq) return;
          setRemoteOptions(Array.isArray(res) ? res : []);
          setActiveIndex(0);
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return;
          setRemoteOptions([]);
        })
        .finally(() => {
          if (searchSeqRef.current === seq) {
            setRemoteLoading(false);
          }
        });
    }, DEFAULT_DEBOUNCE_MS);

    return () => {
      clearDebounce();
    };
  }, [open, query, onSearch, clearDebounce]);

  const sourceOptions = remoteOptions !== null && query.trim() !== '' ? remoteOptions : options;
  const filteredResult = useMemo(
    () => filterAndLimitRepoOptions(sourceOptions, query, maxDisplay),
    [sourceOptions, query, maxDisplay],
  );

  const displayItems = filteredResult.items;

  // 滚动当前键盘高亮项进入可视区
  useEffect(() => {
    if (!open || activeIndex < 0 || activeIndex >= displayItems.length) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, displayItems.length]);

  const handleToggleOpen = () => {
    if (disabled) return;
    if (open) {
      closeDropdown(false);
    } else {
      openDropdown();
    }
  };

  const handleSelect = (option: RepoSearchOption) => {
    if (option.disabled) return;
    lastSelectedRef.current = option;
    onChange(option.id, option);
    closeDropdown(true);
  };

  const handleClear = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    lastSelectedRef.current = null;
    onChange('', null);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        openDropdown();
      }
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && strValue && allowClear) {
      e.preventDefault();
      handleClear();
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      closeDropdown(false);
    }
  };

  const findNextEnabledIndex = (start: number, step: 1 | -1): number => {
    if (displayItems.length === 0) return -1;
    let idx = start;
    for (let count = 0; count < displayItems.length; count += 1) {
      idx = (idx + step + displayItems.length) % displayItems.length;
      if (!displayItems[idx].disabled) return idx;
    }
    return -1;
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => findNextEnabledIndex(prev, 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const base = activeIndex < 0 ? 0 : activeIndex;
      setActiveIndex(findNextEnabledIndex(base, -1));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < displayItems.length) {
        handleSelect(displayItems[activeIndex]);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown(true);
    }
  };

  const hasValue = strValue !== '';
  const isBusy = loading || remoteLoading;
  const displayName = selectedOption?.name || (hasValue ? `仓库 #${strValue}` : '');
  const displayBranch = selectedOption?.branch?.trim() || '';

  const sizeClass =
    size === 'sm'
      ? 'code-repo-select-wrapper--sm'
      : size === 'lg'
        ? 'code-repo-select-wrapper--lg'
        : '';

  const triggerClasses = [
    'code-repo-select-trigger',
    open ? 'code-repo-select-trigger--open' : '',
    disabled ? 'code-repo-select-trigger--disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const dropdownPortal =
    open && !disabled && dropdownPos && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={dropdownRef}
            className="code-repo-select-dropdown"
            style={{
              position: 'fixed',
              left: `${dropdownPos.left}px`,
              width: `${dropdownPos.width}px`,
              top: dropdownPos.top !== undefined ? `${dropdownPos.top}px` : undefined,
              bottom: dropdownPos.bottom !== undefined ? `${dropdownPos.bottom}px` : undefined,
              zIndex: dropdownPos.zIndex,
            }}
          >
            <div className="code-repo-select-search-box">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="code-repo-select-search-icon"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={searchPlaceholder}
                aria-label={ariaLabel ? `搜索${ariaLabel}` : '搜索代码仓库'}
                className="code-repo-select-search-input"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveIndex(0);
                    searchInputRef.current?.focus();
                  }}
                  className="code-repo-select-search-clear"
                  title="清空搜索词"
                  aria-label="清空搜索词"
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>

            <div className="code-repo-select-list" role="listbox" aria-label={ariaLabel || '代码仓库列表'}>
              {isBusy ? (
                <div className="code-repo-select-status-tip">正在加载仓库...</div>
              ) : displayItems.length === 0 ? (
                <div className="code-repo-select-status-tip">
                  {query.trim() ? noMatchText : emptyText}
                </div>
              ) : (
                displayItems.map((opt, idx) => {
                  const isSelected = String(opt.id) === strValue;
                  const isActive = activeIndex === idx;
                  const meta = formatRepoSecondaryMeta(opt);
                  return (
                    <div
                      key={opt.id}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled || undefined}
                      onClick={() => handleSelect(opt)}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      className={[
                        'code-repo-select-item',
                        isSelected ? 'code-repo-select-item--selected' : '',
                        isActive ? 'code-repo-select-item--active' : '',
                        opt.disabled ? 'code-repo-select-item--disabled' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className="code-repo-select-item-body">
                        <div className="code-repo-select-item-title-row">
                          <span className="code-repo-select-item-name" title={opt.name}>
                            {opt.name}
                          </span>
                          {opt.branch && (
                            <span className="code-repo-select-item-branch">{opt.branch}</span>
                          )}
                        </div>
                        {meta && (
                          <span className="code-repo-select-item-meta" title={meta}>
                            {meta}
                          </span>
                        )}
                      </div>
                      <span className="code-repo-select-item-aside">
                        {opt.badge && (
                          <span className={`code-repo-select-badge ${badgeToneClass(opt.badgeTone)}`}>
                            {opt.badge}
                          </span>
                        )}
                        {isSelected && (
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="code-repo-select-check"
                            aria-hidden="true"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="code-repo-select-footer">
              <span className="code-repo-select-footer-stat">
                {isBusy
                  ? '搜索中...'
                  : filteredResult.truncated
                    ? `已展示前 ${displayItems.length} / ${filteredResult.totalMatched} 项，请输入关键词缩小范围`
                    : `共 ${filteredResult.totalMatched} 个仓库`}
              </span>
              <span className="code-repo-select-kbd-hint">↑↓ · Enter</span>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={containerRef}
      className={`code-repo-select-wrapper ${sizeClass} ${className}`.trim()}
      style={style}
    >
      <div className={triggerClasses}>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          className="code-repo-select-trigger-main"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={handleToggleOpen}
          onKeyDown={handleTriggerKeyDown}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="code-repo-select-icon"
            aria-hidden="true"
          >
            <line x1="6" y1="3" x2="6" y2="15" />
            <circle cx="18" cy="6" r="3" />
            <circle cx="6" cy="18" r="3" />
            <path d="M18 9a9 9 0 0 1-9 9" />
          </svg>
          {hasValue ? (
            <span className="code-repo-select-trigger-text">
              <span className="code-repo-select-trigger-name" title={displayName}>
                {displayName}
              </span>
              {displayBranch && (
                <span className="code-repo-select-trigger-meta" title={displayBranch}>
                  {displayBranch}
                </span>
              )}
            </span>
          ) : (
            <span className="code-repo-select-placeholder">
              {loading ? '正在加载仓库列表...' : placeholder}
            </span>
          )}
        </button>

        <div className="code-repo-select-actions">
          {hasValue && allowClear && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="code-repo-select-clear-btn"
              title="清空"
              aria-label="清空"
            >
              <svg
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
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
          <span
            className={`code-repo-select-chevron ${open ? 'code-repo-select-chevron--open' : ''}`}
            aria-hidden="true"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </div>
      </div>

      {dropdownPortal}
    </div>
  );
};
