//go:build windows

// Package winctl controls other applications' top-level windows: keep on top,
// opacity, screenshots and text extraction. It uses plain Win32 calls through
// syscall, so the service needs no cgo or native dependencies.
package winctl

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/png"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	dwmapi   = syscall.NewLazyDLL("dwmapi.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procGetForegroundWindow        = user32.NewProc("GetForegroundWindow")
	procGetAncestor                = user32.NewProc("GetAncestor")
	procGetTopWindow               = user32.NewProc("GetTopWindow")
	procGetWindow                  = user32.NewProc("GetWindow")
	procIsWindow                   = user32.NewProc("IsWindow")
	procIsWindowVisible            = user32.NewProc("IsWindowVisible")
	procIsIconic                   = user32.NewProc("IsIconic")
	procGetWindowTextW             = user32.NewProc("GetWindowTextW")
	procGetClassNameW              = user32.NewProc("GetClassNameW")
	procGetWindowThreadProcessID   = user32.NewProc("GetWindowThreadProcessId")
	procGetWindowLongPtrW          = user32.NewProc(longPtrName("Get"))
	procSetWindowLongPtrW          = user32.NewProc(longPtrName("Set"))
	procSetWindowPos               = user32.NewProc("SetWindowPos")
	procGetLayeredWindowAttributes = user32.NewProc("GetLayeredWindowAttributes")
	procSetLayeredWindowAttributes = user32.NewProc("SetLayeredWindowAttributes")
	procGetWindowRect              = user32.NewProc("GetWindowRect")
	procPrintWindow                = user32.NewProc("PrintWindow")
	procGetDC                      = user32.NewProc("GetDC")
	procReleaseDC                  = user32.NewProc("ReleaseDC")
	procSetProcessDpiAwarenessCtx  = user32.NewProc("SetProcessDpiAwarenessContext")
	procCreateCompatibleDC         = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBitmap     = gdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject               = gdi32.NewProc("SelectObject")
	procDeleteObject               = gdi32.NewProc("DeleteObject")
	procDeleteDC                   = gdi32.NewProc("DeleteDC")
	procGetDIBits                  = gdi32.NewProc("GetDIBits")
	procBitBlt                     = gdi32.NewProc("BitBlt")
	procDwmGetWindowAttribute      = dwmapi.NewProc("DwmGetWindowAttribute")
	procOpenProcess                = kernel32.NewProc("OpenProcess")
	procCloseHandle                = kernel32.NewProc("CloseHandle")
	procQueryFullProcessImageNameW = kernel32.NewProc("QueryFullProcessImageNameW")
	procSetForegroundWindow        = user32.NewProc("SetForegroundWindow")
	procKeybdEvent                 = user32.NewProc("keybd_event")
	procGetClipboardSequenceNumber = user32.NewProc("GetClipboardSequenceNumber")
)

const (
	gwlExStyle          = ^uintptr(19) // -20
	wsExTopmost         = 0x00000008
	wsExLayered         = 0x00080000
	wsExTransparent     = 0x00000020
	vkControl           = 0x11
	vkV                 = 0x56
	keyEventKeyUp       = 0x0002
	hwndTopmost         = ^uintptr(0) // -1
	hwndNoTopmost       = ^uintptr(1) // -2
	swpNoSize           = 0x0001
	swpNoMove           = 0x0002
	swpNoActivate       = 0x0010
	lwaAlpha            = 0x2
	gaRoot              = 2
	dwmwaExtendedFrame  = 9
	pwRenderFullContent = 2
	srcCopy             = 0x00CC0020
	captureBlt          = 0x40000000
	processQueryLimited = 0x1000
	errorAccessDenied   = 5

	// MinOpacity keeps a window from becoming invisible and getting lost.
	MinOpacity = 10
)

// longPtrName picks Get/SetWindowLongPtrW on 64-bit Windows; 32-bit user32
// only exports the non-Ptr versions.
func longPtrName(verb string) string {
	if unsafe.Sizeof(uintptr(0)) == 4 {
		return verb + "WindowLongW"
	}
	return verb + "WindowLongPtrW"
}

// ErrNoWindow means there is no usable window to act on.
var ErrNoWindow = errors.New("no window is focused")

type rect struct{ Left, Top, Right, Bottom int32 }

