package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Note is a free-form note. It can also be "stuck" on the desktop as a small
// window; the window's place and size are kept so it comes back where it was.
type Note struct {
	ID      string `json:"id"`
	Content string `json:"content"` // HTML from the rich text editor
	Color   string `json:"color"`
	Pinned  bool   `json:"pinned"` // listed first
	Sticky  bool   `json:"sticky"` // shown as a desktop window
	OnTop   bool   `json:"onTop"`  // the desktop window stays above other windows
	// Desktop window bounds; HasBounds is false until the window was placed once.
	HasBounds    bool    `json:"hasBounds"`
	X            int     `json:"x"`
	Y            int     `json:"y"`
	Width        int     `json:"width"`
	Height       int     `json:"height"`
	CreatedAtUTC string  `json:"createdAtUtc"`
	UpdatedAtUTC string  `json:"updatedAtUtc"`
	DeletedAtUTC *string `json:"deletedAtUtc"` // set while the note is in the trash
}

// NoteInput creates a note. Zero values mean "use the default".
type NoteInput struct {
	Content string `json:"content"`
	Color   string `json:"color"`
	Sticky  bool   `json:"sticky"`
	Bounds  *struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"bounds"`
}

// NotePatch changes only the fields that are set.
type NotePatch struct {
	ID      string  `json:"id"`
	Content *string `json:"content"`
	Color   *string `json:"color"`
	Pinned  *bool   `json:"pinned"`
	Sticky  *bool   `json:"sticky"`
	OnTop   *bool   `json:"onTop"`
	Bounds  *struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"bounds"`
}

const (
	maxNoteContent   = 1 << 20
	noteTrashDays    = 30
	defaultNoteColor = "yellow"
)

var noteColors = map[string]bool{"yellow": true, "green": true, "blue": true, "pink": true, "purple": true, "gray": true}

func (s *Store) migrateNotes() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'yellow', pinned INTEGER NOT NULL DEFAULT 0, sticky INTEGER NOT NULL DEFAULT 0, on_top INTEGER NOT NULL DEFAULT 1, has_bounds INTEGER NOT NULL DEFAULT 0, x INTEGER NOT NULL DEFAULT 0, y INTEGER NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL, deleted_at_utc TEXT)`,
		`CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at_utc)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

const noteColumns = `id,content,color,pinned,sticky,on_top,has_bounds,x,y,width,height,created_at_utc,updated_at_utc,deleted_at_utc`

type rowScanner interface{ Scan(dest ...any) error }

func scanNote(row rowScanner) (Note, error) {
	var note Note
	var deleted sql.NullString
	err := row.Scan(&note.ID, &note.Content, &note.Color, &note.Pinned, &note.Sticky, &note.OnTop, &note.HasBounds, &note.X, &note.Y, &note.Width, &note.Height, &note.CreatedAtUTC, &note.UpdatedAtUTC, &deleted)
	if deleted.Valid {
		note.DeletedAtUTC = &deleted.String
	}
	return note, err
}

// ListNotes returns notes, pinned first and then most recently changed.
// With trashed it returns the trash instead. Notes that have been in the
// trash for more than 30 days are removed for good along the way.
func (s *Store) ListNotes(trashed bool) ([]Note, error) {
	cutoff := time.Now().UTC().AddDate(0, 0, -noteTrashDays).Format(time.RFC3339)
	if _, err := s.db.Exec(`DELETE FROM notes WHERE deleted_at_utc IS NOT NULL AND deleted_at_utc < ?`, cutoff); err != nil {
		return nil, err
	}
	query := `SELECT ` + noteColumns + ` FROM notes WHERE deleted_at_utc IS NULL ORDER BY pinned DESC, updated_at_utc DESC, id`
	if trashed {
		query = `SELECT ` + noteColumns + ` FROM notes WHERE deleted_at_utc IS NOT NULL ORDER BY deleted_at_utc DESC, id`
	}
	rows, err := s.db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	notes := []Note{}
	for rows.Next() {
		note, err := scanNote(rows)
		if err != nil {
			return nil, err
		}
		notes = append(notes, note)
	}
	return notes, rows.Err()
}

