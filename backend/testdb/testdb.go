package testdb

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"hash/fnv"
	"log"
	"net/url"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

const (
	// tplAdvisoryLockClass 是模板库进程级顾问锁的固定类别号（"cdtp"）。
	tplAdvisoryLockClass int32 = 0x63647470
	templateDBPrefix           = "code_test_tpl_"
	testDBPrefix               = "code_test_"
)

type templateEntry struct {
	once        sync.Once
	dbName      string
	adminDSN    string
	lockKey     int32
	keeperSQLDB *sql.DB
	keeperConn  *sql.Conn
	initErr     error
}

var (
	templateCacheEnabled atomic.Bool
	templateSeq          atomic.Uint64
	testDBSeq            atomic.Uint64

	templateCacheMu sync.Mutex
	templateEntries = make(map[string]*templateEntry)
)

// RunMain 在包级 TestMain 中启用进程级模板库复用，并在测试进程启动/退出时自动清理孤儿与本进程模板库。
// 用法：func TestMain(m *testing.M) { os.Exit(testdb.RunMain(m)) }
func RunMain(m *testing.M) int {
	templateCacheEnabled.Store(true)
	defer func() {
		templateCacheEnabled.Store(false)
		CleanupTemplates()
	}()

	baseDSN := strings.TrimSpace(os.Getenv("TEST_DB_DSN"))
	if baseDSN != "" && isSafeBaseDBName(extractDBName(baseDSN)) {
		cleanupStaleTemplateDBs(baseDSN)
	}
	return m.Run()
}

// CleanupTemplates 销毁当前测试进程创建的全部模板库并释放顾问锁。
func CleanupTemplates() {
	templateCacheMu.Lock()
	entries := make([]*templateEntry, 0, len(templateEntries))
	for _, entry := range templateEntries {
		entries = append(entries, entry)
	}
	templateEntries = make(map[string]*templateEntry)
	templateCacheMu.Unlock()

	for _, entry := range entries {
		cleanupTemplateEntry(entry)
	}
}

func cleanupTemplateEntry(entry *templateEntry) {
	if entry == nil {
		return
	}
	if entry.dbName != "" && entry.adminDSN != "" {
		adminDB, err := openGormPostgres(entry.adminDSN, logger.Silent)
		if err != nil {
			log.Printf("testdb: warning - failed to connect admin DB for template cleanup %q: %v", entry.dbName, err)
		} else {
			if dropErr := terminateAndDropDB(adminDB, entry.dbName); dropErr != nil {
				log.Printf("testdb: warning - failed to drop template DB %q: %v", entry.dbName, dropErr)
			}
			closeGormDB(adminDB, "template cleanup adminDB")
		}
	}
	if entry.keeperConn != nil {
		if err := entry.keeperConn.Close(); err != nil {
			log.Printf("testdb: warning - failed to close template keeper conn %q: %v", entry.dbName, err)
		}
		entry.keeperConn = nil
	}
	if entry.keeperSQLDB != nil {
		if err := entry.keeperSQLDB.Close(); err != nil {
			log.Printf("testdb: warning - failed to close template keeper pool %q: %v", entry.dbName, err)
		}
		entry.keeperSQLDB = nil
	}
}

// SetupIsolatedDB 为当前测试用例或测试套件创建一个完全物理隔离的临时数据库。
// 测试结束时（无论是成功、失败还是 panic），通过 t.Cleanup 自动彻底 DROP 销毁该临时数据库。
// 如果提供了 modelsToMigrate，会自动在临时库中执行 AutoMigrate 初始化表结构；
// 当包内通过 RunMain 启用模板库缓存且传入了 modelsToMigrate 时，会自动复用同构模板库加速克隆。
//
// 数据库连接串必须通过环境变量 TEST_DB_DSN 显式提供，且其中的库名只能是：
//   - postgres（PostgreSQL 管理库，用于执行建库/删库操作）
//   - 以 _test 结尾的测试专用库（如 code_shield_test）
//
// 其余库名（包括所有生产/核心业务库）一律视为非法并熔断拦截，防止测试误连生产库。
// 未设置 TEST_DB_DSN 或管理员库不可达时测试将被跳过（t.Skipf）。
func SetupIsolatedDB(t *testing.T, serviceName string, modelsToMigrate ...interface{}) *gorm.DB {
	t.Helper()

	if templateCacheEnabled.Load() && len(modelsToMigrate) > 0 {
		tplKey := modelTypesTemplateKey(modelsToMigrate)
		return SetupIsolatedDBWithInit(t, serviceName, tplKey, func(tplDB *gorm.DB) error {
			return tplDB.AutoMigrate(modelsToMigrate...)
		})
	}

	baseDSN, adminDSN, adminDB, ok := prepareAdminDB(t)
	if !ok {
		return nil
	}

	testDB := createAndConnectIsolatedDB(t, baseDSN, adminDSN, adminDB, "", serviceName)
	if len(modelsToMigrate) > 0 {
		if err := testDB.AutoMigrate(modelsToMigrate...); err != nil {
			t.Fatalf("testdb: failed to migrate models for %s: %v", serviceName, err)
		}
	}
	return testDB
}

