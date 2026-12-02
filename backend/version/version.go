package version

import (
	"fmt"
	"log"
	"os/exec"
	"runtime/debug"
	"strings"
	"time"
)

var (
	// Version 语义化主版本号（构建期可通过 -ldflags -X 动态重写）
	Version = "dev"
	// CommitID Git 短提交散列（构建期可通过 -ldflags -X 动态重写）
	CommitID = "unknown"
	// BuildTime 确定性构建时间戳（构建期可通过 -ldflags -X 动态重写）
	BuildTime = "unknown"
)

func init() {
	initFromBuildInfo()
}

// initFromBuildInfo 在未通过 -ldflags 显式注入元数据时，尝试通过 runtime/debug.ReadBuildInfo() 读取 Go 内置 VCS 信息，仍缺失则通过 git CLI 兜底
func initFromBuildInfo() {
	if info, ok := debug.ReadBuildInfo(); ok {
		CommitID, BuildTime = resolveBuildSettings(CommitID, BuildTime, info.Settings)
	}

	// 若处于本地开发调试环境（如 go run），Go 默认关闭 VCS 打包，此时通过 git 命令尝试补齐
	if (CommitID == "unknown" || CommitID == "") || (BuildTime == "unknown" || BuildTime == "") {
		fillFromGitCLI()
	}
}

// resolveBuildSettings 从 Go 编译期嵌入的 debug.BuildSetting 列表中提取未显式注入的 CommitID 与 BuildTime
func resolveBuildSettings(commitID, buildTime string, settings []debug.BuildSetting) (string, string) {
	var vcsRevision, vcsTime string
	var vcsModified bool

	for _, setting := range settings {
		switch setting.Key {
		case "vcs.revision":
			vcsRevision = setting.Value
		case "vcs.time":
			vcsTime = setting.Value
		case "vcs.modified":
			vcsModified = (setting.Value == "true")
		}
	}

	if (commitID == "unknown" || commitID == "") && vcsRevision != "" {
		short := vcsRevision
		if len(short) > 7 {
			short = short[:7]
		}
		if vcsModified {
			short += "-dirty"
		}
		commitID = short
	}

	if (buildTime == "unknown" || buildTime == "") && vcsTime != "" {
		if t, err := time.Parse(time.RFC3339, vcsTime); err == nil {
			buildTime = t.Local().Format("2006-01-02 15:04:05")
		} else {
			buildTime = vcsTime
		}
	}

	return commitID, buildTime
}

// fillFromGitCLI 仅作为本地调试开发阶段的尽力而为兜底，无 git 环境时静默忽略，不阻塞程序启动
func fillFromGitCLI() {
	if CommitID == "unknown" || CommitID == "" {
		cmd := exec.Command("git", "rev-parse", "--short", "HEAD")
		if out, err := cmd.Output(); err == nil {
			if trimmed := strings.TrimSpace(string(out)); trimmed != "" {
				dirtyCmd := exec.Command("git", "status", "--porcelain")
				if dirtyOut, dirtyErr := dirtyCmd.Output(); dirtyErr == nil && strings.TrimSpace(string(dirtyOut)) != "" {
					trimmed += "-dirty"
				}
				CommitID = trimmed
			}
		}
	}

	if BuildTime == "unknown" || BuildTime == "" {
		cmd := exec.Command("git", "log", "-1", "--format=%cd", "--date=format:%Y-%m-%d %H:%M:%S")
		if out, err := cmd.Output(); err == nil {
			if trimmed := strings.TrimSpace(string(out)); trimmed != "" {
				BuildTime = trimmed
			}
		}
	}
}

// Info 版本元数据结构
type Info struct {
	Version   string `json:"version"`
	CommitID  string `json:"commit_id"`
	BuildTime string `json:"build_time"`
	Full      string `json:"full_version"`
}

// Get 返回当前进程的版本元数据快照
func Get() Info {
	return Info{
		Version:   Version,
		CommitID:  CommitID,
		BuildTime: BuildTime,
		Full:      Full(),
	}
}

// Short 返回语义主版本号（如 "v0.5.0-31-g269228c" 或 "dev"）
func Short() string {
	return Version
}

// Full 返回携带 Commit 与构建时间的完整版本指纹字符串
// 例如: "v0.5.0-31-g269228c (commit: 269228c, built: 2026-12-02 07:21:24)"
func Full() string {
	return fmt.Sprintf("%s (commit: %s, built: %s)", Version, CommitID, BuildTime)
}

// String 返回完整版本指纹字符串
func String() string {
	return Full()
}

// LogStartup 打印统一格式的服务启动版本日志
func LogStartup(serviceName, role string) {
	log.Printf("[%s] %s 版本: %s", serviceName, role, Full())
}

// PrintCLI 打印用于 -version 命令行参数的完整版本信息
func PrintCLI(serviceName string) {
	fmt.Printf("%s %s\n", serviceName, Full())
}