func (s *Store) GetNote(id string) (Note, error) {
	note, err := scanNote(s.db.QueryRow(`SELECT `+noteColumns+` FROM notes WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, errors.New("that note no longer exists")
	}
	return note, err
}

func (s *Store) CreateNote(input NoteInput) (Note, error) {
	if len(input.Content) > maxNoteContent {
		return Note{}, errors.New("the note is too long")
	}
	color := input.Color
	if !noteColors[color] {
		color = defaultNoteColor
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	id := newID("note")
	hasBounds, x, y, width, height := false, 0, 0, 0, 0
	if input.Bounds != nil && input.Bounds.Width > 0 && input.Bounds.Height > 0 {
		hasBounds, x, y, width, height = true, input.Bounds.X, input.Bounds.Y, input.Bounds.Width, input.Bounds.Height
	}
	_, err := s.db.Exec(`INSERT INTO notes(id,content,color,pinned,sticky,on_top,has_bounds,x,y,width,height,created_at_utc,updated_at_utc) VALUES(?,?,?,0,?,1,?,?,?,?,?,?,?)`,
		id, input.Content, color, input.Sticky, hasBounds, x, y, width, height, now, now)
	if err != nil {
		return Note{}, err
	}
	return s.GetNote(id)
}

// UpdateNote applies a patch. Only a change to the text or colour counts as
// editing the note; moving its window or pinning it keeps its place in the list.
//
// Each change writes only its own columns, in one statement: the app, a desktop
// note and its window position all save on their own, often at the same moment,
// and none of them may undo another's change.
func (s *Store) UpdateNote(patch NotePatch) (Note, error) {
	sets := []string{}
	args := []any{}
	if patch.Content != nil {
		if len(*patch.Content) > maxNoteContent {
			return Note{}, errors.New("the note is too long")
		}
		// SQLite reads the old row for every expression, so this compares with the text being replaced.
		sets = append(sets, "updated_at_utc=CASE WHEN content<>? THEN ? ELSE updated_at_utc END", "content=?")
		args = append(args, *patch.Content, time.Now().UTC().Format(time.RFC3339Nano), *patch.Content)
	}
	if patch.Color != nil && noteColors[*patch.Color] {
		sets = append(sets, "color=?")
		args = append(args, *patch.Color)
	}
	if patch.Pinned != nil {
		sets = append(sets, "pinned=?")
		args = append(args, *patch.Pinned)
	}
	if patch.Sticky != nil {
		sets = append(sets, "sticky=?")
		args = append(args, *patch.Sticky)
	}
	if patch.OnTop != nil {
		sets = append(sets, "on_top=?")
		args = append(args, *patch.OnTop)
	}
	if patch.Bounds != nil && patch.Bounds.Width > 0 && patch.Bounds.Height > 0 {
		sets = append(sets, "has_bounds=1", "x=?", "y=?", "width=?", "height=?")
		args = append(args, patch.Bounds.X, patch.Bounds.Y, patch.Bounds.Width, patch.Bounds.Height)
	}
	if len(sets) > 0 {
		if _, err := s.db.Exec("UPDATE notes SET "+strings.Join(sets, ",")+" WHERE id=?", append(args, patch.ID)...); err != nil {
			return Note{}, err
		}
	}
	return s.GetNote(patch.ID)
}

// DeleteNote moves a note to the trash and takes it off the desktop.
func (s *Store) DeleteNote(id string) error {
	_, err := s.db.Exec(`UPDATE notes SET deleted_at_utc=?, sticky=0, pinned=0 WHERE id=? AND deleted_at_utc IS NULL`, time.Now().UTC().Format(time.RFC3339), id)
	return err
}

func (s *Store) RestoreNote(id string) (Note, error) {
	if _, err := s.db.Exec(`UPDATE notes SET deleted_at_utc=NULL WHERE id=?`, id); err != nil {
		return Note{}, err
	}
	return s.GetNote(id)
}

// PurgeNote removes a note for good.
func (s *Store) PurgeNote(id string) error {
	_, err := s.db.Exec(`DELETE FROM notes WHERE id=?`, id)
	return err
}

func (s *Store) EmptyNoteTrash() error {
	_, err := s.db.Exec(`DELETE FROM notes WHERE deleted_at_utc IS NOT NULL`)
	return err
}

// NoteIsEmpty reports whether a note has no visible text, so an untouched
// new note can be dropped instead of cluttering the list.
func NoteIsEmpty(content string) bool {
	return strings.TrimSpace(RichTextToPlain(content)) == ""
}
