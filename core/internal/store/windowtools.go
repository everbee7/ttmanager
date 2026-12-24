package store

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
)

// WindowHotkeys are Electron accelerator strings ("" = not assigned).
type WindowHotkeys struct {
	Pin           string `json:"pin"`
	ClickThrough  string `json:"clickThrough"`
	OpacityUp     string `json:"opacityUp"`
	OpacityDown   string `json:"opacityDown"`
	Reset         string `json:"reset"`
	CopyText      string `json:"copyText"`
	Screenshot    string `json:"screenshot"`
	RegionText    string `json:"regionText"`
	RegionShot    string `json:"regionShot"`
	PinShot       string `json:"pinShot"`
	ColorPick     string `json:"colorPick"`
	ClipHistory   string `json:"clipHistory"`
	NewNote       string `json:"newNote"`
	ToggleNotes   string `json:"toggleNotes"`
	ShowApp       string `json:"showApp"`
	RecordScreen  string `json:"recordScreen"`
	RecordAudio   string `json:"recordAudio"`
	RecordPause   string `json:"recordPause"`
	Transcribe    string `json:"transcribe"`
	LiveCaptions  string `json:"liveCaptions"`
	LockApp       string `json:"lockApp"`
	ShowNotes     string `json:"showNotes"`
	HideNotes     string `json:"hideNotes"`
	QrScan        string `json:"qrScan"`
	Authenticator string `json:"authenticator"`
}

// WindowTools configures the global shortcuts for window and screen tools.
type WindowTools struct {
	// Version tells settings saved before a round of new tools apart, so the
	// new ones start with their defaults instead of empty.
	Version     int           `json:"version"`
	Enabled     bool          `json:"enabled"`
	OpacityStep int           `json:"opacityStep"`
	Hotkeys     WindowHotkeys `json:"hotkeys"`
	// ColorFormat is what the colour picker copies: hex, rgb or hsl.
	ColorFormat string `json:"colorFormat"`
	// HideFromCapture keeps the app's floating tool windows out of
	// screenshots, recordings and screen sharing.
	HideFromCapture  bool `json:"hideFromCapture"`
	ClipboardHistory bool `json:"clipboardHistory"`
}

const windowToolsVersion = 9

var acceleratorPattern = regexp.MustCompile(`^[A-Za-z0-9+=\-\[\];',./\x60\\]{1,48}$`)
var validOpacitySteps = map[int]bool{5: true, 10: true, 15: true, 20: true, 25: true}
var validColorFormats = map[string]bool{"hex": true, "rgb": true, "hsl": true}

