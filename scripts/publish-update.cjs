// Puts the build of the current version where copies of the app can fetch it:
// release/updates/ gets the installer, the portable exe and update.json, the
// signed list of what is there. Any copy of TT Manager with "Share updates from
// this computer" switched on and pointed at that folder then serves it.
//
// The list is signed with a key that stays on this computer, outside the
// project (~/.ttmanager/update-signing-key.pem). The app is built with the
// matching public key (resources/update-public-key.pem) and installs nothing
// that is not signed with it. Lose the private key and already installed copies
// can no longer be updated this way; they need a fresh install.
//
//   npm run update:key       make the key pair, once, before the first build
//   npm run update:publish   after a build
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
const keyFile = process.env.TTMANAGER_UPDATE_KEY || path.join(os.homedir(), ".ttmanager", "update-signing-key.pem");
const publicFile = path.join(root, "resources", "update-public-key.pem");

function ensureKey() {
  if (!fs.existsSync(keyFile)) {
    if (fs.existsSync(publicFile)) throw new Error(`The private key ${keyFile} is missing, but a public key exists. Put the private key back; a new pair would cut off every installed copy.`);
    const pair = crypto.generateKeyPairSync("ed25519");
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, pair.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    fs.writeFileSync(publicFile, pair.publicKey.export({ type: "spki", format: "pem" }));
    console.log(`made a signing key: ${keyFile}`);
    console.log(`public key for the app: ${publicFile}`);
  }
  const secret = fs.readFileSync(keyFile, "utf8");
  const open = crypto.createPublicKey(secret).export({ type: "spki", format: "pem" }).toString();
  if (!fs.existsSync(publicFile)) fs.writeFileSync(publicFile, open);
  else if (fs.readFileSync(publicFile, "utf8").replace(/\s+/g, "") !== open.replace(/\s+/g, "")) throw new Error("resources/update-public-key.pem does not belong to the private key on this computer");
  return secret;
}

function describe(file) {
  const hash = crypto.createHash("sha512");
  const handle = fs.openSync(file, "r");
  const buffer = Buffer.alloc(4 * 1024 * 1024);
  let size = 0;
  for (let read = fs.readSync(handle, buffer, 0, buffer.length, null); read > 0; read = fs.readSync(handle, buffer, 0, buffer.length, null)) {
    hash.update(buffer.subarray(0, read));
    size += read;
  }
  fs.closeSync(handle);
  return { name: path.basename(file), size, sha512: hash.digest("hex") };
}

function publish() {
  const secret = ensureKey();
  const version = process.env.TTMANAGER_PUBLISH_VERSION || require(path.join(root, "package.json")).version;
  const release = process.env.TTMANAGER_RELEASE_DIR || path.join(root, "release");
  const out = path.join(release, "updates");
  const installer = path.join(release, `TT Manager Setup ${version}.exe`);
  const portable = path.join(release, `TT Manager ${version}.exe`);
  const found = [installer, portable].filter((file) => fs.existsSync(file));
  if (!found.length) throw new Error(`No build of ${version} in ${release}. Build first.`);
  fs.mkdirSync(out, { recursive: true });
  const files = {};
  for (const file of found) {
    fs.copyFileSync(file, path.join(out, path.basename(file)));
    files[file === installer ? "installer" : "portable"] = describe(path.join(out, path.basename(file)));
  }
  const manifest = JSON.stringify({ version, releasedAt: new Date().toISOString(), files });
  const signature = crypto.sign(null, Buffer.from(manifest, "utf8"), secret).toString("base64");
  // The list goes last, and in one step: nobody is told about files that are not there yet.
  fs.writeFileSync(path.join(out, "update.json.new"), JSON.stringify({ manifest, signature }));
  fs.renameSync(path.join(out, "update.json.new"), path.join(out, "update.json"));
  for (const name of fs.readdirSync(out)) if (name !== "update.json" && !found.some((file) => path.basename(file) === name)) fs.rmSync(path.join(out, name), { force: true });
  console.log(`published ${version} to ${out}`);
  for (const one of Object.values(files)) console.log(`  ${one.name}  ${(one.size / 1048576).toFixed(1)} MB`);
}

try {
  if (process.argv[2] === "key") ensureKey();
  else publish();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
