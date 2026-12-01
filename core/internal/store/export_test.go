package store

import (
	"database/sql"
	"encoding/csv"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestExportWritesToChosenDestination(t *testing.T) {
	s := testStore(t)
	content := "<p>Ship <strong>it</strong></p>"
	if _, err := s.CreateTask(CreateTaskInput{Title: "Release", Content: &content}); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	target := filepath.Join(dir, "My export.json")
	if err := os.WriteFile(target, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	path, err := s.ExportData("json", target, "")
	if err != nil {
		t.Fatal(err)
	}
	if path != target {
		t.Fatalf("path=%s want %s", path, target)
	}
	data, _ := os.ReadFile(target)
	if !strings.Contains(string(data), `"Release"`) {
		t.Fatalf("existing file was not replaced with the export: %.80s", data)
	}

	csvPath := filepath.Join(dir, "tasks.csv")
	if _, err := s.ExportData("csv", csvPath, ""); err != nil {
		t.Fatal(err)
	}
	file, _ := os.Open(csvPath)
	rows, err := csv.NewReader(file).ReadAll()
	file.Close()
	if err != nil {
		t.Fatal(err)
	}
	if rows[0][6] != "content" {
		t.Fatalf("unexpected csv header: %v", rows[0])
	}
	found := false
	for _, row := range rows[1:] {
		if row[2] == "Release" {
			found = true
			if row[6] != "Ship it" {
				t.Fatalf("rich text content not converted to plain text: %q", row[6])
			}
		}
	}
	if !found {
		t.Fatal("task missing from csv export")
	}

	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".tmp") {
			t.Fatalf("temporary file left behind: %s", entry.Name())
		}
	}
}

func TestExportRejectsBadDestinations(t *testing.T) {
	s := testStore(t)
	dir := t.TempDir()
	cases := []string{
		"relative.json",
		filepath.Join(dir, "wrong-extension.txt"),
		filepath.Join(dir, "missing-folder", "export.json"),
		dir + string(os.PathSeparator) + "has\x00null.json",
	}
	for _, destination := range cases {
		if _, err := s.ExportData("json", destination, ""); err == nil {
			t.Fatalf("expected %q to be rejected", destination)
		}
	}
	if _, err := s.BackupDatabase(filepath.Join(dir, "backup.json"), ""); err == nil {
		t.Fatal("expected a non-.db backup destination to be rejected")
	}
	if err := os.Mkdir(filepath.Join(dir, "folder.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ExportData("json", filepath.Join(dir, "folder.json"), ""); err == nil {
		t.Fatal("expected a folder destination to be rejected")
	}
}

func TestBackupIsAConsistentOpenableDatabase(t *testing.T) {
	s := testStore(t)
	if _, err := s.CreateTask(CreateTaskInput{Title: "Keep me"}); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	target := filepath.Join(dir, "TT Manager backup.db")
	for i := 0; i < 2; i++ { // the second run overwrites the first
		path, err := s.BackupDatabase(target, "")
		if err != nil {
			t.Fatal(err)
		}
		if path != target {
			t.Fatalf("path=%s want %s", path, target)
		}
	}
	db, err := sql.Open("sqlite", target)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM tasks WHERE title='Keep me'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("backup has %d matching tasks, want 1", count)
	}

	fallback, err := s.BackupDatabase("", filepath.Join(dir, "auto"))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(fallback) != filepath.Join(dir, "auto") || filepath.Ext(fallback) != ".db" {
		t.Fatalf("unexpected fallback path %s", fallback)
	}
}
