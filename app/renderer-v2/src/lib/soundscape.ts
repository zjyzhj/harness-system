/**
 * Harness OS v5 — 极轻柔合成微声效引擎（零外部音频资源依赖）
 * 遵循 Calm by Default：克制低音量、短包络、可全局一键静音。
 */

export type SoundKind = "tick" | "dispatch" | "chime" | "approve" | "alert" | "holoOpen" | "pinchLock" | "bargeIn";

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
    .AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playSound(kind: SoundKind, enabled = true): void {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.connect(ctx.destination);

  if (kind === "tick") {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.035);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.03, now + 0.005);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.045);
    return;
  }

  if (kind === "dispatch") {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.11);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.036, now + 0.02);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.14);
    return;
  }

  if (kind === "approve") {
    const freqs = [523.25, 659.25];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      const t0 = now + idx * 0.045;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.032, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    });
    return;
  }

  if (kind === "chime") {
    const freqs = [587.33, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      const t0 = now + idx * 0.065;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.028, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
    return;
  }

  if (kind === "alert") {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.setValueAtTime(392, now + 0.09);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.032, now + 0.012);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.24);
    return;
  }

  if (kind === "holoOpen") {
    const freqs = [440, 659.25, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      const t0 = now + idx * 0.032;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.022, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.21);
    });
    return;
  }

  if (kind === "pinchLock") {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(1240, now + 0.045);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.024, now + 0.006);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.065);
    return;
  }

  if (kind === "bargeIn") {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.09);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.028, now + 0.008);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}
