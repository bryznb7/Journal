import qrcode from "qrcode-generator";

// The QR code for an otpauth link, as rows of dark (true) and light modules. The API percent-encodes the link,
// so it is ASCII and the library's default byte mode encodes it exactly. Level M survives a scuffed screen.
export function qrMatrix(text: string): boolean[][] {
  const code = qrcode(0, "M");
  code.addData(text, "Byte");
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => code.isDark(row, col)));
}

// One SVG path for all dark modules, one unit square each; the caller adds the quiet zone with the viewBox.
export function qrPath(matrix: boolean[][]): string {
  let path = "";
  matrix.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x} ${y}h1v1h-1z`; }));
  return path;
}
