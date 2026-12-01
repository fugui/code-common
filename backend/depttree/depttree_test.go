package depttree

import (
	"reflect"
	"testing"

	"code-common/backend/models"
	"code-common/backend/testdb"
)

func uintPtr(v uint) *uint { return &v }

func TestBuildIDPathAndDeptPath(t *testing.T) {
	if got := BuildIDPath("", 1); got != "/1/" {
		t.Fatalf("root BuildIDPath got %q, want /1/", got)
	}
	if got := BuildIDPath("/1/", 12); got != "/1/12/" {
		t.Fatalf("child BuildIDPath got %q, want /1/12/", got)
	}
	if got := BuildIDPath("1/12", 45); got != "/1/12/45/" {
		t.Fatalf("normalized BuildIDPath got %q, want /1/12/45/", got)
	}
	if got := BuildIDPath("", 0); got != "" {
		t.Fatalf("zero id BuildIDPath got %q, want empty", got)
	}

	if got := BuildDeptPath("", "新凯来"); got != "新凯来" {
		t.Fatalf("root BuildDeptPath got %q", got)
	}
	if got := BuildDeptPath("新凯来/装备业务一部", " 软件工程部 "); got != "新凯来/装备业务一部/软件工程部" {
		t.Fatalf("child BuildDeptPath got %q", got)
	}
}

func TestEscapeLikeLiteral(t *testing.T) {
	in := `a%b_c\d`
	want := `a\%b\_c\\d`
	if got := EscapeLikeLiteral(in); got != want {
		t.Fatalf("EscapeLikeLiteral(%q) = %q, want %q", in, got, want)
	}
}

func TestResolveSubtreeIDsFromDepts_PrefixIsolationAndBFSAndCycle(t *testing.T) {
	depts := []models.Department{
		{ID: 1, Name: "软件部", IDPath: "/1/"},
		{ID: 2, Name: "软件一部", ParentID: uintPtr(1), IDPath: "/1/2/"},
		{ID: 3, Name: "系统组", ParentID: uintPtr(2), IDPath: "/1/2/3/"},
		{ID: 10, Name: "软件部二组", IDPath: "/10/"},
		{ID: 11, Name: "子组", ParentID: uintPtr(10), IDPath: "/10/11/"},
	}

	got1 := ResolveSubtreeIDsFromDepts(depts, 1)
	if !reflect.DeepEqual(got1, []uint{1, 2, 3}) {
		t.Fatalf("subtree(1) = %v, want [1 2 3] (must not match /10/)", got1)
	}

	got10 := ResolveSubtreeIDsFromDepts(depts, 10)
	if !reflect.DeepEqual(got10, []uint{10, 11}) {
		t.Fatalf("subtree(10) = %v, want [10 11]", got10)
	}

	if gotMissing := ResolveSubtreeIDsFromDepts(depts, 999); len(gotMissing) != 0 {
		t.Fatalf("expected empty for missing dept, got %v", gotMissing)
	}

	// 空 IDPath 退化为内存 BFS（并能防御环路）
	bfsDepts := []models.Department{
		{ID: 20, Name: "Root", ParentID: uintPtr(22)}, // 故意构造环 20 <- 21 <- 22 <- 20
		{ID: 21, Name: "Child", ParentID: uintPtr(20)},
		{ID: 22, Name: "Grand", ParentID: uintPtr(21)},
		{ID: 23, Name: "Other"},
	}
	gotBFS := ResolveSubtreeIDsFromDepts(bfsDepts, 20)
	if !reflect.DeepEqual(gotBFS, []uint{20, 21, 22}) {
		t.Fatalf("BFS cycle-safe subtree(20) = %v, want [20 21 22]", gotBFS)
	}
}

func TestRollupCounts(t *testing.T) {
	depts := []models.Department{
		{ID: 1, Name: "L1"},
		{ID: 2, Name: "L2", ParentID: uintPtr(1)},
		{ID: 3, Name: "L3", ParentID: uintPtr(2)},
		{ID: 4, Name: "Sibling", ParentID: uintPtr(1)},
	}
	directUsers := map[uint]int64{
		1: 2,
		2: 3,
		3: 5,
		4: 4,
	}
	directRepos := map[uint]int64{
		3: 7,
		4: 1,
	}

	RollupCounts(depts, directUsers, directRepos)

	if depts[2].UserCount != 5 || depts[2].RepoCount != 7 {
		t.Fatalf("L3 unexpected counts: %+v", depts[2])
	}
	if depts[1].UserCount != 8 || depts[1].RepoCount != 7 {
		t.Fatalf("L2 unexpected counts: %+v", depts[1])
	}
	if depts[0].UserCount != 14 || depts[0].RepoCount != 8 {
		t.Fatalf("L1 unexpected counts: %+v", depts[0])
	}
	if depts[3].UserCount != 4 || depts[3].RepoCount != 1 {
		t.Fatalf("Sibling unexpected counts: %+v", depts[3])
	}
}

