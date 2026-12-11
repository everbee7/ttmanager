//go:build !windows

// Package winctl controls other applications' windows. It only works on Windows.
package winctl

import "errors"

const MinOpacity = 10

var ErrNoWindow = errors.New("no window is focused")

var errUnsupported = errors.New("window controls are only available on Windows")

type Window struct {
	Handle       string `json:"handle"`
	Title        string `json:"title"`
	Process      string `json:"process"`
	Pinned       bool   `json:"pinned"`
	Opacity      int    `json:"opacity"`
	ClickThrough bool   `json:"clickThrough"`
	X            int    `json:"x"`
	Y            int    `json:"y"`
	Width        int    `json:"width"`
	Height       int    `json:"height"`
}

type Area struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

func VisibleRects() []Area { return nil }

type TextResult struct {
	Text   string `json:"text"`
	Source string `json:"source"`
}

func Foreground() (uintptr, error)              { return 0, errUnsupported }
func Resolve(string) (uintptr, error)           { return 0, errUnsupported }
func Describe(uintptr) Window                   { return Window{} }
func SetPinned(uintptr, bool) error             { return errUnsupported }
func SetOpacity(uintptr, int) error             { return errUnsupported }
func Reset(uintptr) error                       { return errUnsupported }
func ResetAll() int                             { return 0 }
func Capture(uintptr) ([]byte, int, int, error) { return nil, 0, 0, errUnsupported }
func ReadText(uintptr) (TextResult, error)      { return TextResult{}, errUnsupported }
func SetClickThrough(uintptr, bool) error       { return errUnsupported }
func ClickThroughWindows() []uintptr            { return nil }
func ClipboardSequence() uint32                 { return 0 }
func Paste(uintptr) error                       { return errUnsupported }
func OcrImage([]byte) (string, error)           { return "", errUnsupported }
