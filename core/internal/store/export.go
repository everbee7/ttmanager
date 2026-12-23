package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type ImportSnapshot struct {
	Settings  Settings     `json:"settings"`
	TaskTypes []TaskType   `json:"taskTypes"`
	Tasks     []Task       `json:"tasks"`
	Periods   []TimePeriod `json:"periods"`
}

func (s *Store) UpdateSettings(values map[string]any) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	allowed := map[string]bool{
		"theme": true, "defaultTimezone": true, "startWithWindows": true, "minimizeToTray": true, "closeToTray": true, "snapIntervalMinutes": true, "timeFormat": true,
		"notificationsEnabled": true, "periodNotifications": true, "taskNotifications": true, "quietHoursEnabled": true, "quietHoursStart": true, "quietHoursEnd": true, "defaultSnoozeMinutes": true,
		"hideAlertsFromCapture": true, "activityTrackingEnabled": true, "activityIdleMinutes": true, "showWeeklyPlan": true,
	}
	for key, value := range values {
		if encoded, ok, err := listSetting(key, value); err != nil {
			return err
		} else if ok {
			if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, encoded); err != nil {
				return err
			}
			continue
		}
		if key == "windowTools" {
			bytes, err := json.Marshal(value)
			if err != nil {
				return err
			}
			var tools WindowTools
			if err := json.Unmarshal(bytes, &tools); err != nil {
				return errors.New("invalid window tool settings")
			}
			normalized, err := normalizeWindowTools(tools)
			if err != nil {
				return err
			}
			encoded, _ := json.Marshal(normalized)
			if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES('windowTools',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(encoded)); err != nil {
				return err
			}
			continue
		}
		if key == "intervalReminders" {
			bytes, err := json.Marshal(value)
			if err != nil {
				return err
			}
			var reminders []IntervalReminder
			if err := json.Unmarshal(bytes, &reminders); err != nil {
				return errors.New("invalid reminders")
			}
			normalized, err := normalizeIntervalReminders(reminders)
			if err != nil {
				return err
			}
			encoded, _ := json.Marshal(normalized)
			if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES('intervalReminders',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(encoded)); err != nil {
				return err
			}
			continue
		}
		if key == "boardSteps" {
			bytes, err := json.Marshal(value)
			if err != nil {
				return err
			}
			var steps []BoardStep
			if err := json.Unmarshal(bytes, &steps); err != nil {
				return errors.New("invalid board steps")
			}
			normalized, err := normalizeBoardSteps(steps)
			if err != nil {
				return err
			}
			encoded, _ := json.Marshal(normalized)
			if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES('boardSteps',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(encoded)); err != nil {
				return err
			}
			if err := clearOrphanedTaskSteps(tx, normalized); err != nil {
				return err
			}
			continue
		}
		if !allowed[key] {
			continue
		}
		bytes, _ := json.Marshal(value)
		var stored string
		_ = json.Unmarshal(bytes, &stored)
		if stored == "" {
			stored = string(bytes)
		}
		if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, stored); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) ClearData() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	statements := []string{
		`DELETE FROM task_period_links`,
		`DELETE FROM recurrence_exceptions`,
		`DELETE FROM recurrence_rules`,
		`DELETE FROM reminders`,
		`DELETE FROM notification_history`,
		`DELETE FROM daily_template_periods`,
		`DELETE FROM daily_templates`,
		`DELETE FROM tasks`,
		`DELETE FROM time_periods`,
		`DELETE FROM settings WHERE key LIKE 'seedTimeline%' OR key LIKE 'seedTasks%'`,
		`INSERT INTO settings(key,value) VALUES('dataFormatted','true') ON CONFLICT(key) DO UPDATE SET value='true'`,
	}
	optionalStatements := []string{
		`DELETE FROM reminder_history`,
		`DELETE FROM task_completion_history`,
		`DELETE FROM period_completion_history`,
		`DELETE FROM activity_sessions`,
		`DELETE FROM notes`,
		`DELETE FROM plan_items`,
		`DELETE FROM transcript_segments`,
		`DELETE FROM transcripts`,
	}
	for _, statement := range statements {
		if _, err := tx.Exec(statement); err != nil {
			return err
		}
	}
	for _, statement := range optionalStatements {
		if _, err := tx.Exec(statement); err != nil && !strings.Contains(err.Error(), "no such table") {
			return err
		}
	}
	return tx.Commit()
}

// ExportData writes a JSON snapshot or a CSV summary. With an explicit
// destination (chosen by the user in a save dialog) it writes exactly there;
// otherwise it falls back to a timestamped file inside fallbackDir.
func (s *Store) ExportData(format, destination, fallbackDir string) (string, error) {
	if format != "csv" {
		format = "json"
	}
	path, err := resolveOutputPath(destination, fallbackDir, "ttmanager-"+time.Now().Format("20060102-150405")+"."+format, "."+format)
	if err != nil {
		return "", err
	}
	err = writeFileAtomically(path, func(file *os.File) error {
		if format == "csv" {
			return s.writeCSV(file)
		}
		snapshot, err := s.Snapshot()
		if err != nil {
			return err
		}
		encoder := json.NewEncoder(file)
		encoder.SetIndent("", "  ")
		return encoder.Encode(snapshot)
	})
	return path, err
}

