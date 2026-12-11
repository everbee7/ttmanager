package store

import "testing"

func TestPlanItems(t *testing.T) {
	s := testStore(t)
	// 2026-12-07 is a Monday.
	goal, err := s.CreatePlanItem(PlanItemInput{Scope: "week", Date: "2026-12-07", Text: "  Ship the report  "})
	if err != nil {
		t.Fatal(err)
	}
	if goal.Text != "Ship the report" || goal.Done || goal.Position != 1 {
		t.Fatalf("unexpected weekly item: %+v", goal)
	}
	if _, err := s.CreatePlanItem(PlanItemInput{Scope: "week", Date: "2026-12-08", Text: "x"}); err == nil {
		t.Fatal("a weekly plan must start on a Monday")
	}
	if _, err := s.CreatePlanItem(PlanItemInput{Scope: "week", Date: "2026-12-07", Text: "x", StartTime: "09:00"}); err == nil {
		t.Fatal("a weekly item must not take a time period")
	}
	for _, bad := range []PlanItemInput{
		{Scope: "day", Date: "2026-12-10", Text: ""},
		{Scope: "day", Date: "2026-13-40", Text: "x"},
		{Scope: "month", Date: "2026-12-10", Text: "x"},
		{Scope: "day", Date: "2026-12-10", Text: "x", EndTime: "10:00"},
		{Scope: "day", Date: "2026-12-10", Text: "x", StartTime: "10:00", EndTime: "09:00"},
		{Scope: "day", Date: "2026-12-10", Text: "x", StartTime: "25:00"},
	} {
		if _, err := s.CreatePlanItem(bad); err == nil {
			t.Fatalf("expected %+v to be rejected", bad)
		}
	}
	first, err := s.CreatePlanItem(PlanItemInput{Scope: "day", Date: "2026-12-10", Text: "Write", StartTime: "09:00", EndTime: "10:30"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.CreatePlanItem(PlanItemInput{Scope: "day", Date: "2026-12-10", Text: "Review"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Position != 1 || second.Position != 2 || first.StartTime != "09:00" || first.EndTime != "10:30" {
		t.Fatalf("unexpected daily items: %+v %+v", first, second)
	}

	done := true
	updated, err := s.UpdatePlanItem(PlanItemPatch{ID: first.ID, Done: &done})
	if err != nil {
		t.Fatal(err)
	}
	if !updated.Done || updated.DoneAtUTC == nil || updated.StartTime != "09:00" {
		t.Fatalf("done did not stick: %+v", updated)
	}
	badEnd := "08:00"
	if _, err := s.UpdatePlanItem(PlanItemPatch{ID: first.ID, EndTime: &badEnd}); err == nil {
		t.Fatal("an end before the start must be rejected")
	}
	tomorrow := "2026-12-11"
	moved, err := s.UpdatePlanItem(PlanItemPatch{ID: second.ID, Date: &tomorrow})
	if err != nil {
		t.Fatal(err)
	}
	if moved.Date != tomorrow || moved.Position != 1 {
		t.Fatalf("unexpected moved item: %+v", moved)
	}

	week, err := s.ListPlanItems("2026-12-07", "2026-12-13")
	if err != nil {
		t.Fatal(err)
	}
	if len(week) != 3 || week[0].ID != goal.ID || week[1].ID != first.ID || week[2].ID != second.ID {
		t.Fatalf("unexpected week listing: %+v", week)
	}
	if day, _ := s.ListPlanItems("2026-12-11", "2026-12-11"); len(day) != 1 {
		t.Fatalf("unexpected day listing: %+v", day)
	}
	if err := s.DeletePlanItem(goal.ID); err != nil {
		t.Fatal(err)
	}
	if all, _ := s.ListPlanItems("", ""); len(all) != 2 {
		t.Fatalf("unexpected log: %+v", all)
	}
	if err := s.ClearData(); err != nil {
		t.Fatal(err)
	}
	if all, _ := s.ListPlanItems("", ""); len(all) != 0 {
		t.Fatalf("clearing data left plans behind: %+v", all)
	}
}
