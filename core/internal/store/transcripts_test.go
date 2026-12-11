package store

import (
	"strings"
	"testing"
)

func TestTranscripts(t *testing.T) {
	s := testStore(t)
	first, err := s.CreateTranscript(TranscriptInput{Source: "mic", Language: "en"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Source != "mic" || first.EndedAtUTC != nil || first.SegmentCount != 0 {
		t.Fatalf("unexpected new transcript: %+v", first)
	}
	if _, err := s.AppendTranscriptSegment(TranscriptSegmentInput{ID: first.ID, Text: "   "}); err == nil {
		t.Fatal("an empty phrase must be rejected")
	}
	if _, err := s.AppendTranscriptSegment(TranscriptSegmentInput{ID: "missing", Text: "x"}); err == nil {
		t.Fatal("a phrase for a missing transcript must be rejected")
	}
	for _, text := range []string{" Hello there. ", "The budget is 50% done.", strings.Repeat("long ", 80)} {
		if _, err := s.AppendTranscriptSegment(TranscriptSegmentInput{ID: first.ID, Text: text}); err != nil {
			t.Fatal(err)
		}
	}
	got, err := s.GetTranscript(first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Segments) != 3 || got.Segments[0].Text != "Hello there." || got.SegmentCount != 3 {
		t.Fatalf("unexpected segments: %+v", got)
	}
	if !strings.HasPrefix(got.Preview, "Hello there. The budget is 50% done. long") || !strings.HasSuffix(got.Preview, "…") {
		t.Fatalf("unexpected preview: %q", got.Preview)
	}

	// An empty session disappears when it ends; one with text is kept and closed.
	empty, _ := s.CreateTranscript(TranscriptInput{Source: "nonsense"})
	if empty.Source != "mic" {
		t.Fatalf("an unknown source must fall back to the microphone: %+v", empty)
	}
	if err := s.EndTranscript(empty.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.EndTranscript(first.ID); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListTranscripts("")
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].ID != first.ID || list[0].EndedAtUTC == nil || list[0].Segments != nil {
		t.Fatalf("unexpected list: %+v", list)
	}

	// Search looks in titles and text; % and _ are plain characters.
	if _, err := s.RenameTranscript(first.ID, "  Stand-up  "); err != nil {
		t.Fatal(err)
	}
	for query, want := range map[string]int{"stand": 1, "budget": 1, "50%": 1, "5_%": 0, "nothing": 0} {
		found, err := s.ListTranscripts(query)
		if err != nil {
			t.Fatal(err)
		}
		if len(found) != want {
			t.Fatalf("search %q: got %d, want %d", query, len(found), want)
		}
	}
	if list, _ := s.ListTranscripts("stand"); list[0].Title != "Stand-up" {
		t.Fatalf("unexpected title: %q", list[0].Title)
	}

	if err := s.DeleteTranscript(first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetTranscript(first.ID); err == nil {
		t.Fatal("a deleted transcript must be gone")
	}
	second, _ := s.CreateTranscript(TranscriptInput{Source: "file", Title: "Recording"})
	if _, err := s.AppendTranscriptSegment(TranscriptSegmentInput{ID: second.ID, Text: "kept", OffsetMs: 1500}); err != nil {
		t.Fatal(err)
	}
	if err := s.ClearData(); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.ListTranscripts(""); len(list) != 0 {
		t.Fatalf("clearing data left transcripts behind: %+v", list)
	}
}
