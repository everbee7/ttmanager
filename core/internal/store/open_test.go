package store

import (
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// Background writers (work log, settings, reminders) overlap with UI reads.
// None of them may fail with "database is locked".
func TestConcurrentReadsAndWritesDoNotLock(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "with space", "..", "busy test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	s := New(db)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Snapshot(); err != nil { // seeds demo data once, up front
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 200)
	start := time.Now().UTC().Add(-time.Hour)
	for worker := 0; worker < 4; worker++ {
		wg.Add(3)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 12; i++ {
				if err := s.UpdateSettings(map[string]any{"activityIdleMinutes": 5 + i%20}); err != nil {
					errs <- fmt.Errorf("settings: %w", err)
				}
			}
		}(worker)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 12; i++ {
				session := ActivitySession{ID: fmt.Sprintf("act-%d", worker), StartUTC: start.Format(time.RFC3339), EndUTC: start.Add(time.Duration(i+1) * time.Minute).Format(time.RFC3339)}
				if err := s.RecordActivity(session); err != nil {
					errs <- fmt.Errorf("activity: %w", err)
				}
			}
		}(worker)
		go func() {
			defer wg.Done()
			for i := 0; i < 6; i++ {
				if _, err := s.Snapshot(); err != nil {
					errs <- fmt.Errorf("snapshot: %w", err)
				}
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
}
