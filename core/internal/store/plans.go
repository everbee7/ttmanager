package store

import (
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"time"
)

// PlanItem is one line of a weekly or a daily plan. A week's items carry the
// date of its Monday. Items are never removed by the app on its own, so past
// weeks and days stay as a log of what was planned and what got done.
type PlanItem struct {
	ID    string `json:"id"`
	Scope string `json:"scope"` // "week" or "day"
	Date  string `json:"date"`  // YYYY-MM-DD
	Text  string `json:"text"`
	Done  bool   `json:"done"`
	// StartTime and EndTime ("HH:MM", or "" for none) give a daily item its time period.
	StartTime    string  `json:"startTime"`
	EndTime      string  `json:"endTime"`
	Position     int     `json:"position"`
	CreatedAtUTC string  `json:"createdAtUtc"`
	UpdatedAtUTC string  `json:"updatedAtUtc"`
	DoneAtUTC    *string `json:"doneAtUtc"`
}

type PlanItemInput struct {
	Scope     string `json:"scope"`
	Date      string `json:"date"`
	Text      string `json:"text"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
}

// PlanItemPatch changes only the fields that are set.
type PlanItemPatch struct {
	ID        string  `json:"id"`
	Text      *string `json:"text"`
	Done      *bool   `json:"done"`
	Date      *string `json:"date"`
	StartTime *string `json:"startTime"`
	EndTime   *string `json:"endTime"`
}

const maxPlanText = 500

var planDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func (s *Store) migratePlans() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS plan_items(id TEXT PRIMARY KEY, scope TEXT NOT NULL, date TEXT NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, created_at_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL, done_at_utc TEXT)`,
		`CREATE INDEX IF NOT EXISTS idx_plan_items_date ON plan_items(date, scope)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

const planColumns = `id,scope,date,text,done,start_time,end_time,position,created_at_utc,updated_at_utc,done_at_utc`

func scanPlanItem(row rowScanner) (PlanItem, error) {
	var item PlanItem
	var doneAt sql.NullString
	err := row.Scan(&item.ID, &item.Scope, &item.Date, &item.Text, &item.Done, &item.StartTime, &item.EndTime, &item.Position, &item.CreatedAtUTC, &item.UpdatedAtUTC, &doneAt)
	if doneAt.Valid {
		item.DoneAtUTC = &doneAt.String
	}
	return item, err
}

func validPlanDate(scope, date string) error {
	if scope != "week" && scope != "day" {
		return errors.New("a plan is for a week or a day")
	}
	if !planDatePattern.MatchString(date) {
		return errors.New("invalid plan date")
	}
	parsed, err := time.Parse("2006-01-02", date)
	if err != nil {
		return errors.New("invalid plan date")
	}
	if scope == "week" && parsed.Weekday() != time.Monday {
		return errors.New("a weekly plan starts on a Monday")
	}
	return nil
}

// validPlanTimes allows no times, a start alone, or a start with a later end.
// Only daily items have a time period.
func validPlanTimes(scope, start, end string) error {
	if start == "" && end == "" {
		return nil
	}
	if scope != "day" {
		return errors.New("only a daily plan has a time period")
	}
	if start == "" {
		return errors.New("a time period needs a start")
	}
	if !clockPattern.MatchString(start) || (end != "" && !clockPattern.MatchString(end)) {
		return errors.New("invalid time")
	}
	if end != "" && end <= start {
		return errors.New("the end must be after the start")
	}
	return nil
}

func cleanPlanText(text string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", errors.New("the plan needs some text")
	}
	if len(text) > maxPlanText {
		return "", errors.New("the plan text is too long")
	}
	return text, nil
}

// ListPlanItems returns the items dated from..to (inclusive). An empty bound
// is open, so no bounds at all returns the whole log.
func (s *Store) ListPlanItems(from, to string) ([]PlanItem, error) {
	query := `SELECT ` + planColumns + ` FROM plan_items WHERE 1=1`
	args := []any{}
	if from != "" {
		query += ` AND date >= ?`
		args = append(args, from)
	}
	if to != "" {
		query += ` AND date <= ?`
		args = append(args, to)
	}
	rows, err := s.db.Query(query+` ORDER BY date, scope DESC, position, id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []PlanItem{}
	for rows.Next() {
		item, err := scanPlanItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) GetPlanItem(id string) (PlanItem, error) {
	item, err := scanPlanItem(s.db.QueryRow(`SELECT `+planColumns+` FROM plan_items WHERE id=?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return PlanItem{}, errors.New("that plan item no longer exists")
	}
	return item, err
}

func (s *Store) CreatePlanItem(input PlanItemInput) (PlanItem, error) {
	text, err := cleanPlanText(input.Text)
	if err != nil {
		return PlanItem{}, err
	}
	if err := validPlanDate(input.Scope, input.Date); err != nil {
		return PlanItem{}, err
	}
	if err := validPlanTimes(input.Scope, input.StartTime, input.EndTime); err != nil {
		return PlanItem{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	id := newID("plan")
	_, err = s.db.Exec(`INSERT INTO plan_items(id,scope,date,text,done,start_time,end_time,position,created_at_utc,updated_at_utc)
		VALUES(?,?,?,?,0,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM plan_items WHERE scope=? AND date=?),?,?)`,
		id, input.Scope, input.Date, text, input.StartTime, input.EndTime, input.Scope, input.Date, now, now)
	if err != nil {
		return PlanItem{}, err
	}
	return s.GetPlanItem(id)
}

func (s *Store) UpdatePlanItem(patch PlanItemPatch) (PlanItem, error) {
	current, err := s.GetPlanItem(patch.ID)
	if err != nil {
		return PlanItem{}, err
	}
	next := current
	if patch.Text != nil {
		if next.Text, err = cleanPlanText(*patch.Text); err != nil {
			return PlanItem{}, err
		}
	}
	if patch.Date != nil {
		next.Date = *patch.Date
	}
	if patch.StartTime != nil {
		next.StartTime = *patch.StartTime
	}
	if patch.EndTime != nil {
		next.EndTime = *patch.EndTime
	}
	if err := validPlanDate(next.Scope, next.Date); err != nil {
		return PlanItem{}, err
	}
	if err := validPlanTimes(next.Scope, next.StartTime, next.EndTime); err != nil {
		return PlanItem{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if patch.Done != nil && *patch.Done != current.Done {
		next.Done = *patch.Done
		next.DoneAtUTC = nil
		if next.Done {
			next.DoneAtUTC = &now
		}
	}
	// An item moved to another day goes to the end of that day's list.
	if next.Date != current.Date {
		if err := s.db.QueryRow(`SELECT COALESCE(MAX(position),0)+1 FROM plan_items WHERE scope=? AND date=?`, next.Scope, next.Date).Scan(&next.Position); err != nil {
			return PlanItem{}, err
		}
	}
	if _, err := s.db.Exec(`UPDATE plan_items SET text=?, done=?, date=?, start_time=?, end_time=?, position=?, updated_at_utc=?, done_at_utc=? WHERE id=?`,
		next.Text, next.Done, next.Date, next.StartTime, next.EndTime, next.Position, now, next.DoneAtUTC, next.ID); err != nil {
		return PlanItem{}, err
	}
	return s.GetPlanItem(next.ID)
}

func (s *Store) DeletePlanItem(id string) error {
	_, err := s.db.Exec(`DELETE FROM plan_items WHERE id=?`, id)
	return err
}
