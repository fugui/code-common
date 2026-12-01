import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sshToHttps, resolveRepoWebUrl } from './urlUtils.ts';

describe('sshToHttps', () => {
  it('converts SCP, ssh://, ssh: formats and strips -git- host segment', () => {
    assert.equal(sshToHttps('git@example.com:group/repo.git'), 'https://example.com/group/repo');
    assert.equal(sshToHttps('git@example.com:2222/group/repo.git'), 'https://example.com/group/repo');
    assert.equal(sshToHttps('ssh://git@my-git-server.example.com/group/repo.git'), 'https://my-server.example.com/group/repo');
    assert.equal(sshToHttps('ssh://git@example.com:2222/group/repo.git'), 'https://example.com/group/repo');
    assert.equal(sshToHttps('ssh:git@example.com:2222/group/repo.git'), 'https://example.com/group/repo');
  });

  it('trims whitespace and keeps http/https URLs unchanged', () => {
    assert.equal(sshToHttps('  https://code.example.com/group/repo.git  '), 'https://code.example.com/group/repo.git');
    assert.equal(sshToHttps('http://192.168.1.10:8080/group/repo'), 'http://192.168.1.10:8080/group/repo');
    assert.equal(sshToHttps('   '), '');
  });
});

describe('resolveRepoWebUrl', () => {
  it('prefers explicit httpUrl over fallbackUrl even when domains or ports differ', () => {
    assert.equal(
      resolveRepoWebUrl('http://web.internal:8080/team/app.git', 'git@ssh.internal:team/app.git'),
      'http://web.internal:8080/team/app.git',
    );
    assert.equal(
      resolveRepoWebUrl('https://portal.example.com/org/repo', 'ssh://git@git.example.com:2222/org/repo.git'),
      'https://portal.example.com/org/repo',
    );
  });

  it('falls back to converting fallbackUrl when httpUrl is empty, whitespace, null, or undefined', () => {
    assert.equal(resolveRepoWebUrl('', 'git@example.com:org/repo.git'), 'https://example.com/org/repo');
    assert.equal(resolveRepoWebUrl('   ', 'ssh://git@example.com/org/repo.git'), 'https://example.com/org/repo');
    assert.equal(resolveRepoWebUrl(null, 'git@example.com:org/repo.git'), 'https://example.com/org/repo');
    assert.equal(resolveRepoWebUrl(undefined, 'git@example.com:org/repo.git'), 'https://example.com/org/repo');
  });

  it('trims httpUrl and safely converts SSH strings accidentally passed in httpUrl', () => {
    assert.equal(
      resolveRepoWebUrl('  https://code.example.com/org/repo  ', 'git@other.example.com:org/repo.git'),
      'https://code.example.com/org/repo',
    );
    assert.equal(
      resolveRepoWebUrl('git@example.com:org/repo.git', 'ssh://git@fallback.example.com/org/repo.git'),
      'https://example.com/org/repo',
    );
  });

  it('returns empty string when both inputs are empty', () => {
    assert.equal(resolveRepoWebUrl('', ''), '');
    assert.equal(resolveRepoWebUrl(null, undefined), '');
    assert.equal(resolveRepoWebUrl('   ', '   '), '');
  });
});