// Window describes a top-level window.
type Window struct {
	Handle  string `json:"handle"`
	Title   string `json:"title"`
	Process string `json:"process"`
	Pinned  bool   `json:"pinned"`
	Opacity int    `json:"opacity"`
	// ClickThrough: mouse clicks pass through to whatever is underneath.
	ClickThrough bool `json:"clickThrough"`
	X            int  `json:"x"`
	Y            int  `json:"y"`
	Width        int  `json:"width"`
	Height       int  `json:"height"`
}

// Area is a rectangle on the desktop in real pixels.
type Area struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

// Windows we changed, so they can be listed and restored. The value records
// whether the window was already layered before we touched it.
var (
	managedMu sync.Mutex
	managed   = map[uintptr]bool{}
	dpiOnce   sync.Once
)

func ensureDpiAware() {
	dpiOnce.Do(func() {
		// Per-monitor v2, so rectangles are real pixels on high-DPI screens.
		if procSetProcessDpiAwarenessCtx.Find() == nil {
			procSetProcessDpiAwarenessCtx.Call(^uintptr(3)) // -4
		}
	})
}

// Foreground returns the top-level window that currently has focus.
func Foreground() (uintptr, error) {
	ensureDpiAware()
	hwnd, _, _ := procGetForegroundWindow.Call()
	if hwnd == 0 {
		return 0, ErrNoWindow
	}
	root, _, _ := procGetAncestor.Call(hwnd, gaRoot)
	if root != 0 {
		hwnd = root
	}
	if err := checkControllable(hwnd); err != nil {
		return 0, err
	}
	return hwnd, nil
}

// Resolve turns a handle string from the UI into a window, or the focused one when empty.
func Resolve(handle string) (uintptr, error) {
	if handle == "" {
		return Foreground()
	}
	ensureDpiAware()
	var value uint64
	if _, err := fmt.Sscanf(handle, "%d", &value); err != nil || value == 0 {
		return 0, errors.New("invalid window handle")
	}
	hwnd := uintptr(value)
	if ok, _, _ := procIsWindow.Call(hwnd); ok == 0 {
		return 0, errors.New("that window was closed")
	}
	return hwnd, checkControllable(hwnd)
}

func checkControllable(hwnd uintptr) error {
	switch className(hwnd) {
	case "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow":
		return errors.New("the desktop and taskbar can't be changed")
	}
	return nil
}

// VisibleRects lists the frames of the windows on screen, front to back, in
// real pixels. The area picker of the recorder snaps to them.
func VisibleRects() []Area {
	ensureDpiAware()
	const (
		gwHwndNext      = 2
		dwmwaCloaked    = 14
		wsExToolWindow  = 0x00000080
		wsExNoActivate  = 0x08000000
		maxWindows      = 200
		smallestUseful  = 48
		maxWindowsToAsk = 2000
	)
	areas := []Area{}
	hwnd, _, _ := procGetTopWindow.Call(0)
	for asked := 0; hwnd != 0 && asked < maxWindowsToAsk && len(areas) < maxWindows; asked++ {
		current := hwnd
		hwnd, _, _ = procGetWindow.Call(current, gwHwndNext)
		if visible, _, _ := procIsWindowVisible.Call(current); visible == 0 {
			continue
		}
		if iconic, _, _ := procIsIconic.Call(current); iconic != 0 {
			continue
		}
		// Windows on another virtual desktop and suspended store apps count as visible but are not shown.
		var cloaked uint32
		if procDwmGetWindowAttribute.Find() == nil {
			procDwmGetWindowAttribute.Call(current, dwmwaCloaked, uintptr(unsafe.Pointer(&cloaked)), unsafe.Sizeof(cloaked))
		}
		if cloaked != 0 {
			continue
		}
		switch className(current) {
		case "Progman", "WorkerW":
			continue
		}
		style := exStyle(current)
		// Invisible helpers: click-through layers, and tool windows without a title.
		if style&wsExTransparent != 0 || (style&(wsExToolWindow|wsExNoActivate) != 0 && windowText(current) == "") {
			continue
		}
		frame := frameBounds(current)
		width, height := int(frame.Right-frame.Left), int(frame.Bottom-frame.Top)
		if width < smallestUseful || height < smallestUseful {
			continue
		}
		areas = append(areas, Area{X: int(frame.Left), Y: int(frame.Top), Width: width, Height: height})
	}
	return areas
}

