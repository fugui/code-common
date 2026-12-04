import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  appNavigatePath,
  detectPortalEmbedded,
  normalizeBasePath,
  resolveEffectiveEmbedded,
  resolveHostPath,
  resolveModulePath,
} from './routing.ts';

interface GlobalWithWindow {
  window?: { __POWERED_BY_PORTAL__?: boolean };
}

const g = globalThis as unknown as GlobalWithWindow;
const originalWindow = g.window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete g.window;
  } else {
    g.window = originalWindow;
  }
});

describe('normalizeBasePath', () => {
  it('规范化前后斜杠、空白与根路径', () => {
    assert.equal(normalizeBasePath(undefined), '');
    assert.equal(normalizeBasePath(''), '');
    assert.equal(normalizeBasePath('   '), '');
    assert.equal(normalizeBasePath('/'), '');
    assert.equal(normalizeBasePath('///'), '');
    assert.equal(normalizeBasePath('pipeline'), '/pipeline');
    assert.equal(normalizeBasePath('/pipeline'), '/pipeline');
    assert.equal(normalizeBasePath('/pipeline/'), '/pipeline');
    assert.equal(normalizeBasePath('  /pipeline///  '), '/pipeline');
    assert.equal(normalizeBasePath('sub/module/'), '/sub/module');
  });
});

describe('detectPortalEmbedded & resolveEffectiveEmbedded', () => {
  it('无 window 或未设置标记时返回 false', () => {
    delete g.window;
    assert.equal(detectPortalEmbedded(), false);
    assert.equal(resolveEffectiveEmbedded(undefined), false);
    assert.equal(resolveEffectiveEmbedded(false), false);
    assert.equal(resolveEffectiveEmbedded(true), true);
  });

  it('window.__POWERED_BY_PORTAL__ 为 true 时自动探测为嵌入态', () => {
    g.window = { __POWERED_BY_PORTAL__: true };
    assert.equal(detectPortalEmbedded(), true);
    assert.equal(resolveEffectiveEmbedded(false), true);
    assert.equal(resolveEffectiveEmbedded(undefined), true);
  });
});

describe('resolveModulePath & appNavigatePath', () => {
  it('独立模式（isEmbedded=false）保持模块内部根路径，不拼接前缀', () => {
    g.window = { __POWERED_BY_PORTAL__: true };
    assert.equal(
      resolveModulePath('/managed-repos/hub?repo_id=12&tab=compliance', '/pipeline', false),
      '/managed-repos/hub?repo_id=12&tab=compliance',
    );
    assert.equal(resolveModulePath('/managed-repos/approvals', '/pipeline', false), '/managed-repos/approvals');
    assert.equal(resolveModulePath('managed-repos/hub', '/pipeline', false), '/managed-repos/hub');
    assert.equal(resolveModulePath('', '/pipeline', false), '/');
  });

  it('嵌入模式（isEmbedded=true）自动补齐模块前缀，并保留 query 与 hash', () => {
    assert.equal(
      resolveModulePath('/managed-repos/hub?repo_id=12&tab=compliance', '/pipeline', true),
      '/pipeline/managed-repos/hub?repo_id=12&tab=compliance',
    );
    assert.equal(
      resolveModulePath('/managed-repos/approvals', '/pipeline/', true),
      '/pipeline/managed-repos/approvals',
    );
    assert.equal(resolveModulePath('dashboard#top', 'pipeline', true), '/pipeline/dashboard#top');
    assert.equal(resolveModulePath('/', '/pipeline', true), '/pipeline/');
    assert.equal(resolveModulePath('?tab=1', '/pipeline', true), '/pipeline/?tab=1');
    assert.equal(resolveModulePath('#section', '/pipeline', true), '/pipeline/#section');
  });

  it('嵌入模式具备严格段边界幂等保护：已有前缀不重复拼接，同前缀不同段名正常拼接', () => {
    // 已有完整模块前缀 -> 幂等保持
    assert.equal(resolveModulePath('/pipeline', '/pipeline', true), '/pipeline');
    assert.equal(resolveModulePath('/pipeline/', '/pipeline', true), '/pipeline/');
    assert.equal(
      resolveModulePath('/pipeline/managed-repos/hub?repo_id=7', '/pipeline', true),
      '/pipeline/managed-repos/hub?repo_id=7',
    );
    assert.equal(resolveModulePath('/pipeline?foo=bar', '/pipeline', true), '/pipeline?foo=bar');
    assert.equal(resolveModulePath('/pipeline#anchor', '/pipeline', true), '/pipeline#anchor');

    // 同字符串前缀但属于不同路径段 -> 必须正确拼接
    assert.equal(resolveModulePath('/pipeline-config', '/pipeline', true), '/pipeline/pipeline-config');
    assert.equal(
      resolveModulePath('/pipeline-config?tab=groups', '/pipeline', true),
      '/pipeline/pipeline-config?tab=groups',
    );
  });

  it('外部协议 URL 透传不改写', () => {
    assert.equal(
      resolveModulePath('https://git.example.com/org/repo', '/pipeline', true),
      'https://git.example.com/org/repo',
    );
    assert.equal(
      resolveModulePath('http://192.168.56.8/docs', '/pipeline', true),
      'http://192.168.56.8/docs',
    );
    assert.equal(
      resolveModulePath('mailto:dev@example.com', '/pipeline', true),
      'mailto:dev@example.com',
    );
    assert.equal(
      resolveModulePath('//cdn.example.com/a.js', '/pipeline', true),
      '//cdn.example.com/a.js',
    );
  });

  it('appNavigatePath 保持 2 参数向后兼容并自动探测 __POWERED_BY_PORTAL__', () => {
    delete g.window;
    assert.equal(appNavigatePath('/items', '/monitor'), '/items');

    g.window = { __POWERED_BY_PORTAL__: true };
    assert.equal(appNavigatePath('/items', '/monitor'), '/monitor/items');
    assert.equal(appNavigatePath('/monitor/items', '/monitor'), '/monitor/items');
    assert.equal(appNavigatePath('/', '/shield'), '/shield/');
    assert.equal(appNavigatePath('/items', ''), '/items');
  });
});

describe('resolveHostPath', () => {
  it('宿主路径不追加模块前缀，仅做前导斜杠规范化与外部 URL 透传', () => {
    assert.equal(
      resolveHostPath('/admin/teams/repositories?repo_id=9'),
      '/admin/teams/repositories?repo_id=9',
    );
    assert.equal(resolveHostPath('admin/teams/architecture'), '/admin/teams/architecture');
    assert.equal(resolveHostPath(''), '/');
    assert.equal(resolveHostPath('https://example.com'), 'https://example.com');
  });
});
