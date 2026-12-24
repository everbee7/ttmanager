import { qrPath, type QrGrid } from "./qrCode";
import { scanQr, type FoundQr } from "./qrScan";

type Box = { x: number; y: number; width: number; height: number };
const MAX_SIDE = 4096;

/** Reads the codes in a part of a canvas. The corners are places on the whole canvas. */
export function scanCanvas(canvas: HTMLCanvasElement, part?: Box): FoundQr[] {
  const x = Math.max(0, Math.round(part?.x ?? 0)), y = Math.max(0, Math.round(part?.y ?? 0));
  const width = Math.min(canvas.width - x, Math.round(part?.width ?? canvas.width)), height = Math.min(canvas.height - y, Math.round(part?.height ?? canvas.height));
  if (width < 16 || height < 16) return [];
  const pixels = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(x, y, width, height);
  return scanQr(pixels).map((code) => ({ ...code, corners: code.corners.map((point) => ({ x: point.x + x, y: point.y + y })) as FoundQr["corners"] }));
}

/** Reads the codes in a picture file. */
export async function scanFile(file: Blob): Promise<FoundQr[]> {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error("That file isn't a picture");
  const factor = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * factor));
  canvas.height = Math.max(1, Math.round(image.height * factor));
  canvas.getContext("2d", { willReadFrequently: true })!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return scanCanvas(canvas);
}

export type QrLook = { ink: string; paper: string };

/** Draws a code with whole pixels for each module, about `size` pixels wide. */
export function drawQr(code: QrGrid, look: QrLook, size: number) {
  const units = code.size + 8;
  const scale = Math.max(1, Math.round(size / units));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = units * scale;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = look.paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = look.ink;
  for (let y = 0; y < code.size; y++) for (let x = 0; x < code.size; x++) if (code.dark[y * code.size + x]) context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  return canvas;
}

export const pngOf = (canvas: HTMLCanvasElement) => new Promise<Uint8Array>((resolve, reject) => canvas.toBlob((blob) => (blob ? void blob.arrayBuffer().then((data) => resolve(new Uint8Array(data)), reject) : reject(new Error("Couldn't make the picture"))), "image/png"));

export function svgOf(code: QrGrid, look: QrLook) {
  const units = code.size + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${units} ${units}" shape-rendering="crispEdges"><path fill="${look.paper}" d="M0 0h${units}v${units}H0z"/><path fill="${look.ink}" d="${qrPath(code)}"/></svg>`;
}