// SetupIsolatedDBWithInit 创建一个完全物理隔离的临时数据库，并使用 initFn 初始化表结构与默认数据。
// 当进程通过 RunMain 启用模板库缓存且 templateKey 与 initFn 均非空时，同一 templateKey 在进程内仅执行一次 initFn
// 初始化模板库，后续测试通过 PostgreSQL CREATE DATABASE ... TEMPLATE 快速克隆，大幅降低单测建表耗时。
// 未启用 RunMain 时自动退化为直接建库并执行 initFn，行为与原流程一致。
func SetupIsolatedDBWithInit(t *testing.T, serviceName, templateKey string, initFn func(*gorm.DB) error) *gorm.DB {
	t.Helper()

	baseDSN, adminDSN, adminDB, ok := prepareAdminDB(t)
	if !ok {
		return nil
	}

	if !templateCacheEnabled.Load() || strings.TrimSpace(templateKey) == "" || initFn == nil {
		testDB := createAndConnectIsolatedDB(t, baseDSN, adminDSN, adminDB, "", serviceName)
		if initFn != nil {
			if err := initFn(testDB); err != nil {
				t.Fatalf("testdb: failed to initialize isolated DB for %s: %v", serviceName, err)
			}
		}
		return testDB
	}

	tplDBName, err := getOrCreateTemplateDB(adminDSN, baseDSN, serviceName, templateKey, initFn)
	if err != nil {
		closeGormDB(adminDB, "SetupIsolatedDBWithInit adminDB")
		t.Fatalf("testdb: failed to prepare template database for %s (%s): %v", serviceName, templateKey, err)
	}

	return createAndConnectIsolatedDB(t, baseDSN, adminDSN, adminDB, tplDBName, serviceName)
}

func prepareAdminDB(t *testing.T) (baseDSN, adminDSN string, adminDB *gorm.DB, ok bool) {
	t.Helper()

	baseDSN = strings.TrimSpace(os.Getenv("TEST_DB_DSN"))
	if baseDSN == "" {
		t.Skipf("Skipping DB test: TEST_DB_DSN not set. " +
			"Example: TEST_DB_DSN='host=127.0.0.1 port=5432 user=postgres dbname=postgres sslmode=disable'")
		return "", "", nil, false
	}

	currentDB := extractDBName(baseDSN)
	if !isSafeBaseDBName(currentDB) {
		t.Fatalf("🚨 [FATAL ERROR] TEST_DB_DSN 指向的库名 %q 不在白名单（postgres 或 *_test 后缀）内，"+
			"已被 testdb 熔断拦截！请使用 postgres 管理库或带有 _test 后缀的测试专用配置。", currentDB)
	}

	adminDSN = withDBName(baseDSN, "postgres")
	adminDB, err := openGormPostgres(adminDSN, logger.Silent)
	if err != nil {
		t.Skipf("Skipping DB test: PostgreSQL admin connection not available (%v)", err)
		return "", "", nil, false
	}
	return baseDSN, adminDSN, adminDB, true
}

func openGormPostgres(dsn string, logLevel logger.LogLevel) (*gorm.DB, error) {
	return gorm.Open(postgres.New(postgres.Config{
		DSN:                  dsn,
		PreferSimpleProtocol: true,
	}), &gorm.Config{
		DisableForeignKeyConstraintWhenMigrating: true,
		Logger:                                   logger.Default.LogMode(logLevel),
	})
}

