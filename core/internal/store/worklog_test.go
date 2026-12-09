package store

import (
	"testing"
	"time"
)

func TestActivitySessionsRecordAndList(t *testing.T) {
	s := testStore(t)
	now := time.Now().UTC().Truncate(time.Second)
	start := now.Add(-50 * time.Minute)
	if err := s.RecordActivity(ActivitySession{ID: "act-1", StartUTC: start.Format(time.RFC3339), EndUTC: start.Add(10 * time.Minute).Format(time.RFC3339)}); err != nil {
		t.Fatal(err)
	}
	// Heartbeat extends the same session.
	if err := s.RecordActivity(ActivitySession{ID: "act-1", StartUTC: start.Format(time.RFC3339), EndUTC: start.Add(25 * time.Minute).Format(time.RFC3339Nano)}); err != nil {
		t.Fatal(err)
	}
	// An out-of-order older heartbeat must not shrink it.
	if err := s.RecordActivity(ActivitySession{ID: "act-1", StartUTC: start.Format(time.RFC3339), EndUTC: start.Add(5 * time.Minute).Format(time.RFC3339)}); err != nil {
		t.Fatal(err)
	}
	sessions, err := s.ListActivity(now.Add(-time.Hour).Format(time.RFC3339), now.Format(time.RFC3339))
	if err != nil {
		t.Fatal(err)
	}
	if len(sessions) != 1 || sessions[0].EndUTC != start.Add(25*time.Minute).Format(time.RFC3339) {
		t.Fatalf("unexpected sessions: %+v", sessions)
	}
	outside, _ := s.ListActivity(now.Add(-10*time.Minute).Format(time.RFC3339), now.Format(time.RFC3339))
	if len(outside) != 0 {
		t.Fatalf("expected no overlap, got %+v", outside)
	}
	if err := s.DeleteActivity("act-1"); err != nil {
		t.Fatal(err)
	}
	sessions, _ = s.ListActivity(now.Add(-time.Hour).Format(time.RFC3339), now.Format(time.RFC3339))
	if len(sessions) != 0 {
		t.Fatalf("expected deleted session to be gone, got %+v", sessions)
	}
}

func TestActivityRejectsBadInput(t *testing.T) {
	s := testStore(t)
	now := time.Now().UTC()
	cases := []ActivitySession{
		{ID: "bad id", StartUTC: now.Format(time.RFC3339), EndUTC: now.Format(time.RFC3339)},
		{ID: "a", StartUTC: now.Format(time.RFC3339), EndUTC: now.Add(-time.Minute).Format(time.RFC3339)},
		{ID: "b", StartUTC: now.Add(-30 * time.Hour).Format(time.RFC3339), EndUTC: now.Format(time.RFC3339)},
		{ID: "c", StartUTC: now.Format(time.RFC3339), EndUTC: now.Add(time.Hour).Format(time.RFC3339)},
		{ID: "d", StartUTC: "yesterday", EndUTC: now.Format(time.RFC3339)},
	}
	for _, input := range cases {
		if err := s.RecordActivity(input); err == nil {
			t.Fatalf("expected %+v to be rejected", input)
		}
	}
}

func TestIntervalReminderSettings(t *testing.T) {
	s := testStore(t)
	settings := s.settings()
	if len(settings.IntervalReminders) != 1 || settings.IntervalReminders[0].IntervalMinutes != 20 || !settings.IntervalReminders[0].Enabled {
		t.Fatalf("unexpected default reminders: %+v", settings.IntervalReminders)
	}
	if !settings.HideAlertsFromCapture || !settings.ActivityTrackingEnabled || settings.ActivityIdleMinutes != 10 {
		t.Fatalf("unexpected defaults: %+v", settings)
	}
	reminders := []any{
		map[string]any{"id": "water", "title": "Drink water", "intervalMinutes": 60, "enabled": true, "activeStart": "09:00", "activeEnd": "18:00", "days": []int{1, 2, 2, 9}},
	}
	if err := s.UpdateSettings(map[string]any{"intervalReminders": reminders, "activityIdleMinutes": 15, "hideAlertsFromCapture": false}); err != nil {
		t.Fatal(err)
	}
	settings = s.settings()
	if len(settings.IntervalReminders) != 1 || settings.IntervalReminders[0].ID != "water" || len(settings.IntervalReminders[0].Days) != 2 {
		t.Fatalf("unexpected reminders: %+v", settings.IntervalReminders)
	}
	if settings.ActivityIdleMinutes != 15 || settings.HideAlertsFromCapture {
		t.Fatalf("settings not saved: %+v", settings)
	}
	// An empty list is allowed: the user removed every reminder.
	if err := s.UpdateSettings(map[string]any{"intervalReminders": []any{}}); err != nil {
		t.Fatal(err)
	}
	if got := s.settings().IntervalReminders; len(got) != 0 {
		t.Fatalf("expected no reminders, got %+v", got)
	}
	bad := []any{map[string]any{"id": "x", "title": "X", "intervalMinutes": 0}}
	if err := s.UpdateSettings(map[string]any{"intervalReminders": bad}); err == nil {
		t.Fatal("expected zero interval to be rejected")
	}
	badRange := []any{map[string]any{"id": "x", "title": "X", "intervalMinutes": 10, "maxIntervalMinutes": 10}}
	if err := s.UpdateSettings(map[string]any{"intervalReminders": badRange}); err == nil {
		t.Fatal("expected a random range that does not end after the interval to be rejected")
	}
	random := []any{map[string]any{"id": "x", "title": "X", "intervalMinutes": 10, "maxIntervalMinutes": 25}}
	if err := s.UpdateSettings(map[string]any{"intervalReminders": random}); err != nil {
		t.Fatal(err)
	}
	if got := s.settings().IntervalReminders; len(got) != 1 || got[0].MaxIntervalMinutes != 25 {
		t.Fatalf("unexpected random reminder: %+v", got)
	}
	badTime := []any{map[string]any{"id": "x", "title": "X", "intervalMinutes": 5, "activeStart": "25:00"}}
	if err := s.UpdateSettings(map[string]any{"intervalReminders": badTime}); err == nil {
		t.Fatal("expected bad time to be rejected")
	}
}

func TestRichTextToPlain(t *testing.T) {
	cases := map[string]string{
		"plain text\nline two":                            "plain text\nline two",
		"<p>Hello <strong>world</strong> &amp; more</p>":  "Hello world & more",
		"<ul><li><p>One</p></li><li><p>Two</p></li></ul>": "• One\n• Two",
		`<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>Done</p></li><li data-checked="false"><p>Todo</p></li></ul>`: "[x] Done\n[ ] Todo",
		"":        "",
		"<p></p>": "",
		"a<br>b":  "a\nb",
	}
	for input, want := range cases {
		if got := RichTextToPlain(input); got != want {
			t.Fatalf("RichTextToPlain(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestPeriodReminderBodyUsesPlainText(t *testing.T) {
	body := periodReminderBody("Work", "", "", `<p>Review <strong>design</strong></p><ul><li><p>mockups</p></li><li><p>copy</p></li></ul>`, "<p>Bring &amp; share notes</p>", 2)
	want := "Time period started\nCategory: Work\nLinked tasks: 2\n\nReview design\n\n• mockups\n• copy\n\nNotes: Bring & share notes"
	if body != want {
		t.Fatalf("got %q\nwant %q", body, want)
	}
	// Older periods hold plain text and an empty editor stores nothing.
	if got := periodReminderBody("", "", "", "Plain line", "<p></p>", 0); got != "Time period started\nLinked tasks: 0\n\nPlain line" {
		t.Fatalf("got %q", got)
	}
}