func (s *Store) writeCSV(file *os.File) error {
	writer := csv.NewWriter(file)
	if err := writer.Write([]string{"kind", "id", "title", "status", "start_or_due_utc", "end_utc", "content"}); err != nil {
		return err
	}
	for _, task := range s.tasks() {
		due := ""
		if task.DueAtUTC != nil {
			due = *task.DueAtUTC
		}
		content := ""
		if task.Content != nil {
			content = RichTextToPlain(*task.Content)
		}
		if err := writer.Write([]string{"task", task.ID, task.Title, task.Status, due, "", content}); err != nil {
			return err
		}
	}
	for _, period := range s.periods() {
		// Description and notes are rich text too; export them as plain text like task content.
		var details []string
		for _, part := range []*string{period.Description, period.Notes} {
			if part != nil {
				if text := RichTextToPlain(*part); text != "" {
					details = append(details, text)
				}
			}
		}
		if err := writer.Write([]string{"period", period.ID, period.Title, period.Status, period.StartAtUTC, period.EndAtUTC, strings.Join(details, "\n\n")}); err != nil {
			return err
		}
	}
	writer.Flush()
	return writer.Error()
}

// BackupDatabase writes a consistent copy of the live database using SQLite's
// VACUUM INTO, which is safe while the app is running (a raw file copy can
// capture a half-written page). Destination rules match ExportData.
func (s *Store) BackupDatabase(destination, fallbackDir string) (string, error) {
	path, err := resolveOutputPath(destination, fallbackDir, "ttmanager-backup-"+time.Now().Format("20060102-150405")+".db", ".db")
	if err != nil {
		return "", err
	}
	tmp, err := tempSibling(path)
	if err != nil {
		return "", err
	}
	// VACUUM INTO refuses to overwrite, so give it a fresh name.
	_ = os.Remove(tmp)
	defer os.Remove(tmp)
	if _, err := s.db.Exec(`VACUUM INTO ?`, tmp); err != nil {
		return "", fmt.Errorf("backup failed: %w", err)
	}
	if err := replaceFile(tmp, path); err != nil {
		return "", err
	}
	return path, nil
}

// resolveOutputPath validates a user-chosen destination, or builds a default
// one inside fallbackDir when no destination was given.
func resolveOutputPath(destination, fallbackDir, defaultName, wantExt string) (string, error) {
	if strings.TrimSpace(destination) == "" {
		if fallbackDir == "" {
			return "", errors.New("no destination given")
		}
		if err := os.MkdirAll(fallbackDir, 0o755); err != nil {
			return "", err
		}
		return filepath.Join(fallbackDir, defaultName), nil
	}
	if strings.ContainsRune(destination, 0) {
		return "", errors.New("invalid destination")
	}
	clean := filepath.Clean(destination)
	if !filepath.IsAbs(clean) {
		return "", errors.New("destination must be an absolute path")
	}
	if !strings.EqualFold(filepath.Ext(clean), wantExt) {
		return "", fmt.Errorf("destination must end in %s", wantExt)
	}
	info, err := os.Stat(filepath.Dir(clean))
	if err != nil || !info.IsDir() {
		return "", errors.New("destination folder does not exist")
	}
	if existing, err := os.Stat(clean); err == nil && existing.IsDir() {
		return "", errors.New("destination is a folder")
	}
	return clean, nil
}

// writeFileAtomically writes to a temporary file next to path and renames it
// into place, so a failed export never leaves a partial or corrupted file.
func writeFileAtomically(path string, write func(*os.File) error) error {
	tmp, err := tempSibling(path)
	if err != nil {
		return err
	}
	file, err := os.Create(tmp)
	if err != nil {
		return err
	}
	defer os.Remove(tmp)
	if err := write(file); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return replaceFile(tmp, path)
}

func tempSibling(path string) (string, error) {
	random := make([]byte, 6)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(path), "."+filepath.Base(path)+"."+hex.EncodeToString(random)+".tmp"), nil
}

func replaceFile(tmp, path string) error {
	// os.Rename replaces an existing file on Windows (MoveFileEx with REPLACE_EXISTING).
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("could not save %s: %w", filepath.Base(path), err)
	}
	return nil
}

func ValidateRestorePath(path string) error {
	clean := filepath.Clean(path)
	if clean == "" || strings.Contains(clean, "\x00") {
		return errors.New("invalid restore path")
	}
	ext := strings.ToLower(filepath.Ext(clean))
	if ext != ".json" && ext != ".db" {
		return errors.New("restore file must be .json or .db")
	}
	info, err := os.Stat(clean)
	if err != nil {
		return err
	}
	if info.IsDir() {
		return errors.New("restore path is a directory")
	}
	return nil
}