// Describe returns details about a window.
func Describe(hwnd uintptr) Window {
	ensureDpiAware()
	bounds := frameBounds(hwnd)
	return Window{
		Handle:       fmt.Sprintf("%d", hwnd),
		Title:        windowText(hwnd),
		Process:      processName(hwnd),
		Pinned:       exStyle(hwnd)&wsExTopmost != 0,
		Opacity:      opacity(hwnd),
		ClickThrough: exStyle(hwnd)&wsExTransparent != 0,
		X:            int(bounds.Left),
		Y:            int(bounds.Top),
		Width:        int(bounds.Right - bounds.Left),
		Height:       int(bounds.Bottom - bounds.Top),
	}
}

// SetPinned keeps a window above all others, or releases it.
func SetPinned(hwnd uintptr, pinned bool) error {
	after := hwndNoTopmost
	if pinned {
		after = hwndTopmost
	}
	ok, _, callErr := procSetWindowPos.Call(hwnd, after, 0, 0, 0, 0, swpNoMove|swpNoSize|swpNoActivate)
	if ok == 0 {
		return friendly(callErr, "pin")
	}
	track(hwnd)
	return nil
}

// SetOpacity sets a window's opacity in percent (MinOpacity..100).
func SetOpacity(hwnd uintptr, percent int) error {
	if percent < MinOpacity {
		percent = MinOpacity
	}
	if percent > 100 {
		percent = 100
	}
	style := exStyle(hwnd)
	wasLayered := style&wsExLayered != 0
	managedMu.Lock()
	originalLayered, known := managed[hwnd]
	if !known {
		managed[hwnd] = wasLayered
		originalLayered = wasLayered
	}
	managedMu.Unlock()
	if percent == 100 && !originalLayered && style&wsExTransparent == 0 {
		// Fully opaque again: drop the layered style we added so the window renders normally.
		if wasLayered {
			if r, _, callErr := procSetWindowLongPtrW.Call(hwnd, gwlExStyle, style&^wsExLayered); r == 0 && callErr != syscall.Errno(0) {
				return friendly(callErr, "change")
			}
		}
		return nil
	}
	if !wasLayered {
		if r, _, callErr := procSetWindowLongPtrW.Call(hwnd, gwlExStyle, style|wsExLayered); r == 0 && callErr != syscall.Errno(0) {
			return friendly(callErr, "change")
		}
	}
	alpha := uintptr(percent * 255 / 100)
	if ok, _, callErr := procSetLayeredWindowAttributes.Call(hwnd, 0, alpha, lwaAlpha); ok == 0 {
		return friendly(callErr, "change")
	}
	return nil
}

// SetClickThrough makes mouse clicks pass through a window to whatever is
// underneath it, or makes it clickable again. Windows only honours this on
// layered windows, so the layered style is added when needed.
func SetClickThrough(hwnd uintptr, on bool) error {
	style := exStyle(hwnd)
	track(hwnd)
	if !on {
		if style&wsExTransparent == 0 {
			return nil
		}
		if r, _, callErr := procSetWindowLongPtrW.Call(hwnd, gwlExStyle, style&^wsExTransparent); r == 0 && callErr != syscall.Errno(0) {
			return friendly(callErr, "change")
		}
		if opacity(hwnd) == 100 {
			// Drops the layered style again if we were the ones who added it.
			return SetOpacity(hwnd, 100)
		}
		return nil
	}
	if r, _, callErr := procSetWindowLongPtrW.Call(hwnd, gwlExStyle, style|wsExTransparent|wsExLayered); r == 0 && callErr != syscall.Errno(0) {
		return friendly(callErr, "change")
	}
	if style&wsExLayered == 0 {
		// A newly layered window is invisible until it is given an alpha.
		if ok, _, callErr := procSetLayeredWindowAttributes.Call(hwnd, 0, 255, lwaAlpha); ok == 0 {
			return friendly(callErr, "change")
		}
	}
	return nil
}

// ClickThroughWindows lists the windows we made click-through. They can't be
// clicked, so the hotkey needs another way to find them again.
func ClickThroughWindows() []uintptr {
	managedMu.Lock()
	defer managedMu.Unlock()
	var out []uintptr
	for hwnd := range managed {
		if ok, _, _ := procIsWindow.Call(hwnd); ok != 0 && exStyle(hwnd)&wsExTransparent != 0 {
			out = append(out, hwnd)
		}
	}
	return out
}

