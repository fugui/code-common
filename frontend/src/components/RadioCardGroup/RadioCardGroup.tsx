import React, { useId } from 'react';
import './radio-card-group.css';

export type RadioCardTone = 'primary' | 'success' | 'danger' | 'warning';

export interface RadioCardOption<T extends string = string> {
  /** 选项值 */
  value: T;
  /** 卡片主标题 */
  title: React.ReactNode;
  /** 卡片辅助说明 */
  description?: React.ReactNode;
  /** 可选前置图标 */
  icon?: React.ReactNode;
  /** 选中态语义色，默认 'primary' */
  tone?: RadioCardTone;
  /** 是否禁用该选项 */
  disabled?: boolean;
}

export interface RadioCardGroupProps<T extends string = string> {
  /** 当前选中值 */
  value: T | '';
  /** 选中回调 */
  onChange: (value: T) => void;
  /** 可选项列表 */
  options: Array<RadioCardOption<T>>;
  /** 原生 radio name，缺省自动生成 */
  name?: string;
  /** 桌面端列数，默认 2 */
  columns?: 2 | 3 | 4;
  /** 自定义外层类名 */
  className?: string;
  /** 测试定位属性 */
  testId?: string;
}

export function RadioCardGroup<T extends string = string>({
  value,
  onChange,
  options,
  name,
  columns = 2,
  className = '',
  testId,
}: RadioCardGroupProps<T>): React.ReactElement {
  const autoName = useId();
  const groupName = name || autoName;

  return (
    <div
      role="radiogroup"
      data-testid={testId}
      className={`code-radio-card-grid code-radio-card-grid--${columns} ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const tone = opt.tone || 'primary';
        const activeClass = active ? `code-radio-card--active code-radio-card--${tone}` : '';
        const disabledClass = opt.disabled ? 'code-radio-card--disabled' : '';
        return (
          <label
            key={opt.value}
            className={`code-radio-card ${activeClass} ${disabledClass}`.trim()}
          >
            <input
              type="radio"
              name={groupName}
              value={opt.value}
              checked={active}
              disabled={opt.disabled}
              onChange={() => !opt.disabled && onChange(opt.value)}
              className="code-radio-card-input"
            />
            <span className="code-radio-card-head">
              {opt.icon && <span className="code-radio-card-icon">{opt.icon}</span>}
              <span className="code-radio-card-title">{opt.title}</span>
            </span>
            {opt.description && <span className="code-radio-card-desc">{opt.description}</span>}
          </label>
        );
      })}
    </div>
  );
}

export default RadioCardGroup;
