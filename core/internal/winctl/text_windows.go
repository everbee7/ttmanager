//go:build windows

package winctl

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
)

//go:embed scripts/uia-text.ps1
var uiaScript string

//go:embed scripts/ocr.ps1
var ocrScript string

const createNoWindow = 0x08000000

// TextResult is the text read from a window and how it was obtained.
type TextResult struct {
	Text   string `json:"text"`
	Source string `json:"source"` // "ui" or "ocr"
}

// ReadText reads the text content of a window. It asks the app through UI
// Automation first; when an app exposes no text (images, canvas, games), it
// falls back to OCR on a screenshot of the window.
func ReadText(hwnd uintptr) (TextResult, error) {
	text, uiErr := readThroughUIA(hwnd)
	// Browsers and Electron apps only build their accessibility tree after the
	// first request, and a UI Automation client keeps seeing the old, empty
	// tree. So ask again from a fresh process until the content shows up.
	if class := className(hwnd); strings.HasPrefix(class, "Chrome_WidgetWin") || strings.HasPrefix(class, "Mozilla") {
		for attempt := 0; attempt < 3 && len(strings.TrimSpace(text)) < lazyTreeThreshold; attempt++ {
			time.Sleep(400 * time.Millisecond)
			if next, err := readThroughUIA(hwnd); len(strings.TrimSpace(next)) > len(strings.TrimSpace(text)) {
				text, uiErr = next, err
			}
		}
	}
	if strings.TrimSpace(text) != "" {
		return TextResult{Text: normalizeText(text), Source: "ui"}, nil
	}
	image, _, _, err := Capture(hwnd)
	if err != nil {
		if uiErr != nil {
			return TextResult{}, uiErr
		}
		return TextResult{}, err
	}
	text, err = OcrImage(image)
	if err != nil {
		return TextResult{}, err
	}
	return TextResult{Text: text, Source: "ocr"}, nil
}

// OcrImage recognizes the text in a PNG with the built-in Windows OCR engine.
func OcrImage(image []byte) (string, error) {
	file, err := os.CreateTemp("", "ttmanager-ocr-*.png")
	if err != nil {
		return "", err
	}
	path := file.Name()
	defer os.Remove(path)
	if _, err := file.Write(image); err != nil {
		file.Close()
		return "", err
	}
	file.Close()
	quoted := strings.ReplaceAll(filepath.Clean(path), "'", "''")
	text, err := runPowerShell(fmt.Sprintf("$ImagePath = '%s'\n%s", quoted, ocrScript), 30*time.Second)
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && exitErr.ExitCode() == 3 {
		return "", errors.New("Windows OCR has no language installed")
	}
	if err != nil {
		return "", fmt.Errorf("couldn't read text: %w", err)
	}
	if strings.TrimSpace(text) == "" {
		return "", errors.New("no text found")
	}
	return normalizeText(text), nil
}

// lazyTreeThreshold: less text than this from a browser-type window usually
// means its accessibility tree was not ready yet.
const lazyTreeThreshold = 400

func readThroughUIA(hwnd uintptr) (string, error) {
	return runPowerShell(fmt.Sprintf("$Hwnd = %d\n%s", hwnd, uiaScript), 15*time.Second)
}

func normalizeText(text string) string {
	text = strings.TrimPrefix(text, string(rune(0xFEFF)))
	// Rich edit controls report line breaks as a bare "\r".
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	return strings.TrimSpace(text)
}

// runPowerShell runs a script in Windows PowerShell (5.1 ships with Windows and
// has UI Automation and WinRT OCR available) without showing a console window.
func runPowerShell(script string, timeout time.Duration) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	encoded := base64.StdEncoding.EncodeToString(utf16LE(script))
	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return stdout.String(), errors.New("reading the window took too long")
	}
	if err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			first := strings.SplitN(msg, "\n", 2)[0]
			return stdout.String(), fmt.Errorf("%w: %s", err, strings.TrimSpace(first))
		}
		return stdout.String(), err
	}
	return stdout.String(), nil
}

func utf16LE(text string) []byte {
	units := utf16.Encode([]rune(text))
	out := make([]byte, len(units)*2)
	for i, unit := range units {
		out[i*2] = byte(unit)
		out[i*2+1] = byte(unit >> 8)
	}
	return out
}
