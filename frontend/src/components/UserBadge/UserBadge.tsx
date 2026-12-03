import React from 'react';
import {
  formatUserMeta,
  getUserInitial,
  resolveUserDisplayName,
} from './userBadgeUtils';
import './user-badge.css';

export interface UserBadgeProps {
  /** 显示姓名 */
  name?: string | null;
  /** 账号 / 用户名 */
  username?: string | null;
  /** 工号 */
  employeeId?: string | null;
  /** 邮箱 */
  email?: string | null;
  /** 缺省用户信息时的 ID 兜底 */
  fallbackId?: number | string | null;
  /** 显式覆盖副行文本 */
  meta?: React.ReactNode;
  /** 展示形态：plain 普通双行 | card 带背景边框卡片，默认 'plain' */
  variant?: 'plain' | 'card';
  /** 尺寸：sm 紧凑表格 | md 标准 | lg 身份卡片，默认 'md' */
  size?: 'sm' | 'md' | 'lg';
  /** 右侧附加内容（如状态徽章或只读标签） */
  extra?: React.ReactNode;
  /** 自定义类名 */
  className?: string;
}

export const UserBadge: React.FC<UserBadgeProps> = ({
  name,
  username,
  employeeId,
  email,
  fallbackId,
  meta,
  variant = 'plain',
  size = 'md',
  extra,
  className = '',
}) => {
  const displayName = resolveUserDisplayName(name, username, fallbackId);
  const initial = getUserInitial(name, username);
  const resolvedMeta =
    meta !== undefined ? meta : formatUserMeta(employeeId, username, email, fallbackId);

  const variantClass = variant === 'card' ? 'code-user-badge--card' : '';
  const sizeClass = `code-user-badge--${size}`;

  return (
    <div className={`code-user-badge ${variantClass} ${sizeClass} ${className}`.trim()}>
      <span className="code-user-badge-avatar" aria-hidden="true">
        {initial}
      </span>
      <div className="code-user-badge-info">
        <div className="code-user-badge-name" title={displayName}>
          {displayName}
        </div>
        {resolvedMeta ? (
          <div
            className="code-user-badge-meta"
            title={typeof resolvedMeta === 'string' ? resolvedMeta : undefined}
          >
            {resolvedMeta}
          </div>
        ) : null}
      </div>
      {extra ? <div className="code-user-badge-extra">{extra}</div> : null}
    </div>
  );
};

export default UserBadge;