func defaultWindowTools() WindowTools {
	return WindowTools{
		Version:     windowToolsVersion,
		Enabled:     true,
		OpacityStep: 10,
		Hotkeys: WindowHotkeys{
			Pin:           "Ctrl+Alt+T",
			ClickThrough:  "Ctrl+Alt+G",
			OpacityUp:     "Ctrl+Alt+=",
			OpacityDown:   "Ctrl+Alt+-",
			Reset:         "Ctrl+Alt+0",
			CopyText:      "Ctrl+Alt+C",
			Screenshot:    "Ctrl+Alt+P",
			RegionText:    "Ctrl+Alt+X",
			RegionShot:    "Ctrl+Alt+Z",
			PinShot:       "Ctrl+Alt+F",
			ColorPick:     "Ctrl+Alt+I",
			ClipHistory:   "Ctrl+Alt+V",
			NewNote:       "Ctrl+Alt+N",
			ToggleNotes:   "",
			ShowNotes:     "Alt+S",
			HideNotes:     "Alt+H",
			ShowApp:       "Ctrl+Alt+M",
			RecordScreen:  "Ctrl+Alt+R",
			RecordAudio:   "Ctrl+Alt+U",
			RecordPause:   "Ctrl+Alt+B",
			Transcribe:    "Ctrl+Alt+J",
			LiveCaptions:  "Ctrl+Alt+L",
			LockApp:       "Ctrl+Alt+K",
			QrScan:        "Ctrl+Alt+Q",
			Authenticator: "Ctrl+Alt+Y",
		},
		ColorFormat:      "hex",
		HideFromCapture:  true,
		ClipboardHistory: true,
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

func (h *WindowHotkeys) all() []*string {
	return []*string{&h.Pin, &h.ClickThrough, &h.OpacityUp, &h.OpacityDown, &h.Reset, &h.CopyText, &h.Screenshot, &h.RegionText, &h.RegionShot, &h.PinShot, &h.ColorPick, &h.ClipHistory, &h.NewNote, &h.ToggleNotes, &h.ShowApp, &h.RecordScreen, &h.RecordAudio, &h.RecordPause, &h.Transcribe, &h.LiveCaptions, &h.LockApp, &h.ShowNotes, &h.HideNotes, &h.QrScan, &h.Authenticator}
}

// upgradeWindowTools gives tools added after the settings were saved their
// defaults. A default shortcut the user already gave to something else stays
// unassigned.
func upgradeWindowTools(tools WindowTools) WindowTools {
	if tools.Version >= windowToolsVersion {
		return tools
	}
	defaults := defaultWindowTools()
	taken := map[string]bool{}
	for _, key := range tools.Hotkeys.all() {
		taken[strings.ToLower(strings.TrimSpace(*key))] = true
	}
	fill := func(target *string, value string) {
		if *target == "" && !taken[strings.ToLower(value)] {
			*target = value
		}
	}
	if tools.Version < 2 {
		// Screen tools.
		fill(&tools.Hotkeys.ClickThrough, defaults.Hotkeys.ClickThrough)
		fill(&tools.Hotkeys.RegionText, defaults.Hotkeys.RegionText)
		fill(&tools.Hotkeys.RegionShot, defaults.Hotkeys.RegionShot)
		fill(&tools.Hotkeys.PinShot, defaults.Hotkeys.PinShot)
		fill(&tools.Hotkeys.ColorPick, defaults.Hotkeys.ColorPick)
		fill(&tools.Hotkeys.ClipHistory, defaults.Hotkeys.ClipHistory)
		tools.HideFromCapture = true
		tools.ClipboardHistory = true
	}
	if tools.Version < 3 {
		// Sticky notes.
		fill(&tools.Hotkeys.NewNote, defaults.Hotkeys.NewNote)
		fill(&tools.Hotkeys.ToggleNotes, "Ctrl+Alt+H")
	}
	if tools.Version < 4 {
		// Bring the app to the front.
		fill(&tools.Hotkeys.ShowApp, defaults.Hotkeys.ShowApp)
	}
	if tools.Version < 5 {
		// Recording and transcription.
		fill(&tools.Hotkeys.RecordScreen, defaults.Hotkeys.RecordScreen)
		fill(&tools.Hotkeys.RecordAudio, defaults.Hotkeys.RecordAudio)
		fill(&tools.Hotkeys.RecordPause, defaults.Hotkeys.RecordPause)
		fill(&tools.Hotkeys.Transcribe, defaults.Hotkeys.Transcribe)
		fill(&tools.Hotkeys.LiveCaptions, defaults.Hotkeys.LiveCaptions)
	}
	if tools.Version < 6 {
		// Lock the app.
		fill(&tools.Hotkeys.LockApp, defaults.Hotkeys.LockApp)
	}
	if tools.Version < 7 {
		// Showing and hiding the desktop notes get a shortcut each, in place of the one
		// that did both. One the user moved elsewhere is theirs and stays.
		if tools.Hotkeys.ToggleNotes == "Ctrl+Alt+H" {
			tools.Hotkeys.ToggleNotes = ""
		}
		fill(&tools.Hotkeys.ShowNotes, defaults.Hotkeys.ShowNotes)
		fill(&tools.Hotkeys.HideNotes, defaults.Hotkeys.HideNotes)
	}
	// Version 8: "Screenshot & annotate" moves to Ctrl+Alt+Z, unless the user changed it
	// or uses that shortcut for something else.
	if tools.Version < 8 && tools.Hotkeys.RegionShot == "Ctrl+Alt+A" && !taken["ctrl+alt+z"] {
		tools.Hotkeys.RegionShot = defaults.Hotkeys.RegionShot
	}
	if tools.Version < 9 {
		// QR codes and the authenticator.
		fill(&tools.Hotkeys.QrScan, defaults.Hotkeys.QrScan)
		fill(&tools.Hotkeys.Authenticator, defaults.Hotkeys.Authenticator)
	}
	tools.Version = windowToolsVersion
	return tools
}

func normalizeWindowTools(tools WindowTools) (WindowTools, error) {
	tools = upgradeWindowTools(tools)
	if !validOpacitySteps[tools.OpacityStep] {
		tools.OpacityStep = 10
	}
	if !validColorFormats[tools.ColorFormat] {
		tools.ColorFormat = "hex"
	}
	seen := map[string]bool{}
	for _, key := range tools.Hotkeys.all() {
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
