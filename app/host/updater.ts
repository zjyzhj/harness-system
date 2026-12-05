/**
 * 轻量更新检查（GitHub Releases API，支持 semver 比较与离线优雅降级）。
 */
export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  notes?: string;
  message: string;
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v.replace(/^v/i, "").split("-")[0]!.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export async function checkGithubReleaseUpdate(
  currentVersion: string,
  repo = process.env.HARNESS_UPDATE_REPO || "zjyzhj/harness-system",
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateCheckResult> {
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `harness-bot/${currentVersion}`,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404) {
      return { available: false, currentVersion, message: "当前仓库尚未发布正式 Release 版本。" };
    }
    if (!res.ok) {
      return { available: false, currentVersion, message: `检查更新失败（HTTP ${res.status}）` };
    }
    const json = (await res.json()) as { tag_name?: string; html_url?: string; body?: string };
    const latest = String(json.tag_name ?? "").replace(/^v/i, "").trim();
    if (!latest) {
      return { available: false, currentVersion, message: "未解析到最新版本号。" };
    }
    if (compareSemver(latest, currentVersion) > 0) {
      return {
        available: true,
        currentVersion,
        latestVersion: latest,
        releaseUrl: json.html_url,
        notes: typeof json.body === "string" ? json.body.slice(0, 600) : undefined,
        message: `发现新版本 v${latest}（当前 v${currentVersion}）`,
      };
    }
    return {
      available: false,
      currentVersion,
      latestVersion: latest,
      releaseUrl: json.html_url,
      message: `已是最新版本（v${currentVersion}）`,
    };
  } catch (e) {
    return {
      available: false,
      currentVersion,
      message: `检查更新失败：${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