func closeGormDB(db *gorm.DB, label string) {
	if db == nil {
		return
	}
	sqlDB, err := db.DB()
	if err != nil {
		log.Printf("testdb: warning - failed to unwrap *sql.DB for %s: %v", label, err)
		return
	}
	if err := sqlDB.Close(); err != nil {
		log.Printf("testdb: warning - failed to close %s: %v", label, err)
	}
}

func terminateBackends(adminDB *gorm.DB, dbName string) error {
	return adminDB.Exec(
		"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
		dbName,
	).Error
}

func terminateAndDropDB(adminDB *gorm.DB, dbName string) error {
	if err := terminateBackends(adminDB, dbName); err != nil {
		return err
	}
	return adminDB.Exec("DROP DATABASE IF EXISTS " + quoteIdent(dbName)).Error
}

func createAndConnectIsolatedDB(t *testing.T, baseDSN, adminDSN string, adminDB *gorm.DB, templateDBName, serviceName string) *gorm.DB {
	t.Helper()

	testDBName := newTestDBName(serviceName)
	var createErr error
	if templateDBName != "" {
		createErr = createDBFromTemplateWithRetry(adminDB, testDBName, templateDBName)
	} else {
		createErr = adminDB.Exec("CREATE DATABASE " + quoteIdent(testDBName)).Error
	}
	if createErr != nil {
		closeGormDB(adminDB, "create failure adminDB")
		t.Fatalf("testdb: failed to create temporary isolated test database %q: %v", testDBName, createErr)
	}

	targetDSN := withDBName(baseDSN, testDBName)
	testDB, err := openGormPostgres(targetDSN, logger.Warn)
	if err != nil {
		if dropErr := terminateAndDropDB(adminDB, testDBName); dropErr != nil {
			t.Logf("testdb: warning - failed to drop test database %q after connect error: %v", testDBName, dropErr)
		}
		closeGormDB(adminDB, "connect failure adminDB")
		t.Fatalf("testdb: failed to connect to isolated test database %q: %v", testDBName, err)
	}

	t.Cleanup(func() {
		closeGormDB(testDB, testDBName)
		if dropErr := terminateAndDropDB(adminDB, testDBName); dropErr != nil {
			t.Logf("testdb: warning - failed to drop test database %q: %v", testDBName, dropErr)
		}
		closeGormDB(adminDB, "cleanup adminDB "+testDBName)
	})

	// 确保 adminDSN 引用仅用于诊断或保持签名一致
	_ = adminDSN
	return testDB
}

func createDBFromTemplateWithRetry(adminDB *gorm.DB, testDBName, templateDBName string) error {
	sqlStmt := fmt.Sprintf("CREATE DATABASE %s TEMPLATE %s", quoteIdent(testDBName), quoteIdent(templateDBName))
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if err := adminDB.Exec(sqlStmt).Error; err != nil {
			lastErr = err
			if strings.Contains(err.Error(), "being accessed by other users") {
				if termErr := terminateBackends(adminDB, templateDBName); termErr != nil {
					log.Printf("testdb: warning - failed to terminate backends on template %q: %v", templateDBName, termErr)
				}
				time.Sleep(50 * time.Millisecond)
				continue
			}
			return err
		}
		return nil
	}
	return lastErr
}

func getOrCreateTemplateDB(adminDSN, baseDSN, serviceName, templateKey string, initFn func(*gorm.DB) error) (string, error) {
	cacheKey := adminDSN + "\x00" + templateKey

	templateCacheMu.Lock()
	entry, ok := templateEntries[cacheKey]
	if !ok {
		entry = &templateEntry{
			adminDSN: adminDSN,
		}
		templateEntries[cacheKey] = entry
	}
	templateCacheMu.Unlock()

	entry.once.Do(func() {
		entry.initErr = initTemplateEntry(entry, baseDSN, serviceName, templateKey, initFn)
	})

	if entry.initErr != nil {
		return "", entry.initErr
	}
	return entry.dbName, nil
}

