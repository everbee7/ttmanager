package store

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
)

// Alarm rings at a time on the clock: once, or on some days of the week. The desktop app
// decides when; the service only keeps the list, so it is part of every backup.
type Alarm struct {
	ID    string `json:"id"`
	Time  string `json:"time"`
	Label string `json:"label"`
	// Days are 0 (Sunday) to 6. None: it rings once.
	Days []int `json:"days"`
	// Date is the day an alarm that rings once is for (yyyy-MM-dd).
	Date string `json:"date"`
	// Zone is the time zone of Time. Empty: the zone of this computer.
	Zone          string `json:"zone"`
	Enabled       bool   `json:"enabled"`
	Sound         string `json:"sound"`
	Volume        int    `json:"volume"`
	Gradual       bool   `json:"gradual"`
	SnoozeMinutes int    `json:"snoozeMinutes"`
	// SkipDate is the one day a repeating alarm stays quiet.
	SkipDate string `json:"skipDate"`
	// FromMs is the moment the next ring is counted from, SnoozeUntilMs when a snoozed one rings again.
	FromMs        int64 `json:"fromMs"`
	SnoozeUntilMs int64 `json:"snoozeUntilMs"`
}

// WorldClock is a place on the world clock.
type WorldClock struct {
	ID    string `json:"id"`
	Zone  string `json:"zone"`
	Label string `json:"label"`
}

const maxAlarms = 100
const maxWorldClocks = 40

var zonePattern = regexp.MustCompile(`^[A-Za-z0-9_+\-/]{1,64}$`)
var alarmSounds = map[string]bool{"chime": true, "bells": true, "digital": true, "marimba": true, "beacon": true}

func normalizeAlarms(alarms []Alarm) ([]Alarm, error) {
	if len(alarms) > maxAlarms {
		return nil, errors.New("too many alarms")
	}
	seen := map[string]bool{}
	out := make([]Alarm, 0, len(alarms))
	for _, alarm := range alarms {
		if !stepIDPattern.MatchString(alarm.ID) || seen[alarm.ID] {
			return nil, errors.New("invalid alarm id")
		}
		seen[alarm.ID] = true
		if !clockPattern.MatchString(alarm.Time) {
			return nil, errors.New("invalid alarm time")
		}
		if alarm.Zone != "" && !zonePattern.MatchString(alarm.Zone) {
			return nil, errors.New("invalid time zone")
		}
		alarm.Label = shorten(strings.TrimSpace(alarm.Label), 120)
		alarm.Days = weekdays(alarm.Days)
		if !isDate(alarm.Date) || len(alarm.Days) > 0 {
			alarm.Date = ""
		}
		if !isDate(alarm.SkipDate) || len(alarm.Days) == 0 {
			alarm.SkipDate = ""
		}
		if !alarmSounds[alarm.Sound] {
			alarm.Sound = "chime"
		}
		alarm.Volume = clampInt(alarm.Volume, 5, 100)
		alarm.SnoozeMinutes = clampInt(alarm.SnoozeMinutes, 0, 60)
		out = append(out, alarm)
	}
	return out, nil
}

func normalizeWorldClocks(clocks []WorldClock) ([]WorldClock, error) {
	if len(clocks) > maxWorldClocks {
		return nil, errors.New("too many clocks")
	}
	seen := map[string]bool{}
	out := make([]WorldClock, 0, len(clocks))
	for _, clock := range clocks {
		if !stepIDPattern.MatchString(clock.ID) || seen[clock.ID] {
			return nil, errors.New("invalid clock id")
		}
		seen[clock.ID] = true
		if !zonePattern.MatchString(clock.Zone) {
			return nil, errors.New("invalid time zone")
		}
		clock.Label = shorten(strings.TrimSpace(clock.Label), 60)
		out = append(out, clock)
	}
	return out, nil
}

func parseAlarms(raw string) []Alarm {
	var alarms []Alarm
	if json.Unmarshal([]byte(raw), &alarms) == nil {
		if normalized, err := normalizeAlarms(alarms); err == nil {
			return normalized
		}
	}
	return []Alarm{}
}

// parseWorldClocks returns nil when the list was never set, so the app can offer a first one.
func parseWorldClocks(raw string) []WorldClock {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var clocks []WorldClock
	if json.Unmarshal([]byte(raw), &clocks) == nil {
		if normalized, err := normalizeWorldClocks(clocks); err == nil {
			return normalized
		}
	}
	return nil
}

// listSetting checks and encodes one of the lists kept in this file; ok is false for any other key.
func listSetting(key string, value any) (encoded string, ok bool, err error) {
	raw, err := json.Marshal(value)
	if err != nil {
		return "", true, err
	}
	switch key {
	case "alarms":
		var alarms []Alarm
		if err := json.Unmarshal(raw, &alarms); err != nil {
			return "", true, errors.New("invalid alarms")
		}
		normalized, err := normalizeAlarms(alarms)
		if err != nil {
			return "", true, err
		}
		raw, _ = json.Marshal(normalized)
	case "worldClocks":
		var clocks []WorldClock
		if err := json.Unmarshal(raw, &clocks); err != nil {
			return "", true, errors.New("invalid clocks")
		}
		normalized, err := normalizeWorldClocks(clocks)
		if err != nil {
			return "", true, err
		}
		raw, _ = json.Marshal(normalized)
	default:
		return "", false, nil
	}
	return string(raw), true, nil
}

// restoredList encodes a list from a backup; one that is missing or not usable is left out.
func restoredList(key string, value any, missing bool) string {
	if missing {
		return ""
	}
	encoded, _, err := listSetting(key, value)
	if err != nil {
		return ""
	}
	return encoded
}

func weekdays(days []int) []int {
	seen := map[int]bool{}
	for _, day := range days {
		seen[day] = true
	}
	out := []int{}
	for day := 0; day < 7; day++ {
		if seen[day] {
			out = append(out, day)
		}
	}
	return out
}

func isDate(value string) bool {
	_, err := time.Parse("2006-01-02", value)
	return err == nil
}

func shorten(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit])
}
