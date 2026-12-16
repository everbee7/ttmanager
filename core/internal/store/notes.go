package store

import (
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Note is a free-form note. It can also be "stuck" on the desktop as a small
// window; the window's place and size are kept so it comes back where it was.
type Note struct {
	ID      string `json:"id"`
	Title   string `json:"title"`   // optional; without one the first line of the text stands in
	Content string `json:"content"` // HTML from the rich text editor
	Color   string `json:"color"`
	// Ids of the labels on the note ("To do", "Star", ...), in the order they were put on.
	Labels []string `json:"labels"`
	Pinned bool     `json:"pinned"` // listed first
	Sticky bool     `json:"sticky"` // shown as a desktop window
	OnTop  bool     `json:"onTop"`  // the desktop window stays above other windows
	// Rolled up: the desktop window shows only its title bar.
	Collapsed bool `json:"collapsed"`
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
	Title   string   `json:"title"`
	Content string   `json:"content"`
	Color   string   `json:"color"`
	Labels  []string `json:"labels"`
	Sticky  bool     `json:"sticky"`
	Bounds  *struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"bounds"`
}

// NotePatch changes only the fields that are set.
type NotePatch struct {
	ID        string    `json:"id"`
	Title     *string   `json:"title"`
	Content   *string   `json:"content"`
	Color     *string   `json:"color"`
	Labels    *[]string `json:"labels"`
	Pinned    *bool     `json:"pinned"`
	Sticky    *bool     `json:"sticky"`
	OnTop     *bool     `json:"onTop"`
	Collapsed *bool     `json:"collapsed"`
	Bounds    *struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"bounds"`
}

const (
	maxNoteContent   = 1 << 20
	maxNoteTitle     = 200
	maxNoteLabels    = 12
	maxLabels        = 60
	maxLabelName     = 40
	noteTrashDays    = 30
	defaultNoteColor = "yellow"
)

var noteColors = map[string]bool{"yellow": true, "orange": true, "red": true, "pink": true, "purple": true, "blue": true, "teal": true, "green": true, "lime": true, "brown": true, "gray": true, "white": true}

// validNoteColor takes the named papers and any colour of the user's own, written "#rrggbb".
func validNoteColor(color string) bool {
	if noteColors[color] {
		return true
	}
	if len(color) != 7 || color[0] != '#' {
		return false
	}
	for _, c := range color[1:] {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

// NoteLabel is a tag the user puts on notes to sort them: a status such as
// "To do" or "Done", or a kind such as "Email template". The user makes their own.
type NoteLabel struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

var labelColors = map[string]bool{"gray": true, "red": true, "orange": true, "yellow": true, "green": true, "teal": true, "blue": true, "purple": true, "pink": true}

// The labels a new installation starts with.
var starterLabels = []NoteLabel{
	{Name: "To do", Color: "blue"},
	{Name: "Done", Color: "green"},
	{Name: "Star", Color: "yellow"},
	{Name: "Important", Color: "red"},
	{Name: "Email template", Color: "purple"},
	{Name: "Feature", Color: "teal"},
}

func (s *Store) migrateNotes() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'yellow', pinned INTEGER NOT NULL DEFAULT 0, sticky INTEGER NOT NULL DEFAULT 0, on_top INTEGER NOT NULL DEFAULT 1, has_bounds INTEGER NOT NULL DEFAULT 0, x INTEGER NOT NULL DEFAULT 0, y INTEGER NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL, deleted_at_utc TEXT)`,
		`CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at_utc)`,
		`CREATE TABLE IF NOT EXISTS note_labels(id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'gray', position INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS note_label_setup(done INTEGER NOT NULL)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}
	// Columns added after the first version of notes.
	for _, stmt := range []string{
		`ALTER TABLE notes ADD COLUMN title TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE notes ADD COLUMN labels TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE notes ADD COLUMN collapsed INTEGER NOT NULL DEFAULT 0`,
	} {
		if _, err := s.db.Exec(stmt); err != nil && !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
			return err
		}
	}
	// The starter labels are put in once; labels the user deletes afterwards stay deleted.
	var seeded int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM note_label_setup`).Scan(&seeded); err != nil {
		return err
	}
	if seeded == 0 {
		for position, label := range starterLabels {
			if _, err := s.db.Exec(`INSERT INTO note_labels(id,name,color,position) VALUES(?,?,?,?)`, "label-starter-"+strconv.Itoa(position+1), label.Name, label.Color, position); err != nil {
				return err
			}
		}
		if _, err := s.db.Exec(`INSERT INTO note_label_setup(done) VALUES(1)`); err != nil {
			return err
		}
	}
	return nil
}

const noteColumns = `id,title,content,color,labels,pinned,sticky,on_top,collapsed,has_bounds,x,y,width,height,created_at_utc,updated_at_utc,deleted_at_utc`

// Labels are kept on the note as their ids joined with commas; an id never contains one.
func splitLabels(joined string) []string {
	labels := []string{}
	for _, id := range strings.Split(joined, ",") {
		if id != "" {
			labels = append(labels, id)
		}
	}
	return labels
}

func joinLabels(ids []string) string {
	seen := map[string]bool{}
	kept := []string{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] || strings.ContainsAny(id, ", ") || len(id) > 64 || len(kept) >= maxNoteLabels {
			continue
		}
		seen[id] = true
		kept = append(kept, id)
	}
	return strings.Join(kept, ",")
}

func cleanTitle(title string) string {
	title = strings.TrimSpace(strings.Join(strings.Fields(title), " "))
	for utf8.RuneCountInString(title) > maxNoteTitle {
		_, size := utf8.DecodeLastRuneInString(title)
		title = title[:len(title)-size]
	}
	return title
}

type rowScanner interface{ Scan(dest ...any) error }

func scanNote(row rowScanner) (Note, error) {
	var note Note
	var deleted sql.NullString
	var labels string
	err := row.Scan(&note.ID, &note.Title, &note.Content, &note.Color, &labels, &note.Pinned, &note.Sticky, &note.OnTop, &note.Collapsed, &note.HasBounds, &note.X, &note.Y, &note.Width, &note.Height, &note.CreatedAtUTC, &note.UpdatedAtUTC, &deleted)
	if deleted.Valid {
		note.DeletedAtUTC = &deleted.String
	}
	note.Labels = splitLabels(labels)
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
	if !validNoteColor(color) {
		color = defaultNoteColor
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	id := newID("note")
	hasBounds, x, y, width, height := false, 0, 0, 0, 0
	if input.Bounds != nil && input.Bounds.Width > 0 && input.Bounds.Height > 0 {
		hasBounds, x, y, width, height = true, input.Bounds.X, input.Bounds.Y, input.Bounds.Width, input.Bounds.Height
	}
	_, err := s.db.Exec(`INSERT INTO notes(id,title,content,color,labels,pinned,sticky,on_top,has_bounds,x,y,width,height,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,0,?,0,?,?,?,?,?,?,?)`,
		id, cleanTitle(input.Title), input.Content, color, joinLabels(input.Labels), input.Sticky, hasBounds, x, y, width, height, now, now)
	if err != nil {
		return Note{}, err
	}
	return s.GetNote(id)
}

// UpdateNote applies a patch. Only a change to the title or the text counts as
// editing the note; moving its window, pinning or labelling it keeps its place in the list.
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
	if patch.Title != nil {
		title := cleanTitle(*patch.Title)
		sets = append(sets, "updated_at_utc=CASE WHEN title<>? THEN ? ELSE updated_at_utc END", "title=?")
		args = append(args, title, time.Now().UTC().Format(time.RFC3339Nano), title)
	}
	if patch.Labels != nil {
		sets = append(sets, "labels=?")
		args = append(args, joinLabels(*patch.Labels))
	}
	if patch.Collapsed != nil {
		sets = append(sets, "collapsed=?")
		args = append(args, *patch.Collapsed)
	}
	if patch.Color != nil && validNoteColor(*patch.Color) {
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

// ListNoteLabels returns the labels in the order the user keeps them.
func (s *Store) ListNoteLabels() ([]NoteLabel, error) {
	rows, err := s.db.Query(`SELECT id,name,color FROM note_labels ORDER BY position, name, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	labels := []NoteLabel{}
	for rows.Next() {
		var label NoteLabel
		if err := rows.Scan(&label.ID, &label.Name, &label.Color); err != nil {
			return nil, err
		}
		labels = append(labels, label)
	}
	return labels, rows.Err()
}

