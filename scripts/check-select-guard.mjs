#!/usr/bin/env node
/**
 * 全工作区下拉选择框 (<select>) 样式静态门禁 (SelectGuard)
 * 用法: node check-select-guard.mjs <srcDir1> [<srcDir2> ...]
 *
 * 检查规则：
 * 1. NO_DUPLICATE_CODE_SELECT_CSS：禁止在业务 CSS（非 code-common theme.css）中重定义裸
 *    .code-select / .code-select--sm / .code-select--compact 的基础样式（避免跨微前端覆盖）。
 * 2. NO_SELECT_HEIGHT_PADDING_CLIP_CSS：禁止对 select 或 *select* 类同时设置固定 height (px)
 *    和非零垂直 padding，导致可用内容盒高度 < 22px 或 < fontSize * 1.45。
 * 3. NO_SELECT_HEIGHT_PADDING_CLIP_INLINE：禁止在 TSX 的 <select> 内联 style 中同时设置固定
 *    height (px) 与垂直 padding 导致裁切；同时禁止 <select> 误用 className="code-input"。
 *
 * 支持在当行或上一行通过 `select-guard-ignore` 注释显式豁免特定例外。
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', '__tests__', 'coverage']);
const CHECK_EXTS = new Set(['.ts', '.tsx', '.css', '.scss']);
const DEFAULT_FONT_SIZE_PX = 14;
const MIN_CONTENT_HEIGHT_PX = 22;
const FONT_HEIGHT_RATIO = 1.45;
const BORDER_TOTAL_PX = 2;

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (CHECK_EXTS.has(path.extname(entry.name))) {
      if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)) continue;
      out.push(full);
    }
  }
  return out;
}

function hasIgnoreComment(lines, lineIdx) {
  const cur = lines[lineIdx] || '';
  const prev = lineIdx > 0 ? lines[lineIdx - 1] : '';
  return cur.includes('select-guard-ignore') || prev.includes('select-guard-ignore');
}

function parseLengthPx(raw) {
  if (raw == null) return null;
  const cleaned = String(raw)
    .replace(/!important/gi, '')
    .trim();
  if (cleaned === '0') return 0;
  const m = cleaned.match(/^(-?\d*\.?\d+)(px|rem|em)?$/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'rem' || unit === 'em') return val * 16;
  return val;
}

function parseVerticalPadding(decls) {
  let padTop = 0;
  let padBottom = 0;
  let hasNonZero = false;

  if (decls.padding != null) {
    const cleaned = String(decls.padding).replace(/!important/gi, '').trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const t = parseLengthPx(parts[0]);
    const b = parts.length >= 3 ? parseLengthPx(parts[2]) : t;
    if (t != null) padTop = t;
    if (b != null) padBottom = b;
  }
  if (decls['padding-block'] != null) {
    const cleaned = String(decls['padding-block']).replace(/!important/gi, '').trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const t = parseLengthPx(parts[0]);
    const b = parts.length >= 2 ? parseLengthPx(parts[1]) : t;
    if (t != null) padTop = t;
    if (b != null) padBottom = b;
  }
  if (decls['padding-top'] != null) {
    const t = parseLengthPx(decls['padding-top']);
    if (t != null) padTop = t;
  }
  if (decls['padding-bottom'] != null) {
    const b = parseLengthPx(decls['padding-bottom']);
    if (b != null) padBottom = b;
  }

  hasNonZero = padTop > 0 || padBottom > 0;
  return { padTop, padBottom, hasNonZero };
}

function isHeightPaddingClipped(heightPx, padTop, padBottom, fontSizePx) {
  if (heightPx == null) return false;
  const available = heightPx - BORDER_TOTAL_PX - padTop - padBottom;
  const threshold = Math.max(MIN_CONTENT_HEIGHT_PX, (fontSizePx || DEFAULT_FONT_SIZE_PX) * FONT_HEIGHT_RATIO);
  return { clipped: available < threshold, available, threshold };
}

function stripCssCommentsPreserveLines(content) {
  return content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function parseCssDecls(body) {
  const decls = {};
  for (const part of body.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const key = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (key) decls[key] = val;
  }
  return decls;
}

function isSelectTargetSelector(selectorPart) {
  const trimmed = selectorPart.trim();
  if (!trimmed || trimmed.startsWith('@')) return false;
  // 排除非下拉框容器/辅助类
  if (/\b(?:user-select|select-wrap|select-wrapper|select-label|select-group|select-dropdown|select-list|select-item|select-option|select-icon|select-arrow|select-chevron|select-clear|select-tag|select-field|select-meta|select-header|select-bar|select-box|select-row|select-trigger|select-popover|select-empty|select-status|select-name|select-id|select-dept|select-avatar|select-pill|select-placeholder|selection-bar|selection-info|selection-actions|selector-header|selector-meta|selector-tabs|selector-tab|selectors|select-all)\b/i.test(trimmed)) {
    return false;
  }
  // 取最后一个简单选择器（空格/>/+/~ 之后）
  const segments = trimmed.split(/[\s>+~]+/).filter(Boolean);
  const last = segments[segments.length - 1] || '';
  const withoutPseudo = last.replace(/:{1,2}[a-zA-Z-]+(\([^)]*\))?/g, '').trim();
  if (!withoutPseudo) return false;
  if (withoutPseudo === 'select' || /^select[.\[:]/.test(withoutPseudo)) return true;
  if (/\.[\w-]*select(?:$|[.\[:])/.test(withoutPseudo)) return true;
  if (/\.[\w-]*select--[\w-]+/.test(withoutPseudo)) return true;
  return false;
}

function isBareCodeSelectSelector(selectorPart) {
  const trimmed = selectorPart.trim();
  // 去掉伪类后若仅为 .code-select / .code-select--sm / .code-select--compact 则判定为裸重定义
  const withoutPseudo = trimmed.replace(/:{1,2}[a-zA-Z-]+(\([^)]*\))?/g, '').trim();
  return /^\.code-select(?:--(?:sm|compact))?$/.test(withoutPseudo);
}

function isCommonThemeFile(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  return norm.endsWith('code-common/frontend/src/styles/theme.css');
}

function parseOpenTagAttrs(content, startIdx) {
  let i = startIdx + 7; // after "<select"
  let depth = 0;
  let inStr = null;
  while (i < content.length) {
    const ch = content[i];
    if (inStr) {
      if (ch === '\\' && i + 1 < content.length) {
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
    } else {
      if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      else if (ch === '>' && depth === 0) break;
    }
    i += 1;
  }
  return content.slice(startIdx + 7, i);
}

function extractInlineStyleObject(attrs) {
  const styleIdx = attrs.search(/\bstyle\s*=\s*\{\s*\{/);
  if (styleIdx === -1) return null;
  const firstBrace = attrs.indexOf('{', styleIdx);
  const secondBrace = attrs.indexOf('{', firstBrace + 1);
  let i = secondBrace + 1;
  let depth = 1;
  let inStr = null;
  while (i < attrs.length && depth > 0) {
    const ch = attrs[i];
    if (inStr) {
      if (ch === '\\' && i + 1 < attrs.length) {
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
    } else {
      if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    i += 1;
  }
  return attrs.slice(secondBrace + 1, i - 1);
}

function parseJsStyleDecls(styleBody) {
  const decls = {};
  const propMap = {
    height: 'height',
    padding: 'padding',
    paddingTop: 'padding-top',
    paddingBottom: 'padding-bottom',
    paddingBlock: 'padding-block',
    fontSize: 'font-size',
  };
  for (const [jsKey, cssKey] of Object.entries(propMap)) {
    const re = new RegExp(`(?:^|[,{\\s])${jsKey}\\s*:\\s*(?:'([^']*)'|"([^"]*)"|(\\d*\\.?\\d+))`);
    const m = styleBody.match(re);
    if (m) {
      decls[cssKey] = m[1] ?? m[2] ?? `${m[3]}px`;
    }
  }
  return decls;
}

export function scanFiles(targetDirs) {
  const violations = [];

  for (const dir of targetDirs) {
    const absDir = path.resolve(dir);
    const files = walkFiles(absDir);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      const ext = path.extname(file);

      if (ext === '.css' || ext === '.scss') {
        const cleanCss = stripCssCommentsPreserveLines(content);
        const blockRegex = /([^{}]+)\{([^{}]*)\}/g;
        let match;
        while ((match = blockRegex.exec(cleanCss)) !== null) {
          const rawSelector = match[1].trim();
          const body = match[2];
          if (!rawSelector || rawSelector.startsWith('@')) continue;

          const leadingWsLen = match[1].length - match[1].trimStart().length;
          const selectorStartIdx = match.index + leadingWsLen;
          const startLine = cleanCss.slice(0, selectorStartIdx).split(/\r?\n/).length;
          const bodyStartLine = startLine + rawSelector.split(/\r?\n/).length - 1;
          if (hasIgnoreComment(lines, startLine - 1) || hasIgnoreComment(lines, bodyStartLine - 1)) {
            continue;
          }

          const selectors = rawSelector.split(',').map((s) => s.trim()).filter(Boolean);
          const decls = parseCssDecls(body);

          // 规则 1：禁止业务 CSS 重定义裸 .code-select / .code-select--sm / .code-select--compact
          if (!isCommonThemeFile(file)) {
            const boxProps = ['padding', 'padding-top', 'padding-bottom', 'padding-block', 'height', 'border', 'background', 'border-radius', 'font-size'];
            const hasBoxProp = boxProps.some((p) => decls[p] != null);
            if (hasBoxProp) {
              for (const sel of selectors) {
                if (isBareCodeSelectSelector(sel)) {
                  violations.push({
                    file,
                    line: startLine,
                    rule: 'NO_DUPLICATE_CODE_SELECT_CSS',
                    message: `禁止在业务 CSS 中重定义裸 ${sel} 基础样式，请统一由 @code/common/src/styles/theme.css 提供`,
                    snippet: rawSelector.replace(/\s+/g, ' '),
                  });
                }
              }
            }
          }

          // 规则 2：禁止 select 同时设置固定 height 与非零垂直 padding 导致裁切
          const hasSelectTarget = selectors.some(isSelectTargetSelector);
          if (hasSelectTarget && decls.height != null) {
            const heightPx = parseLengthPx(decls.height);
            const { padTop, padBottom, hasNonZero } = parseVerticalPadding(decls);
            if (heightPx != null && hasNonZero) {
              const fontSizePx = parseLengthPx(decls['font-size']) ?? DEFAULT_FONT_SIZE_PX;
              const check = isHeightPaddingClipped(heightPx, padTop, padBottom, fontSizePx);
              if (check.clipped) {
                violations.push({
                  file,
                  line: startLine,
                  rule: 'NO_SELECT_HEIGHT_PADDING_CLIP_CSS',
                  message: `下拉框 ${rawSelector.replace(/\s+/g, ' ')} 固定 height (${heightPx}px) 叠加垂直 padding (${padTop}px + ${padBottom}px) 后可用内容高度仅 ${check.available.toFixed(1)}px (< ${check.threshold.toFixed(1)}px)，请改用垂直 padding 为 0`,
                  snippet: `height: ${decls.height}; padding-v: ${padTop}px/${padBottom}px`,
                });
              }
            }
          }
        }
      }

      if (ext === '.tsx') {
        const selectRegex = /<select\b/g;
        let match;
        while ((match = selectRegex.exec(content)) !== null) {
          const lineIdx = content.slice(0, match.index).split(/\r?\n/).length - 1;
          if (hasIgnoreComment(lines, lineIdx)) continue;

          const attrs = parseOpenTagAttrs(content, match.index);
          const attrLineSpan = attrs.split(/\r?\n/).length;
          let ignoredInTag = false;
          for (let offset = 0; offset < attrLineSpan; offset += 1) {
            if (hasIgnoreComment(lines, lineIdx + offset)) {
              ignoredInTag = true;
              break;
            }
          }
          if (ignoredInTag) continue;

          // 规则 3a：禁止 <select> 误用 code-input 类
          const clsMatch = attrs.match(/\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/);
          const clsRaw = clsMatch ? (clsMatch[1] ?? clsMatch[2] ?? clsMatch[3] ?? '') : '';
          if (/(?:^|[\s'"`])code-input(?:$|[\s'"`])/.test(clsRaw)) {
            violations.push({
              file,
              line: lineIdx + 1,
              rule: 'NO_SELECT_HEIGHT_PADDING_CLIP_INLINE',
              message: '<select> 禁止误用 className="code-input"（会继承垂直 padding），请改用 "code-select" 或 "code-select code-select--sm"',
              snippet: `className=${clsRaw.trim().replace(/\s+/g, ' ')}`,
            });
          }

          // 规则 3b：检查内联 style 的 height + 垂直 padding
          const styleBody = extractInlineStyleObject(attrs);
          if (!styleBody) continue;
          const decls = parseJsStyleDecls(styleBody);
          if (decls.height == null) continue;
          const heightPx = parseLengthPx(decls.height);
          const { padTop, padBottom, hasNonZero } = parseVerticalPadding(decls);
          if (heightPx != null && hasNonZero) {
            const fontSizePx = parseLengthPx(decls['font-size']) ?? DEFAULT_FONT_SIZE_PX;
            const check = isHeightPaddingClipped(heightPx, padTop, padBottom, fontSizePx);
            if (check.clipped) {
              violations.push({
                file,
                line: lineIdx + 1,
                rule: 'NO_SELECT_HEIGHT_PADDING_CLIP_INLINE',
                message: `<select> 内联固定 height (${heightPx}px) 叠加垂直 padding (${padTop}px + ${padBottom}px) 后可用内容高度仅 ${check.available.toFixed(1)}px (< ${check.threshold.toFixed(1)}px)，请改用垂直 padding 为 0 或 .code-select--sm`,
                snippet: `style={{ ${styleBody.trim().replace(/\s+/g, ' ')} }}`,
              });
            }
          }
        }
      }
    }
  }

  return violations;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const targetDirs = process.argv.slice(2);
  if (targetDirs.length === 0) {
    console.error('Usage: check-select-guard.mjs <dir1> [<dir2> ...]');
    process.exit(2);
  }

  const violations = scanFiles(targetDirs);
  if (violations.length > 0) {
    console.error(`❌ [SelectGuard Failed] 发现 ${violations.length} 处下拉框样式规范违规：`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.message}`);
      console.error(`    > ${v.snippet}`);
    }
    process.exit(1);
  }

  console.log(`✅ [SelectGuard Passed] 已扫描 ${targetDirs.join(', ')}，零下拉框裁切/重定义违规。`);
}
