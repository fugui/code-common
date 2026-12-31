import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REPO_SEARCH_MAX_DISPLAY,
  filterAndLimitRepoOptions,
  formatRepoSecondaryMeta,
  matchesRepoQuery,
  normalizeRepoValue,
  resolveSelectedRepoOption,
  type RepoSearchOption,
} from './repoSearchSelectUtils.ts';

const sampleRepos: RepoSearchOption[] = [
  {
    id: 1,
    name: 'order-service',
    branch: 'main',
    projectId: 'proj-1001',
    url: 'git@code.internal:trade/order-service.git',
    groupPath: 'trade/core',
    keywords: ['订单'],
  },
  {
    id: 2,
    name: 'arch-docs',
    branch: 'master',
    projectId: 'proj-2002',
    httpUrl: 'https://code.internal/platform/arch-docs.git',
    badge: '纯文档仓',
    badgeTone: 'primary',
    keywords: ['平台统一授权'],
  },
  {
    id: 3,
    name: 'my-order-service-legacy',
    branch: 'release/1.0',
    projectId: 'proj-3003',
    description: '历史订单系统',
  },
  {
    id: 4,
    name: 'order-service-v2',
    branch: 'develop',
    projectId: 'proj-4004',
  },
];

describe('repoSearchSelectUtils', () => {
  it('normalizes empty and non-empty repo values cleanly', () => {
    assert.equal(normalizeRepoValue(undefined), '');
    assert.equal(normalizeRepoValue(null), '');
    assert.equal(normalizeRepoValue(''), '');
    assert.equal(normalizeRepoValue('   '), '');
    assert.equal(normalizeRepoValue(12), '12');
    assert.equal(normalizeRepoValue(' 34 '), '34');
  });

  it('matches multi-word queries across name, branch, projectId, url, groupPath, badge, keywords, and id', () => {
    assert.equal(matchesRepoQuery(sampleRepos[0], ''), true);
    assert.equal(matchesRepoQuery(sampleRepos[0], 'order main'), true);
    assert.equal(matchesRepoQuery(sampleRepos[0], 'proj-1001 trade/core'), true);
    assert.equal(matchesRepoQuery(sampleRepos[0], '订单 1'), true);
    assert.equal(matchesRepoQuery(sampleRepos[1], '纯文档仓 arch-docs'), true);
    assert.equal(matchesRepoQuery(sampleRepos[1], 'platform/arch-docs.git'), true);
    assert.equal(matchesRepoQuery(sampleRepos[1], '平台统一授权'), true);
    assert.equal(matchesRepoQuery(sampleRepos[0], 'order develop'), false);
  });

  it('sorts matched repos by relevance: exact > prefix > contains > other fields', () => {
    const res = filterAndLimitRepoOptions(
      [
        { id: 10, name: 'gateway', description: 'calls order-service' },
        sampleRepos[2], // my-order-service-legacy (contains)
        sampleRepos[3], // order-service-v2 (prefix)
        sampleRepos[0], // order-service (exact)
      ],
      'order-service',
    );
    assert.equal(res.totalMatched, 4);
    assert.equal(res.truncated, false);
    assert.deepEqual(
      res.items.map((r) => r.id),
      [1, 4, 3, 10],
    );
  });

  it('truncates large repo lists (500+) to maxDisplay while reporting totalMatched', () => {
    const largeList: RepoSearchOption[] = Array.from({ length: 520 }, (_, i) => ({
      id: i + 1,
      name: `service-${String(i + 1).padStart(3, '0')}`,
      branch: i % 2 === 0 ? 'master' : 'main',
    }));

    const defaultRes = filterAndLimitRepoOptions(largeList, '');
    assert.equal(defaultRes.totalMatched, 520);
    assert.equal(defaultRes.items.length, DEFAULT_REPO_SEARCH_MAX_DISPLAY);
    assert.equal(defaultRes.truncated, true);

    const filteredRes = filterAndLimitRepoOptions(largeList, 'service-51', 5);
    assert.equal(filteredRes.totalMatched, 10); // service-510 ~ service-519
    assert.equal(filteredRes.items.length, 5);
    assert.equal(filteredRes.truncated, true);
  });

  it('resolves selected repo option with fallback support', () => {
    assert.equal(resolveSelectedRepoOption('', sampleRepos)?.id, undefined);
    assert.equal(resolveSelectedRepoOption(2, sampleRepos)?.name, 'arch-docs');
    assert.equal(resolveSelectedRepoOption('2', sampleRepos)?.name, 'arch-docs');

    const fallback: RepoSearchOption = { id: 99, name: 'cached-repo', branch: 'main' };
    assert.equal(resolveSelectedRepoOption(99, sampleRepos, fallback)?.name, 'cached-repo');
    assert.equal(resolveSelectedRepoOption(100, sampleRepos, fallback), null);
  });

  it('formats secondary metadata with deterministic priority', () => {
    assert.equal(formatRepoSecondaryMeta(sampleRepos[0]), 'trade/core');
    assert.equal(formatRepoSecondaryMeta(sampleRepos[2]), '历史订单系统');
    assert.equal(formatRepoSecondaryMeta(sampleRepos[3]), 'ID: proj-4004');
    assert.equal(
      formatRepoSecondaryMeta({ id: 5, name: 'http-only', httpUrl: 'https://code.internal/org/repo.git' }),
      'code.internal/org/repo',
    );
    assert.equal(
      formatRepoSecondaryMeta({ id: 6, name: 'ssh-only', url: 'git@code.internal:org/repo.git' }),
      'code.internal/org/repo',
    );
    assert.equal(formatRepoSecondaryMeta({ id: 7, name: 'plain' }), '');
  });
});
