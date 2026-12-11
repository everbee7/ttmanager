// Downloads the speech models the app ships with into resources/models.
// They are too large for the repository, so this runs before packaging
// (`npm run models`); files that are already there are kept.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "resources", "models");
const MODELS = {
  // Speech to text, many languages.
  "onnx-community/whisper-base": [
    "config.json",
    "generation_config.json",
    "preprocessor_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "onnx/encoder_model_quantized.onnx",
    "onnx/decoder_model_merged_quantized.onnx"
  ],
  // Tells speech from silence and noise.
  "onnx-community/silero-vad": ["onnx/model.onnx"]
};

// A virus scanner can hold a fresh download for a moment.
function rename(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (attempt >= 40 || !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

for (const [repo, files] of Object.entries(MODELS)) {
  for (const file of files) {
    const target = path.join(root, repo, file);
    if (fs.existsSync(target) && fs.statSync(target).size > 0) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const url = `https://huggingface.co/${repo}/resolve/main/${file}`;
    console.log(`fetching ${repo}/${file}`);
    // curl follows the system proxy settings and is part of Windows.
    execFileSync("curl", ["--fail", "--location", "--silent", "--show-error", "--retry", "8", "--retry-all-errors", "--continue-at", "-", "--output", `${target}.part`, url], { stdio: "inherit" });
    rename(`${target}.part`, target);
  }
}
console.log("speech models ready");
