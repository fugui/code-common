package testdb

import (
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"gorm.io/gorm"
)

func TestExtractAndWithDBName(t *testing.T) {
	tests := []struct {
		dsn      string
		targetDB string
		expected string
		name     string
	}{
		{
			dsn:      "host=localhost port=5432 user=postgres password=secret dbname=code_shield sslmode=disable",
			targetDB: "postgres",
			expected: "host=localhost port=5432 user=postgres password=secret dbname=postgres sslmode=disable",
			name:     "code_shield",
		},
		{
			dsn:      "postgres://postgres:secret@localhost:5432/code_shield?sslmode=disable",
			targetDB: "code_test_123",
			expected: "postgres://postgres:secret@localhost:5432/code_test_123?sslmode=disable",
			name:     "code_shield",
		},
		{
			dsn:      "postgres://postgres:secret@localhost:5432",
			targetDB: "code_test_123",
			expected: "postgres://postgres:secret@localhost:5432/code_test_123",
			name:     "",
		},
		{
			dsn:      "postgres://postgres:secret@localhost:5432?sslmode=disable",
			targetDB: "code_test_123",
			expected: "postgres://postgres:secret@localhost:5432/code_test_123?sslmode=disable",
			name:     "",
		},
		{
			dsn:      "postgres://postgres:secret@localhost:5432/code_shield",
			targetDB: "postgres",
			expected: "postgres://postgres:secret@localhost:5432/postgres",
			name:     "code_shield",
		},
		{
			dsn:      "host=localhost port=5432 user=postgres password=xxdbname=prod dbname=code_shield sslmode=disable",
			targetDB: "code_test_123",
			expected: "host=localhost port=5432 user=postgres password=xxdbname=prod dbname=code_test_123 sslmode=disable",
			name:     "code_shield",
		},
		{
			dsn:      "host=localhost port=5432 user=postgres dbname='code shield' sslmode=disable",
			targetDB: "code_test_123",
			expected: "host=localhost port=5432 user=postgres dbname=code_test_123 sslmode=disable",
			name:     "code shield",
		},
		{
			dsn:      "host=localhost port=5432 user=postgres sslmode=disable",
			targetDB: "code_test_123",
			expected: "host=localhost port=5432 user=postgres sslmode=disable dbname=code_test_123",
			name:     "",
		},
	}

	for _, tt := range tests {
		gotName := extractDBName(tt.dsn)
		if gotName != tt.name {
			t.Errorf("extractDBName(%q) = %q, expected %q", tt.dsn, gotName, tt.name)
		}

		gotDSN := withDBName(tt.dsn, tt.targetDB)
		if gotDSN != tt.expected {
			t.Errorf("withDBName(%q, %q) = %q, expected %q", tt.dsn, tt.targetDB, gotDSN, tt.expected)
		}
	}
}

func TestIsSafeBaseDBName(t *testing.T) {
	tests := []struct {
		name string
		want bool
	}{
		{"postgres", true},
		{"POSTGRES", true},
		{"code_shield_test", true},
		{"code_shield_TEST", true},
		{"code_test_abc_test", true},
		{"code_shield", false},
		{"CODE_SHIELD", false},
		{"production", false},
		{"master", false},
		{"", false},
		{"app", false},
		{"code_shield_prod", false},
	}
	for _, tt := range tests {
		if got := isSafeBaseDBName(tt.name); got != tt.want {
			t.Errorf("isSafeBaseDBName(%q) = %v, want %v", tt.name, got, tt.want)
		}
	}
}

func TestSanitizeName(t *testing.T) {
	tests := []struct {
		in   string
		want string
	}{
		{"code_bench", "code_bench"},
		{"Pipeline-Execution!", "pipeline_execution"},
		{"---", ""},
		{"a very long service name that exceeds the identifier budget easily", "a_very_long_service_name"},
	}
	for _, tt := range tests {
		if got := sanitizeName(tt.in); got != tt.want {
			t.Errorf("sanitizeName(%q) = %q, want %q", tt.in, got, tt.want)
		}
	}
}

func TestNewTestDBNameLength(t *testing.T) {
	name := newTestDBName("a very long service name that exceeds the identifier budget easily")
	if len(name) > 63 {
		t.Errorf("test DB name %q exceeds PostgreSQL 63-byte identifier limit: %d", name, len(name))
	}
}

type TestSampleModel struct {
	ID   uint   `gorm:"primaryKey"`
	Name string `gorm:"size:50"`
}

func TestSetupIsolatedDB_Lifecycle(t *testing.T) {
	db := SetupIsolatedDB(t, "unit_test_lifecycle", &TestSampleModel{})
	if db == nil {
		return
	}

	// 在独立测试库中写入数据
	item := TestSampleModel{Name: "isolated-sample"}
	if err := db.Create(&item).Error; err != nil {
		t.Fatalf("failed to insert record into isolated test DB: %v", err)
	}

	var count int64
	db.Model(&TestSampleModel{}).Count(&count)
	if count != 1 {
		t.Fatalf("expected count 1, got %d", count)
	}
}

type TestSecondSampleModel struct {
	ID    uint   `gorm:"primaryKey"`
	Title string `gorm:"size:50"`
}

func TestNewTemplateDBNameLength(t *testing.T) {
	name := newTemplateDBName(
		"a-very-long-service-name-with-invalid-chars!@#",
		"some_very_long_template_key_identifier_that_exceeds_normal_bounds",
	)
	if len(name) > 63 {
		t.Fatalf("template DB name %q exceeds PostgreSQL 63-byte identifier limit: %d", name, len(name))
	}
	if !strings.HasPrefix(name, templateDBPrefix) {
		t.Fatalf("template DB name %q missing prefix %q", name, templateDBPrefix)
	}
}

