package store

import "testing"

func TestUpdateClearsEmptiedFields(t *testing.T) {
	s := testStore(t)
	text, none := "<p>Something</p>", ""
	kind, err := s.CreateTaskType(CreateTaskTypeInput{Name: "Errand", Color: "#123456", Icon: "tag"})
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.CreateTask(CreateTaskInput{Title: "Task", Content: &text, Priority: "none", TypeID: &kind.ID})
	if err != nil {
		t.Fatal(err)
	}
	if kept, err := s.UpdateTask(UpdateTaskInput{ID: task.ID}); err != nil || kept.Content == nil || kept.TypeID == nil {
		t.Fatalf("fields left out must stay: %+v %v", kept, err)
	}
	if cleared, err := s.UpdateTask(UpdateTaskInput{ID: task.ID, Content: &none, TypeID: &none}); err != nil || cleared.Content != nil || cleared.TypeID != nil {
		t.Fatalf("emptied fields must be cleared: %+v %v", cleared, err)
	}
	period, err := s.CreatePeriod(CreatePeriodInput{Title: "Block", Description: &text, Notes: &text, StartAtUTC: "2026-01-05T10:00:00Z", EndAtUTC: "2026-01-05T11:00:00Z", SourceTimezone: "UTC", Category: "Work", Color: "#123456"})
	if err != nil {
		t.Fatal(err)
	}
	if kept, err := s.UpdatePeriod(UpdatePeriodInput{ID: period.ID}); err != nil || kept.Description == nil || kept.Notes == nil {
		t.Fatalf("fields left out must stay: %+v %v", kept, err)
	}
	if cleared, err := s.UpdatePeriod(UpdatePeriodInput{ID: period.ID, Description: &none, Notes: &none}); err != nil || cleared.Description != nil || cleared.Notes != nil {
		t.Fatalf("emptied fields must be cleared: %+v %v", cleared, err)
	}
}

func TestWeeklyPlanSetting(t *testing.T) {
	s := testStore(t)
	if s.settings().ShowWeeklyPlan {
		t.Fatal("the weekly plan starts out of the menu")
	}
	if err := s.UpdateSettings(map[string]any{"showWeeklyPlan": true}); err != nil {
		t.Fatal(err)
	}
	if !s.settings().ShowWeeklyPlan {
		t.Fatal("the setting was not kept")
	}
}

func TestAnnotateShortcutMoves(t *testing.T) {
	saved := defaultWindowTools()
	saved.Version = 7
	saved.Hotkeys.RegionShot = "Ctrl+Alt+A"
	saved.Hotkeys.ShowNotes = ""
	if got := upgradeWindowTools(saved); got.Hotkeys.RegionShot != "Ctrl+Alt+Z" || got.Hotkeys.ShowNotes != "" || got.Version != windowToolsVersion {
		t.Fatalf("unexpected upgrade: %+v", got)
	}
	saved.Hotkeys.RegionShot = "Ctrl+Alt+9"
	if got := upgradeWindowTools(saved); got.Hotkeys.RegionShot != "Ctrl+Alt+9" {
		t.Fatal("a shortcut the user chose must stay")
	}
	saved.Hotkeys.RegionShot = "Ctrl+Alt+A"
	saved.Hotkeys.Pin = "Ctrl+Alt+Z"
	if got := upgradeWindowTools(saved); got.Hotkeys.RegionShot != "Ctrl+Alt+A" {
		t.Fatal("a shortcut in use must not be taken")
	}
}
