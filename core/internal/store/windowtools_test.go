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

func TestWindowToolsUpgradeFillsNewTools(t *testing.T) {
	// Settings saved before the screen tools existed: no version, old hotkeys only.
	// One old hotkey already uses a new default (Ctrl+Alt+V).
	old := parseWindowTools(`{"enabled":true,"opacityStep":20,"hotkeys":{"pin":"Ctrl+Alt+V","opacityUp":"Ctrl+Alt+=","opacityDown":"","copyText":"Ctrl+Alt+C","screenshot":"Ctrl+Alt+P","reset":"Ctrl+Alt+0"}}`)
	if old.Version != windowToolsVersion || old.OpacityStep != 20 || old.Hotkeys.Pin != "Ctrl+Alt+V" || old.Hotkeys.OpacityDown != "" {
		t.Fatalf("existing choices changed: %+v", old)
	}
	if old.Hotkeys.ColorPick != "Ctrl+Alt+I" || old.Hotkeys.RegionText != "Ctrl+Alt+X" || !old.HideFromCapture || !old.ClipboardHistory || old.ColorFormat != "hex" {
		t.Fatalf("new tools did not get defaults: %+v", old)
	}
	if old.Hotkeys.ShowApp != "Ctrl+Alt+M" {
		t.Fatalf("the open-app hotkey did not get its default: %+v", old.Hotkeys)
	}
	// Settings from version 3: sticky note hotkeys were cleared on purpose and stay cleared.
	v3 := parseWindowTools(`{"version":3,"enabled":true,"opacityStep":10,"hotkeys":{"pin":"Ctrl+Alt+T","newNote":""}}`)
	if v3.Hotkeys.NewNote != "" || v3.Hotkeys.ShowApp != "Ctrl+Alt+M" || v3.Version != windowToolsVersion {
		t.Fatalf("unexpected upgrade from version 3: %+v", v3)
	}
	if old.Hotkeys.RecordScreen != "Ctrl+Alt+R" || old.Hotkeys.Transcribe != "Ctrl+Alt+J" || old.Hotkeys.LiveCaptions != "Ctrl+Alt+L" {
		t.Fatalf("the recording hotkeys did not get their defaults: %+v", old.Hotkeys)
	}
	// Settings from version 4: a cleared open-app hotkey stays cleared.
	v4 := parseWindowTools(`{"version":4,"enabled":true,"opacityStep":10,"hotkeys":{"pin":"Ctrl+Alt+T","showApp":"","reset":"Ctrl+Alt+U"}}`)
	if v4.Hotkeys.ShowApp != "" || v4.Hotkeys.RecordPause != "Ctrl+Alt+B" || v4.Hotkeys.RecordAudio != "" {
		t.Fatalf("unexpected upgrade from version 4: %+v", v4.Hotkeys)
	}
	if old.Hotkeys.ClipHistory != "" {
		t.Fatalf("a default that is already taken must stay unassigned, got %q", old.Hotkeys.ClipHistory)
	}

	// Once upgraded, cleared hotkeys and switched-off options stay that way.
	old.Hotkeys.ColorPick = ""
	old.HideFromCapture = false
	again := parseWindowTools(windowToolsString(old))
	if again.Hotkeys.ColorPick != "" || again.HideFromCapture {
		t.Fatalf("upgrade ran twice: %+v", again)
	}
}
