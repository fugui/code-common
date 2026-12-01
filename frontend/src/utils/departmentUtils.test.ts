import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Department } from '../types/user.ts';
import {
  getDepartmentDisplayPath,
  getShortDepartmentPath,
  flattenDepartmentTree,
  filterDepartmentsByKeyword,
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
});
