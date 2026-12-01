import type { Department, UserDepartmentRef } from '../types/user';

export interface FlatDepartmentItem extends Department {
  depth: number;
  displayPath: string;
}

/**
 * 提取用户或部门对象的完整展示路径，优先使用 dept_path，回退到 name 或 fallbackDeptPath。
 */
export function getDepartmentDisplayPath(
  dept?: UserDepartmentRef,
  fallbackDeptPath?: string
): string {
  if (typeof dept === 'string') {
    const trimmed = dept.trim();
    if (trimmed) return trimmed;
  } else if (dept && typeof dept === 'object') {
    if (dept.dept_path && dept.dept_path.trim()) {
      return dept.dept_path.trim();
    }
    if (dept.name && dept.name.trim()) {
      return dept.name.trim();
    }
  }
  return fallbackDeptPath ? fallbackDeptPath.trim() : '';
}

/**
 * 将完整部门路径裁剪为末尾若干级（默认末两级），用于在空间紧凑的控件中展示。
 */
export function getShortDepartmentPath(fullPath: string, tailSegments = 2): string {
  const segments = fullPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return '';
  if (tailSegments <= 0 || segments.length <= tailSegments) {
    return segments.join(' / ');
  }
  return segments.slice(-tailSegments).join(' / ');
}

/**
 * 将部门列表按父子拓扑深度优先展开，附带缩进层级 depth 与规范 displayPath（支持环路保护）。
 */
export function flattenDepartmentTree(depts: Department[]): FlatDepartmentItem[] {
  if (!depts || depts.length === 0) return [];

  const byId = new Map<number, Department>();
  for (const d of depts) {
    byId.set(d.id, d);
  }

  const childrenMap = new Map<number, Department[]>();
  const roots: Department[] = [];

  for (const d of depts) {
    const pid = d.parent_id;
    if (pid !== undefined && pid !== null && pid > 0 && pid !== d.id && byId.has(pid)) {
      const list = childrenMap.get(pid);
      if (list) {
        list.push(d);
      } else {
        childrenMap.set(pid, [d]);
      }
    } else {
      roots.push(d);
    }
  }

  const result: FlatDepartmentItem[] = [];
  const visited = new Set<number>();

  const dfs = (node: Department, depth: number, parentPath: string) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    const computedPath = parentPath ? `${parentPath}/${node.name}` : node.name;
    const displayPath = node.dept_path && node.dept_path.trim() ? node.dept_path.trim() : computedPath;

    result.push({
      ...node,
      depth,
      displayPath,
    });

    const children = childrenMap.get(node.id) || [];
    for (const child of children) {
      dfs(child, depth + 1, computedPath);
    }
  };

  for (const root of roots) {
    dfs(root, 0, '');
  }

  // 处理孤立环路（所有节点都有有效 parent_id 导致 roots 未触达）
  if (visited.size < depts.length) {
    for (const d of depts) {
      if (!visited.has(d.id)) {
        dfs(d, 0, '');
      }
    }
  }

  return result;
}

/**
 * 按关键字过滤展开后的部门列表（匹配名称、路径、dept_code），并自动保留命中节点的祖先链。
 */
export function filterDepartmentsByKeyword(
  items: FlatDepartmentItem[],
  keyword: string
): FlatDepartmentItem[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return items;

  const byId = new Map<number, FlatDepartmentItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const keepIds = new Set<number>();
  for (const item of items) {
    const haystacks = [item.name, item.dept_path || '', item.displayPath, item.dept_code || ''];
    const matched = haystacks.some((val) => val.toLowerCase().includes(q));
    if (!matched) continue;

    let cur: FlatDepartmentItem | undefined = item;
    const guard = new Set<number>();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      keepIds.add(cur.id);
      if (cur.parent_id && byId.has(cur.parent_id)) {
        cur = byId.get(cur.parent_id);
      } else {
        cur = undefined;
      }
    }
  }

  return items.filter((item) => keepIds.has(item.id));
}