// SaveNoteLabel makes a new label (no id) or renames or recolours one.
func (s *Store) SaveNoteLabel(input NoteLabel) (NoteLabel, error) {
	name := cleanTitle(input.Name)
	if name == "" {
		return NoteLabel{}, errors.New("give the label a name")
	}
	if utf8.RuneCountInString(name) > maxLabelName {
		return NoteLabel{}, errors.New("that name is too long")
	}
	color := input.Color
	if !labelColors[color] {
		color = "gray"
	}
	var taken int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM note_labels WHERE lower(name)=lower(?) AND id<>?`, name, input.ID).Scan(&taken); err != nil {
		return NoteLabel{}, err
	}
	if taken > 0 {
		return NoteLabel{}, errors.New("there is already a label with that name")
	}
	if input.ID == "" {
		var count, last int
		if err := s.db.QueryRow(`SELECT COUNT(*), COALESCE(MAX(position),-1) FROM note_labels`).Scan(&count, &last); err != nil {
			return NoteLabel{}, err
		}
		if count >= maxLabels {
			return NoteLabel{}, errors.New("there are too many labels")
		}
		label := NoteLabel{ID: newID("label"), Name: name, Color: color}
		_, err := s.db.Exec(`INSERT INTO note_labels(id,name,color,position) VALUES(?,?,?,?)`, label.ID, label.Name, label.Color, last+1)
		return label, err
	}
	result, err := s.db.Exec(`UPDATE note_labels SET name=?, color=? WHERE id=?`, name, color, input.ID)
	if err != nil {
		return NoteLabel{}, err
	}
	if changed, _ := result.RowsAffected(); changed == 0 {
		return NoteLabel{}, errors.New("that label no longer exists")
	}
	return NoteLabel{ID: input.ID, Name: name, Color: color}, nil
}

// DeleteNoteLabel removes a label and takes it off every note that had it.
func (s *Store) DeleteNoteLabel(id string) error {
	if id == "" || strings.ContainsAny(id, ",%_") {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM note_labels WHERE id=?`, id); err != nil {
		return err
	}
	// The ids sit between commas: wrapping the list in commas makes every id findable the same way.
	if _, err := tx.Exec(`UPDATE notes SET labels=trim(replace(','||labels||',', ','||?||',', ','), ',') WHERE (','||labels||',') LIKE '%,'||?||',%'`, id, id); err != nil {
		return err
	}
	return tx.Commit()
}

// NoteIsEmpty reports whether a note has no visible text, so an untouched
// new note can be dropped instead of cluttering the list.
func NoteIsEmpty(content string) bool {
	return strings.TrimSpace(RichTextToPlain(content)) == ""
}
