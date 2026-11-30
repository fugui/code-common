import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterAndPaginateItems } from './clientTableUtils.ts';

interface SampleRow {
  id: number;
  name: string;
  repo: string;
  status: string;
  layer: string;
}

const SAMPLE_ROWS: SampleRow[] = Array.from({ length: 60 }, (_, idx) => ({
  id: idx + 1,
  name: `bundle-${idx + 1}`,
  repo: idx % 2 === 0 ? 'repo-alpha' : 'repo-beta',
  status: idx % 3 === 0 ? 'PUBLISHED' : idx % 3 === 1 ? 'BLOCKED_CONFLICT' : 'SKIPPED_UNCHANGED',
  layer: idx < 10 ? 'L0' : 'L1',
}));

describe('clientTableUtils.filterAndPaginateItems', () => {
  it('handles empty datasets cleanly', () => {
    const res = filterAndPaginateItems([], {
      search: 'abc',
      page: 3,
      pageSize: 25,
    });
    assert.equal(res.totalItems, 0);
    assert.equal(res.filteredTotal, 0);
    assert.equal(res.totalPages, 1);
    assert.equal(res.safePage, 1);
    assert.deepEqual(res.pageItems, []);
  });

  it('performs case-insensitive search and multi-filter intersection', () => {
    const res = filterAndPaginateItems(SAMPLE_ROWS, {
      search: 'ALPHA',
      searchFields: (r) => [r.name, r.repo],
      filters: { status: 'BLOCKED_CONFLICT', layer: 'L1' },
      filterPredicates: {
        status: (r, val) => r.status === val,
        layer: (r, val) => r.layer === val,
      },
      page: 1,
      pageSize: 25,
    });

    assert.equal(res.totalItems, 60);
    assert.ok(res.filteredTotal > 0);
    assert.ok(
      res.filteredItems.every(
        (r) => r.repo === 'repo-alpha' && r.status === 'BLOCKED_CONFLICT' && r.layer === 'L1'
      )
    );
  });

  it('treats ALL and empty string as unfiltered and clamps out-of-range page', () => {
    const res = filterAndPaginateItems(SAMPLE_ROWS, {
      search: '',
      filters: { status: 'ALL', layer: '' },
      filterPredicates: {
        status: (r, val) => r.status === val,
        layer: (r, val) => r.layer === val,
      },
      page: 99,
      pageSize: 25,
    });

    assert.equal(res.filteredTotal, 60);
    assert.equal(res.totalPages, 3);
    assert.equal(res.safePage, 3);
    assert.equal(res.pageItems.length, 10);
    assert.equal(res.pageItems[0].id, 51);
    assert.equal(res.pageItems[9].id, 60);
  });
});