func TestRollupCounts_CycleProtection(t *testing.T) {
	depts := []models.Department{
		{ID: 1, Name: "A", ParentID: uintPtr(2)},
		{ID: 2, Name: "B", ParentID: uintPtr(1)},
	}
	RollupCounts(depts, map[uint]int64{1: 3, 2: 4}, map[uint]int64{1: 1})
	if depts[0].UserCount == 0 || depts[1].UserCount == 0 {
		t.Fatalf("expected non-zero counts under cycle protection: %+v", depts)
	}
}

func TestResolveNearestLeaderFromMaps(t *testing.T) {
	l1Leader := models.User{ID: 100, Name: "L1 Leader", Email: "l1@example.com"}
	l2Leader := models.User{ID: 200, Name: "L2 Leader", Email: "l2@example.com"}

	depts := map[uint]models.Department{
		1: {ID: 1, Name: "L1", LeaderID: uintPtr(100)},
		2: {ID: 2, Name: "L2", ParentID: uintPtr(1), LeaderID: uintPtr(200)},
		3: {ID: 3, Name: "L3", ParentID: uintPtr(2)},
		4: {ID: 4, Name: "L4", ParentID: uintPtr(3)},
		5: {ID: 5, Name: "OrphanNoLeader"},
		6: {ID: 6, Name: "CycleA", ParentID: uintPtr(7)},
		7: {ID: 7, Name: "CycleB", ParentID: uintPtr(6)},
	}
	users := map[uint]models.User{
		100: l1Leader,
		200: l2Leader,
	}

	// L4 向上回溯到 L2 Leader
	got := ResolveNearestLeaderFromMaps(depts, users, uintPtr(4), 16)
	if got == nil || got.ID != 200 {
		t.Fatalf("expected L2 leader 200, got %+v", got)
	}

	// L2 直属命中
	got2 := ResolveNearestLeaderFromMaps(depts, users, uintPtr(2), 16)
	if got2 == nil || got2.ID != 200 {
		t.Fatalf("expected direct leader 200, got %+v", got2)
	}

	// 无主管分支返回 nil
	if gotNil := ResolveNearestLeaderFromMaps(depts, users, uintPtr(5), 16); gotNil != nil {
		t.Fatalf("expected nil leader, got %+v", gotNil)
	}

	// 环路不死循环
	if gotCycle := ResolveNearestLeaderFromMaps(depts, users, uintPtr(6), 16); gotCycle != nil {
		t.Fatalf("expected nil on cycle without leader, got %+v", gotCycle)
	}

	// 深度限制截断（L4 -> L3 -> L2 需要 3 步，maxDepth=2 时截断）
	if gotDepth := ResolveNearestLeaderFromMaps(depts, users, uintPtr(4), 2); gotDepth != nil {
		t.Fatalf("expected nil when exceeding maxDepth=2, got %+v", gotDepth)
	}
}

func TestDeptTree_IsolatedDBIntegration(t *testing.T) {
	db := testdb.SetupIsolatedDB(t, "depttree", &models.User{}, &models.Department{})
	if db == nil {
		return
	}

	leader := models.User{Email: "leader@example.com", Name: "主管", IsActive: true}
	if err := db.Create(&leader).Error; err != nil {
		t.Fatalf("create leader: %v", err)
	}

	d1 := models.Department{Name: "公司", DeptCode: "D1", Level: 1, LeaderID: &leader.ID}
	if err := db.Create(&d1).Error; err != nil {
		t.Fatalf("create d1: %v", err)
	}
	db.Model(&d1).Updates(map[string]interface{}{
		"id_path":   BuildIDPath("", d1.ID),
		"dept_path": BuildDeptPath("", d1.Name),
	})

	d2 := models.Department{Name: "研发部", DeptCode: "D2", ParentID: &d1.ID, Level: 2}
	if err := db.Create(&d2).Error; err != nil {
		t.Fatalf("create d2: %v", err)
	}
	db.Model(&d2).Updates(map[string]interface{}{
		"id_path":   BuildIDPath(BuildIDPath("", d1.ID), d2.ID),
		"dept_path": BuildDeptPath(d1.Name, d2.Name),
	})

	ids, err := ResolveSubtreeIDs(db, d1.ID)
	if err != nil {
		t.Fatalf("ResolveSubtreeIDs failed: %v", err)
	}
	if !reflect.DeepEqual(ids, []uint{d1.ID, d2.ID}) {
		t.Fatalf("unexpected subtree ids: %v", ids)
	}

	multi, err := ResolveSubtreeIDsMulti(db, []uint{d1.ID, d2.ID})
	if err != nil {
		t.Fatalf("ResolveSubtreeIDsMulti failed: %v", err)
	}
	if !reflect.DeepEqual(multi, []uint{d1.ID, d2.ID}) {
		t.Fatalf("unexpected multi subtree ids: %v", multi)
	}

	resolvedLeader, err := ResolveNearestLeader(db, &d2.ID, 16)
	if err != nil {
		t.Fatalf("ResolveNearestLeader failed: %v", err)
	}
	if resolvedLeader == nil || resolvedLeader.ID != leader.ID {
		t.Fatalf("expected leader %d, got %+v", leader.ID, resolvedLeader)
	}
}
