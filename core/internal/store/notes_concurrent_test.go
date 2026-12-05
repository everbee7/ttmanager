package store

import (
	"path/filepath"
	"sync"
	"testing"
)

// The app, a desktop note and its window position each save on their own.
// Changes made at the same moment must all survive.
func TestNoteUpdatesDoNotUndoEachOther(t *testing.T) {
	// Opened the way the app opens it, so overlapping writes wait their turn.
	db, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	s := New(db)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	note, err := s.CreateNote(NoteInput{Content: "<p>start</p>", Sticky: true})
	if err != nil {
		t.Fatal(err)
	}
	for round := 0; round < 20; round++ {
		text, color, no, yes := "<p>typed</p>", "blue", false, true
		if _, err := s.UpdateNote(NotePatch{ID: note.ID, Content: strPtr("<p>start</p>"), Color: strPtr("yellow"), Sticky: &yes, OnTop: &yes, Pinned: &no}); err != nil {
			t.Fatal(err)
		}
		patches := []NotePatch{
			{ID: note.ID, Content: &text},
			{ID: note.ID, Color: &color},
			{ID: note.ID, Sticky: &no},
			{ID: note.ID, OnTop: &no},
			{ID: note.ID, Pinned: &yes},
			{ID: note.ID, Bounds: &struct {
				X      int `json:"x"`
				Y      int `json:"y"`
				Width  int `json:"width"`
				Height int `json:"height"`
			}{X: round, Y: 2, Width: 300, Height: 200}},
		}
		var wg sync.WaitGroup
		for _, patch := range patches {
			wg.Add(1)
			go func(patch NotePatch) {
				defer wg.Done()
				if _, err := s.UpdateNote(patch); err != nil {
					t.Error(err)
				}
			}(patch)
		}
		wg.Wait()
		got, err := s.GetNote(note.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Content != text || got.Color != color || got.Sticky || got.OnTop || !got.Pinned || got.X != round || got.Width != 300 {
			t.Fatalf("round %d lost a change: %+v", round, got)
		}
	}
}

func strPtr(value string) *string { return &value }
