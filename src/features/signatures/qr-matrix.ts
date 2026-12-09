import QRCode from "qrcode";

/** Même génération que la carte de fin Remotion : niveau M, lisible après compression. */
export function qrMatrix(url: string): { path: string; count: number } {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
  let path = "";
  for (let row = 0; row < modules.size; row += 1) {
    for (let col = 0; col < modules.size; col += 1) {
      if (modules.get(row, col)) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { path, count: modules.size };
}

export const QR_QUIET_ZONE = 3;
