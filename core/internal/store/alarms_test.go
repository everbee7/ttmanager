package store

import (
	"strings"
	"testing"
)

func TestAlarmsAreKeptAndChecked(t *testing.T) {
	s := testStore(t)
	if got := s.settings(); len(got.Alarms) != 0 || got.WorldClocks != nil {
		t.Fatalf("unexpected start: %+v %+v", got.Alarms, got.WorldClocks)
	}
	alarm := map[string]any{"id": "alarm-1", "time": "07:30", "label": "  Made up  ", "days": []int{5, 1, 1, 9}, "date": "2026-01-02", "enabled": true, "sound": "nope", "volume": 400, "snoozeMinutes": 10, "fromMs": int64(1767000000000)}
	if err := s.UpdateSettings(map[string]any{"alarms": []any{alarm}}); err != nil {
		t.Fatal(err)
	}
	got := s.settings().Alarms[0]
	if got.Label != "Made up" || len(got.Days) != 2 || got.Days[0] != 1 || got.Date != "" || got.Sound != "chime" || got.Volume != 100 || got.FromMs != 1767000000000 {
		t.Fatalf("not normalized: %+v", got)
	}
	for _, bad := range []map[string]any{{"id": "a", "time": "25:00"}, {"id": "", "time": "07:00"}, {"id": "a", "time": "07:00", "zone": "Not a zone!"}} {
		if err := s.UpdateSettings(map[string]any{"alarms": []any{bad}}); err == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
	if len(s.settings().Alarms) != 1 {
		t.Fatal("a refused change must leave the alarms alone")
	}
}

func TestWorldClocks(t *testing.T) {
	s := testStore(t)
	long := strings.Repeat("é", 80)
	if err := s.UpdateSettings(map[string]any{"worldClocks": []any{map[string]any{"id": "c1", "zone": "Asia/Tokyo", "label": long}}}); err != nil {
		t.Fatal(err)
	}
	if got := s.settings().WorldClocks; len(got) != 1 || len([]rune(got[0].Label)) != 60 {
		t.Fatalf("unexpected: %+v", got)
	}
	if err := s.UpdateSettings(map[string]any{"worldClocks": []any{}}); err != nil {
		t.Fatal(err)
	}
	if got := s.settings().WorldClocks; got == nil || len(got) != 0 {
		t.Fatal("an emptied list is not the same as one never set")
	}
}

func TestDeleteAndRestoreTasks(t *testing.T) {
	s := testStore(t)
	before := len(s.tasks())
	step := "step-a"
	if err := s.UpdateSettings(map[string]any{"boardSteps": []any{map[string]any{"id": "inbox", "label": "Inbox", "kind": "smart", "color": "#9aa1b9"}, map[string]any{"id": step, "label": "Made up", "kind": "custom", "color": "#dd2c22"}}}); err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, title := range []string{"One", "Two"} {
		task, err := s.CreateTask(CreateTaskInput{Title: title, Priority: "none", StepID: &step})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, task.ID)
	}
	if err := s.DeleteTasks(ids); err != nil {
		t.Fatal(err)
	}
	if len(s.tasks()) != before {
		t.Fatal("tasks are still there")
	}
	// The column goes too; undoing brings the tasks back to it.
	if err := s.UpdateSettings(map[string]any{"boardSteps": []any{map[string]any{"id": "inbox", "label": "Inbox", "kind": "smart", "color": "#9aa1b9"}}}); err != nil {
		t.Fatal(err)
	}
	if err := s.RestoreTasks(ids); err != nil {
		t.Fatal(err)
	}
	task, err := s.taskByID(ids[0])
	if err != nil || task.StepID == nil || *task.StepID != step {
		t.Fatalf("not back in its column: %+v %v", task, err)
	}
	if s.DeleteTasks(nil) == nil {
		t.Fatal("nothing to delete is a mistake")
	}
}
