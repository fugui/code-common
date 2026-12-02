const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const scriptPath = path.resolve(__dirname, 'git-stats.js');
const {
    COMMIT_MARKER,
    parseGitNumstatLog,
    buildTableData,
} = require(scriptPath);

function runGit(repoDir, args, extraEnv = {}) {
    return execFileSync('git', ['-C', repoDir, ...args], {
        encoding: 'utf-8',
        env: { ...process.env, ...extraEnv },
    });
}

test('parseGitNumstatLog 单元测试', async (t) => {
    await t.test('单日多 commit 与多文件增删行累加', () => {
        const logOutput = [
            `${COMMIT_MARKER}\t2026-12-01`,
            '10\t2\tsrc/a.js',
            '5\t0\tsrc/b.js',
            '',
            `${COMMIT_MARKER}\t2026-12-01`,
            '3\t4\tsrc/a.js',
        ].join('\n');

        const result = parseGitNumstatLog(logOutput);
        assert.deepEqual(result, {
            '2026-12-01': { commits: 2, added: 18, deleted: 6 },
        });
    });

    await t.test('跨多日与跨多仓库连续累加到同一 dailyStats 对象', () => {
        const dailyStats = {};
        const repo1Log = [
            `${COMMIT_MARKER}\t2026-12-01`,
            '10\t1\tREADME.md',
            `${COMMIT_MARKER}\t2026-12-02`,
            '20\t5\tmain.go',
        ].join('\n');
        const repo2Log = [
            `${COMMIT_MARKER}\t2026-12-01`,
            '4\t2\tapp.tsx',
        ].join('\n');

        parseGitNumstatLog(repo1Log, dailyStats);
        parseGitNumstatLog(repo2Log, dailyStats);

        assert.deepEqual(dailyStats, {
            '2026-12-01': { commits: 2, added: 14, deleted: 3 },
            '2026-12-02': { commits: 1, added: 20, deleted: 5 },
        });
    });

    await t.test('纯二进制文件提交正常计入 commits 且不产生 NaN', () => {
        const logOutput = [
            `${COMMIT_MARKER}\t2026-12-02`,
            '-\t-\tassets/logo.png',
        ].join('\n');

        const result = parseGitNumstatLog(logOutput);
        assert.deepEqual(result, {
            '2026-12-02': { commits: 1, added: 0, deleted: 0 },
        });
    });

    await t.test('空提交（紧跟下一条或末尾）正常计入 commits', () => {
        const logOutput = [
            `${COMMIT_MARKER}\t2026-12-01`,
            `${COMMIT_MARKER}\t2026-12-01`,
            '7\t3\tindex.ts',
            `${COMMIT_MARKER}\t2026-12-02`,
        ].join('\n');

        const result = parseGitNumstatLog(logOutput);
        assert.deepEqual(result, {
            '2026-12-01': { commits: 2, added: 7, deleted: 3 },
            '2026-12-02': { commits: 1, added: 0, deleted: 0 },
        });
    });

    await t.test('处理 CRLF 换行、多余空行以及空输入', () => {
        assert.deepEqual(parseGitNumstatLog(''), {});

        const crlfLog = `${COMMIT_MARKER}\t2026-12-01\r\n\r\n8\t2\tfile.txt\r\n\r\n`;
        assert.deepEqual(parseGitNumstatLog(crlfLog), {
            '2026-12-01': { commits: 1, added: 8, deleted: 2 },
        });
    });
});

test('buildTableData 单元测试', async (t) => {
    await t.test('空 dailyStats 返回空数组', () => {
        assert.deepEqual(buildTableData({}, 7), []);
    });

    await t.test('按日期升序输出正确列顺序与汇总行（指定 days）', () => {
        const table = buildTableData({
            '2026-12-02': { commits: 3, added: 30, deleted: 10 },
            '2026-12-01': { commits: 2, added: 15, deleted: 5 },
        }, 7);

        assert.equal(table.length, 4);
        const expectedKeys = ['日期', 'Commit 数量', '添加行数', '删除行数', '变更总数', '净增行数'];
        for (const row of table) {
            assert.deepEqual(Object.keys(row), expectedKeys);
        }

        assert.deepEqual(table[0], {
            日期: '2026-12-01',
            'Commit 数量': 2,
            添加行数: 15,
            删除行数: 5,
            变更总数: 20,
            净增行数: 10,
        });
        assert.deepEqual(table[1], {
            日期: '2026-12-02',
            'Commit 数量': 3,
            添加行数: 30,
            删除行数: 10,
            变更总数: 40,
            净增行数: 20,
        });
        assert.deepEqual(table[2], {
            日期: '======',
            'Commit 数量': '======',
            添加行数: '======',
            删除行数: '======',
            变更总数: '======',
            净增行数: '======',
        });
        assert.deepEqual(table[3], {
            日期: '7天总计',
            'Commit 数量': 5,
            添加行数: 45,
            删除行数: 15,
            变更总数: 60,
            净增行数: 30,
        });
    });

    await t.test('days 为 null 时总计行显示为 30天总计', () => {
        const table = buildTableData({
            '2026-12-01': { commits: 1, added: 2, deleted: 1 },
        }, null);

        assert.equal(table[table.length - 1].日期, '30天总计');
        assert.equal(table[table.length - 1]['Commit 数量'], 1);
    });
});