func initTemplateEntry(entry *templateEntry, baseDSN, serviceName, templateKey string, initFn func(*gorm.DB) error) error {
	tplDBName := newTemplateDBName(serviceName, templateKey)
	lockKey := templateAdvisoryLockKey(tplDBName)

	keeperGorm, err := openGormPostgres(entry.adminDSN, logger.Silent)
	if err != nil {
		return fmt.Errorf("open template keeper adminDB: %w", err)
	}
	keeperSQLDB, err := keeperGorm.DB()
	if err != nil {
		return fmt.Errorf("unwrap template keeper *sql.DB: %w", err)
	}
	keeperSQLDB.SetMaxOpenConns(1)
	keeperSQLDB.SetMaxIdleConns(1)

	ctx := context.Background()
	keeperConn, err := keeperSQLDB.Conn(ctx)
	if err != nil {
		if closeErr := keeperSQLDB.Close(); closeErr != nil {
			log.Printf("testdb: warning - close keeperSQLDB after Conn error: %v", closeErr)
		}
		return fmt.Errorf("acquire template keeper conn: %w", err)
	}

	if _, err := keeperConn.ExecContext(ctx, "SELECT pg_advisory_lock($1, $2)", tplAdvisoryLockClass, lockKey); err != nil {
		if closeErr := keeperConn.Close(); closeErr != nil {
			log.Printf("testdb: warning - close keeperConn after lock error: %v", closeErr)
		}
		if closeErr := keeperSQLDB.Close(); closeErr != nil {
			log.Printf("testdb: warning - close keeperSQLDB after lock error: %v", closeErr)
		}
		return fmt.Errorf("acquire advisory lock for %s: %w", tplDBName, err)
	}

	adminDB, err := openGormPostgres(entry.adminDSN, logger.Silent)
	if err != nil {
		releaseKeeper(keeperConn, keeperSQLDB, tplDBName)
		return fmt.Errorf("open adminDB for template creation: %w", err)
	}
	defer closeGormDB(adminDB, "template init adminDB")

	if err := adminDB.Exec("CREATE DATABASE " + quoteIdent(tplDBName)).Error; err != nil {
		releaseKeeper(keeperConn, keeperSQLDB, tplDBName)
		return fmt.Errorf("create template database %q: %w", tplDBName, err)
	}

	tplDSN := withDBName(baseDSN, tplDBName)
	tplDB, err := openGormPostgres(tplDSN, logger.Warn)
	if err != nil {
		if dropErr := terminateAndDropDB(adminDB, tplDBName); dropErr != nil {
			log.Printf("testdb: warning - drop template DB %q after connect error: %v", tplDBName, dropErr)
		}
		releaseKeeper(keeperConn, keeperSQLDB, tplDBName)
		return fmt.Errorf("connect template database %q: %w", tplDBName, err)
	}

	if err := initFn(tplDB); err != nil {
		closeGormDB(tplDB, tplDBName)
		if dropErr := terminateAndDropDB(adminDB, tplDBName); dropErr != nil {
			log.Printf("testdb: warning - drop template DB %q after init error: %v", tplDBName, dropErr)
		}
		releaseKeeper(keeperConn, keeperSQLDB, tplDBName)
		return fmt.Errorf("init template database %q: %w", tplDBName, err)
	}

	closeGormDB(tplDB, tplDBName)
	if err := terminateBackends(adminDB, tplDBName); err != nil {
		log.Printf("testdb: warning - terminate backends after template init %q: %v", tplDBName, err)
	}

	entry.dbName = tplDBName
	entry.lockKey = lockKey
	entry.keeperSQLDB = keeperSQLDB
	entry.keeperConn = keeperConn
	return nil
}

func releaseKeeper(conn *sql.Conn, pool *sql.DB, label string) {
	if conn != nil {
		if err := conn.Close(); err != nil {
			log.Printf("testdb: warning - close keeperConn %q: %v", label, err)
		}
	}
	if pool != nil {
		if err := pool.Close(); err != nil {
			log.Printf("testdb: warning - close keeperSQLDB %q: %v", label, err)
		}
	}
}

func cleanupStaleTemplateDBs(baseDSN string) {
	if _, err := cleanupOrphanedByPrefix(baseDSN, templateDBPrefix); err != nil {
		log.Printf("testdb: warning - stale template DB cleanup skipped: %v", err)
	}
}

// CleanupOrphanedDatabases 清理当前 PostgreSQL 实例中无活跃连接的孤儿测试库（code_test_*）。
// 对 code_test_tpl_* 模板库会额外校验进程级顾问锁，确保不会误删正在并发运行的其它测试进程模板。
func CleanupOrphanedDatabases(baseDSN string) ([]string, error) {
	return cleanupOrphanedByPrefix(baseDSN, testDBPrefix)
}

