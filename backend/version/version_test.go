package version

import (
	"runtime/debug"
	"strings"
	"testing"
	"time"
)

func TestResolveBuildSettings(t *testing.T) {
	utcTime := "2026-12-02T07:21:24Z"
	parsedTime, err := time.Parse(time.RFC3339, utcTime)
	if err != nil {
		t.Fatalf("failed to parse test time: %v", err)
	}
	expectedLocalTime := parsedTime.Local().Format("2006-01-02 15:04:05")

	tests := []struct {
		name          string
		commitID      string
		buildTime     string
		settings      []debug.BuildSetting
		wantCommitID  string
		wantBuildTime string
	}{
		{
			name:      "已通过ldflags注入时不覆盖",
			commitID:  "abc1234",
			buildTime: "2026-12-01 10:00:00",
			settings: []debug.BuildSetting{
				{Key: "vcs.revision", Value: "99999998888888"},
				{Key: "vcs.time", Value: utcTime},
				{Key: "vcs.modified", Value: "true"},
			},
			wantCommitID:  "abc1234",
			wantBuildTime: "2026-12-01 10:00:00",
		},
		{
			name:      "未注入时从vcs读取并截断7位",
			commitID:  "unknown",
			buildTime: "unknown",
			settings: []debug.BuildSetting{
				{Key: "vcs.revision", Value: "269228c112233445566"},
				{Key: "vcs.time", Value: utcTime},
				{Key: "vcs.modified", Value: "false"},
			},
			wantCommitID:  "269228c",
			wantBuildTime: expectedLocalTime,
		},
		{
			name:      "工作区存在未提交修改时追加dirty后缀",
			commitID:  "",
			buildTime: "",
			settings: []debug.BuildSetting{
				{Key: "vcs.revision", Value: "269228c112233"},
				{Key: "vcs.time", Value: utcTime},
				{Key: "vcs.modified", Value: "true"},
			},
			wantCommitID:  "269228c-dirty",
			wantBuildTime: expectedLocalTime,
		},
		{
			name:      "短revision不越界且非法时间回退原值",
			commitID:  "unknown",
			buildTime: "unknown",
			settings: []debug.BuildSetting{
				{Key: "vcs.revision", Value: "abc"},
				{Key: "vcs.time", Value: "not-a-timestamp"},
			},
			wantCommitID:  "abc",
			wantBuildTime: "not-a-timestamp",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotCommit, gotTime := resolveBuildSettings(tc.commitID, tc.buildTime, tc.settings)
			if gotCommit != tc.wantCommitID {
				t.Fatalf("expected commit %q, got %q", tc.wantCommitID, gotCommit)
			}
			if gotTime != tc.wantBuildTime {
				t.Fatalf("expected buildTime %q, got %q", tc.wantBuildTime, gotTime)
			}
		})
	}
}

func TestVersionGetShortFullAndString(t *testing.T) {
	origVersion, origCommit, origBuildTime := Version, CommitID, BuildTime
	defer func() {
		Version, CommitID, BuildTime = origVersion, origCommit, origBuildTime
	}()

	Version = "v0.5.0-31-g269228c"
	CommitID = "269228c"
	BuildTime = "2026-12-02 07:21:24"

	if got := Short(); got != "v0.5.0-31-g269228c" {
		t.Fatalf("expected Short() %q, got %q", Version, got)
	}

	wantFull := "v0.5.0-31-g269228c (commit: 269228c, built: 2026-12-02 07:21:24)"
	if got := Full(); got != wantFull {
		t.Fatalf("expected Full() %q, got %q", wantFull, got)
	}
	if got := String(); got != wantFull {
		t.Fatalf("expected String() %q, got %q", wantFull, got)
	}

	info := Get()
	if info.Version != Version || info.CommitID != CommitID || info.BuildTime != BuildTime || info.Full != wantFull {
		t.Fatalf("unexpected Info snapshot: %+v", info)
	}
	if !strings.Contains(info.Full, info.CommitID) || !strings.Contains(info.Full, info.BuildTime) {
		t.Fatalf("Full() missing expected metadata: %q", info.Full)
	}
}
