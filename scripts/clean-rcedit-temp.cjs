const fs = require("node:fs");
const path = require("node:path");

// electron-builder edits the app exe with rcedit. When something (usually
// antivirus) briefly locks the file, rcedit retries and leaves full-size
// RCX*.tmp copies behind, which would be packed into the installer and
// roughly double its size. Runs as the afterSign hook, before targets are built.
exports.default = async function cleanRceditTemp(context) {
  const dir = context.appOutDir;
  for (const name of fs.readdirSync(dir)) {
    if (!/^RCX[0-9A-F]+\.tmp$/i.test(name)) continue;
    fs.rmSync(path.join(dir, name), { force: true });
    console.log(`  • removed leftover ${name}`);
  }
};
