import React, { useId } from 'react';
import './switch.css';

export interface SwitchProps {
  /** 是否开启 */
  checked: boolean;
  /** 状态变化回调 */
  onChange: (checked: boolean) => void;
  /** 主标题文案 */
  label?: React.ReactNode;
  /** 辅助说明文案（card 模式下展示于主标题下方） */
  description?: React.ReactNode;
  /** 展示形式：inline 行内开关 | card 整行交互卡片，默认 'inline' */
  variant?: 'inline' | 'card';
  /** 是否禁用 */
  disabled?: boolean;
  /** 自定义 input id */
  id?: string;
  /** 自定义 input name */
  name?: string;
  /** 无障碍标签（无 label 时建议传入） */
  ariaLabel?: string;
  /** 自定义外层类名 */
  className?: string;
  /** 测试定位属性 */
  testId?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  variant = 'inline',
  disabled = false,
  id,
  name,
  ariaLabel,
  className = '',
  testId,
}) => {
  const autoId = useId();
  const inputId = id || autoId;

  const switchControl = (
    <span className="code-switch-control">
      <input
        id={inputId}
        name={name}
        type="checkbox"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="code-switch-input"
      />
      <span className="code-switch-track" aria-hidden="true" />
    </span>
  );

  if (variant === 'card') {
    return (
      <label
        htmlFor={inputId}
        data-testid={testId}
        className={`code-switch-card ${disabled ? 'code-switch-card--disabled' : ''} ${className}`.trim()}
      >
        <div className="code-switch-card-text">
          {label && <span className="code-switch-card-title">{label}</span>}
          {description && <span className="code-switch-card-desc">{description}</span>}
        </div>
        {switchControl}
      </label>
    );
  }

  return (
    <label
      htmlFor={inputId}
      data-testid={testId}
      className={`code-switch-inline ${disabled ? 'code-switch-inline--disabled' : ''} ${className}`.trim()}
    >
      {switchControl}
      {(label || description) && (
        <span className="code-switch-inline-text">
          {label && <span className="code-switch-inline-label">{label}</span>}
          {description && <span className="code-switch-inline-desc">{description}</span>}
        </span>
      )}
    </label>
  );
};

export default Switch;