func ImportJSONSnapshot(db *sql.DB, path string) error {
	if err := ValidateRestorePath(path); err != nil {
		return err
	}
	if strings.ToLower(filepath.Ext(path)) != ".json" {
		return errors.New("json import requires a .json file")
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	var snapshot ImportSnapshot
	if err := json.NewDecoder(file).Decode(&snapshot); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, stmt := range []string{
		`DELETE FROM task_period_links`,
		`DELETE FROM recurrence_rules`,
		`DELETE FROM reminders`,
		`DELETE FROM notification_history`,
		`DELETE FROM tasks`,
		`DELETE FROM time_periods`,
		`DELETE FROM task_types`,
		`DELETE FROM settings`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	for key, value := range map[string]string{
		"theme":                snapshot.Settings.Theme,
		"defaultTimezone":      snapshot.Settings.DefaultTimezone,
		"startWithWindows":     boolString(snapshot.Settings.StartWithWindows),
		"minimizeToTray":       boolString(snapshot.Settings.MinimizeToTray),
		"closeToTray":          boolString(snapshot.Settings.CloseToTray),
		"snapIntervalMinutes":  intString(snapshot.Settings.SnapIntervalMinutes),
		"timeFormat":           snapshot.Settings.TimeFormat,
		"notificationsEnabled": boolString(snapshot.Settings.NotificationsEnabled),
		"periodNotifications":  boolString(snapshot.Settings.PeriodNotifications),
		"taskNotifications":    boolString(snapshot.Settings.TaskNotifications),
		"quietHoursEnabled":    boolString(snapshot.Settings.QuietHoursEnabled),
		"quietHoursStart":      snapshot.Settings.QuietHoursStart,
		"quietHoursEnd":        snapshot.Settings.QuietHoursEnd,
		"defaultSnoozeMinutes": intString(snapshot.Settings.DefaultSnoozeMinutes),
		"boardSteps":           boardStepsString(snapshot.Settings.BoardSteps),
		"intervalReminders":    intervalRemindersString(snapshot.Settings.IntervalReminders),
		"showWeeklyPlan":       boolString(snapshot.Settings.ShowWeeklyPlan),
		"alarms":               restoredList("alarms", snapshot.Settings.Alarms, snapshot.Settings.Alarms == nil),
		"worldClocks":          restoredList("worldClocks", snapshot.Settings.WorldClocks, snapshot.Settings.WorldClocks == nil),
		"windowTools":          restoredWindowTools(snapshot.Settings.WindowTools),
	} {
		if value != "" {
			if _, err := tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)`, key, value); err != nil {
				return err
			}
		}
	}
	for _, taskType := range snapshot.TaskTypes {
		if _, err := tx.Exec(`INSERT INTO task_types(id,name,color,icon) VALUES(?,?,?,?)`, taskType.ID, taskType.Name, taskType.Color, taskType.Icon); err != nil {
			return err
		}
	}
	for _, period := range snapshot.Periods {
		if _, err := tx.Exec(`INSERT INTO time_periods(id,title,description,start_at_utc,end_at_utc,source_timezone,category,color,status,notes,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
			period.ID, period.Title, period.Description, period.StartAtUTC, period.EndAtUTC, period.SourceTimezone, period.Category, period.Color, period.Status, period.Notes, time.Now().UTC().Format(time.RFC3339), time.Now().UTC().Format(time.RFC3339)); err != nil {
			return err
		}
	}
	for _, task := range snapshot.Tasks {
		if _, err := tx.Exec(`INSERT INTO tasks(id,title,content,priority,type_id,due_at_utc,status,step_id,created_at_utc,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)`,
			task.ID, task.Title, task.Content, task.Priority, task.TypeID, task.DueAtUTC, task.Status, task.StepID, task.CreatedAtUTC, task.UpdatedAtUTC); err != nil {
			return err
		}
		for _, periodID := range task.LinkedPeriodIDs {
			if _, err := tx.Exec(`INSERT OR IGNORE INTO task_period_links(task_id,period_id) VALUES(?,?)`, task.ID, periodID); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func intervalRemindersString(reminders []IntervalReminder) string {
	if reminders == nil {
		return ""
	}
	normalized, err := normalizeIntervalReminders(reminders)
	if err != nil {
		return ""
	}
	encoded, _ := json.Marshal(normalized)
	return string(encoded)
}

func boardStepsString(steps []BoardStep) string {
	if len(steps) == 0 {
		return ""
	}
	normalized, err := normalizeBoardSteps(steps)
	if err != nil {
		return ""
	}
	encoded, _ := json.Marshal(normalized)
	return string(encoded)
}

func boolString(value bool) string {
	if value {
		return "true"
	}
	return "false"
}

func intString(value int) string {
	if value == 0 {
		return ""
	}
	return strconv.Itoa(value)
}
