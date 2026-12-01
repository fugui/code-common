import type { Department, UserDepartmentRef } from '../types/user';

export interface FlatDepartmentItem extends Department {
  depth: number;
  displayPath: string;
  hasChildren: boolean;
  childCount: number;
}

export interface FlattenDepartmentOptions {
  hideSingleRoot?: boolean;
}

function buildDepartmentTopology(depts: Department[]) {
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

  return { byId, childrenMap, roots };
}

/**
 * 判断是否存在可安全隐藏的唯一一级公司根节点（L1）：
 * 仅当顶层仅有一个 level === 1 节点、该节点存在子部门、未开启归并下级，
 * 且不存在直接挂载在该根节点下的人员或代码仓时返回该节点；否则返回 null。
 */
export function findHideableRootDepartment(depts: Department[]): Department | null {
  if (!depts || depts.length === 0) return null;

  const { childrenMap, roots } = buildDepartmentTopology(depts);
  const levelOneRoots = roots.filter((r) => r.level === 1);
  if (levelOneRoots.length !== 1) return null;

  const l1 = levelOneRoots[0];
  if (l1.collapse_children) return null;

  const directChildren = childrenMap.get(l1.id) || [];
  if (directChildren.length === 0) return null;

  if (typeof l1.user_count === 'number') {
    const childUserSum = directChildren.reduce((sum, ch) => sum + (ch.user_count ?? 0), 0);
    if (l1.user_count > childUserSum) {
      return null;
    }
  }

  if (typeof l1.repo_count === 'number') {
    const childRepoSum = directChildren.reduce((sum, ch) => sum + (ch.repo_count ?? 0), 0);
    if (l1.repo_count > childRepoSum) {
      return null;
    }
  }

  return l1;
}

/**
 * 当已隐藏单一 L1 根节点时，从完整部门路径中剥离首段公司根节点前缀。
 */
export function stripDepartmentRootPrefix(
  fullPath: string,
  rootNameOrPath?: string | null
): string {
  const cleanedSegments = fullPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (cleanedSegments.length === 0) return '';

  const rootSegments = (rootNameOrPath || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  const rootSeg = rootSegments[0] || '';
  if (!rootSeg) {
    return cleanedSegments.join('/');
  }

  if (cleanedSegments[0] === rootSeg && cleanedSegments.length > 1) {
    return cleanedSegments.slice(1).join('/');
  }
  return cleanedSegments.join('/');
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
 * 将部门列表按父子拓扑深度优先展开，附带缩进层级 depth、规范 displayPath 及子节点元信息（支持环路保护）。
 */
export function flattenDepartmentTree(
  depts: Department[],
  options?: FlattenDepartmentOptions
): FlatDepartmentItem[] {
  if (!depts || depts.length === 0) return [];

  const { childrenMap, roots } = buildDepartmentTopology(depts);
  const hiddenRoot = options?.hideSingleRoot ? findHideableRootDepartment(depts) : null;
  const hiddenPrefix = hiddenRoot ? (hiddenRoot.dept_path || hiddenRoot.name || '').trim() : '';

  const effectiveRoots: Department[] = [];
  if (hiddenRoot) {
    for (const root of roots) {
      if (root.id === hiddenRoot.id) {
        effectiveRoots.push(...(childrenMap.get(root.id) || []));
      } else {
        effectiveRoots.push(root);
      }
    }
  } else {
    effectiveRoots.push(...roots);
  }

  const result: FlatDepartmentItem[] = [];
  const visited = new Set<number>();
  if (hiddenRoot) {
    visited.add(hiddenRoot.id);
  }

  const dfs = (
    node: Department,
    depth: number,
    parentPath: string,
    underHiddenRoot: boolean
  ) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    const computedPath = parentPath ? `${parentPath}/${node.name}` : node.name;
    const rawDisplayPath = node.dept_path && node.dept_path.trim() ? node.dept_path.trim() : computedPath;
    const displayPath =
      underHiddenRoot && hiddenPrefix
        ? stripDepartmentRootPrefix(rawDisplayPath, hiddenPrefix)
        : rawDisplayPath;
    const children = childrenMap.get(node.id) || [];

    result.push({
      ...node,
      depth,
      displayPath,
      hasChildren: children.length > 0,
      childCount: children.length,
    });

    for (const child of children) {
      dfs(child, depth + 1, computedPath, underHiddenRoot);
    }
  };

  for (const root of effectiveRoots) {
    const isChildOfHidden = Boolean(hiddenRoot && root.parent_id === hiddenRoot.id);
    dfs(root, 0, '', isChildOfHidden);
  }

  // 处理孤立环路（所有节点都有有效 parent_id 导致 roots 未触达）
  if (visited.size < depts.length) {
    for (const d of depts) {
      if (!visited.has(d.id)) {
        dfs(d, 0, '', false);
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
