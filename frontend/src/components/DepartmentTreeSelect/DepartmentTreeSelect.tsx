import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Department } from '../../types/user';
import { useOutsideClick } from '../../hooks/useOutsideClick';
import {
  filterDepartmentsByKeyword,
  flattenDepartmentTree,
  getShortDepartmentPath,
} from '../../utils/departmentUtils';
import './department-tree-select.css';

export interface DepartmentTreeSelectBaseProps {
  departments?: Department[];
  placeholder?: string;
  searchPlaceholder?: string;
  allowClear?: boolean;
  includeUnassigned?: boolean;
  unassignedLabel?: string;
  unassignedValue?: number;
  hideSingleRoot?: boolean;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  fetchEndpoint?: string;
  fetchFn?: (url: string, options?: RequestInit) => Promise<Response>;
}

export interface DepartmentTreeSelectSingleProps extends DepartmentTreeSelectBaseProps {
  mode?: 'single';
  value: number | string | null | '';
  onChange: (value: number | null, selected?: Department | null) => void;
}

export interface DepartmentTreeSelectMultipleProps extends DepartmentTreeSelectBaseProps {
  mode: 'multiple';
  value: number[];
  onChange: (value: number[], selected?: Department[]) => void;
}

export type DepartmentTreeSelectProps =
  | DepartmentTreeSelectSingleProps
  | DepartmentTreeSelectMultipleProps;

const defaultFetchFn = (url: string, options?: RequestInit) => window.fetch(url, options);

