const fs = require("node:fs");
const path = require("node:path");

// The Electron sources compile to CommonJS, but package.json declares
// "type": "module", so every emitted file must use the .cjs extension and
// relative requires between them must point at the renamed files.
const dist = path.join(__dirname, "..", "apps", "desktop", "electron", "dist");

const files = fs.readdirSync(dist).filter((name) => name.endsWith(".js"));
for (const name of files) {
  const js = path.join(dist, name);
  const cjs = path.join(dist, name.replace(/\.js$/, ".cjs"));
  const source = fs.readFileSync(js, "utf8").replace(/require\((["'])(\.\.?\/[^"']+?)(?:\.js)?\1\)/g, (_match, quote, target) => `require(${quote}${target}.cjs${quote})`);
  if (fs.existsSync(cjs)) fs.rmSync(cjs);
  fs.writeFileSync(cjs, source);
  fs.rmSync(js);
}
