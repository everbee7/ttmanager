const fs = require("node:fs");
const path = require("node:path");

// The portable exe is a small launcher: it unpacks the app into one fixed
// folder in %TEMP%, starts it, and wipes the folder when the app exits.
// electron-builder has no hook for the launcher's script, so its template is
// patched here (afterPack hook, before the targets are built). Three changes:
//
// 1. One launcher per unpack folder. Starting the exe a second time (the app
//    sits in the tray, and a start is slow) used to wipe the folder under the
//    running copy: every file it did not have locked was deleted, and it kept
//    running half-broken. A second launcher now leaves the folder alone and
//    hands over to the running copy, before any window is shown.
// 2. A small window with a progress bar while the app is unpacked. The
//    launcher used to be silent, so for many seconds nothing seemed to happen.
// 3. The app is unpacked straight into its folder. The stock script unpacks
//    into a second folder and copies everything across, which is made for
//    updating an installed app in one go and only costs time here.
const MARKER = "# ttmanager: launcher v2";
const OLD_MARKER = "# ttmanager: one launcher per unpack folder";

const SETTINGS = [
  MARKER,
  "XPStyle on",
  "InstProgressFlags smooth",
  'Caption "${PRODUCT_NAME}"',
  'SubCaption 3 " "',
  'Page instfiles "" ttProgressShow',
  "",
  "# The progress page is only a line of text and a bar, across the whole window.",
  "Function ttProgressShow",
  '  FindWindow $R1 "#32770" "" $HWNDPARENT',
  "  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r3'",
  "  ${If} $3 < 96",
  "    StrCpy $3 96",
  "  ${EndIf}",
  "  IntOp $4 16 * $3",
  "  IntOp $4 $4 / 96",
  "  IntOp $5 440 * $3",
  "  IntOp $5 $5 / 96",
  "  IntOp $6 64 * $3",
  "  IntOp $6 $6 / 96",
  "  System::Call 'user32::SetWindowPos(p $R1, p 0, i r4, i r4, i r5, i r6, i 0x14)'",
  "  GetDlgItem $R2 $R1 1031",
  "  ShowWindow $R2 0",
  "  IntOp $6 18 * $3",
  "  IntOp $6 $6 / 96",
  "  GetDlgItem $R2 $R1 1006",
  "  System::Call 'user32::SetWindowPos(p $R2, p 0, i 0, i 0, i r5, i r6, i 0x14)'",
  "  IntOp $7 26 * $3",
  "  IntOp $7 $7 / 96",
  "  IntOp $6 12 * $3",
  "  IntOp $6 $6 / 96",
  "  GetDlgItem $R2 $R1 1004",
  "  System::Call 'user32::SetWindowPos(p $R2, p 0, i 0, i r7, i r5, i r6, i 0x14)'",
  "FunctionEnd"
];

// Runs before any window exists, so handing over to a running copy shows nothing.
const GUARD = [
  "!ifdef UNPACK_DIR_NAME",
  '  StrCpy $INSTDIR "$TEMP\\${UNPACK_DIR_NAME}"',
  "  ${StdUtils.GetAllParameters} $R0 0",
  "  # The app is running from this folder: start a second copy of it, which",
  "  # passes control to the running one and exits. Touch nothing.",
  '  ${if} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"',
  "    ClearErrors",
  '    FileOpen $1 "$INSTDIR\\${APP_EXECUTABLE_FILENAME}" a',
  "    ${if} ${Errors}",
  "      Exec '\"$INSTDIR\\${APP_EXECUTABLE_FILENAME}\" $R0'",
  "      Quit",
  "    ${endif}",
  "    FileClose $1",
  "  ${endif}",
  "  # Another launcher is still unpacking or waiting for its app: leave it to it.",
  "  System::Call 'kernel32::CreateMutex(p 0, i 0, t \"ttmanager-portable-${UNPACK_DIR_NAME}\") p .r1 ?e'",
  "  Pop $2",
  "  ${if} $2 = 183",
  "    Quit",
  "  ${endif}",
  "!endif"
];

// No buttons, and a window just big enough for the text and the bar, in the middle of the screen.
const WINDOW = [
  "GetDlgItem $0 $HWNDPARENT 1",
  "ShowWindow $0 0",
  "GetDlgItem $0 $HWNDPARENT 2",
  "ShowWindow $0 0",
  "GetDlgItem $0 $HWNDPARENT 3",
  "ShowWindow $0 0",
  "System::Call 'user32::GetSystemMetrics(i 0) i .r1'",
  "System::Call 'user32::GetSystemMetrics(i 1) i .r2'",
  "System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r3'",
  "${If} $3 < 96",
  "  StrCpy $3 96",
  "${EndIf}",
  "IntOp $4 488 * $3",
  "IntOp $4 $4 / 96",
  "IntOp $5 116 * $3",
  "IntOp $5 $5 / 96",
  "IntOp $1 $1 - $4",
  "IntOp $1 $1 / 2",
  "IntOp $2 $2 - $5",
  "IntOp $2 $2 / 2",
  "System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r4, i r5, i 0x14)'"
];