// ClipboardSequence changes every time the clipboard content changes.
func ClipboardSequence() uint32 {
	n, _, _ := procGetClipboardSequenceNumber.Call()
	return uint32(n)
}

// Paste presses Ctrl+V in the given window. It only does so once that window
// really has focus, so the keys can never land in a different app.
func Paste(hwnd uintptr) error {
	focused := func() bool {
		current, _, _ := procGetForegroundWindow.Call()
		if root, _, _ := procGetAncestor.Call(current, gaRoot); root != 0 {
			current = root
		}
		return current == hwnd
	}
	for attempt := 0; attempt < 20 && !focused(); attempt++ {
		if attempt == 8 {
			procSetForegroundWindow.Call(hwnd)
		}
		time.Sleep(25 * time.Millisecond)
	}
	if !focused() {
		return errors.New("the window lost focus")
	}
	procKeybdEvent.Call(vkControl, 0, 0, 0)
	procKeybdEvent.Call(vkV, 0, 0, 0)
	procKeybdEvent.Call(vkV, 0, keyEventKeyUp, 0)
	procKeybdEvent.Call(vkControl, 0, keyEventKeyUp, 0)
	return nil
}

// Reset restores a window to normal: not pinned, clickable and fully opaque.
func Reset(hwnd uintptr) error {
	if style := exStyle(hwnd); style&wsExTransparent != 0 {
		procSetWindowLongPtrW.Call(hwnd, gwlExStyle, style&^wsExTransparent)
	}
	pinErr := SetPinned(hwnd, false)
	opacityErr := SetOpacity(hwnd, 100)
	managedMu.Lock()
	delete(managed, hwnd)
	managedMu.Unlock()
	if pinErr != nil {
		return pinErr
	}
	return opacityErr
}

// ResetAll restores every window we changed, e.g. when the app quits, so no
// window is left pinned or see-through with nothing running to undo it.
func ResetAll() int {
	managedMu.Lock()
	handles := make([]uintptr, 0, len(managed))
	for hwnd := range managed {
		handles = append(handles, hwnd)
	}
	managedMu.Unlock()
	restored := 0
	for _, hwnd := range handles {
		if ok, _, _ := procIsWindow.Call(hwnd); ok != 0 && Reset(hwnd) == nil {
			restored++
		}
	}
	return restored
}

func track(hwnd uintptr) {
	managedMu.Lock()
	if _, known := managed[hwnd]; !known {
		managed[hwnd] = exStyle(hwnd)&wsExLayered != 0
	}
	managedMu.Unlock()
}

// Capture returns a PNG of the window's visible frame (without the invisible
// resize border). It renders the window itself, so overlapping windows don't
// show up, and falls back to copying the screen for apps that can't render
// themselves off-screen.
func Capture(hwnd uintptr) ([]byte, int, int, error) {
	ensureDpiAware()
	if iconic, _, _ := procIsIconic.Call(hwnd); iconic != 0 {
		return nil, 0, 0, errors.New("the window is minimized")
	}
	var wr rect
	if ok, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&wr))); ok == 0 {
		return nil, 0, 0, errors.New("couldn't read the window size")
	}
	frame := frameBounds(hwnd)
	width, height := int(wr.Right-wr.Left), int(wr.Bottom-wr.Top)
	if width <= 0 || height <= 0 || width > 16384 || height > 16384 {
		return nil, 0, 0, errors.New("the window has no visible area")
	}
	pixels, err := grab(hwnd, wr, width, height)
	if err != nil {
		return nil, 0, 0, err
	}
	img := &image.RGBA{Pix: pixels, Stride: width * 4, Rect: image.Rect(0, 0, width, height)}
	crop := image.Rect(int(frame.Left-wr.Left), int(frame.Top-wr.Top), int(frame.Right-wr.Left), int(frame.Bottom-wr.Top)).Intersect(img.Rect)
	if crop.Empty() {
		crop = img.Rect
	}
	sub := img.SubImage(crop)
	var buf bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := encoder.Encode(&buf, sub); err != nil {
		return nil, 0, 0, err
	}
	return buf.Bytes(), crop.Dx(), crop.Dy(), nil
}

