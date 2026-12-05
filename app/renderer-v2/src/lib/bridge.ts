import type { HarnessBridge } from "@shared/ipc-contract";

declare global {
  interface Window {
    harness?: HarnessBridge;
  }
}

export function getBridge(): HarnessBridge | null {
  return typeof window !== "undefined" && window.harness ? window.harness : null;
}

export function formatError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "未知错误");
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}