func TestModelTypesTemplateKey(t *testing.T) {
	k1 := modelTypesTemplateKey([]interface{}{&TestSampleModel{}, &TestSecondSampleModel{}})
	k2 := modelTypesTemplateKey([]interface{}{TestSecondSampleModel{}, &TestSampleModel{}, &TestSampleModel{}})
	k3 := modelTypesTemplateKey([]interface{}{&TestSampleModel{}})

	if k1 != k2 {
		t.Fatalf("expected order-independent & deduped key match: %q != %q", k1, k2)
	}
	if k1 == k3 {
		t.Fatalf("expected distinct keys for distinct model sets, got %q", k1)
	}
}

func TestSetupIsolatedDBWithInit_TemplateReuseAndIsolation(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_DB_DSN")) == "" {
		t.Skip("TEST_DB_DSN 未配置，跳过模板库复用测试")
	}

	prev := templateCacheEnabled.Swap(true)
	defer func() {
		CleanupTemplates()
		templateCacheEnabled.Store(prev)
	}()

	var initCount atomic.Int32
	initFn := func(db *gorm.DB) error {
		initCount.Add(1)
		return db.AutoMigrate(&TestSampleModel{})
	}

	t.Run("First", func(t *testing.T) {
		db1 := SetupIsolatedDBWithInit(t, "tpl_reuse", "unit_tpl_reuse_key", initFn)
		if err := db1.Create(&TestSampleModel{Name: "from-first"}).Error; err != nil {
			t.Fatalf("insert in first DB failed: %v", err)
		}
	})

	t.Run("Second", func(t *testing.T) {
		db2 := SetupIsolatedDBWithInit(t, "tpl_reuse", "unit_tpl_reuse_key", initFn)
		var cnt int64
		if err := db2.Model(&TestSampleModel{}).Count(&cnt).Error; err != nil {
			t.Fatalf("count in second DB failed: %v", err)
		}
		if cnt != 0 {
			t.Fatalf("expected isolated second DB to have 0 rows, got %d", cnt)
		}
	})

	if got := initCount.Load(); got != 1 {
		t.Fatalf("expected initFn to run exactly once via template reuse, got %d", got)
	}

	CleanupTemplates()

	baseDSN := strings.TrimSpace(os.Getenv("TEST_DB_DSN"))
	adminDB, err := openGormPostgres(withDBName(baseDSN, "postgres"), 1)
	if err != nil {
		t.Fatalf("open adminDB failed: %v", err)
	}
	defer closeGormDB(adminDB, "test verify adminDB")

	var remaining int64
	if err := adminDB.Raw(
		"SELECT COUNT(*) FROM pg_database WHERE datname LIKE ?",
		templateDBPrefix+"tpl_reuse_%",
	).Scan(&remaining).Error; err != nil {
		t.Fatalf("query pg_database failed: %v", err)
	}
	if remaining != 0 {
		t.Fatalf("expected 0 remaining template DBs after CleanupTemplates, got %d", remaining)
	}
}

func TestSetupIsolatedDB_AutoTemplateWhenEnabled(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_DB_DSN")) == "" {
		t.Skip("TEST_DB_DSN 未配置，跳过自动模板库测试")
	}

	prev := templateCacheEnabled.Swap(true)
	defer func() {
		CleanupTemplates()
		templateCacheEnabled.Store(prev)
	}()

	db1 := SetupIsolatedDB(t, "auto_tpl", &TestSampleModel{})
	if err := db1.Create(&TestSampleModel{Name: "row1"}).Error; err != nil {
		t.Fatalf("insert in db1 failed: %v", err)
	}
	db2 := SetupIsolatedDB(t, "auto_tpl", &TestSampleModel{})
	var cnt int64
	if err := db2.Model(&TestSampleModel{}).Count(&cnt).Error; err != nil {
		t.Fatalf("count in db2 failed: %v", err)
	}
	if cnt != 0 {
		t.Fatalf("expected db2 isolated from db1, got %d rows", cnt)
	}

	templateCacheMu.Lock()
	tplCount := len(templateEntries)
	templateCacheMu.Unlock()
	if tplCount != 1 {
		t.Fatalf("expected 1 cached template entry, got %d", tplCount)
	}
}

func TestSetupIsolatedDBWithInit_FallbackWhenDisabled(t *testing.T) {
	if strings.TrimSpace(os.Getenv("TEST_DB_DSN")) == "" {
		t.Skip("TEST_DB_DSN 未配置，跳过禁用回退测试")
	}

	prev := templateCacheEnabled.Swap(false)
	defer templateCacheEnabled.Store(prev)

	var initCount atomic.Int32
	initFn := func(db *gorm.DB) error {
		initCount.Add(1)
		return db.AutoMigrate(&TestSampleModel{})
	}

	_ = SetupIsolatedDBWithInit(t, "tpl_disabled", "disabled_key", initFn)
	_ = SetupIsolatedDBWithInit(t, "tpl_disabled", "disabled_key", initFn)

	if got := initCount.Load(); got != 2 {
		t.Fatalf("expected initFn to run twice when template cache disabled, got %d", got)
	}

	templateCacheMu.Lock()
	tplCount := len(templateEntries)
	templateCacheMu.Unlock()
	if tplCount != 0 {
		t.Fatalf("expected 0 template entries when disabled, got %d", tplCount)
	}
}
