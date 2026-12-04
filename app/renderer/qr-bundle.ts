/** G14 — 本机 QR（无外网）；build-shell 打成 IIFE → qr-svg.js */
import QRCode from "qrcode";

export async function qrDataUrl(text: string, size = 180): Promise<string> {
  return QRCode.toDataURL(String(text || ""), {
    width: size,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#1a1a1c", light: "#ffffff" },
  });
}

const g = globalThis as typeof globalThis & {
  qrDataUrl?: typeof qrDataUrl;
  qrSvgDataUrl?: typeof qrDataUrl;
};
g.qrDataUrl = qrDataUrl;
g.qrSvgDataUrl = qrDataUrl;
