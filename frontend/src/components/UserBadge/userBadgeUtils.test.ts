import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatUserMeta,
  getUserInitial,
  resolveUserDisplayName,
} from './userBadgeUtils.ts';

describe('userBadgeUtils', () => {
  it('extracts uppercase initial with fallback', () => {
    assert.equal(getUserInitial('张三'), '张');
    assert.equal(getUserInitial(' alice '), 'A');
    assert.equal(getUserInitial('', 'z001'), 'Z');
    assert.equal(getUserInitial('', ''), '?');
    assert.equal(getUserInitial(undefined, null), '?');
  });

  it('resolves display name across name, username, and fallbackId', () => {
    assert.equal(resolveUserDisplayName('李四', 'l001', 10), '李四');
    assert.equal(resolveUserDisplayName('  ', 'l001', 10), 'l001');
    assert.equal(resolveUserDisplayName(undefined, '', 10), 'User #10');
    assert.equal(resolveUserDisplayName('', '', ''), '未知用户');
  });

  it('formats user metadata cleanly with optional email and fallbackId', () => {
    assert.equal(
      formatUserMeta('00017108', 'f00017108', 'foo@example.com', 5),
      '00017108 · foo@example.com',
    );
    assert.equal(
      formatUserMeta('', 'f00017108', 'foo@example.com', 5),
      'f00017108 · foo@example.com',
    );
    assert.equal(formatUserMeta('', '', 'foo@example.com', 5), 'ID: #5 · foo@example.com');
    assert.equal(formatUserMeta('', '', '', 5), 'ID: #5');
    assert.equal(formatUserMeta('', '', 'foo@example.com'), 'foo@example.com');
    assert.equal(formatUserMeta('', '', ''), '');
  });
});