func grab(hwnd uintptr, wr rect, width, height int) ([]byte, error) {
	screenDC, _, _ := procGetDC.Call(0)
	if screenDC == 0 {
		return nil, errors.New("screen capture is unavailable")
	}
	defer procReleaseDC.Call(0, screenDC)
	memDC, _, _ := procCreateCompatibleDC.Call(screenDC)
	defer procDeleteDC.Call(memDC)
	bitmap, _, _ := procCreateCompatibleBitmap.Call(screenDC, uintptr(width), uintptr(height))
	if bitmap == 0 {
		return nil, errors.New("not enough memory for the screenshot")
	}
	defer procDeleteObject.Call(bitmap)
	old, _, _ := procSelectObject.Call(memDC, bitmap)
	printed, _, _ := procPrintWindow.Call(hwnd, memDC, pwRenderFullContent)
	pixels := readBits(memDC, bitmap, old, width, height)
	if printed == 0 || allBlack(pixels) {
		// Some GPU-rendered apps can't draw themselves off-screen; copy what's on screen instead.
		procSelectObject.Call(memDC, bitmap)
		procBitBlt.Call(memDC, 0, 0, uintptr(width), uintptr(height), screenDC, uintptr(wr.Left), uintptr(wr.Top), srcCopy|captureBlt)
		pixels = readBits(memDC, bitmap, old, width, height)
	}
	return pixels, nil
}

type bitmapInfoHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
}

// readBits copies the bitmap into RGBA bytes. The bitmap must be deselected first.
func readBits(memDC, bitmap, old uintptr, width, height int) []byte {
	procSelectObject.Call(memDC, old)
	header := bitmapInfoHeader{Size: uint32(unsafe.Sizeof(bitmapInfoHeader{})), Width: int32(width), Height: -int32(height), Planes: 1, BitCount: 32}
	buf := make([]byte, width*height*4)
	procGetDIBits.Call(memDC, bitmap, 0, uintptr(height), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&header)), 0)
	for i := 0; i < len(buf); i += 4 {
		buf[i], buf[i+2] = buf[i+2], buf[i] // BGRA -> RGBA
		buf[i+3] = 255
	}
	return buf
}

func allBlack(pixels []byte) bool {
	for i := 0; i < len(pixels); i += 4 * 97 { // sample
		if pixels[i] > 8 || pixels[i+1] > 8 || pixels[i+2] > 8 {
			return false
		}
	}
	return true
}

func frameBounds(hwnd uintptr) rect {
	var r rect
	if procDwmGetWindowAttribute.Find() == nil {
		if hr, _, _ := procDwmGetWindowAttribute.Call(hwnd, dwmwaExtendedFrame, uintptr(unsafe.Pointer(&r)), unsafe.Sizeof(r)); hr == 0 && r.Right > r.Left {
			return r
		}
	}
	procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&r)))
	return r
}

func exStyle(hwnd uintptr) uintptr {
	style, _, _ := procGetWindowLongPtrW.Call(hwnd, gwlExStyle)
	return style
}

func opacity(hwnd uintptr) int {
	if exStyle(hwnd)&wsExLayered == 0 {
		return 100
	}
	var key uint32
	var alpha byte
	var flags uint32
	ok, _, _ := procGetLayeredWindowAttributes.Call(hwnd, uintptr(unsafe.Pointer(&key)), uintptr(unsafe.Pointer(&alpha)), uintptr(unsafe.Pointer(&flags)))
	if ok == 0 || flags&lwaAlpha == 0 {
		return 100
	}
	return (int(alpha)*100 + 127) / 255
}

func windowText(hwnd uintptr) string {
	buf := make([]uint16, 512)
	n, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}

func className(hwnd uintptr) string {
	buf := make([]uint16, 256)
	n, _, _ := procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}

func processName(hwnd uintptr) string {
	var pid uint32
	procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return ""
	}
	handle, _, _ := procOpenProcess.Call(processQueryLimited, 0, uintptr(pid))
	if handle == 0 {
		return ""
	}
	defer procCloseHandle.Call(handle)
	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	if ok, _, _ := procQueryFullProcessImageNameW.Call(handle, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
		return ""
	}
	full := syscall.UTF16ToString(buf[:size])
	for i := len(full) - 1; i >= 0; i-- {
		if full[i] == '\\' {
			return full[i+1:]
		}
	}
	return full
}

func friendly(err error, verb string) error {
	if errno, ok := err.(syscall.Errno); ok && errno == errorAccessDenied {
		return fmt.Errorf("can't %s a window that runs as administrator", verb)
	}
	return fmt.Errorf("couldn't %s this window: %v", verb, err)
}
