package skills

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOleaflySkillsLoadInCrush(t *testing.T) {
	root := os.Getenv("OLEAFLY_SKILLS")
	if root == "" {
		t.Skip("OLEAFLY_SKILLS is not set")
	}
	files, err := filepath.Glob(filepath.Join(root, "*", SkillFileName))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatalf("no %s files under %s", SkillFileName, root)
	}

	found, states := DiscoverWithStates([]string{root})
	for _, state := range states {
		if state.State == StateError {
			t.Errorf("Crush rejected %s: %v", state.Path, state.Err)
		}
	}
	loaded := make(map[string]bool, len(found))
	for _, skill := range found {
		loaded[skill.Name] = true
	}
	for _, file := range files {
		name := filepath.Base(filepath.Dir(file))
		if !loaded[name] {
			t.Errorf("Crush did not load %s", name)
		}
	}
	t.Logf("Crush loaded %d of %d skills from %s", len(found), len(files), root)
}