export const DepartmentTreeSelect: React.FC<DepartmentTreeSelectProps> = (props) => {
  const {
    departments,
    placeholder = '请选择部门...',
    searchPlaceholder = '搜索部门名称或路径...',
    allowClear = true,
    includeUnassigned = false,
    unassignedLabel = '未分配部门',
    unassignedValue = 0,
    hideSingleRoot = true,
    disabled = false,
    className = '',
    style,
    fetchEndpoint,
    fetchFn = defaultFetchFn,
  } = props;

  const isMultiple = props.mode === 'multiple';
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [loadedDepts, setLoadedDepts] = useState<Department[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useOutsideClick(containerRef, () => setOpen(false));

  useEffect(() => {
    if (departments !== undefined || !fetchEndpoint) return;
    let active = true;
    fetchFn(fetchEndpoint)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const list: Department[] = Array.isArray(data) ? data : data.items || [];
        setLoadedDepts(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [departments, fetchEndpoint, fetchFn]);

  const sourceDepts = departments ?? loadedDepts;
  const flatItems = useMemo(
    () => flattenDepartmentTree(sourceDepts, { hideSingleRoot }),
    [sourceDepts, hideSingleRoot]
  );
  const deptMap = useMemo(() => {
    const map = new Map<number, (typeof flatItems)[number]>();
    for (const item of flatItems) {
      map.set(item.id, item);
    }
    return map;
  }, [flatItems]);

  const filteredItems = useMemo(
    () => filterDepartmentsByKeyword(flatItems, keyword),
    [flatItems, keyword]
  );

  const selectedSingleNum: number | null = useMemo(() => {
    if (isMultiple) return null;
    const raw = props.value;
    if (raw === '' || raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }, [isMultiple, props.value]);

  const selectedMultiIds: number[] = useMemo(() => {
    if (!isMultiple) return [];
    return Array.isArray(props.value) ? props.value : [];
  }, [isMultiple, props.value]);

  const hasValue = isMultiple ? selectedMultiIds.length > 0 : selectedSingleNum !== null;

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    if (props.mode === 'multiple') {
      props.onChange([], []);
    } else {
      props.onChange(null, null);
    }
  };

  const handleSelectSingle = (deptId: number | null) => {
    if (props.mode === 'multiple') return;
    if (deptId === null) {
      props.onChange(null, null);
    } else if (includeUnassigned && deptId === unassignedValue) {
      props.onChange(unassignedValue, null);
    } else {
      const matched = deptMap.get(deptId) || null;
      props.onChange(deptId, matched);
    }
    setOpen(false);
    setKeyword('');
  };

  const handleToggleMultiple = (deptId: number) => {
    if (props.mode !== 'multiple') return;
    const exists = selectedMultiIds.includes(deptId);
    const nextIds = exists
      ? selectedMultiIds.filter((id) => id !== deptId)
      : [...selectedMultiIds, deptId];
    const nextDepts = nextIds
      .map((id) => deptMap.get(id))
      .filter((d): d is (typeof flatItems)[number] => Boolean(d));
    props.onChange(nextIds, nextDepts);
  };

  const renderSingleDisplay = () => {
    if (selectedSingleNum === null) {
      return <span className="code-dept-select-placeholder">{placeholder}</span>;
    }
    if (includeUnassigned && selectedSingleNum === unassignedValue) {
      return <span className="code-dept-select-value">{unassignedLabel}</span>;
    }
    const item = deptMap.get(selectedSingleNum);
    if (!item) {
      const rawDept = sourceDepts.find((d) => d.id === selectedSingleNum);
      if (rawDept) {
        const rawLabel = (rawDept.dept_path || rawDept.name || '').trim() || `部门 #${selectedSingleNum}`;
        return (
          <span className="code-dept-select-value" title={rawLabel}>
            {rawLabel}
          </span>
        );
      }
      return <span className="code-dept-select-value">部门 #{selectedSingleNum}</span>;
    }
    return (
      <span className="code-dept-select-value" title={item.displayPath}>
        {item.displayPath}
      </span>
    );
  };

  const showUnassignedOption =
    includeUnassigned &&
    (!keyword.trim() || unassignedLabel.toLowerCase().includes(keyword.trim().toLowerCase()));

  return (
    <div
      ref={containerRef}
      className={`code-dept-select-wrapper ${className}`.trim()}
      style={style}
    >
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        className={`code-dept-select-trigger ${open ? 'code-dept-select-trigger--open' : ''} ${
          disabled ? 'code-dept-select-trigger--disabled' : ''
        }`.trim()}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((prev) => !prev);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      >
        {!isMultiple ? (
          renderSingleDisplay()
        ) : selectedMultiIds.length === 0 ? (
          <span className="code-dept-select-placeholder">{placeholder}</span>
        ) : (
          selectedMultiIds.map((id) => {
            const item = deptMap.get(id);
            const label = item ? getShortDepartmentPath(item.displayPath, 2) || item.name : `#${id}`;
            return (
              <span
                key={id}
                className="code-dept-select-tag"
                title={item?.displayPath}
              >
                <span className="code-dept-select-tag-text">{label}</span>
                {!disabled && (
                  <span
                    className="code-dept-select-tag-remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleMultiple(id);
                    }}
                  >
                    ×
                  </span>
                )}
              </span>
            );
          })
        )}

        {allowClear && hasValue && !disabled && (
          <button
            type="button"
            className="code-dept-select-clear"
            title="清空选择"
            onClick={handleClear}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}

        <span className="code-dept-select-arrow">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>
      </div>

      {open && !disabled && (
        <div className="code-dept-select-dropdown">
          <div className="code-dept-select-search-box">
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={searchPlaceholder}
              className="code-dept-select-search-input"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
              }}
            />
          </div>
          <div className="code-dept-select-list">
            {showUnassignedOption && !isMultiple && (
              <div
                className={`code-dept-select-option ${
                  selectedSingleNum === unassignedValue ? 'code-dept-select-option--selected' : ''
                }`.trim()}
                onClick={() => handleSelectSingle(unassignedValue)}
              >
                <span className="code-dept-select-option-label">{unassignedLabel}</span>
                <span className="code-dept-select-option-path">department_id IS NULL</span>
              </div>
            )}

            {filteredItems.length === 0 && !showUnassignedOption ? (
              <div className="code-dept-select-empty">暂无匹配的部门</div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = isMultiple
                  ? selectedMultiIds.includes(item.id)
                  : selectedSingleNum === item.id;
                const indentPx = 12 + item.depth * 16;
                return (
                  <div
                    key={item.id}
                    title={item.displayPath}
                    className={`code-dept-select-option ${
                      isSelected ? 'code-dept-select-option--selected' : ''
                    }`.trim()}
                    style={{ paddingLeft: `${indentPx}px` }}
                    onClick={() =>
                      isMultiple ? handleToggleMultiple(item.id) : handleSelectSingle(item.id)
                    }
                  >
                    <span className="code-dept-select-option-label">
                      {isMultiple && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          readOnly
                          tabIndex={-1}
                        />
                      )}
                      {item.depth > 0 && (
                        <span className="code-dept-select-option-branch">└</span>
                      )}
                      <span>{item.name}</span>
                    </span>
                    {item.displayPath !== item.name && (
                      <span className="code-dept-select-option-path">
                        {getShortDepartmentPath(item.displayPath, 2)}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
