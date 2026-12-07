import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { User } from '../../types/user';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import { escManager } from '../../utils/overlay';
import { getDepartmentDisplayPath, getShortDepartmentPath } from '../../utils/departmentUtils';
import { getUserInitial } from '../UserBadge/userBadgeUtils';
import {
  buildMemberOptions,
  formatMemberMeta,
  isSameMember,
  normalizeMemberValue,
} from './memberSearchSelectUtils';
import './member-search-select.css';

export interface MemberSearchSelectProps {
  value: number | string | '';
  onChange: (userId: number | '', selectedUser?: User) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  showQuickMe?: boolean;
  selectedUserHint?: Partial<User> | null;
  size?: 'md' | 'lg';
  style?: React.CSSProperties;
  className?: string;
  fetchFn?: (url: string, options?: RequestInit) => Promise<Response>;
  searchEndpoint?: string;
  meEndpoint?: string;
}

const defaultFetchFn = (url: string, options?: RequestInit) => window.fetch(url, options);
let cachedMeUser: User | null = null;
const userProfileCache = new Map<string, User>();

function cacheUserProfile(user: User) {
  if (user.id !== undefined && user.id !== null) {
    userProfileCache.set(String(user.id), user);
  }
  const empId = (user.employee_id || '').trim();
  if (empId) {
    userProfileCache.set(empId, user);
  }
}

function buildHintUser(
  hint: Partial<User> | null | undefined,
  strValue: string,
): User | null {
  if (!hint || !strValue) return null;
  if (!hint.name && !hint.username) return null;
  const matchesId = hint.id !== undefined && hint.id !== null && String(hint.id) === strValue;
  const matchesEmp = Boolean(hint.employee_id && hint.employee_id.trim() === strValue);
  if (hint.id !== undefined && !matchesId && !matchesEmp) {
    return null;
  }
  return {
    id: hint.id ?? (Number(strValue) || 0),
    name: hint.name || hint.username || strValue,
    employee_id: hint.employee_id || '',
    username: hint.username,
    email: hint.email,
    department: hint.department,
    dept_path: hint.dept_path,
  };
}

