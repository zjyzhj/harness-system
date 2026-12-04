/** 占位：`bun run scripts/build-shell.ts` 会用 qr-bundle 覆盖为完整实现 */
(function (g) {
  g.qrSvgDataUrl = async function qrSvgDataUrl() {
    throw new Error("QR 未构建：请先 bun run scripts/build-shell.ts");
  };
  g.qrDataUrl = g.qrSvgDataUrl;
})(typeof window !== "undefined" ? window : globalThis);
