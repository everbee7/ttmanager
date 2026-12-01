package store

import "testing"

func TestWindowToolsDefaultsAndUpdates(t *testing.T) {
	s := testStore(t)
	tools := s.settings().WindowTools
	if !tools.Enabled || tools.OpacityStep != 10 || tools.Hotkeys.Pin != "Ctrl+Alt+T" || tools.Hotkeys.OpacityUp != "Ctrl+Alt+=" {
		t.Fatalf("unexpected defaults: %+v", tools)
	}

	update := map[string]any{"windowTools": map[string]any{
		"enabled":     false,
		"opacityStep": 20,
		"hotkeys":     map[string]any{"pin": " Ctrl+Shift+P ", "opacityUp": "Alt+Up", "opacityDown": "", "copyText": "Super+Shift+C", "screenshot": "F9", "reset": ""},
	}}
	if err := s.UpdateSettings(update); err != nil {
		t.Fatal(err)
	}
	tools = s.settings().WindowTools
	if tools.Enabled || tools.OpacityStep != 20 || tools.Hotkeys.Pin != "Ctrl+Shift+P" || tools.Hotkeys.OpacityDown != "" || tools.Hotkeys.Screenshot != "F9" {
		t.Fatalf("settings not saved as expected: %+v", tools)
	}

	// An unsupported step falls back to the default instead of failing.
	if err := s.UpdateSettings(map[string]any{"windowTools": map[string]any{"enabled": true, "opacityStep": 33, "hotkeys": map[string]any{}}}); err != nil {
		t.Fatal(err)
	}
	if got := s.settings().WindowTools.OpacityStep; got != 10 {
		t.Fatalf("opacityStep=%d want 10", got)
	}
}

func TestWindowToolsRejectsBadShortcuts(t *testing.T) {
	s := testStore(t)
	cases := []map[string]any{
		{"pin": "Ctrl+Alt+T", "copyText": "ctrl+alt+t"},
		{"pin": "Ctrl+Alt+"},
		{"pin": "Ctrl+Alt+<script>"},
		{"pin": "Ctrl+Alt+Shift+Super+This+Is+A+Very+Long+Shortcut+Name"},
	}
	for _, hotkeys := range cases {
		err := s.UpdateSettings(map[string]any{"windowTools": map[string]any{"enabled": true, "opacityStep": 10, "hotkeys": hotkeys}})
		if err == nil {
			t.Fatalf("expected %v to be rejected", hotkeys)
		}
	}
	if s.settings().WindowTools.Hotkeys.Pin != "Ctrl+Alt+T" {
		t.Fatal("a rejected update must not change the saved shortcuts")
	}
}