func cleanupOrphanedByPrefix(baseDSN, prefix string) ([]string, error) {
	baseDSN = strings.TrimSpace(baseDSN)
	if baseDSN == "" {
		return nil, fmt.Errorf("TEST_DB_DSN 不能为空")
	}
	currentDB := extractDBName(baseDSN)
	if !isSafeBaseDBName(currentDB) {
		return nil, fmt.Errorf("TEST_DB_DSN 库名 %q 不在安全白名单（postgres 或 *_test）内", currentDB)
	}

	adminDSN := withDBName(baseDSN, "postgres")
	adminDB, err := openGormPostgres(adminDSN, logger.Silent)
	if err != nil {
		return nil, err
	}
	defer closeGormDB(adminDB, "CleanupOrphanedDatabases adminDB")

	sqlDB, err := adminDB.DB()
	if err != nil {
		return nil, err
	}
	ctx := context.Background()
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil {
			log.Printf("testdb: warning - close cleanup conn: %v", closeErr)
		}
	}()

	var candidates []string
	likePattern := prefix + "%"
	query := `
		SELECT d.datname
		FROM pg_database d
		WHERE d.datname LIKE ?
		  AND NOT EXISTS (
			SELECT 1 FROM pg_stat_activity a
			WHERE a.datname = d.datname AND a.pid <> pg_backend_pid()
		  )
		ORDER BY d.datname`
	if err := adminDB.Raw(query, likePattern).Scan(&candidates).Error; err != nil {
		return nil, err
	}

	var dropped []string
	for _, dbName := range candidates {
		if strings.HasPrefix(dbName, templateDBPrefix) {
			lockKey := templateAdvisoryLockKey(dbName)
			var acquired bool
			if err := conn.QueryRowContext(ctx, "SELECT pg_try_advisory_lock($1, $2)", tplAdvisoryLockClass, lockKey).Scan(&acquired); err != nil {
				log.Printf("testdb: warning - advisory lock probe failed for %q: %v", dbName, err)
				continue
			}
			if !acquired {
				continue
			}
			if err := terminateAndDropDB(adminDB, dbName); err != nil {
				log.Printf("testdb: warning - failed to drop stale template %q: %v", dbName, err)
			} else {
				dropped = append(dropped, dbName)
			}
			var unlocked bool
			if err := conn.QueryRowContext(ctx, "SELECT pg_advisory_unlock($1, $2)", tplAdvisoryLockClass, lockKey).Scan(&unlocked); err != nil {
				log.Printf("testdb: warning - advisory unlock failed for %q: %v", dbName, err)
			}
			continue
		}

		if err := terminateAndDropDB(adminDB, dbName); err != nil {
			log.Printf("testdb: warning - failed to drop orphaned DB %q: %v", dbName, err)
			continue
		}
		dropped = append(dropped, dbName)
	}

	return dropped, nil
}

func templateAdvisoryLockKey(dbName string) int32 {
	h := fnv.New32a()
	_, err := h.Write([]byte(dbName))
	if err != nil {
		return 0
	}
	return int32(h.Sum32())
}

func modelTypesTemplateKey(modelsToMigrate []interface{}) string {
	names := make([]string, 0, len(modelsToMigrate))
	seen := make(map[string]struct{}, len(modelsToMigrate))
	for _, m := range modelsToMigrate {
		if m == nil {
			continue
		}
		rt := reflect.TypeOf(m)
		for rt.Kind() == reflect.Ptr {
			rt = rt.Elem()
		}
		name := rt.PkgPath() + "." + rt.Name()
		if rt.Name() == "" {
			name = rt.String()
		}
		if _, exists := seen[name]; exists {
			continue
		}
		seen[name] = struct{}{}
		names = append(names, name)
	}
	sort.Strings(names)
	sum := sha256.Sum256([]byte(strings.Join(names, "\n")))
	return "models:" + hex.EncodeToString(sum[:8])
}

func newTemplateDBName(serviceName, templateKey string) string {
	cleanService := sanitizeNameMax(serviceName, 12)
	if cleanService == "" {
		cleanService = "general"
	}
	sum := sha256.Sum256([]byte(templateKey))
	hash8 := hex.EncodeToString(sum[:4])
	seq := templateSeq.Add(1)
	name := fmt.Sprintf("%s%s_%s_%d_%d", templateDBPrefix, cleanService, hash8, os.Getpid(), seq)
	if len(name) > 63 {
		name = name[:63]
	}
	return name
}

