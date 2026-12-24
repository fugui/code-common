.PHONY: all build test clean

all: test

build:
	@echo "Building code-common frontend..."
	cd frontend && ( [ -d node_modules ] || npm install --no-package-lock ) && npm run build

test:
	@echo "Running Go tests for code-common backend..."
	cd backend && go test ./...
	@echo "Running frontend unit tests for code-common..."
	cd frontend && npm test
	@echo "Running script unit tests for code-common..."
	node --test scripts/git-stats.test.js scripts/check-select-guard.test.js

clean:
	@echo "Cleaning code-common..."
