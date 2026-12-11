package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Transcript is one stretch of speech turned into text: a live session from
// the microphone or the computer's sound, or a recording that was read.
type Transcript struct {
	ID           string  `json:"id"`
	Title        string  `json:"title"`
	Source       string  `json:"source"` // "mic", "system", "both" or "file"
	Language     string  `json:"language"`
	StartedAtUTC string  `json:"startedAtUtc"`
	EndedAtUTC   *string `json:"endedAtUtc"` // nil while the session is still running
	UpdatedAtUTC string  `json:"updatedAtUtc"`
	SegmentCount int     `json:"segmentCount"`
	// Preview is the start of the text, for lists.
	Preview  string              `json:"preview"`
	Segments []TranscriptSegment `json:"segments,omitempty"`
}

// TranscriptSegment is one spoken phrase.
type TranscriptSegment struct {
	ID    int64  `json:"id"`
	AtUTC string `json:"atUtc"`
	// OffsetMs is where the phrase starts in a recording; 0 for live speech.
	OffsetMs int64  `json:"offsetMs"`
	Text     string `json:"text"`
}

type TranscriptInput struct {
	Title    string `json:"title"`
	Source   string `json:"source"`
	Language string `json:"language"`
}

type TranscriptSegmentInput struct {
	ID       string `json:"id"`
	Text     string `json:"text"`
	OffsetMs int64  `json:"offsetMs"`
}

const (
	maxTranscriptTitle   = 200
	maxTranscriptSegment = 4000
	transcriptPreviewLen = 160
)

var transcriptSources = map[string]bool{"mic": true, "system": true, "both": true, "file": true}

