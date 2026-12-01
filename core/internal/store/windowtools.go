package store

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
)

// WindowHotkeys are Electron accelerator strings ("" = not assigned).
type WindowHotkeys struct {
	Pin         string `json:"pin"`
	OpacityUp   string `json:"opacityUp"`
	OpacityDown string `json:"opacityDown"`
	CopyText    string `json:"copyText"`
	Screenshot  string `json:"screenshot"`
	Reset       string `json:"reset"`
}

// WindowTools configures the global shortcuts that act on the focused window.
type WindowTools struct {
	Enabled     bool          `json:"enabled"`
	OpacityStep int           `json:"opacityStep"`
	Hotkeys     WindowHotkeys `json:"hotkeys"`
}

var acceleratorPattern = regexp.MustCompile(`^[A-Za-z0-9+=\-\[\];',./\x60\\]{1,48}$`)
var validOpacitySteps = map[int]bool{5: true, 10: true, 15: true, 20: true, 25: true}

func defaultWindowTools() WindowTools {
	return WindowTools{
		Enabled:     true,
		OpacityStep: 10,
		Hotkeys: WindowHotkeys{
			Pin:         "Ctrl+Alt+T",
			OpacityUp:   "Ctrl+Alt+=",
			OpacityDown: "Ctrl+Alt+-",
			CopyText:    "Ctrl+Alt+C",
			Screenshot:  "Ctrl+Alt+P",
			Reset:       "Ctrl+Alt+0",
		},
	}
}

func parseWindowTools(raw string) WindowTools {
	if strings.TrimSpace(raw) == "" {
		return defaultWindowTools()
	}
	var tools WindowTools
	if err := json.Unmarshal([]byte(raw), &tools); err != nil {
		return defaultWindowTools()
	}
	normalized, err := normalizeWindowTools(tools)
	if err != nil {
		return defaultWindowTools()
	}
	return normalized
}

func normalizeWindowTools(tools WindowTools) (WindowTools, error) {
	if !validOpacitySteps[tools.OpacityStep] {
		tools.OpacityStep = 10
	}
	keys := []*string{&tools.Hotkeys.Pin, &tools.Hotkeys.OpacityUp, &tools.Hotkeys.OpacityDown, &tools.Hotkeys.CopyText, &tools.Hotkeys.Screenshot, &tools.Hotkeys.Reset}
	seen := map[string]bool{}
	for _, key := range keys {
		*key = strings.TrimSpace(*key)
		if *key == "" {
			continue
		}
		// Electron spells the plus key "Plus", so a trailing "+" is an incomplete shortcut.
		if !acceleratorPattern.MatchString(*key) || strings.HasSuffix(*key, "+") {
			return WindowTools{}, errors.New("invalid shortcut: " + *key)
		}
		folded := strings.ToLower(*key)
		if seen[folded] {
			return WindowTools{}, errors.New("the same shortcut is used twice: " + *key)
		}
		seen[folded] = true
	}
	return tools, nil
}

func windowToolsString(tools WindowTools) string {
	normalized, err := normalizeWindowTools(tools)
	if err != nil {
		return ""
	}
	encoded, _ := json.Marshal(normalized)
	return string(encoded)
}

// restoredWindowTools keeps defaults when a backup predates this feature.
func restoredWindowTools(tools WindowTools) string {
	if tools.Hotkeys == (WindowHotkeys{}) && tools.OpacityStep == 0 {
		return ""
	}
	return windowToolsString(tools)
}