// isSafeBaseDBName 判断 TEST_DB_DSN 中的库名是否属于安全白名单：
// 仅允许 postgres 管理库，或以 _test 结尾的测试专用库（大小写不敏感）。
func isSafeBaseDBName(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	return lower == "postgres" || strings.HasSuffix(lower, "_test")
}

// newTestDBName 生成一次性测试库名：code_test_<service>_<纳秒时间戳>_<递增序号>。
// 服务名会经过 sanitizeName 消毒并截断，保证总长度不超 PostgreSQL 63 字节标识符上限。
func newTestDBName(serviceName string) string {
	cleanService := sanitizeName(serviceName)
	if cleanService == "" {
		cleanService = "general"
	}
	name := fmt.Sprintf("%s%s_%d_%d", testDBPrefix, cleanService, time.Now().UnixNano(), testDBSeq.Add(1))
	if len(name) > 63 {
		name = name[:63]
	}
	return name
}

// quoteIdent 为 PostgreSQL 标识符加双引号。此处库名全部由 sanitizeName 消毒生成
// （仅小写字母、数字、下划线），加引号仅为防御性写法。
func quoteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

// withDBName 将 DSN 中的数据库名称安全替换为目标 dbname（兼容 key=value 与 URL 两种形式）
func withDBName(dsn, dbname string) string {
	if strings.Contains(dsn, "://") {
		return withURLDBName(dsn, dbname)
	}
	return withKeyValueDBName(dsn, dbname)
}

// withURLDBName 使用 net/url 替换 URL 形式 DSN 的库名，
// 正确处理无库名路径、查询参数等情况。
func withURLDBName(dsn, dbname string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return dsn
	}
	u.Path = "/" + dbname
	return u.String()
}

// withKeyValueDBName 替换 libpq key=value 形式 DSN 中的 dbname。
// 通过 (^|\s) 锚定 dbname 键，避免误匹配密码等值内部的 "dbname=..." 片段；
// DSN 中不存在 dbname 键时追加到末尾。
func withKeyValueDBName(dsn, dbname string) string {
	if keyValueDBNameKeyRe.MatchString(dsn) {
		return keyValueDBNameRe.ReplaceAllString(dsn, "${1}dbname="+dbname)
	}
	return strings.TrimSpace(dsn) + " dbname=" + dbname
}

var (
	// keyValueDBNameRe 匹配 dbname 键及其值（兼容单/双引号值），并保留键前的空白。
	keyValueDBNameRe = regexp.MustCompile(`(^|\s)dbname\s*=\s*("[^"]*"|'[^']*'|\S+)`)
	// keyValueDBNameKeyRe 仅匹配 dbname 键，用于判断 DSN 中是否已存在该键。
	keyValueDBNameKeyRe = regexp.MustCompile(`(^|\s)dbname\s*=`)
)

// extractDBName 从 DSN 中提取当前的数据库名称
func extractDBName(dsn string) string {
	if strings.Contains(dsn, "://") {
		return extractURLDBName(dsn)
	}
	return extractKeyValueDBName(dsn)
}

func extractURLDBName(dsn string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return ""
	}
	return strings.Trim(strings.TrimPrefix(u.Path, "/"), "/")
}

func extractKeyValueDBName(dsn string) string {
	m := keyValueDBNameRe.FindStringSubmatch(dsn)
	if len(m) < 2 {
		return ""
	}
	val := m[2]
	if len(val) >= 2 && (val[0] == '"' || val[0] == '\'') && val[len(val)-1] == val[0] {
		val = val[1 : len(val)-1]
	}
	return strings.TrimSpace(val)
}

var nonIdentRe = regexp.MustCompile(`[^a-z0-9_]+`)

// sanitizeName 将服务名过滤为合法的 PostgreSQL 标识符字符（小写字母、数字、下划线），
// 并截断到 maxServiceLen，避免生成超长库名。
func sanitizeName(name string) string {
	return sanitizeNameMax(name, 24)
}

func sanitizeNameMax(name string, maxLen int) string {
	name = strings.ToLower(name)
	cleaned := nonIdentRe.ReplaceAllString(name, "_")
	cleaned = strings.Trim(cleaned, "_")
	if maxLen > 0 && len(cleaned) > maxLen {
		cleaned = strings.TrimRight(cleaned[:maxLen], "_")
	}
	return cleaned
}
