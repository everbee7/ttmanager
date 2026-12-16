package store

import (
	"strings"
	"testing"
	"time"
)

func TestNotesLifecycle(t *testing.T) {
	s := testStore(t)
	first, err := s.CreateNote(NoteInput{Content: "<p>Buy milk</p>", Color: "nope"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Color != "yellow" || first.Sticky || first.HasBounds || first.OnTop {
		t.Fatalf("unexpected defaults: %+v", first)
	}
	time.Sleep(5 * time.Millisecond)
	second, err := s.CreateNote(NoteInput{Content: "<p>Call Sam</p>", Color: "blue", Sticky: true})
	if err != nil {
		t.Fatal(err)
	}

	notes, err := s.ListNotes(false)
	if err != nil || len(notes) != 2 || notes[0].ID != second.ID {
		t.Fatalf("newest note should be first: %+v, %v", notes, err)
	}

	// Pinning moves a note to the top without counting as an edit.
	yes := true
	pinned, err := s.UpdateNote(NotePatch{ID: first.ID, Pinned: &yes})
	if err != nil || pinned.UpdatedAtUTC != first.UpdatedAtUTC {
		t.Fatalf("pinning must not change the edit time: %+v, %v", pinned, err)
	}
	if notes, _ = s.ListNotes(false); notes[0].ID != first.ID {
		t.Fatalf("pinned note should be first: %+v", notes)
	}

	// Moving the desktop window is not an edit either, and is remembered.
	moved, err := s.UpdateNote(NotePatch{ID: second.ID, Bounds: &struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	}{X: -1200, Y: 40, Width: 300, Height: 260}})
	if err != nil || !moved.HasBounds || moved.X != -1200 || moved.Width != 300 || moved.UpdatedAtUTC != second.UpdatedAtUTC {
		t.Fatalf("bounds not saved as expected: %+v, %v", moved, err)
	}

	time.Sleep(5 * time.Millisecond)
	text := "<p>Call Sam today</p>"
	edited, err := s.UpdateNote(NotePatch{ID: second.ID, Content: &text})
	if err != nil || edited.Content != text || edited.UpdatedAtUTC == second.UpdatedAtUTC {
		t.Fatalf("editing must update the text and time: %+v, %v", edited, err)
	}

	// Trash, restore, purge.
	if err := s.DeleteNote(second.ID); err != nil {
		t.Fatal(err)
	}
	if notes, _ = s.ListNotes(false); len(notes) != 1 {
		t.Fatalf("deleted note still listed: %+v", notes)
	}
	trash, _ := s.ListNotes(true)
	if len(trash) != 1 || trash[0].Sticky || trash[0].DeletedAtUTC == nil {
		t.Fatalf("trash should hold the note, off the desktop: %+v", trash)
	}
	restored, err := s.RestoreNote(second.ID)
	if err != nil || restored.DeletedAtUTC != nil || restored.Content != text {
		t.Fatalf("restore failed: %+v, %v", restored, err)
	}
	if err := s.DeleteNote(first.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.EmptyNoteTrash(); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetNote(first.ID); err == nil {
		t.Fatal("emptying the trash should remove the note for good")
	}
	if err := s.PurgeNote(second.ID); err != nil {
		t.Fatal(err)
	}
	if notes, _ = s.ListNotes(false); len(notes) != 0 {
		t.Fatalf("expected no notes left: %+v", notes)
	}
}

func TestNotesTrashExpiresAndLimits(t *testing.T) {
	s := testStore(t)
	old, _ := s.CreateNote(NoteInput{Content: "<p>old</p>"})
	recent, _ := s.CreateNote(NoteInput{Content: "<p>recent</p>"})
	_ = s.DeleteNote(old.ID)
	_ = s.DeleteNote(recent.ID)
	longAgo := time.Now().UTC().AddDate(0, 0, -31).Format(time.RFC3339)
	if _, err := s.db.Exec(`UPDATE notes SET deleted_at_utc=? WHERE id=?`, longAgo, old.ID); err != nil {
		t.Fatal(err)
	}
	trash, err := s.ListNotes(true)
	if err != nil || len(trash) != 1 || trash[0].ID != recent.ID {
		t.Fatalf("only the recent note should remain in the trash: %+v, %v", trash, err)
	}

	if _, err := s.CreateNote(NoteInput{Content: strings.Repeat("x", maxNoteContent+1)}); err == nil {
		t.Fatal("an oversized note should be rejected")
	}
	if _, err := s.UpdateNote(NotePatch{ID: "missing"}); err == nil {
		t.Fatal("updating a missing note should fail")
	}
	for content, want := range map[string]bool{"": true, "<p></p>": true, "<p>  </p><p><br></p>": true, "<p>x</p>": false, "plain": false} {
		if got := NoteIsEmpty(content); got != want {
			t.Fatalf("NoteIsEmpty(%q) = %v, want %v", content, got, want)
		}
	}
}

func TestWindowToolsUpgradeAddsNoteHotkeys(t *testing.T) {
	// Saved by the previous release (version 2), with one screen tool cleared on purpose.
	v2 := parseWindowTools(`{"version":2,"enabled":true,"opacityStep":10,"hotkeys":{"pin":"Ctrl+Alt+T","colorPick":"","clipHistory":"Ctrl+Alt+N"},"colorFormat":"rgb","hideFromCapture":false,"clipboardHistory":false}`)
	if v2.Version != windowToolsVersion || v2.Hotkeys.ToggleNotes != "" || v2.Hotkeys.ShowNotes != "Alt+S" || v2.Hotkeys.HideNotes != "Alt+H" {
		t.Fatalf("note hotkeys not added: %+v", v2)
	}
	if v2.Hotkeys.LockApp != "Ctrl+Alt+K" {
		t.Fatalf("lock hotkey not added: %+v", v2)
	}
	// Saved by the release before the lock shortcut, with a recording shortcut cleared on purpose.
	v5 := parseWindowTools(`{"version":5,"enabled":true,"opacityStep":10,"hotkeys":{"pin":"Ctrl+Alt+T","recordScreen":""},"colorFormat":"hex"}`)
	if v5.Hotkeys.LockApp != "Ctrl+Alt+K" || v5.Hotkeys.RecordScreen != "" {
		t.Fatalf("version 5 settings: want the lock hotkey added and the cleared one left alone: %+v", v5.Hotkeys)
	}
	// Saved by the release before show and hide got a shortcut each: a toggle the user moved is kept, and a taken key is not given twice.
	v6 := parseWindowTools(`{"version":6,"enabled":true,"opacityStep":10,"hotkeys":{"toggleNotes":"Ctrl+Alt+Y","pin":"Alt+S"},"colorFormat":"hex"}`)
	if v6.Hotkeys.ToggleNotes != "Ctrl+Alt+Y" || v6.Hotkeys.ShowNotes != "" || v6.Hotkeys.HideNotes != "Alt+H" {
		t.Fatalf("version 6 settings: %+v", v6.Hotkeys)
	}
	custom, err := testStore(t).CreateNote(NoteInput{Content: "<p>x</p>", Color: "#12abEF"})
	if err != nil || custom.Color != "#12abEF" || validNoteColor("#12abE") || validNoteColor("#12abEG") || !validNoteColor("teal") {
		t.Fatalf("custom colour: %+v %v", custom, err)
	}
	if v2.Hotkeys.NewNote != "" {
		t.Fatalf("a default that is already taken must stay unassigned, got %q", v2.Hotkeys.NewNote)
	}
	if v2.Hotkeys.ColorPick != "" || v2.HideFromCapture || v2.ClipboardHistory || v2.ColorFormat != "rgb" {
		t.Fatalf("version 2 choices must be kept: %+v", v2)
	}
}

func TestNoteTitleLabelsAndRollUp(t *testing.T) {
	s := testStore(t)
	labels, err := s.ListNoteLabels()
	if err != nil || len(labels) != len(starterLabels) || labels[0].Name != "To do" {
		t.Fatalf("a new store starts with the starter labels: %+v, %v", labels, err)
	}
	todo, done := labels[0].ID, labels[1].ID

	note, err := s.CreateNote(NoteInput{Title: "  Reply   to Sam ", Content: "<p>Hi</p>", Labels: []string{todo, todo, "bad,id", done}})
	if err != nil {
		t.Fatal(err)
	}
	if note.Title != "Reply to Sam" || len(note.Labels) != 2 || note.Labels[0] != todo || note.Labels[1] != done || note.Collapsed {
		t.Fatalf("unexpected note: %+v", note)
	}

	// Labelling and rolling up are not edits; a new title is.
	yes := true
	only := []string{done}
	same, err := s.UpdateNote(NotePatch{ID: note.ID, Labels: &only, Collapsed: &yes})
	if err != nil || same.UpdatedAtUTC != note.UpdatedAtUTC || len(same.Labels) != 1 || !same.Collapsed {
		t.Fatalf("labels and roll-up must not change the edit time: %+v, %v", same, err)
	}
	time.Sleep(5 * time.Millisecond)
	title := "Reply to Sam today"
	renamed, err := s.UpdateNote(NotePatch{ID: note.ID, Title: &title})
	if err != nil || renamed.Title != title || renamed.UpdatedAtUTC == note.UpdatedAtUTC {
		t.Fatalf("a new title is an edit: %+v, %v", renamed, err)
	}

	// Labels: made, renamed, never two with one name, and gone from the notes when deleted.
	own, err := s.SaveNoteLabel(NoteLabel{Name: " Email   template 2 ", Color: "nope"})
	if err != nil || own.Name != "Email template 2" || own.Color != "gray" || own.ID == "" {
		t.Fatalf("unexpected label: %+v, %v", own, err)
	}
	if _, err := s.SaveNoteLabel(NoteLabel{Name: "to DO"}); err == nil {
		t.Fatal("two labels with the same name must be refused")
	}
	if recoloured, err := s.SaveNoteLabel(NoteLabel{ID: own.ID, Name: "Templates", Color: "pink"}); err != nil || recoloured.Name != "Templates" || recoloured.Color != "pink" {
		t.Fatalf("rename failed: %+v, %v", recoloured, err)
	}
	both := []string{todo, done, own.ID}
	if _, err := s.UpdateNote(NotePatch{ID: note.ID, Labels: &both}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteNoteLabel(done); err != nil {
		t.Fatal(err)
	}
	after, _ := s.GetNote(note.ID)
	if len(after.Labels) != 2 || after.Labels[0] != todo || after.Labels[1] != own.ID {
		t.Fatalf("the deleted label should be off the note, the others kept: %+v", after.Labels)
	}
	if labels, _ = s.ListNoteLabels(); len(labels) != len(starterLabels) {
		t.Fatalf("one label deleted, one made: %+v", labels)
	}
	// Starter labels that were deleted do not come back when the store is opened again.
	if err := s.migrateNotes(); err != nil {
		t.Fatal(err)
	}
	if labels, _ = s.ListNoteLabels(); len(labels) != len(starterLabels) {
		t.Fatalf("migrating again must not add labels: %+v", labels)
	}
}