func (s *Store) migrateTranscripts() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS transcripts(id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'mic', language TEXT NOT NULL DEFAULT '', started_at_utc TEXT NOT NULL, ended_at_utc TEXT, updated_at_utc TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS transcript_segments(id INTEGER PRIMARY KEY AUTOINCREMENT, transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE, at_utc TEXT NOT NULL, offset_ms INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL)`,
		`CREATE INDEX IF NOT EXISTS idx_transcript_segments_owner ON transcript_segments(transcript_id, id)`,
		`CREATE INDEX IF NOT EXISTS idx_transcripts_started ON transcripts(started_at_utc)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

const transcriptColumns = `t.id,t.title,t.source,t.language,t.started_at_utc,t.ended_at_utc,t.updated_at_utc,
	(SELECT COUNT(*) FROM transcript_segments g WHERE g.transcript_id=t.id),
	COALESCE((SELECT substr(group_concat(text, ' '), 1, 400) FROM (SELECT text FROM transcript_segments g WHERE g.transcript_id=t.id ORDER BY g.id LIMIT 6)), '')`

func scanTranscript(row rowScanner) (Transcript, error) {
	var item Transcript
	var ended sql.NullString
	err := row.Scan(&item.ID, &item.Title, &item.Source, &item.Language, &item.StartedAtUTC, &ended, &item.UpdatedAtUTC, &item.SegmentCount, &item.Preview)
	if ended.Valid {
		item.EndedAtUTC = &ended.String
	}
	if preview := []rune(item.Preview); len(preview) > transcriptPreviewLen {
		item.Preview = strings.TrimSpace(string(preview[:transcriptPreviewLen])) + "…"
	}
	return item, err
}

// ListTranscripts returns the transcripts, newest first, without their text.
// A query keeps those whose title or text contains it.
func (s *Store) ListTranscripts(query string) ([]Transcript, error) {
	// A session that never got an end (the app was closed mid-way) is closed at its last change.
	if _, err := s.db.Exec(`UPDATE transcripts SET ended_at_utc=updated_at_utc WHERE ended_at_utc IS NULL AND updated_at_utc < ?`, time.Now().UTC().Add(-12*time.Hour).Format(time.RFC3339Nano)); err != nil {
		return nil, err
	}
	sqlText := `SELECT ` + transcriptColumns + ` FROM transcripts t`
	args := []any{}
	if query = strings.TrimSpace(query); query != "" {
		like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(query) + "%"
		sqlText += ` WHERE t.title LIKE ? ESCAPE '\' OR EXISTS (SELECT 1 FROM transcript_segments g WHERE g.transcript_id=t.id AND g.text LIKE ? ESCAPE '\')`
		args = append(args, like, like)
	}
	rows, err := s.db.Query(sqlText+` ORDER BY t.started_at_utc DESC, t.id DESC LIMIT 500`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Transcript{}
	for rows.Next() {
		item, err := scanTranscript(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// GetTranscript returns one transcript with all its text.
func (s *Store) GetTranscript(id string) (Transcript, error) {
	item, err := scanTranscript(s.db.QueryRow(`SELECT `+transcriptColumns+` FROM transcripts t WHERE t.id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Transcript{}, errors.New("that transcript no longer exists")
	}
	if err != nil {
		return Transcript{}, err
	}
	rows, err := s.db.Query(`SELECT id,at_utc,offset_ms,text FROM transcript_segments WHERE transcript_id=? ORDER BY id`, id)
	if err != nil {
		return Transcript{}, err
	}
	defer rows.Close()
	item.Segments = []TranscriptSegment{}
	for rows.Next() {
		var segment TranscriptSegment
		if err := rows.Scan(&segment.ID, &segment.AtUTC, &segment.OffsetMs, &segment.Text); err != nil {
			return Transcript{}, err
		}
		item.Segments = append(item.Segments, segment)
	}
	return item, rows.Err()
}

func (s *Store) CreateTranscript(input TranscriptInput) (Transcript, error) {
	if !transcriptSources[input.Source] {
		input.Source = "mic"
	}
	title := strings.TrimSpace(input.Title)
	if len(title) > maxTranscriptTitle {
		title = title[:maxTranscriptTitle]
	}
	language := strings.TrimSpace(input.Language)
	if len(language) > 24 {
		language = ""
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	id := newID("transcript")
	if _, err := s.db.Exec(`INSERT INTO transcripts(id,title,source,language,started_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?)`, id, title, input.Source, language, now, now); err != nil {
		return Transcript{}, err
	}
	return s.GetTranscript(id)
}

// AppendTranscriptSegment adds a phrase to a transcript.
func (s *Store) AppendTranscriptSegment(input TranscriptSegmentInput) (TranscriptSegment, error) {
	text := strings.TrimSpace(input.Text)
	if text == "" {
		return TranscriptSegment{}, errors.New("there is no text to add")
	}
	if len(text) > maxTranscriptSegment {
		text = text[:maxTranscriptSegment]
	}
	if input.OffsetMs < 0 {
		input.OffsetMs = 0
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	tx, err := s.db.Begin()
	if err != nil {
		return TranscriptSegment{}, err
	}
	defer tx.Rollback()
	updated, err := tx.Exec(`UPDATE transcripts SET updated_at_utc=? WHERE id=?`, now, input.ID)
	if err != nil {
		return TranscriptSegment{}, err
	}
	if count, _ := updated.RowsAffected(); count == 0 {
		return TranscriptSegment{}, errors.New("that transcript no longer exists")
	}
	result, err := tx.Exec(`INSERT INTO transcript_segments(transcript_id,at_utc,offset_ms,text) VALUES(?,?,?,?)`, input.ID, now, input.OffsetMs, text)
	if err != nil {
		return TranscriptSegment{}, err
	}
	id, _ := result.LastInsertId()
	return TranscriptSegment{ID: id, AtUTC: now, OffsetMs: input.OffsetMs, Text: text}, tx.Commit()
}

// EndTranscript closes a session. One that never got any text is removed instead.
func (s *Store) EndTranscript(id string) error {
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM transcript_segments WHERE transcript_id=?`, id).Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		return s.DeleteTranscript(id)
	}
	_, err := s.db.Exec(`UPDATE transcripts SET ended_at_utc=COALESCE(ended_at_utc, ?) WHERE id=?`, time.Now().UTC().Format(time.RFC3339Nano), id)
	return err
}

func (s *Store) RenameTranscript(id, title string) (Transcript, error) {
	title = strings.TrimSpace(title)
	if len(title) > maxTranscriptTitle {
		title = title[:maxTranscriptTitle]
	}
	if _, err := s.db.Exec(`UPDATE transcripts SET title=? WHERE id=?`, title, id); err != nil {
		return Transcript{}, err
	}
	return s.GetTranscript(id)
}

func (s *Store) DeleteTranscript(id string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM transcript_segments WHERE transcript_id=?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM transcripts WHERE id=?`, id); err != nil {
		return err
	}
	return tx.Commit()
}
