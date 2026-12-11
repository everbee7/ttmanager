package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"

	"ttmanager/core/internal/winctl"
)

// windowRequest targets a window by handle; an empty handle means the window
// that has focus right now (what global hotkeys act on).
type windowRequest struct {
	Handle string `json:"handle"`
	Delta  int    `json:"delta"`
	PNG    string `json:"png"`
}

func handleWindowRPC(w http.ResponseWriter, req rpcRequest) {
	var input windowRequest
	if len(req.Payload) > 0 {
		if err := json.Unmarshal(req.Payload, &input); err != nil {
			writeErr(w, "BAD_PAYLOAD", err.Error())
			return
		}
	}
	// These don't act on the focused window.
	switch req.Type {
	case "window.clipboardSeq":
		writeOK(w, map[string]uint32{"sequence": winctl.ClipboardSequence()}, nil)
		return
	case "window.rects":
		writeOK(w, map[string][]winctl.Area{"windows": winctl.VisibleRects()}, nil)
		return
	case "window.ocr":
		image, err := base64.StdEncoding.DecodeString(input.PNG)
		if err != nil || len(image) == 0 {
			writeErr(w, "BAD_PAYLOAD", "invalid image")
			return
		}
		text, err := winctl.OcrImage(image)
		if err != nil {
			writeErr(w, "WINDOW", err.Error())
			return
		}
		writeOK(w, map[string]string{"text": text}, nil)
		return
	case "window.toggleClickThrough":
		// A click-through window can't be clicked back into focus, so when any
		// exist the hotkey turns them off instead of adding another.
		if ghosts := winctl.ClickThroughWindows(); len(ghosts) > 0 {
			var firstErr error
			for _, ghost := range ghosts {
				if err := winctl.SetClickThrough(ghost, false); err != nil && firstErr == nil {
					firstErr = err
				}
			}
			writeWindow(w, ghosts[0], firstErr)
			return
		}
	}
	hwnd, err := winctl.Resolve(input.Handle)
	if err != nil {
		writeErr(w, "WINDOW", err.Error())
		return
	}
	switch req.Type {
	case "window.info":
		writeOK(w, winctl.Describe(hwnd), nil)
	case "window.togglePin":
		err = winctl.SetPinned(hwnd, !winctl.Describe(hwnd).Pinned)
		writeWindow(w, hwnd, err)
	case "window.adjustOpacity":
		writeWindow(w, hwnd, winctl.SetOpacity(hwnd, winctl.Describe(hwnd).Opacity+input.Delta))
	case "window.toggleClickThrough":
		writeWindow(w, hwnd, winctl.SetClickThrough(hwnd, true))
	case "window.paste":
		writeWindow(w, hwnd, winctl.Paste(hwnd))
	case "window.reset":
		writeWindow(w, hwnd, winctl.Reset(hwnd))
	case "window.screenshot":
		image, width, height, err := winctl.Capture(hwnd)
		if err != nil {
			writeErr(w, "WINDOW", err.Error())
			return
		}
		writeOK(w, map[string]any{"window": winctl.Describe(hwnd), "png": base64.StdEncoding.EncodeToString(image), "width": width, "height": height}, nil)
	case "window.copyText":
		result, err := winctl.ReadText(hwnd)
		if err != nil {
			writeErr(w, "WINDOW", err.Error())
			return
		}
		writeOK(w, map[string]any{"window": winctl.Describe(hwnd), "text": result.Text, "source": result.Source}, nil)
	}
}

func writeWindow(w http.ResponseWriter, hwnd uintptr, err error) {
	if err != nil {
		writeErr(w, "WINDOW", err.Error())
		return
	}
	writeOK(w, winctl.Describe(hwnd), nil)
}