export const MemberSearchSelect: React.FC<MemberSearchSelectProps> = ({
  value,
  onChange,
  placeholder = '选择成员...',
  searchPlaceholder = '输入姓名、工号或邮箱搜索...',
  disabled = false,
  allowClear = true,
  showQuickMe = true,
  selectedUserHint = null,
  size = 'md',
  style,
  className = '',
  fetchFn = defaultFetchFn,
  searchEndpoint = '/api/users',
  meEndpoint = '/api/me',
}) => {
  const [query, setQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [results, setResults] = useState<User[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const debounceRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const resolveSeqRef = useRef(0);
  const lastValueRef = useRef(normalizeMemberValue(value));

  const [currentUser, setCurrentUser] = useState<User | null>(cachedMeUser);

  const clearDebounce = useCallback(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  const closeDropdown = useCallback(
    (restoreFocus = false) => {
      clearDebounce();
      setShowDropdown(false);
      setQuery('');
      setActiveIndex(-1);
      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    },
    [clearDebounce],
  );

  useOutsideClick(containerRef, () => {
    if (showDropdown) {
      closeDropdown(false);
    }
  });

  useEffect(() => {
    if (!showDropdown) return;
    const handleEsc = () => {
      closeDropdown(true);
    };
    escManager.push(handleEsc);
    return () => {
      escManager.pop(handleEsc);
    };
  }, [showDropdown, closeDropdown]);

  useEffect(() => {
    return () => {
      clearDebounce();
    };
  }, [clearDebounce]);

  // 加载当前登录用户用于快捷指派与“我”标签
  useEffect(() => {
    if (!meEndpoint || !showQuickMe) return;
    if (cachedMeUser) {
      cacheUserProfile(cachedMeUser);
      setCurrentUser(cachedMeUser);
      return;
    }
    let active = true;
    fetchFn(meEndpoint)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active || !data || !data.id) return;
        const u: User = {
          id: data.id,
          name: data.name,
          employee_id: data.employee_id || '',
          username: data.username,
          email: data.email,
        };
        cachedMeUser = u;
        cacheUserProfile(u);
        setCurrentUser(u);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fetchFn, meEndpoint, showQuickMe]);

  const strValue = normalizeMemberValue(value);

  // 根据受控 value 解析展示成员信息
  useEffect(() => {
    lastValueRef.current = strValue;
    if (!strValue) {
      resolveSeqRef.current += 1;
      setSelectedUser(null);
      return;
    }

    if (currentUser && isSameMember(currentUser, strValue)) {
      cacheUserProfile(currentUser);
      setSelectedUser(currentUser);
      return;
    }

    const cached = userProfileCache.get(strValue);
    if (cached) {
      setSelectedUser(cached);
      return;
    }

    const hintUser = buildHintUser(selectedUserHint, strValue);
    if (hintUser) {
      setSelectedUser(hintUser);
      if (hintUser.employee_id) {
        cacheUserProfile(hintUser);
        return;
      }
    }

    const seq = ++resolveSeqRef.current;
    const isIdOnly = /^\d+$/.test(strValue);
    const queryParam = isIdOnly ? `id=${encodeURIComponent(strValue)}` : `search=${encodeURIComponent(strValue)}`;
    const sep = searchEndpoint.includes('?') ? '&' : '?';

    fetchFn(`${searchEndpoint}${sep}${queryParam}&pageSize=5`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (resolveSeqRef.current !== seq || lastValueRef.current !== strValue) return;
        const list: User[] = data?.items || [];
        const match = list.find((m: User) => isSameMember(m, strValue));
        if (match) {
          cacheUserProfile(match);
          setSelectedUser(match);
        } else if (!hintUser) {
          setSelectedUser({
            id: Number(strValue) || 0,
            employee_id: isIdOnly ? '' : strValue,
            name: isIdOnly ? `成员 #${strValue}` : strValue,
          });
        }
      })
      .catch(() => {
        if (resolveSeqRef.current !== seq || lastValueRef.current !== strValue) return;
        if (!hintUser) {
          setSelectedUser({
            id: Number(strValue) || 0,
            employee_id: isIdOnly ? '' : strValue,
            name: isIdOnly ? `成员 #${strValue}` : strValue,
          });
        }
      });
  }, [strValue, currentUser, selectedUserHint, fetchFn, searchEndpoint]);

  const doSearch = useCallback(
    (q: string) => {
      const seq = ++searchSeqRef.current;
      const sep = searchEndpoint.includes('?') ? '&' : '?';
      const trimmed = q.trim();
      const url = trimmed
        ? `${searchEndpoint}${sep}search=${encodeURIComponent(trimmed)}&pageSize=20`
        : `${searchEndpoint}${sep}pageSize=20`;

      setLoading(true);
      fetchFn(url)
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (searchSeqRef.current !== seq) return;
          const items: User[] = data?.items || [];
          items.forEach(cacheUserProfile);
          setResults(items);
        })
        .catch(() => {
          if (searchSeqRef.current !== seq) return;
          setResults([]);
        })
        .finally(() => {
          if (searchSeqRef.current === seq) {
            setLoading(false);
          }
        });
    },
    [fetchFn, searchEndpoint],
  );

  const openDropdown = useCallback(() => {
    if (disabled) return;
    if (containerRef.current && typeof window !== 'undefined') {
      const rect = containerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setOpenUpward(spaceBelow < 280 && spaceAbove > spaceBelow);
    } else {
      setOpenUpward(false);
    }
    setQuery('');
    setActiveIndex(0);
    setShowDropdown(true);
    doSearch('');
  }, [disabled, doSearch]);

  const handleToggleDropdown = () => {
    if (disabled) return;
    if (showDropdown) {
      closeDropdown(false);
    } else {
      openDropdown();
    }
  };

  useEffect(() => {
    if (showDropdown) {
      searchInputRef.current?.focus();
    }
  }, [showDropdown]);

  const { showMeOption, filteredResults, selectableList } = useMemo(
    () =>
      buildMemberOptions({
        results,
        currentUser,
        showQuickMe,
        query,
      }),
    [results, currentUser, showQuickMe, query],
  );

  useEffect(() => {
    if (!showDropdown) return;
    if (selectableList.length === 0) {
      setActiveIndex(-1);
    } else if (activeIndex < 0 || activeIndex >= selectableList.length) {
      setActiveIndex(0);
    }
  }, [showDropdown, selectableList.length, activeIndex]);

  useEffect(() => {
    if (!showDropdown || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [showDropdown, activeIndex]);

  const handleSearchInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const val = e.target.value;
    setQuery(val);
    setActiveIndex(0);

    clearDebounce();
    debounceRef.current = window.setTimeout(() => doSearch(val), 200);
  };

  const handleClearSearchQuery = () => {
    clearDebounce();
    setQuery('');
    setActiveIndex(0);
    doSearch('');
    searchInputRef.current?.focus();
  };

  const handleSelect = (user: User) => {
    cacheUserProfile(user);
    setSelectedUser(user);
    onChange(user.id, user);
    closeDropdown(true);
  };

  const handleClear = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (disabled) return;
    resolveSeqRef.current += 1;
    lastValueRef.current = '';
    setSelectedUser(null);
    setQuery('');
    setActiveIndex(-1);
    onChange('');
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!showDropdown) {
        openDropdown();
      }
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && strValue && allowClear) {
      e.preventDefault();
      handleClear();
      return;
    }
    if (e.key === 'Escape' && showDropdown) {
      e.preventDefault();
      closeDropdown(false);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (selectableList.length > 0) {
        setActiveIndex(prev => (prev + 1) % selectableList.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (selectableList.length > 0) {
        setActiveIndex(prev => (prev <= 0 ? selectableList.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < selectableList.length) {
        handleSelect(selectableList[activeIndex]);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown(true);
    }
  };

  const hasValue = strValue !== '';
  const displayUser = hasValue ? selectedUser : null;
  const displayName = displayUser?.name || (hasValue ? `成员 #${strValue}` : '');
  const displayMeta = displayUser ? formatMemberMeta(displayUser) : '';
  const isMeSelected = Boolean(hasValue && currentUser && isSameMember(currentUser, strValue));

  const sizeClass = size === 'lg' ? 'code-member-select-wrapper--lg' : '';
  const triggerStateClasses = [
    'code-member-select-trigger',
    showDropdown ? 'code-member-select-trigger--open' : '',
    disabled ? 'code-member-select-trigger--disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={`code-member-select-wrapper ${sizeClass} ${className}`.trim()}
      style={style}
    >
      <div className={triggerStateClasses}>
        <button
          ref={triggerRef}
          type="button"
          className="code-member-select-trigger-main"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={showDropdown}
          onClick={handleToggleDropdown}
          onKeyDown={handleTriggerKeyDown}
        >
          {hasValue ? (
            <>
              <span className="code-member-select-avatar" aria-hidden="true">
                {getUserInitial(displayUser?.name, displayUser?.username || strValue)}
              </span>
              <span className="code-member-select-trigger-text">
                <span className="code-member-select-trigger-name" title={displayName}>
                  {displayName}
                </span>
                {displayMeta && (
                  <span className="code-member-select-trigger-meta" title={displayMeta}>
                    {displayMeta}
                  </span>
                )}
              </span>
              {isMeSelected && <span className="code-member-select-me-pill">我</span>}
            </>
          ) : (
            <span className="code-member-select-placeholder-wrap">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="code-member-select-placeholder-icon"
                aria-hidden="true"
              >
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              <span className="code-member-select-placeholder">{placeholder}</span>
            </span>
          )}
        </button>

        <div className="code-member-select-actions">
          {hasValue && allowClear && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="code-member-select-clear-btn"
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
            className={`code-member-select-chevron ${showDropdown ? 'code-member-select-chevron--open' : ''}`}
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

      {showDropdown && !disabled && (
        <div
          className={`code-member-select-dropdown code-member-select-popover ${openUpward ? 'code-member-select-dropdown--top' : ''}`.trim()}
        >
          <div className="code-member-select-search-box">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="code-member-select-search-icon"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={handleSearchInputChange}
              onKeyDown={handleSearchKeyDown}
              placeholder={searchPlaceholder}
              aria-label="搜索成员"
              className="code-member-select-search-input"
            />
            {query && (
              <button
                type="button"
                onClick={handleClearSearchQuery}
                className="code-member-select-search-clear"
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

          <div className="code-member-select-list" role="listbox" aria-label="成员列表">
            {showMeOption && currentUser && (
              <div
                ref={el => {
                  optionRefs.current[0] = el;
                }}
                role="option"
                aria-selected={isSameMember(currentUser, strValue)}
                onClick={() => handleSelect(currentUser)}
                onMouseEnter={() => setActiveIndex(0)}
                className={`code-member-select-me-item ${activeIndex === 0 ? 'code-member-select-item--active' : ''} ${isSameMember(currentUser, strValue) ? 'code-member-select-item--selected' : ''}`.trim()}
              >
                <span className="code-member-select-option-main">
                  <span className="code-member-select-avatar code-member-select-avatar--sm" aria-hidden="true">
                    {getUserInitial(currentUser.name, currentUser.username)}
                  </span>
                  <span className="code-member-select-option-info">
                    <span className="code-member-select-me-label">我 · {currentUser.name}</span>
                    <span className="code-member-select-id">({formatMemberMeta(currentUser)})</span>
                  </span>
                </span>
                <span className="code-member-select-me-tag">
                  {isSameMember(currentUser, strValue) ? '当前已选' : '指派给我'}
                </span>
              </div>
            )}

            {loading ? (
              <div className="code-member-select-status-tip">搜索中...</div>
            ) : filteredResults.length === 0 && !showMeOption ? (
              <div className="code-member-select-status-tip">
                {query.trim() ? '未找到匹配的人员' : '暂无可选人员'}
              </div>
            ) : (
              filteredResults.map((m, idx) => {
                const flatIndex = (showMeOption ? 1 : 0) + idx;
                const fullDept = getDepartmentDisplayPath(m.department, m.dept_path);
                const shortDept = getShortDepartmentPath(fullDept);
                const isSelected = isSameMember(m, strValue);
                const isActive = activeIndex === flatIndex;
                return (
                  <div
                    key={m.id}
                    ref={el => {
                      optionRefs.current[flatIndex] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(m)}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    className={`code-member-select-item ${isSelected ? 'code-member-select-item--selected' : ''} ${isActive ? 'code-member-select-item--active' : ''}`.trim()}
                  >
                    <span className="code-member-select-option-main">
                      <span className="code-member-select-avatar code-member-select-avatar--sm" aria-hidden="true">
                        {getUserInitial(m.name, m.username)}
                      </span>
                      <span className="code-member-select-option-info">
                        <span className="code-member-select-name">{m.name}</span>
                        <span className="code-member-select-id">({formatMemberMeta(m)})</span>
                      </span>
                    </span>
                    <span className="code-member-select-option-aside">
                      {shortDept && (
                        <span title={fullDept} className="code-member-select-dept">
                          {shortDept}
                        </span>
                      )}
                      {isSelected && (
                        <span className="code-member-select-check" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {hasValue && allowClear && (
            <div className="code-member-select-footer">
              <button
                type="button"
                className="code-member-select-unassign-btn"
                onClick={e => {
                  handleClear(e);
                  closeDropdown(true);
                }}
              >
                设为未指派
              </button>
              <span className="code-member-select-kbd-hint">↑↓ 选择 · Enter 确认</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
