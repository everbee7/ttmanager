/** A file path as an address the built-in player can load. */
export function fileUrl(file: string) {
  return `file:///${file.replace(/\\/g, "/").split("/").map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join("/")}`;
}
