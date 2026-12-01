package depttree

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"code-common/backend/models"

	"gorm.io/gorm"
)

const DefaultMaxLeaderDepth = 16

// BuildIDPath 根据父节点 id_path 与当前节点自增 ID 构造规范化的不可变主键路径（如 "/1/12/45/"）。
func BuildIDPath(parentIDPath string, id uint) string {
	if id == 0 {
		return ""
	}
	trimmed := strings.Trim(strings.TrimSpace(parentIDPath), "/")
	if trimmed == "" {
		return "/" + strconv.FormatUint(uint64(id), 10) + "/"
	}
	return "/" + trimmed + "/" + strconv.FormatUint(uint64(id), 10) + "/"
}

// BuildDeptPath 根据父节点展示路径与当前部门名构造展示路径（如 "新凯来/装备业务一部/软件工程部"）。
func BuildDeptPath(parentDeptPath, name string) string {
	cleanName := strings.TrimSpace(name)
	cleanParent := strings.Trim(strings.TrimSpace(parentDeptPath), "/")
	if cleanParent == "" {
		return cleanName
	}
	if cleanName == "" {
		return cleanParent
	}
	return cleanParent + "/" + cleanName
}

// EscapeLikeLiteral 对 LIKE 模式中的通配符与转义符进行转义（配合 ESCAPE '\' 使用）。
func EscapeLikeLiteral(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

// ResolveSubtreeIDsFromDepts 在内存切片中求解目标部门及其全部后代部门 ID（优先按 IDPath 前缀匹配，缺失时回退防环 BFS）。
func ResolveSubtreeIDsFromDepts(depts []models.Department, deptID uint) []uint {
	if deptID == 0 || len(depts) == 0 {
		return nil
	}

	var target *models.Department
	children := make(map[uint][]uint, len(depts))
	for i := range depts {
		d := &depts[i]
		if d.ID == deptID {
			target = d
		}
		if d.ParentID != nil && *d.ParentID > 0 {
			children[*d.ParentID] = append(children[*d.ParentID], d.ID)
		}
	}
	if target == nil {
		return nil
	}

	seen := map[uint]struct{}{deptID: {}}
	if target.IDPath != "" {
		prefix := target.IDPath
		if !strings.HasSuffix(prefix, "/") {
			prefix += "/"
		}
		for i := range depts {
			if strings.HasPrefix(depts[i].IDPath, prefix) {
				seen[depts[i].ID] = struct{}{}
			}
		}
	} else {
		queue := []uint{deptID}
		for len(queue) > 0 {
			cur := queue[0]
			queue = queue[1:]
			for _, childID := range children[cur] {
				if _, ok := seen[childID]; ok {
					continue
				}
				seen[childID] = struct{}{}
				queue = append(queue, childID)
			}
		}
	}

	out := make([]uint, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

// ResolveSubtreeIDs 查询指定部门及其所有子孙部门的 ID 集合（含自身）。
// 若节点已维护 id_path，则直接利用前缀索引单次查询；否则回退内存防环 BFS。
func ResolveSubtreeIDs(db *gorm.DB, deptID uint) ([]uint, error) {
	if db == nil || deptID == 0 {
		return []uint{}, nil
	}

	var target models.Department
	if err := db.Select("id, id_path").First(&target, deptID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return []uint{}, nil
		}
		return nil, fmt.Errorf("load target department %d: %w", deptID, err)
	}

	if target.IDPath != "" {
		prefix := target.IDPath
		if !strings.HasSuffix(prefix, "/") {
			prefix += "/"
		}
		var ids []uint
		if err := db.Model(&models.Department{}).
			Where("id_path LIKE ? ESCAPE '\\'", EscapeLikeLiteral(prefix)+"%").
			Pluck("id", &ids).Error; err != nil {
			return nil, fmt.Errorf("query subtree ids by id_path for %d: %w", deptID, err)
		}
		return uniqueSortedIDs(append(ids, deptID)), nil
	}

	var all []models.Department
	if err := db.Select("id, parent_id, id_path").Find(&all).Error; err != nil {
		return nil, fmt.Errorf("load departments for subtree bfs: %w", err)
	}
	return ResolveSubtreeIDsFromDepts(all, deptID), nil
}

// ResolveSubtreeIDsMulti 批量解析多个部门的子树 ID 并集（去重升序）。
func ResolveSubtreeIDsMulti(db *gorm.DB, deptIDs []uint) ([]uint, error) {
	if db == nil || len(deptIDs) == 0 {
		return []uint{}, nil
	}

	seen := make(map[uint]struct{})
	for _, id := range deptIDs {
		if id == 0 {
			continue
		}
		subIDs, err := ResolveSubtreeIDs(db, id)
		if err != nil {
			return nil, err
		}
		for _, sid := range subIDs {
			seen[sid] = struct{}{}
		}
	}

	out := make([]uint, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

// RollupCounts 在内存中将直属用户数与仓库数沿 parent_id 向上累加到各祖先节点的 UserCount / RepoCount（带防环保护）。
func RollupCounts(depts []models.Department, directUsers, directRepos map[uint]int64) {
	if len(depts) == 0 {
		return
	}

	idxByID := make(map[uint]int, len(depts))
	for i := range depts {
		depts[i].UserCount = 0
		depts[i].RepoCount = 0
		idxByID[depts[i].ID] = i
	}

	for i := range depts {
		nodeID := depts[i].ID
		uCnt := directUsers[nodeID]
		rCnt := directRepos[nodeID]
		if uCnt == 0 && rCnt == 0 {
			continue
		}

		curID := nodeID
		visited := make(map[uint]struct{})
		for {
			if _, seen := visited[curID]; seen {
				break
			}
			visited[curID] = struct{}{}

			idx, ok := idxByID[curID]
			if !ok {
				break
			}
			depts[idx].UserCount += uCnt
			depts[idx].RepoCount += rCnt

			if depts[idx].ParentID == nil || *depts[idx].ParentID == 0 {
				break
			}
			curID = *depts[idx].ParentID
		}
	}
}

// ResolveNearestLeaderFromMaps 在内存映射中沿 parent_id 向上查找最近的非空部门负责人（带防环与深度上限）。
func ResolveNearestLeaderFromMaps(deptsByID map[uint]models.Department, usersByID map[uint]models.User, deptID *uint, maxDepth int) *models.User {
	if deptID == nil || *deptID == 0 {
		return nil
	}
	if maxDepth <= 0 {
		maxDepth = DefaultMaxLeaderDepth
	}

	visited := make(map[uint]struct{})
	curID := *deptID
	for depth := 0; depth < maxDepth; depth++ {
		if _, seen := visited[curID]; seen {
			return nil
		}
		visited[curID] = struct{}{}

		dept, ok := deptsByID[curID]
		if !ok {
			return nil
		}
		if dept.LeaderID != nil && *dept.LeaderID > 0 {
			if u, found := usersByID[*dept.LeaderID]; found {
				userCopy := u
				return &userCopy
			}
		}
		if dept.ParentID == nil || *dept.ParentID == 0 {
			return nil
		}
		curID = *dept.ParentID
	}
	return nil
}

// ResolveNearestLeader 从直属部门出发沿 parent_id 向上回溯查找最近的非空部门负责人。
func ResolveNearestLeader(db *gorm.DB, deptID *uint, maxDepth int) (*models.User, error) {
	if db == nil || deptID == nil || *deptID == 0 {
		return nil, nil
	}
	if maxDepth <= 0 {
		maxDepth = DefaultMaxLeaderDepth
	}

	visited := make(map[uint]struct{})
	curID := *deptID
	for depth := 0; depth < maxDepth; depth++ {
		if _, seen := visited[curID]; seen {
			return nil, nil
		}
		visited[curID] = struct{}{}

		var dept models.Department
		if err := db.Select("id, parent_id, leader_id").First(&dept, curID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return nil, nil
			}
			return nil, fmt.Errorf("load department %d: %w", curID, err)
		}

		if dept.LeaderID != nil && *dept.LeaderID > 0 {
			var leader models.User
			if err := db.First(&leader, *dept.LeaderID).Error; err == nil {
				return &leader, nil
			} else if err != gorm.ErrRecordNotFound {
				return nil, fmt.Errorf("load department %d leader %d: %w", curID, *dept.LeaderID, err)
			}
		}

		if dept.ParentID == nil || *dept.ParentID == 0 {
			return nil, nil
		}
		curID = *dept.ParentID
	}
	return nil, nil
}

func uniqueSortedIDs(ids []uint) []uint {
	if len(ids) == 0 {
		return []uint{}
	}
	seen := make(map[uint]struct{}, len(ids))
	out := make([]uint, 0, len(ids))
	for _, id := range ids {
		if id == 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}