const STATUS = ["SetDetailsPrint textonly", 'DetailPrint "Starting ${PRODUCT_NAME}..."', "SetDetailsPrint none"];

const UNPACK = [
  "!ifdef ZIP_COMPRESSION",
  "  !insertmacro extractEmbeddedAppPackage",
  "!else",
  "  # Straight into the folder, which was emptied a moment ago.",
  "  !ifdef COMPRESS",
  "    SetCompress off",
  "  !endif",
  "  Var /GLOBAL packageArch",
  "  !insertmacro identify_package",
  "  !insertmacro compute_files_for_current_arch",
  "  !ifdef COMPRESS",
  '    SetCompress "${COMPRESS}"',
  "  !endif",
  '  Nsis7z::Extract "$PLUGINSDIR\\app-$packageArch.7z"',
  '  Delete "$PLUGINSDIR\\app-$packageArch.7z"',
  "!endif"
];

/** Replaces the one place `pattern` matches; `build` gets the match and the line ending. */
function replaceOnce(source, pattern, build, what, templatePath) {
  const matches = source.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g")) ?? [];
  if (matches.length !== 1) throw new Error(`portable launcher template has changed (${what}); update scripts/patch-portable-launcher.cjs (${templatePath})`);
  return source.replace(pattern, (...found) => build(found));
}

function block(lines, indent, eol) {
  return lines.map((line) => (line ? indent + line : line)).join(eol);
}

function patchPortableLauncher(templatePath) {
  let source = fs.readFileSync(templatePath, "utf8");
  if (source.includes(MARKER)) return false;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";

  // The first version of this patch put its guard into the section: take it out again.
  if (source.includes(OLD_MARKER)) {
    source = replaceOnce(source, /\r?\n[ \t]*# ttmanager: one launcher per unpack folder\r?\n[ \t]*!ifdef UNPACK_DIR_NAME[\s\S]*?\$2 = 183\r?\n[ \t]*Quit\r?\n[ \t]*\$\{endif\}\r?\n[ \t]*!endif(?=\r?\n)/, () => "", "old guard", templatePath);
  }

  source = replaceOnce(source, /^(RequestExecutionLevel [^\r\n]*)(\r?\n)/m, ([, line]) => `${line}${eol}${eol}${block(SETTINGS, "", eol)}${eol}`, "settings", templatePath);
  // Not silent any more; the guard takes the place of the switch that made it so.
  source = replaceOnce(source, /([ \t]*)!ifndef SPLASH_IMAGE\r?\n[ \t]*SetSilent silent\r?\n[ \t]*!endif/, ([, indent]) => block(GUARD, indent, eol), "silent switch", templatePath);
  source = replaceOnce(source, /([ \t]*)InitPluginsDir(?=\r?\n)/, ([all, indent]) => `${all}${eol}${block(WINDOW, indent, eol)}`, "window", templatePath);
  source = replaceOnce(source, /(Section\r?\n)([ \t]*)(?=!ifdef SPLASH_IMAGE\r?\n[ \t]*HideWindow)/, ([, head, indent]) => `${head}${block(STATUS, indent, eol)}${eol}${indent}`, "status", templatePath);
  source = replaceOnce(source, /([ \t]*)!insertmacro extractEmbeddedAppPackage/, ([, indent]) => block(UNPACK, indent, eol), "unpack", templatePath);
  // The window goes when the app starts; the launcher itself stays until the app exits, to clean up.
  source = replaceOnce(source, /([ \t]*)ExecWait "\$INSTDIR/, ([all, indent]) => `${indent}HideWindow${eol}${all}`, "start", templatePath);

  fs.writeFileSync(templatePath, source);
  return true;
}

function templatePath() {
  return path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "templates", "nsis", "portable.nsi");
}

exports.patchPortableLauncher = patchPortableLauncher;
exports.default = async function afterPack() {
  if (patchPortableLauncher(templatePath())) console.log("  • patched portable launcher (single launcher, progress window, direct unpack)");
};

if (require.main === module) {
  console.log(patchPortableLauncher(templatePath()) ? "patched portable launcher" : "portable launcher already patched");
}
