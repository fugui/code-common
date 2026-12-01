import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Department } from '../types/user.ts';
import {
  getDepartmentDisplayPath,
  getShortDepartmentPath,
  flattenDepartmentTree,
  filterDepartmentsByKeyword,
  findHideableRootDepartment,
  stripDepartmentRootPrefix,
} from './departmentUtils.ts';

describe('departmentUtils', () => {
  it('getDepartmentDisplayPath prefers dept_path over name and fallback', () => {
    assert.equal(
      getDepartmentDisplayPath({ id: 1, name: '系统组', dept_path: '公司/研发部/系统组' }),
      '公司/研发部/系统组'
    );
    assert.equal(getDepartmentDisplayPath({ id: 1, name: '系统组' }), '系统组');
    assert.equal(getDepartmentDisplayPath(null, '公司/研发部'), '公司/研发部');
    assert.equal(getDepartmentDisplayPath('直接部门名'), '直接部门名');
    assert.equal(getDepartmentDisplayPath(null), '');
  });

  it('getShortDepartmentPath extracts tail segments cleanly', () => {
    assert.equal(
      getShortDepartmentPath('新凯来/装备业务一部/软件工程部/软件系统组'),
      '软件工程部 / 软件系统组'
    );
    assert.equal(getShortDepartmentPath('软件工程部'), '软件工程部');
    assert.equal(getShortDepartmentPath(''), '');
  });

  it('flattenDepartmentTree builds topological order with depth and handles cycles', () => {
    const depts: Department[] = [
      { id: 3, name: '软件系统组', parent_id: 2, level: 3, dept_path: '公司/软件部/软件系统组' },
      { id: 1, name: '公司', parent_id: null, level: 1, dept_path: '公司' },
      { id: 2, name: '软件部', parent_id: 1, level: 2 },
      { id: 4, name: '独立部门', parent_id: 999 }, // missing parent -> root
      { id: 5, name: '环节点A', parent_id: 6 },
      { id: 6, name: '环节点B', parent_id: 5 },
    ];

    const flat = flattenDepartmentTree(depts);
    assert.deepEqual(
      flat.map((d) => [d.id, d.depth, d.displayPath]),
      [
        [1, 0, '公司'],
        [2, 1, '公司/软件部'],
        [3, 2, '公司/软件部/软件系统组'],
        [4, 0, '独立部门'],
        [5, 0, '环节点A'],
        [6, 1, '环节点A/环节点B'],
      ]
    );
  });

  it('filterDepartmentsByKeyword matches name, dept_path, dept_code and retains ancestors', () => {
    const flat = flattenDepartmentTree([
      { id: 1, name: '新凯来', dept_code: 'D001', dept_path: '新凯来' },
      { id: 2, name: '软件工程部', parent_id: 1, dept_code: 'D002', dept_path: '新凯来/软件工程部' },
      { id: 3, name: '软件系统组', parent_id: 2, dept_code: 'D003', dept_path: '新凯来/软件工程部/软件系统组' },
      { id: 4, name: '硬件工程部', parent_id: 1, dept_code: 'D004', dept_path: '新凯来/硬件工程部' },
    ]);

    const byName = filterDepartmentsByKeyword(flat, '系统组');
    assert.deepEqual(byName.map((d) => d.id), [1, 2, 3]);

    const byCode = filterDepartmentsByKeyword(flat, 'd004');
    assert.deepEqual(byCode.map((d) => d.id), [1, 4]);

    const all = filterDepartmentsByKeyword(flat, '   ');
    assert.equal(all.length, 4);
  });

  it('stripDepartmentRootPrefix strips matching L1 prefix safely', () => {
    assert.equal(
      stripDepartmentRootPrefix('新凯来/装备业务一部/软件工程部', '新凯来'),
      '装备业务一部/软件工程部'
    );
    assert.equal(stripDepartmentRootPrefix('新凯来', '新凯来'), '新凯来');
    assert.equal(stripDepartmentRootPrefix('独立部门/小组', '新凯来'), '独立部门/小组');
    assert.equal(stripDepartmentRootPrefix(' /新凯来/职能部/ ', '新凯来'), '职能部');
    assert.equal(stripDepartmentRootPrefix('新凯来/职能部', ''), '新凯来/职能部');
  });

  it('findHideableRootDepartment detects safe single L1 root and blocks unsafe cases', () => {
    // 1. 单 L1 无直属人/仓且有子节点 -> 可隐藏
    const safeDepts: Department[] = [
      { id: 1, name: '新凯来', level: 1, parent_id: null, user_count: 10, repo_count: 5 },
      { id: 2, name: '研发一部', level: 2, parent_id: 1, user_count: 6, repo_count: 3 },
      { id: 3, name: '研发二部', level: 2, parent_id: 1, user_count: 4, repo_count: 2 },
      { id: 99, name: '本地手工部门', level: 0, parent_id: null, user_count: 1, repo_count: 0 },
    ];
    assert.equal(findHideableRootDepartment(safeDepts)?.id, 1);

    // 2. L1 有直属人员 -> 不可隐藏
    const directUserDepts: Department[] = [
      { id: 1, name: '新凯来', level: 1, parent_id: null, user_count: 11, repo_count: 5 },
      { id: 2, name: '研发一部', level: 2, parent_id: 1, user_count: 10, repo_count: 5 },
    ];
    assert.equal(findHideableRootDepartment(directUserDepts), null);

    // 3. L1 有直属代码仓 -> 不可隐藏
    const directRepoDepts: Department[] = [
      { id: 1, name: '新凯来', level: 1, parent_id: null, user_count: 10, repo_count: 6 },
      { id: 2, name: '研发一部', level: 2, parent_id: 1, user_count: 10, repo_count: 5 },
    ];
    assert.equal(findHideableRootDepartment(directRepoDepts), null);

    // 4. 多 L1 节点 -> 不可隐藏
    const multiL1: Department[] = [
      { id: 1, name: '公司A', level: 1, parent_id: null },
      { id: 2, name: '研发A', level: 2, parent_id: 1 },
      { id: 3, name: '公司B', level: 1, parent_id: null },
      { id: 4, name: '研发B', level: 2, parent_id: 3 },
    ];
    assert.equal(findHideableRootDepartment(multiL1), null);

    // 5. 无子节点或已开启 collapse_children -> 不可隐藏
    assert.equal(
      findHideableRootDepartment([{ id: 1, name: '新凯来', level: 1, parent_id: null }]),
      null
    );
    assert.equal(
      findHideableRootDepartment([
        { id: 1, name: '新凯来', level: 1, parent_id: null, collapse_children: true },
        { id: 2, name: '研发部', level: 2, parent_id: 1 },
      ]),
      null
    );

    // 6. 未传入 count 字段（如选择器轻量数据） -> 仍可隐藏
    assert.equal(
      findHideableRootDepartment([
        { id: 1, name: '新凯来', level: 1, parent_id: null },
        { id: 2, name: '研发部', level: 2, parent_id: 1 },
      ])?.id,
      1
    );
  });

  it('flattenDepartmentTree with hideSingleRoot promotes L2 to depth 0 and exposes child counts', () => {
    const depts: Department[] = [
      { id: 1, name: '新凯来', level: 1, parent_id: null, dept_path: '新凯来', user_count: 10, repo_count: 2 },
      { id: 2, name: '装备业务一部', level: 2, parent_id: 1, dept_path: '新凯来/装备业务一部', user_count: 10, repo_count: 2 },
      { id: 3, name: '软件工程部', level: 3, parent_id: 2, dept_path: '新凯来/装备业务一部/软件工程部', user_count: 10, repo_count: 2 },
      { id: 4, name: '本地团队', level: 0, parent_id: null, dept_path: '本地团队', user_count: 0, repo_count: 0 },
    ];

    const flat = flattenDepartmentTree(depts, { hideSingleRoot: true });
    assert.deepEqual(
      flat.map((d) => [d.id, d.depth, d.displayPath, d.hasChildren, d.childCount]),
      [
        [2, 0, '装备业务一部', true, 1],
        [3, 1, '装备业务一部/软件工程部', false, 0],
        [4, 0, '本地团队', false, 0],
      ]
    );
  });
});
