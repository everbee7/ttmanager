import { nativeImage, type NativeImage } from "electron";

const SIZE = 32;
/** The badge: a grey disc with a white bar, "no alerts". */
const DISC = { b: 0x80, g: 0x72, r: 0x6b };

/**
 * The icons that say alerts are muted. They are drawn point by point: an image made from
 * SVG text comes out empty on Windows, which left a blank spot in the tray.
 */
export function mutedIcon(icon: NativeImage): NativeImage {
  const small = icon.isEmpty() ? icon : icon.resize({ width: SIZE, height: SIZE, quality: "best" });
  const size = small.isEmpty() ? { width: 0, height: 0 } : small.getSize();
  const pixels = size.width === SIZE && size.height === SIZE ? Buffer.from(small.toBitmap({ scaleFactor: 1 })) : Buffer.alloc(0);
  // Without the app's icon to start from, the badge alone still shows the state.
  if (pixels.length !== SIZE * SIZE * 4) return mutedBadge();
  for (let at = 0; at < pixels.length; at += 4) {
    // The app's own icon, without its colour and dimmed.
    const grey = Math.round((pixels[at] * 0.114 + pixels[at + 1] * 0.587 + pixels[at + 2] * 0.299) * 0.55 + 70);
    pixels[at] = pixels[at + 1] = pixels[at + 2] = Math.min(255, grey);
  }
  drawBadge(pixels, 22, 22, 9.5);
  return nativeImage.createFromBitmap(pixels, { width: SIZE, height: SIZE });
}

/** The badge on its own, for the corner of the taskbar button. */
export function mutedBadge(): NativeImage {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  drawBadge(pixels, 16, 16, 15);
  return nativeImage.createFromBitmap(pixels, { width: SIZE, height: SIZE });
}

function drawBadge(pixels: Buffer, cx: number, cy: number, radius: number) {
  const barHalfLength = radius * 0.55;
  const barHalfHeight = Math.max(1.5, radius * 0.16);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      // How much of this point the disc covers: soft over the last pixel of its edge.
      const cover = Math.min(1, Math.max(0, radius - Math.hypot(dx, dy) + 0.5));
      if (cover <= 0) continue;
      const bar = Math.abs(dx) <= barHalfLength && Math.abs(dy) <= barHalfHeight;
      const ink = bar ? { b: 255, g: 255, r: 255 } : DISC;
      const at = (y * SIZE + x) * 4;
      const under = pixels[at + 3] / 255;
      const alpha = cover + under * (1 - cover);
      // Bitmaps hold their colours already multiplied by how solid they are.
      pixels[at] = Math.round(ink.b * cover + pixels[at] * (1 - cover));
      pixels[at + 1] = Math.round(ink.g * cover + pixels[at + 1] * (1 - cover));
      pixels[at + 2] = Math.round(ink.r * cover + pixels[at + 2] * (1 - cover));
      pixels[at + 3] = Math.round(alpha * 255);
    }
  }
}
