# 统一构建期版本元数据推导与 Go -ldflags 注入片段
# 子项目可通过设置 DEFAULT_VERSION 后 `include ../code-common/build-utils/version.mk` 复用
DEFAULT_VERSION ?= v0.0.0
COMMIT_RAW      := $(shell git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_DIRTY       := $(shell git status --porcelain 2>/dev/null | head -n 1)
COMMIT          ?= $(COMMIT_RAW)$(if $(GIT_DIRTY),-dirty,)
BUILDTIME       ?= $(shell date '+%Y-%m-%d %H:%M:%S')

GIT_TAG         := $(shell git describe --tags --exact-match 2>/dev/null)
GIT_DESCRIBE    := $(shell git describe --tags --always --dirty 2>/dev/null)
VERSION         ?= $(if $(GIT_TAG),$(GIT_TAG),$(shell if echo "$(GIT_DESCRIBE)" | grep -qE '^v?[0-9]+\.[0-9]+'; then echo "$(GIT_DESCRIBE)"; else echo "$(DEFAULT_VERSION)-dev+$(COMMIT)"; fi))

VERSION_LDFLAGS := -X 'code-common/backend/version.Version=$(VERSION)' \
                   -X 'code-common/backend/version.CommitID=$(COMMIT)' \
                   -X 'code-common/backend/version.BuildTime=$(BUILDTIME)'
