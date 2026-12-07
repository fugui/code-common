import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMemberOptions,
  formatMemberMeta,
  isSameMember,
  matchesMemberQuery,
  normalizeMemberValue,
} from './memberSearchSelectUtils.ts';
import type { User } from '../../types/user.ts';

const alice: User = {
  id: 2,
  name: 'Alice Zhang',
  employee_id: 'E002',
  username: 'alice.zhang',
  email: 'alice@example.com',
};

const bob: User = {
  id: 3,
  name: 'Bob Li',
  employee_id: 'E003',
  username: 'bob.li',
  email: 'bob@example.com',
};

const me: User = {
  id: 1,
  name: 'Tester Wang',
  employee_id: 'E001',
  username: 'tester',
  email: 'tester@example.com',
};

describe('memberSearchSelectUtils', () => {
  it('normalizes empty and non-empty member values cleanly', () => {
    assert.equal(normalizeMemberValue(undefined), '');
    assert.equal(normalizeMemberValue(null), '');
    assert.equal(normalizeMemberValue(''), '');
    assert.equal(normalizeMemberValue('  '), '');
    assert.equal(normalizeMemberValue(42), '42');
    assert.equal(normalizeMemberValue(' E001 '), 'E001');
  });

  it('matches member queries case-insensitively across name, employee_id, username, and email', () => {
    assert.equal(matchesMemberQuery(alice, ''), true);
    assert.equal(matchesMemberQuery(alice, '   '), true);
    assert.equal(matchesMemberQuery(alice, 'alice'), true);
    assert.equal(matchesMemberQuery(alice, 'e002'), true);
    assert.equal(matchesMemberQuery(alice, 'ALICE.ZHANG'), true);
    assert.equal(matchesMemberQuery(alice, 'example.com'), true);
    assert.equal(matchesMemberQuery(alice, 'charlie'), false);
  });

  it('compares member identity by numeric id or employee_id', () => {
    assert.equal(isSameMember(alice, 2), true);
    assert.equal(isSameMember(alice, '2'), true);
    assert.equal(isSameMember(alice, 'E002'), true);
    assert.equal(isSameMember(alice, 'E999'), false);
    assert.equal(isSameMember(alice, ''), false);
    assert.equal(isSameMember(null, 2), false);
  });

  it('formats member secondary meta with deterministic priority', () => {
    assert.equal(formatMemberMeta(alice), 'E002');
    assert.equal(formatMemberMeta({ id: 9, name: 'NoEmp', employee_id: '', username: 'u9', email: 'u9@x.com' } as User), 'u9');
    assert.equal(formatMemberMeta({ id: 9, name: 'OnlyMail', employee_id: '', username: '', email: 'u9@x.com' } as User), 'u9@x.com');
    assert.equal(formatMemberMeta({ id: 9, name: 'OnlyId', employee_id: '' } as User), '9');
  });

  it('deduplicates current user from results when quick-me option is active and preserves keyboard order', () => {
    const built = buildMemberOptions({
      results: [alice, me, bob],
      currentUser: me,
      showQuickMe: true,
      query: '',
    });

    assert.equal(built.showMeOption, true);
    assert.deepEqual(
      built.filteredResults.map(u => u.id),
      [2, 3],
    );
    assert.deepEqual(
      built.selectableList.map(u => u.id),
      [1, 2, 3],
    );
  });

  it('hides quick-me option when query does not match current user or showQuickMe is false', () => {
    const queryMismatch = buildMemberOptions({
      results: [alice, bob],
      currentUser: me,
      showQuickMe: true,
      query: 'alice',
    });
    assert.equal(queryMismatch.showMeOption, false);
    assert.deepEqual(
      queryMismatch.selectableList.map(u => u.id),
      [2, 3],
    );

    const disabledQuickMe = buildMemberOptions({
      results: [me, alice],
      currentUser: me,
      showQuickMe: false,
      query: '',
    });
    assert.equal(disabledQuickMe.showMeOption, false);
    assert.deepEqual(
      disabledQuickMe.selectableList.map(u => u.id),
      [1, 2],
    );
  });
});
