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
}

func handleWindowRPC(w http.ResponseWriter, req rpcRequest) {
	var input windowRequest
	if len(req.Payload) > 0 {
		if err := json.Unmarshal(req.Payload, &input); err != nil {
			writeErr(w, "BAD_PAYLOAD", err.Error())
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
