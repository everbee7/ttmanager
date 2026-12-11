// Draws the app icons from the logo: resources/icons/icon.png and icon.ico.
// Run after changing apps/desktop/renderer/public/logo.svg:  npm run icons
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const root = path.join(__dirname, "..");
const logo = fs.readFileSync(path.join(root, "apps/desktop/renderer/public/logo.svg"));
const out = path.join(root, "resources/icons");
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const draw = (size) => sharp(logo, { density: (72 * size) / 96 * 4 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

(async () => {
  const images = await Promise.all(SIZES.map(draw));
  // An .ico file is a small table followed by the pictures, here stored as PNG.
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const at = 6 + 16 * index;
    header.writeUInt8(SIZES[index] % 256, at);
    header.writeUInt8(SIZES[index] % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "icon.ico"), Buffer.concat([header, ...images]));
  fs.writeFileSync(path.join(out, "icon.png"), images[images.length - 1]);
  console.log(`icons written: ${SIZES.join(", ")} px`);
})().catch((error) => { console.error(error); process.exit(1); });
