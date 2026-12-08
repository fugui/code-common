#!/usr/bin/env bash
set -euo pipefail

# 清理因单测异常中断残留的孤儿临时测试库（code_test_*），仅在无活跃会话时删除。
# 用法：TEST_DB_DSN='...' ./scripts/test-db-gc.sh [dsn]

DSN="${1:-${TEST_DB_DSN:-}}"
if [[ -z "${DSN// }" ]]; then
  echo "❌ [test-db-gc] 未设置 TEST_DB_DSN，跳过清理。" >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "❌ [test-db-gc] 未找到 psql 命令。" >&2
  exit 1
fi

read -r BASE_DB ADMIN_DSN < <(python3 - "$DSN" <<'PYEOF'
import re, sys, urllib.parse

dsn = sys.argv[1].strip()
if "://" in dsn:
    u = urllib.parse.urlparse(dsn)
    dbname = u.path.strip("/")
    u2 = u._replace(path="/postgres")
    admin_dsn = urllib.parse.urlunparse(u2)
else:
    key_re = re.compile(r'(^|\s)dbname\s*=\s*("[^"]*"|\'[^\']*\'|\S+)')
    m = key_re.search(dsn)
    dbname = ""
    if m:
        val = m.group(2)
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        dbname = val.strip()
        admin_dsn = key_re.sub(r'\1dbname=postgres', dsn, count=1)
    else:
        admin_dsn = dsn + " dbname=postgres"

print(dbname or "__EMPTY__", admin_dsn)
PYEOF
)

if [[ "$BASE_DB" == "__EMPTY__" ]]; then
  BASE_DB=""
fi

LOWER_DB="$(printf '%s' "$BASE_DB" | tr '[:upper:]' '[:lower:]')"
if [[ "$LOWER_DB" != "postgres" && "$LOWER_DB" != *_test ]]; then
  echo "🚨 [test-db-gc] TEST_DB_DSN 库名 \"$BASE_DB\" 不在安全白名单（postgres 或 *_test）内，拒绝执行！" >&2
  exit 1
fi

ORPHANS="$(psql "$ADMIN_DSN" -At -c "
SELECT d.datname
FROM pg_database d
WHERE d.datname LIKE 'code_test_%'
  AND NOT EXISTS (
    SELECT 1 FROM pg_stat_activity a
    WHERE a.datname = d.datname AND a.pid <> pg_backend_pid()
  )
ORDER BY d.datname;
")"

if [[ -z "${ORPHANS}" ]]; then
  echo "✅ [test-db-gc] 无残留孤儿测试库。"
  exit 0
fi

DROPPED=0
while IFS= read -r db; do
  [[ -z "$db" ]] && continue
  # 模板库需额外确认没有活跃测试进程持有顾问锁（class=0x63647470=1667527792）
  if [[ "$db" == code_test_tpl_* ]]; then
    LOCK_KEY="$(python3 - "$db" <<'PYEOF'
import sys
# FNV-1a 32-bit unsigned -> signed int32 matching Go testdb.templateAdvisoryLockKey
h = 2166136261
for b in sys.argv[1].encode('utf-8'):
    h = ((h ^ b) * 16777619) & 0xffffffff
if h >= 0x80000000:
    h -= 0x100000000
print(h)
PYEOF
)"
    ACQUIRED="$(psql "$ADMIN_DSN" -At -c "
      SELECT CASE WHEN pg_try_advisory_lock(1667527792, ${LOCK_KEY})
        THEN (SELECT CASE WHEN pg_advisory_unlock(1667527792, ${LOCK_KEY}) THEN '1' ELSE '1' END)
        ELSE '0' END;
    ")"
    if [[ "$ACQUIRED" != "1" ]]; then
      echo "⏭️  [test-db-gc] 跳过活跃模板库: $db"
      continue
    fi
  fi
  IDENT="\"${db//\"/\"\"}\""
  psql "$ADMIN_DSN" -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS ${IDENT};"
  echo "🗑️  [test-db-gc] 已清理孤儿测试库: $db"
  DROPPED=$((DROPPED + 1))
done <<< "$ORPHANS"

echo "✅ [test-db-gc] 清理完成，共删除 ${DROPPED} 个孤儿测试库。"
