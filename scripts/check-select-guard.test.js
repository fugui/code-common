import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { scanFiles } from './check-select-guard.mjs';

function withTempDir(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-guard-test-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('check-select-guard', () => {
  it('正常规范的 CSS 与 TSX 应全部放行', () => {
    withTempDir(
      {
        'valid.css': `
          .my-filter-select {
            height: 30px;
            padding: 0 10px;
            font-size: 13px;
            line-height: 1.35;
          }
          .code-form-row > .code-select {
            flex: 1;
            min-width: 0;
          }
          .code-member-select-trigger {
            height: 38px;
            padding: 0.45rem 0.75rem;
          }
          .user-selectable-row {
            height: 28px;
            padding: 6px 8px;
          }
        `,
        'Valid.tsx': `
          export function Valid() {
            return (
              <>
                <select className="code-select code-select--sm">
                  <option value="1">选项一</option>
                </select>
                <select style={{ height: '32px', padding: '0 0.5rem', fontSize: '0.875rem' }}>
                  <option value="2">选项二</option>
                </select>
              </>
            );
          }
        `,
      },
      (dir) => {
        assert.deepEqual(scanFiles([dir]), []);
      },
    );
  });

  it('拦截规则 1：业务 CSS 重定义裸 .code-select', () => {
    withTempDir(
      {
        'dup.css': `
          .code-input,
          .code-select {
            padding: 0.5rem 0.75rem;
            font-size: 0.875rem;
          }
        `,
      },
      (dir) => {
        const violations = scanFiles([dir]);
        assert.equal(violations.length, 1);
        assert.equal(violations[0].rule, 'NO_DUPLICATE_CODE_SELECT_CSS');
      },
    );
  });

  it('允许 code-common/frontend/src/styles/theme.css 定义 .code-select', () => {
    withTempDir(
      {
        'code-common/frontend/src/styles/theme.css': `
          .code-select {
            height: 36px;
            padding: 0 0.75rem;
            font-size: 0.875rem;
          }
        `,
      },
      (dir) => {
        assert.deepEqual(scanFiles([dir]), []);
      },
    );
  });

  it('拦截规则 2：CSS 中 select 固定 height + 垂直 padding 导致裁切', () => {
    withTempDir(
      {
        'clip.css': `
          .filter-status-select {
            height: 32px;
            padding: 0.45rem 0.75rem;
            font-size: 0.875rem;
          }
        `,
      },
      (dir) => {
        const violations = scanFiles([dir]);
        assert.equal(violations.length, 1);
        assert.equal(violations[0].rule, 'NO_SELECT_HEIGHT_PADDING_CLIP_CSS');
      },
    );
  });

  it('拦截规则 3：TSX <select> 内联固定 height + 垂直 padding 及误用 code-input', () => {
    withTempDir(
      {
        'Clip.tsx': `
          export function Clip() {
            return (
              <>
                <select
                  className="code-select"
                  style={{ height: '32px', padding: '0.35rem 0.5rem', fontSize: '0.875rem' }}
                >
                  <option>A</option>
                </select>
                <select className="code-input">
                  <option>B</option>
                </select>
              </>
            );
          }
        `,
      },
      (dir) => {
        const violations = scanFiles([dir]);
        assert.equal(violations.length, 2);
        assert.equal(violations[0].rule, 'NO_SELECT_HEIGHT_PADDING_CLIP_INLINE');
        assert.equal(violations[1].rule, 'NO_SELECT_HEIGHT_PADDING_CLIP_INLINE');
      },
    );
  });

  it('支持 select-guard-ignore 显式豁免', () => {
    withTempDir(
      {
        'ignored.css': `
          /* select-guard-ignore */
          .code-select {
            padding: 0.5rem;
          }
          /* select-guard-ignore */
          .legacy-select {
            height: 30px;
            padding: 0.5rem;
          }
        `,
        'Ignored.tsx': `
          export function Ignored() {
            return (
              <>
                {/* select-guard-ignore */}
                <select className="code-input"><option>A</option></select>
                {/* select-guard-ignore */}
                <select style={{ height: '30px', padding: '0.5rem' }}><option>B</option></select>
              </>
            );
          }
        `,
      },
      (dir) => {
        assert.deepEqual(scanFiles([dir]), []);
      },
    );
  });
});
