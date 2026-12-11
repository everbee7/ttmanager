const fs = require("node:fs");
const path = require("node:path");

// The portable exe is a small launcher: it unpacks the app into one fixed
// folder in %TEMP%, wipes that folder before unpacking and again when the app
// exits. Starting the exe a second time (the app sits in the tray, and the
// first start is slow) therefore deleted every file the running copy did not
// have locked: resources.pak, locales and the app code. The copy kept running
// half-broken; new windows such as alarms lost the browser's built-in styles
// and showed their stylesheet as text.
//
// electron-builder has no hook for the portable script, so its template is
// patched here (afterPack hook, before the targets are built). A second
// launcher now leaves the folder alone and hands over to the running copy.
const MARKER = "# ttmanager: one launcher per unpack folder";
const ANCHOR = /(\r?\n)([ \t]*)RMDir \/r \$INSTDIR(\r?\n)([ \t]*)SetOutPath \$INSTDIR\r?\n/;

const GUARD = [
  MARKER,
  "!ifdef UNPACK_DIR_NAME",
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

function patchPortableLauncher(templatePath) {
  const source = fs.readFileSync(templatePath, "utf8");
  if (source.includes(MARKER)) return false;
  const match = ANCHOR.exec(source);
  if (!match) throw new Error(`portable launcher template has changed; update scripts/patch-portable-launcher.cjs (${templatePath})`);
  const [, eol, indent] = match;
  const guard = GUARD.map((line) => indent + line).join(eol);
  fs.writeFileSync(templatePath, source.slice(0, match.index) + eol + guard + eol + source.slice(match.index + eol.length));
  return true;
}

function templatePath() {
  return path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "templates", "nsis", "portable.nsi");
}

exports.patchPortableLauncher = patchPortableLauncher;
exports.default = async function afterPack() {
  if (patchPortableLauncher(templatePath())) console.log("  • patched portable launcher (single launcher per unpack folder)");
};

if (require.main === module) {
  console.log(patchPortableLauncher(templatePath()) ? "patched portable launcher" : "portable launcher already patched");
}
