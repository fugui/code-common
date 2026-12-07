import type { User } from '../../types/user';

/**
 * 将成员选择器受控值规范化为字符串（空值统一返回空串）
 */
export function normalizeMemberValue(value: number | string | '' | null | undefined): string {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/**
 * 判断候选成员是否匹配搜索关键词（大小写不敏感，匹配姓名、工号、用户名、邮箱）
 */
export function matchesMemberQuery(
  user: Pick<User, 'name' | 'employee_id' | 'username' | 'email'>,
  query: string,
): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;

  const candidates = [user.name, user.employee_id, user.username, user.email];
  return candidates.some(field => (field || '').toLowerCase().includes(normalizedQuery));
}

/**
 * 判断用户对象与目标值是否指代同一成员（按 id 或工号比对）
 */
export function isSameMember(
  user: Pick<User, 'id' | 'employee_id'> | null | undefined,
  value: number | string | '' | null | undefined,
): boolean {
  if (!user) return false;
  const normalizedValue = normalizeMemberValue(value);
  if (!normalizedValue) return false;

  if (user.id !== undefined && user.id !== null && String(user.id) === normalizedValue) {
    return true;
  }
  const empId = (user.employee_id || '').trim();
  return empId !== '' && empId === normalizedValue;
}

/**
 * 提取成员展示用辅助标识（工号 > 用户名 > 邮箱 > 数字 ID）
 */
export function formatMemberMeta(
  user: Pick<User, 'id' | 'employee_id' | 'username' | 'email'>,
): string {
  const employeeId = (user.employee_id || '').trim();
  if (employeeId) return employeeId;

  const username = (user.username || '').trim();
  if (username) return username;

  const email = (user.email || '').trim();
  if (email) return email;

  if (user.id !== undefined && user.id !== null && String(user.id).trim() !== '') {
    return String(user.id);
  }
  return '';
}

export interface BuildMemberOptionsParams {
  results: User[];
  currentUser: User | null;
  showQuickMe: boolean;
  query: string;
}

export interface BuildMemberOptionsResult {
  showMeOption: boolean;
  filteredResults: User[];
  selectableList: User[];
}

/**
 * 构建成员下拉选项列表：当开启快捷“我”且匹配当前检索词时置顶展示，并对候选列表去重
 */
export function buildMemberOptions({
  results,
  currentUser,
  showQuickMe,
  query,
}: BuildMemberOptionsParams): BuildMemberOptionsResult {
  const showMeOption = Boolean(
    showQuickMe && currentUser && matchesMemberQuery(currentUser, query),
  );

  const filteredResults = results.filter(item => {
    if (!showMeOption || !currentUser) return true;
    return item.id !== currentUser.id && !isSameMember(currentUser, item.id);
  });

  const selectableList =
    showMeOption && currentUser ? [currentUser, ...filteredResults] : filteredResults;

  return {
    showMeOption,
    filteredResults,
    selectableList,
  };
}
