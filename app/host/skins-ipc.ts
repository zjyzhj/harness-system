/* 宠物形象：本地皮肤列表、openpets / petdex 社区皮肤下载安装 */
import { ipcMain } from "electron";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { EMOJI_FALLBACK, type PetSkinRegistry } from "../../core/pet-skin";
import {
  RECOMMENDED_PETDEX,
  detectSpriteExt,
  fetchPetdexManifest,
  installPetdex,
  petdexSkinId,
  resolveSafeSkinDir,
  sanitizeSkinSlug,
  searchPetdex,
  validateSkinUrl,
} from "../../core/petdex";

const MAX_SKIN_DOWNLOAD_BYTES = 25 * 1024 * 1024;

function assertSafeRemoteSkinUrl(rawUrl: string): URL {
  const parsed = validateSkinUrl(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.startsWith("169.254.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("禁止从本机或内网地址下载社区皮肤");
  }
  return parsed;
}

export function registerSkinsIpc(deps: { petSkins: PetSkinRegistry; assetsDir: string }) {
  const { petSkins, assetsDir } = deps;
  ipcMain.handle("skins:list", () =>
    petSkins.list().map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      desc: s.desc,
      fps: s.fps,
      sprite: s.sprite,
      live2d: s.live2d,
      shape: s.shape,
    })),
  );
  // G5.5：下载 openpets/petdex spritesheet 皮肤 → 存本地 assets/skins/<id>/
  ipcMain.handle("skins:download", async (_e, input: { id: string; name: string; url: string; rows?: number; cols?: number }) => {
    const safeId = sanitizeSkinSlug(input?.id);
    assertSafeRemoteSkinUrl(input?.url);
    const dir = resolveSafeSkinDir(assetsDir, safeId);
    mkdirSync(dir, { recursive: true });
    const res = await fetch(input.url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_SKIN_DOWNLOAD_BYTES) throw new Error("皮肤文件超过 25MB 上限");
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_SKIN_DOWNLOAD_BYTES) throw new Error("皮肤文件超过 25MB 上限");
    const buf = Buffer.from(ab);
    const ext = detectSpriteExt(input.url, res.headers.get("content-type"));
    const path = join(dir, `spritesheet.${ext}`);
    const tmp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
    writeFileSync(tmp, buf);
    renameSync(tmp, path);
    const rows = Math.max(1, Math.min(32, Math.trunc(Number(input.rows) || 9)));
    const cols = Math.max(1, Math.min(32, Math.trunc(Number(input.cols) || 8)));
    const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/webp";
    const previewHead = `data:${mime};base64,${buf.subarray(0, 48).toString("base64")}…`;
    petSkins.register({
      id: safeId,
      name: String(input.name || "社区宠物").trim().slice(0, 40) || "社区宠物",
      color: "#888",
      desc: `openpets 社区皮肤（${rows}×${cols} 帧）`,
      fps: 8,
      sprite: { url: input.url, path, rows, cols },
      frames: EMOJI_FALLBACK,
    });
    return { ok: true, id: safeId, path, sprite: { path, rows, cols }, dataUrl: previewHead };
  });
  // petdex 社区形象库：推荐列表 / 搜索 / 一键安装（带 spritesheet 缩略图 URL）
  ipcMain.handle("skins:recommended", async () => {
    let bySlug = new Map<string, string>();
    try {
      const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
      bySlug = new Map(pets.map((p) => [p.slug, p.spritesheetUrl]));
    } catch { /* 离线时推荐仍可点，只是没有缩略图 */ }
    return RECOMMENDED_PETDEX.map((r) => ({
      ...r,
      id: petdexSkinId(r.slug),
      installed: petSkins.has(petdexSkinId(r.slug)),
      thumb: bySlug.get(r.slug) || null,
    }));
  });
  ipcMain.handle("skins:catalog", async (_e, query: string) => {
    const q = (query ?? "").trim();
    if (!q) return [];
    const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
    return searchPetdex(pets, q).map((p) => ({
      slug: p.slug,
      displayName: p.displayName,
      kind: p.kind,
      id: petdexSkinId(p.slug),
      installed: petSkins.has(petdexSkinId(p.slug)),
      thumb: p.spritesheetUrl,
    }));
  });
  ipcMain.handle("skins:installPetdex", async (_e, slug: string, name?: string) => {
    const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
    const entry = pets.find((p) => p.slug === slug);
    if (!entry) throw new Error(`petdex 上找不到 ${slug}`);
    const skin = await installPetdex(entry, assetsDir, name);
    petSkins.register(skin);
    return { id: skin.id, name: skin.name };
  });
  // G5.5：回写 spritesheet 每格尺寸（pet 窗口 Image 探测后持久化，重启直接播放）
  ipcMain.handle("skins:setMeta", (_e, id: string, meta: { cellW: number; cellH: number; rows?: number }) => {
    if (!petSkins.has(id)) throw new Error("皮肤不存在或非 sprite 皮肤");
    const sk = petSkins.get(id);
    if (!sk?.sprite?.path) throw new Error("皮肤不存在或非 sprite 皮肤");
    petSkins.register({ ...sk, sprite: { ...sk.sprite, cellW: meta.cellW, cellH: meta.cellH, rows: meta.rows ?? sk.sprite.rows } });
    return { ok: true };
  });
}
