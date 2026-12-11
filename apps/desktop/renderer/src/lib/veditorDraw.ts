import type { Sticker } from "./veditor";

type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The box a sticker takes up in a picture of the given size, before it is turned. */
export function stickerBox(sticker: Sticker, width: number, height: number) {
  const w = sticker.w * width;
  const h = sticker.h * height;
  return { cx: sticker.x * width, cy: sticker.y * height, w, h };
}

const FONT = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif';

/** The width a text sticker needs for its words, as a share of the picture's width. */
export function textWidth(pen: Pen, sticker: Sticker, width: number, height: number) {
  const size = sticker.h * height * 0.62;
  pen.save();
  pen.font = `600 ${size}px ${FONT}`;
  const measured = pen.measureText(sticker.text || " ").width + size * 0.9;
  pen.restore();
  return measured / width;
}

/**
 * Draws one sticker. The same code draws it in the player and into the saved
 * video, so what is seen while editing is what the video gets. `picture` is
 * what lies under the sticker; only the blur needs it.
 */
export function drawSticker(pen: Pen, sticker: Sticker, width: number, height: number, picture: CanvasImageSource | null) {
  const { cx, cy, w, h } = stickerBox(sticker, width, height);
  const line = Math.max(2, Math.min(width, height) * 0.008);
  pen.save();
  if (sticker.kind === "blur") {
    // The blurred picture is the picture itself, drawn again out of focus through a window the size of the sticker.
    if (picture) {
      pen.translate(cx, cy);
      pen.rotate(sticker.rotation);
      pen.beginPath();
      pen.rect(-w / 2, -h / 2, w, h);
      pen.clip();
      pen.rotate(-sticker.rotation);
      pen.translate(-cx, -cy);
      pen.filter = `blur(${Math.max(4, Math.min(width, height) * 0.022)}px)`;
      pen.drawImage(picture, 0, 0, width, height);
    }
    pen.restore();
    return;
  }
  pen.translate(cx, cy);
  pen.rotate(sticker.rotation);
  pen.lineJoin = "round";
  pen.lineCap = "round";
  pen.strokeStyle = sticker.color;
  pen.fillStyle = sticker.color;
  pen.lineWidth = line;
  if (sticker.kind === "cover") {
    pen.fillRect(-w / 2, -h / 2, w, h);
  } else if (sticker.kind === "box") {
    pen.shadowColor = "rgba(0,0,0,.45)";
    pen.shadowBlur = line;
    pen.strokeRect(-w / 2 + line / 2, -h / 2 + line / 2, Math.max(1, w - line), Math.max(1, h - line));
  } else if (sticker.kind === "ring") {
    pen.shadowColor = "rgba(0,0,0,.45)";
    pen.shadowBlur = line;
    pen.beginPath();
    pen.ellipse(0, 0, Math.max(1, w / 2 - line / 2), Math.max(1, h / 2 - line / 2), 0, 0, Math.PI * 2);
    pen.stroke();
  } else if (sticker.kind === "arrow") {
    // Points to the right; turning the sticker points it anywhere.
    const head = Math.min(w * 0.45, h * 0.9);
    const shaft = h * 0.34;
    pen.shadowColor = "rgba(0,0,0,.45)";
    pen.shadowBlur = line * 1.5;
    pen.beginPath();
    pen.moveTo(-w / 2, -shaft / 2);
    pen.lineTo(w / 2 - head, -shaft / 2);
    pen.lineTo(w / 2 - head, -h / 2);
    pen.lineTo(w / 2, 0);
    pen.lineTo(w / 2 - head, h / 2);
    pen.lineTo(w / 2 - head, shaft / 2);
    pen.lineTo(-w / 2, shaft / 2);
    pen.closePath();
    pen.fill();
  } else if (sticker.kind === "emoji") {
    const size = Math.min(w, h) * 0.82;
    pen.font = `${size}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillStyle = "#000";
    pen.fillText(sticker.text, 0, size * 0.06);
  } else if (sticker.kind === "text") {
    const size = h * 0.62;
    const radius = h * 0.22;
    pen.shadowColor = "rgba(0,0,0,.35)";
    pen.shadowBlur = line * 1.5;
    pen.beginPath();
    pen.roundRect(-w / 2, -h / 2, w, h, radius);
    pen.fill();
    pen.shadowColor = "transparent";
    pen.font = `600 ${size}px ${FONT}`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillStyle = readableOn(sticker.color);
    pen.fillText(sticker.text, 0, size * 0.04, w - size * 0.5);
  }
  pen.restore();
}

/** Black or white, whichever can be read on a colour. */
export function readableOn(color: string) {
  const value = parseInt(color.slice(1), 16);
  const light = ((value >> 16) & 255) * 0.299 + ((value >> 8) & 255) * 0.587 + (value & 255) * 0.114;
  return light > 150 ? "#111827" : "#ffffff";
}
