package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	commonVersion "code-common/backend/version"

	"github.com/gin-gonic/gin"
)

func TestRegisterBuiltinMetaRoutes_DefaultFallback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	opts := Options{
		ServiceName: "Code-Test",
		Prefix:      "testmod",
	}

	registerBuiltinMetaRoutes(r, opts)

	// 1. 验证免密 GET /api/version
	reqVer := httptest.NewRequest(http.MethodGet, "/api/version", nil)
	recVer := httptest.NewRecorder()
	r.ServeHTTP(recVer, reqVer)
	if recVer.Code != http.StatusOK {
		t.Fatalf("expected 200 for /api/version, got %d", recVer.Code)
	}
	var verBody map[string]any
	if err := json.Unmarshal(recVer.Body.Bytes(), &verBody); err != nil {
		t.Fatalf("failed to unmarshal /api/version response: %v", err)
	}
	expected := commonVersion.Get()
	if verBody["service"] != "Code-Test" || verBody["module_key"] != "testmod" ||
		verBody["version"] != expected.Version || verBody["commit_id"] != expected.CommitID ||
		verBody["build_time"] != expected.BuildTime || verBody["full_version"] != expected.Full {
		t.Fatalf("unexpected /api/version payload: %+v", verBody)
	}

	// 2. 验证免密 GET /api/health
	reqHealth := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	recHealth := httptest.NewRecorder()
	r.ServeHTTP(recHealth, reqHealth)
	if recHealth.Code != http.StatusOK {
		t.Fatalf("expected 200 for /api/health, got %d", recHealth.Code)
	}
	var healthBody map[string]any
	if err := json.Unmarshal(recHealth.Body.Bytes(), &healthBody); err != nil {
		t.Fatalf("failed to unmarshal /api/health response: %v", err)
	}
	if healthBody["status"] != "ok" || healthBody["service"] != "Code-Test" ||
		healthBody["module_key"] != "testmod" || healthBody["full_version"] != expected.Full {
		t.Fatalf("unexpected /api/health payload: %+v", healthBody)
	}
	if _, ok := healthBody["timestamp"]; !ok {
		t.Fatalf("expected timestamp in /api/health payload: %+v", healthBody)
	}
}

func TestRegisterBuiltinMetaRoutes_DoesNotOverrideCustomHealth(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()

	r.GET("/api/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"custom": true, "status": "healthy"})
	})

	registerBuiltinMetaRoutes(r, Options{
		ServiceName: "Code-Custom",
		Prefix:      "custom",
	})

	// 自定义 /api/health 不应被覆盖
	reqHealth := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	recHealth := httptest.NewRecorder()
	r.ServeHTTP(recHealth, reqHealth)
	if recHealth.Code != http.StatusOK {
		t.Fatalf("expected 200 for custom /api/health, got %d", recHealth.Code)
	}
	var healthBody map[string]any
	if err := json.Unmarshal(recHealth.Body.Bytes(), &healthBody); err != nil {
		t.Fatalf("failed to unmarshal custom /api/health: %v", err)
	}
	if healthBody["custom"] != true || healthBody["status"] != "healthy" {
		t.Fatalf("expected custom /api/health response preserved, got %+v", healthBody)
	}

	// /api/version 仍应自动注册可用
	reqVer := httptest.NewRequest(http.MethodGet, "/api/version", nil)
	recVer := httptest.NewRecorder()
	r.ServeHTTP(recVer, reqVer)
	if recVer.Code != http.StatusOK {
		t.Fatalf("expected 200 for /api/version alongside custom /api/health, got %d", recVer.Code)
	}
}