test('CLI 端到端集成测试（真实临时 Git 仓库）', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-stats-test-'));
    try {
        const repoDir = path.join(tmpDir, 'sample-repo');
        fs.mkdirSync(repoDir, { recursive: true });

        runGit(repoDir, ['init']);
        runGit(repoDir, ['config', 'user.name', 'Alice']);
        runGit(repoDir, ['config', 'user.email', 'alice@example.com']);
        runGit(repoDir, ['config', 'commit.gpgsign', 'false']);

        // Alice 提交 1：新增 3 行文本
        const textFile = path.join(repoDir, 'hello.txt');
        fs.writeFileSync(textFile, 'line1\nline2\nline3\n', 'utf-8');
        runGit(repoDir, ['add', 'hello.txt']);
        runGit(repoDir, ['commit', '-m', 'feat: initial text']);

        // Alice 提交 2：删除 1 行，新增 2 行
        fs.writeFileSync(textFile, 'line1\nline2-mod\nline3\nline4\n', 'utf-8');
        runGit(repoDir, ['add', 'hello.txt']);
        runGit(repoDir, ['commit', '-m', 'feat: update text']);

        // Alice 提交 3：纯二进制文件提交
        const binFile = path.join(repoDir, 'binary.dat');
        fs.writeFileSync(binFile, Buffer.from([0x00, 0x01, 0x02, 0xff, 0x00]));
        runGit(repoDir, ['add', 'binary.dat']);
        runGit(repoDir, ['commit', '-m', 'feat: add binary file']);

        // Alice 提交 4：空提交
        runGit(repoDir, ['commit', '--allow-empty', '-m', 'chore: empty commit']);

        // Bob 提交 1：新增 2 行（通过 --author 覆盖）
        const bobFile = path.join(repoDir, 'bob.txt');
        fs.writeFileSync(bobFile, 'bob1\nbob2\n', 'utf-8');
        runGit(repoDir, ['add', 'bob.txt']);
        runGit(repoDir, ['commit', '--author=Bob <bob@example.com>', '-m', 'feat: bob commit']);

        // 分支提交（Alice）+ --no-ff 合并提交（验证 merge commit 不被计入，分支上的非 merge 提交被计入）
        const currentBranch = runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
        runGit(repoDir, ['checkout', '-b', 'feature/branch-test']);
        const branchFile = path.join(repoDir, 'branch.txt');
        fs.writeFileSync(branchFile, 'b1\n', 'utf-8');
        runGit(repoDir, ['add', 'branch.txt']);
        runGit(repoDir, ['commit', '-m', 'feat: branch commit']);
        runGit(repoDir, ['checkout', currentBranch]);
        runGit(repoDir, ['merge', '--no-ff', 'feature/branch-test', '-m', 'merge feature/branch-test']);

        // Alice 预期：5 commits（文本x2 + 二进制x1 + 空x1 + 分支x1），+6 / -1 / 变更7 / 净增5
        const aliceOutput = execFileSync(
            process.execPath,
            [scriptPath, '--dir', tmpDir, '--author', 'Alice', '--days', '7'],
            { encoding: 'utf-8' }
        );
        assert.match(aliceOutput, /Commit 数量/);
        assert.match(aliceOutput, /7天总计[^│\n]*│\s*5\s*│\s*6\s*│\s*1\s*│\s*7\s*│\s*5\s*│/);

        // 所有作者预期：6 commits（Alice 5 + Bob 1），+8 / -1 / 变更9 / 净增7
        const allOutput = execFileSync(
            process.execPath,
            [scriptPath, '--dir', tmpDir, '--all', '--days', '7'],
            { encoding: 'utf-8' }
        );
        assert.match(allOutput, /Commit 数量/);
        assert.match(allOutput, /7天总计[^│\n]*│\s*6\s*│\s*8\s*│\s*1\s*│\s*9\s*│\s*7\s*│/);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
