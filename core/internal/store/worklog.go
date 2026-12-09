package store

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
)

// ActivitySession is one continuous stretch of active work on this computer.
// Sessions are written by the desktop shell while the user is at the keyboard
// and the session is unlocked; idle and locked time is never recorded.
type ActivitySession struct {
	ID       string `json:"id"`
	StartUTC string `json:"startUtc"`
	EndUTC   string `json:"endUtc"`
}

// IntervalReminder is a recurring nudge such as "take a break every 20 minutes".
type IntervalReminder struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	Message         string `json:"message"`
	IntervalMinutes int    `json:"intervalMinutes"`
	// Above IntervalMinutes: each round waits a random time between the two. 0: fixed interval.
	MaxIntervalMinutes int `json:"maxIntervalMinutes"`
	Enabled         bool   `json:"enabled"`
	OnlyWhenActive  bool   `json:"onlyWhenActive"`
	ActiveStart     string `json:"activeStart"`
	ActiveEnd       string `json:"activeEnd"`
	Days            []int  `json:"days"`
}

var clockPattern = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

func defaultIntervalReminders() []IntervalReminder {
	return []IntervalReminder{{
		ID:              "break",
		Title:           "Time for a short break",
		Message:         "Look away from the screen for 20 seconds, stretch, and have some water.",
		IntervalMinutes: 20,
		Enabled:         true,
		OnlyWhenActive:  true,
		Days:            []int{},
	}}
}

func parseIntervalReminders(raw string) []IntervalReminder {
	if strings.TrimSpace(raw) == "" {
		return defaultIntervalReminders()
	}
	var reminders []IntervalReminder
	if err := json.Unmarshal([]byte(raw), &reminders); err != nil {
		return defaultIntervalReminders()
	}
	normalized, err := normalizeIntervalReminders(reminders)
	if err != nil {
		return defaultIntervalReminders()
	}
	return normalized
}

func normalizeIntervalReminders(reminders []IntervalReminder) ([]IntervalReminder, error) {
	if len(reminders) > 30 {
		return nil, errors.New("too many reminders")
	}
	seen := map[string]bool{}
	out := make([]IntervalReminder, 0, len(reminders))
	for _, reminder := range reminders {
		reminder.ID = strings.TrimSpace(reminder.ID)
		reminder.Title = strings.TrimSpace(reminder.Title)
		reminder.Message = strings.TrimSpace(reminder.Message)
		if !stepIDPattern.MatchString(reminder.ID) {
			return nil, errors.New("invalid reminder id")
		}
		if seen[reminder.ID] {
			return nil, errors.New("duplicate reminder id")
		}
		seen[reminder.ID] = true
		if reminder.Title == "" {
			return nil, errors.New("reminder title is required")
		}
		if len(reminder.Title) > 120 {
			reminder.Title = reminder.Title[:120]
		}
		if len(reminder.Message) > 1000 {
			reminder.Message = reminder.Message[:1000]
		}
		if reminder.IntervalMinutes < 1 || reminder.IntervalMinutes > 24*60 {
			return nil, errors.New("reminder interval must be between 1 and 1440 minutes")
		}
		if reminder.MaxIntervalMinutes != 0 && (reminder.MaxIntervalMinutes <= reminder.IntervalMinutes || reminder.MaxIntervalMinutes > 24*60) {
			return nil, errors.New("reminder random range must end after the interval and within 1440 minutes")
		}
		if reminder.ActiveStart != "" && !clockPattern.MatchString(reminder.ActiveStart) {
			return nil, errors.New("invalid reminder start time")
		}
		if reminder.ActiveEnd != "" && !clockPattern.MatchString(reminder.ActiveEnd) {
			return nil, errors.New("invalid reminder end time")
		}
		days := []int{}
		seenDay := map[int]bool{}
		for _, day := range reminder.Days {
			if day < 0 || day > 6 || seenDay[day] {
				continue
			}
			seenDay[day] = true
			days = append(days, day)
		}
		reminder.Days = days
		out = append(out, reminder)
	}
	return out, nil
}

func (s *Store) migrateWorklog() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS activity_sessions(id TEXT PRIMARY KEY, start_utc TEXT NOT NULL, end_utc TEXT NOT NULL, updated_at_utc TEXT NOT NULL)`,
		`CREATE INDEX IF NOT EXISTS idx_activity_start ON activity_sessions(start_utc)`,
		`CREATE INDEX IF NOT EXISTS idx_activity_end ON activity_sessions(end_utc)`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

func parseUTC(value string) (time.Time, error) {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}, err
	}
	return parsed.UTC(), nil
}

// RecordActivity creates or extends an activity session. The desktop shell
// sends the same session id repeatedly while the user keeps working.
func (s *Store) RecordActivity(input ActivitySession) error {
	if !stepIDPattern.MatchString(input.ID) {
		return errors.New("invalid activity session id")
	}
	start, err := parseUTC(input.StartUTC)
	if err != nil {
		return errors.New("invalid activity start")
	}
	end, err := parseUTC(input.EndUTC)
	if err != nil {
		return errors.New("invalid activity end")
	}
	if end.Before(start) {
		return errors.New("activity end is before start")
	}
	if end.Sub(start) > 24*time.Hour {
		return errors.New("activity session is too long")
	}
	now := time.Now().UTC()
	if end.After(now.Add(2 * time.Minute)) {
		return errors.New("activity end is in the future")
	}
	_, err = s.db.Exec(`INSERT INTO activity_sessions(id,start_utc,end_utc,updated_at_utc) VALUES(?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET end_utc=CASE WHEN excluded.end_utc > activity_sessions.end_utc THEN excluded.end_utc ELSE activity_sessions.end_utc END, updated_at_utc=excluded.updated_at_utc`,
		input.ID, start.Format(time.RFC3339), end.Format(time.RFC3339), now.Format(time.RFC3339))
	return err
}

// ListActivity returns sessions that overlap [from, to).
func (s *Store) ListActivity(fromUTC, toUTC string) ([]ActivitySession, error) {
	from, err := parseUTC(fromUTC)
	if err != nil {
		return nil, errors.New("invalid range start")
	}
	to, err := parseUTC(toUTC)
	if err != nil {
		return nil, errors.New("invalid range end")
	}
	rows, err := s.db.Query(`SELECT id,start_utc,end_utc FROM activity_sessions WHERE start_utc < ? AND end_utc > ? ORDER BY start_utc`, to.Format(time.RFC3339), from.Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ActivitySession{}
	for rows.Next() {
		var item ActivitySession
		if err := rows.Scan(&item.ID, &item.StartUTC, &item.EndUTC); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) DeleteActivity(id string) error {
	if id == "" {
		return errors.New("activity session id is required")
	}
	_, err := s.db.Exec(`DELETE FROM activity_sessions WHERE id=?`, id)
	return err
}

// PublicSettings exposes the settings without loading tasks and periods.
func (s *Store) PublicSettings() Settings {
	return s.settings()
}
