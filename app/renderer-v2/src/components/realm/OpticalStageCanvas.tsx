/**
 * 灵境 2.0 · 四层真·景深光学合成舞台（L0 视频LUT → L1 人后全息星环 → L2 前景真身+边缘光 → 手势/视觉准星）
 */
import React, { useEffect, useRef } from "react";
import type {
  FaceRigState,
  RealmAvatarMode,
  RealmGestureKind,
  RealmHandSignal,
  RealmMode,
  RealmOpticalTone,
  RealmVoiceState,
} from "@shared/realm-hud";
import { HAND_SKELETON_EDGES, OpticalVisionEngine } from "../../lib/realm/visionEngine";

interface OpticalStageCanvasProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  visionEngine: OpticalVisionEngine;
  cameraOn: boolean;
  mode: RealmMode;
  opticalTone: RealmOpticalTone;
  avatarMode: RealmAvatarMode;
  voiceState: RealmVoiceState;
  depthLayering: boolean;
  headParallax: boolean;
  gestureControl: boolean;
  calmMotion: boolean;
  visionScanUntil: number;
  laserRoi?: { x: number; y: number; w: number; h: number } | null;
  getAudioLevels: () => { mic: number; ai: number };
  getSpectrumBins?: () => Float32Array;
  pointerRef: React.RefObject<{ x: number; y: number }>;
  onGestureTriggered: (g: RealmGestureKind) => void;
  onHandSignal?: (hand: RealmHandSignal) => void;
  onThermalUpdate: (fps: number, tier: "full" | "balanced" | "lite") => void;
  onFaceRigSample?: (rig: FaceRigState) => void;
}

export const OpticalStageCanvas: React.FC<OpticalStageCanvasProps> = ({
  videoRef,
  visionEngine,
  cameraOn,
  mode,
  opticalTone,
  avatarMode,
  voiceState,
  depthLayering,
  headParallax,
  gestureControl,
  calmMotion,
  visionScanUntil,
  laserRoi,
  getAudioLevels,
  getSpectrumBins,
  pointerRef,
  onGestureTriggered,
  onHandSignal,
  onThermalUpdate,
  onFaceRigSample,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const subjectLayerRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    cameraOn,
    mode,
    opticalTone,
    avatarMode,
    voiceState,
    depthLayering,
    headParallax,
    gestureControl,
    calmMotion,
    visionScanUntil,
    laserRoi,
    getAudioLevels,
    getSpectrumBins,
    onGestureTriggered,
    onHandSignal,
    onThermalUpdate,
    onFaceRigSample,
  });
  propsRef.current = {
    cameraOn,
    mode,
    opticalTone,
    avatarMode,
    voiceState,
    depthLayering,
    headParallax,
    gestureControl,
    calmMotion,
    visionScanUntil,
    laserRoi,
    getAudioLevels,
    getSpectrumBins,
    onGestureTriggered,
    onHandSignal,
    onThermalUpdate,
    onFaceRigSample,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!subjectLayerRef.current) {
      subjectLayerRef.current = document.createElement("canvas");
    }

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const r = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(r.width));
      const h = Math.max(1, Math.floor(r.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (subjectLayerRef.current) {
        subjectLayerRef.current.width = w;
        subjectLayerRef.current.height = h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let raf = 0;
    let time = 0;
    let prevNow = performance.now();
    let smoothX = 0;
    let smoothY = 0;

    const drawSereneHalo = (
      c: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      scale: number,
      accent: string,
      accent2: string,
      amp: number,
      t: number,
      isPresence: boolean,
      calm: boolean,
      lite: boolean,
    ) => {
      c.save();
      c.translate(cx, cy - 12 * scale);
      const sp = calm ? 0.18 : 1;

      const aura = c.createRadialGradient(0, 0, 20 * scale, 0, 0, 220 * scale);
      aura.addColorStop(0, isPresence ? "rgba(192,132,252,0.18)" : "rgba(56,189,248,0.16)");
      aura.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = aura;
      c.beginPath();
      c.arc(0, 0, 220 * scale, 0, Math.PI * 2);
      c.fill();

      // 外圈建筑感细环
      c.save();
      c.rotate(t * 0.14 * sp);
      c.strokeStyle = accent;
      c.globalAlpha = 0.34;
      c.lineWidth = 1.4;
      c.setLineDash([38 * scale, 16 * scale]);
      c.beginPath();
      c.arc(0, 0, (176 + amp * 12) * scale, 0, Math.PI * 2);
      c.stroke();
      c.restore();

      // 内圈反向光弧
      c.save();
      c.rotate(-t * 0.24 * sp);
      c.strokeStyle = accent2;
      c.globalAlpha = 0.44;
      c.lineWidth = 2;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.2;
        c.beginPath();
        c.arc(0, 0, (142 + amp * 7) * scale, a, a + 0.82);
        c.stroke();
      }
      c.restore();

      // 360° 真实 48 频段实时 FFT 声环光柱（无声音时柔和静态微息，开口/AI 播报瞬间逐频段律动！）
      if (!lite) {
        const bins = propsRef.current.getSpectrumBins?.();
        const bars = 48;
        for (let i = 0; i < bars; i++) {
          const a = (i / bars) * Math.PI * 2;
          const fftVal = bins ? (bins[i] ?? 0) : 0;
          const idleWave = (Math.sin(i * 0.55 + t * 3.2 * sp) * 0.5 + 0.5) * 0.14;
          const energy = Math.max(fftVal, idleWave * (0.5 + amp));
          const len = (5 + energy * 42) * scale;
          const r0 = 152 * scale;
          c.strokeStyle = i % 3 === 0 ? accent2 : accent;
          c.globalAlpha = 0.24 + Math.min(0.7, energy * 0.85);
          c.lineWidth = fftVal > 0.2 ? 2.1 : 1.5;
          c.beginPath();
          c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
          c.lineTo(Math.cos(a) * (r0 + len), Math.sin(a) * (r0 + len));
          c.stroke();
        }
      }
      c.restore();
    };

    const computeCoverRect = (video: HTMLVideoElement, w: number, h: number) => {
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const sc = Math.max(w / vw, h / vh);
      const dw = vw * sc;
      const dh = vh * sc;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      return { dx, dy, dw, dh };
    };

    const drawCoverVideo = (c: CanvasRenderingContext2D, video: HTMLVideoElement, w: number, h: number) => {
      const { dx, dy, dw, dh } = computeCoverRect(video, w, h);
      c.save();
      c.translate(w, 0);
      c.scale(-1, 1);
      // 镜像坐标系下 x_screen = w - x_local，局部 [dx, dx+dw] 精确映射到屏幕 [dx, dx+dw] 居中裁剪
      c.drawImage(video, dx, dy, dw, dh);
      c.restore();
    };

    let lastReportedFps = 60;

    const loop = (now: number) => {
      if (document.hidden) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const dt = Math.min(0.05, (now - prevNow) / 1000);
      prevNow = now;
      time += dt;

      const p = propsRef.current;
      const thermal = visionEngine.tickFps(now);
      if (thermal.changed || Math.abs(thermal.fps - lastReportedFps) >= 3) {
        lastReportedFps = thermal.fps;
        p.onThermalUpdate(thermal.fps, thermal.tier);
      }

      const { mic, ai } = p.getAudioLevels();
      const video = videoRef.current;
      const hasLiveVideo = Boolean(p.cameraOn && video && video.readyState >= 2 && video.videoWidth > 0);
      const useDepthMask = Boolean(p.depthLayering && hasLiveVideo && p.avatarMode !== "vtuber" && thermal.tier !== "lite");

      const { triggeredGesture } = visionEngine.analyze(hasLiveVideo ? video : null, {
        now,
        needMask: useDepthMask,
        needGesture: p.gestureControl && hasLiveVideo,
        micLevel: mic,
      });
      if (triggeredGesture !== "none") {
        p.onGestureTriggered(triggeredGesture);
      }

      const rig = visionEngine.getFaceRig();
      p.onFaceRigSample?.(rig);

      const ptr = pointerRef.current ?? { x: 0, y: 0 };
      const targetX = rig.confidence > 0.2 ? rig.yaw : ptr.x;
      const targetY = rig.confidence > 0.2 ? rig.pitch : ptr.y;
      smoothX += (targetX - smoothX) * 0.1;
      smoothY += (targetY - smoothY) * 0.1;

      const w = canvas.parentElement?.clientWidth ?? 960;
      const h = canvas.parentElement?.clientHeight ?? 600;
      const cx = w / 2;
      const cy = h * 0.54;
      const scale = Math.min(1.08, Math.max(0.45, Math.min(w, h) / 560));

      ctx.clearRect(0, 0, w, h);

      const isPres = p.mode === "presence";
      const accent = isPres ? "#c084fc" : p.opticalTone === "tactical" ? "#2dd4bf" : "#38bdf8";
      const accent2 =
        p.voiceState === "listening"
          ? "#34d399"
          : p.voiceState === "thinking"
            ? "#fbbf24"
            : isPres
              ? "#f0abfc"
              : "#7dd3fc";
      const amp = Math.max(
        p.voiceState === "speaking" ? Math.max(ai * 1.4, 0.22 + 0.16 * Math.sin(time * 6)) : 0,
        p.voiceState === "listening" ? Math.max(mic * 1.6, 0.18) : 0,
        p.voiceState === "thinking" ? 0.35 : 0.08,
      );

      // ---- L0: 光学基底（实拍视频 + 暗钛/书房/战术色调） ----
      if (hasLiveVideo && video && p.avatarMode !== "vtuber") {
        ctx.save();
        if (p.opticalTone === "obsidian") {
          ctx.filter = "contrast(1.06) brightness(0.84) saturate(0.88)";
        } else if (p.opticalTone === "tactical") {
          ctx.filter = "contrast(1.12) brightness(0.78) saturate(0.72) hue-rotate(-8deg)";
        } else {
          ctx.filter = "brightness(0.95)";
        }
        drawCoverVideo(ctx, video, w, h);
        ctx.restore();

        // 边缘光学压暗暗角，让四周浮空玻璃卡绝对清晰
        const vig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.22, cx, cy, Math.max(w, h) * 0.72);
        vig.addColorStop(0, "rgba(4,8,18,0.06)");
        vig.addColorStop(1, "rgba(4,8,18,0.68)");
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      } else {
        // 纯净声纹态 / VTuber 皮套态：优雅曜石星穹渐变基底
        const bg = ctx.createRadialGradient(cx, cy * 0.85, 20, cx, cy, Math.max(w, h) * 0.75);
        if (isPres) {
          bg.addColorStop(0, "#241838");
          bg.addColorStop(0.6, "#100b1d");
          bg.addColorStop(1, "#06040c");
        } else if (p.opticalTone === "warm") {
          bg.addColorStop(0, "#1c2438");
          bg.addColorStop(0.6, "#0d1322");
          bg.addColorStop(1, "#060911");
        } else {
          bg.addColorStop(0, "#0e223d");
          bg.addColorStop(0.58, "#070f1e");
          bg.addColorStop(1, "#04070f");
        }
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
      }

      const shiftX = p.headParallax && !p.calmMotion ? smoothX * 12 * scale : 0;
      const shiftY = p.headParallax && !p.calmMotion ? smoothY * 7 * scale : 0;

      // ---- L1: 人后空间全息星环（开启景深分层时渲染在前景真身之前） ----
      if (p.depthLayering || p.avatarMode === "vtuber" || !hasLiveVideo) {
        drawSereneHalo(ctx, cx + shiftX, cy + shiftY, scale, accent, accent2, amp, time, isPres, p.calmMotion, thermal.tier === "lite");
      }

      // ---- L2: 羽化前景人像回贴（使用与视频完全一致的 Cover 裁剪矩形，任意窗口比例像素级对齐！） ----
      if (useDepthMask && video && subjectLayerRef.current) {
        const sub = subjectLayerRef.current;
        const sctx = sub.getContext("2d");
        if (sctx) {
          const { dx, dy, dw, dh } = computeCoverRect(video, w, h);
          sctx.clearRect(0, 0, w, h);
          sctx.save();
          sctx.filter = "blur(4px)";
          sctx.drawImage(visionEngine.getMaskCanvas(), dx, dy, dw, dh);
          sctx.restore();

          sctx.globalCompositeOperation = "source-in";
          drawCoverVideo(sctx, video, w, h);
          sctx.globalCompositeOperation = "source-over";

          ctx.save();
          if (thermal.tier === "full") {
            ctx.shadowColor = accent2;
            ctx.shadowBlur = 12 + amp * 14;
          }
          ctx.drawImage(sub, 0, 0, w, h);
          ctx.restore();
        }
      } else if (!p.depthLayering && hasLiveVideo && p.avatarMode !== "vtuber") {
        // 平面轻量叠加模式（关闭抠像）
        drawSereneHalo(ctx, cx + shiftX, cy + shiftY, scale, accent, accent2, amp, time, isPres, p.calmMotion, thermal.tier === "lite");
      }

      // ---- 视觉靶心扫描线（用户触发看画面时优雅滑过 3s） ----
      if (now < p.visionScanUntil) {
        const prog = 1 - (p.visionScanUntil - now) / 3000;
        const sy = 56 + ((prog * 2) % 1) * (h - 140);
        ctx.save();
        ctx.strokeStyle = "rgba(52,211,153,0.82)";
        ctx.lineWidth = 1.6;
        ctx.shadowColor = "#34d399";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(cx - 150 * scale, sy);
        ctx.lineTo(cx + 150 * scale, sy);
        ctx.stroke();
        ctx.restore();
      }

      // ---- 激光圈选目标锁定框（ROI 局部放大标注） ----
      if (p.laserRoi && p.laserRoi.w > 0.01 && p.laserRoi.h > 0.01) {
        const rx = p.laserRoi.x * w;
        const ry = p.laserRoi.y * h;
        const rw = p.laserRoi.w * w;
        const rh = p.laserRoi.h * h;
        const cl = Math.min(18, rw * 0.25, rh * 0.25);
        ctx.save();
        ctx.fillStyle = "rgba(52,211,153,0.08)";
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 2;
        ctx.shadowColor = "#34d399";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(rx, ry + cl); ctx.lineTo(rx, ry); ctx.lineTo(rx + cl, ry);
        ctx.moveTo(rx + rw - cl, ry); ctx.lineTo(rx + rw, ry); ctx.lineTo(rx + rw, ry + cl);
        ctx.moveTo(rx, ry + rh - cl); ctx.lineTo(rx, ry + rh); ctx.lineTo(rx + cl, ry + rh);
        ctx.moveTo(rx + rw - cl, ry + rh); ctx.lineTo(rx + rw, ry + rh); ctx.lineTo(rx + rw, ry + rh - cl);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#a7f3d0";
        ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText("LASER ROI LOCK", rx + 6, Math.max(18, ry - 6));
        ctx.restore();
      }

      // ---- 真 21 关节全息手部骨架光束 + 空间准星与防误触蓄力环（按 Cover 裁剪矩阵像素级对齐实拍手指） ----
      const rawHand = visionEngine.getHandSignal();
      const cover = hasLiveVideo && video ? computeCoverRect(video, w, h) : { dx: 0, dy: 0, dw: w, dh: h };
      const mapX = (nx: number) => cover.dx + nx * cover.dw;
      const mapY = (ny: number) => cover.dy + ny * cover.dh;
      const mappedHand: RealmHandSignal = rawHand.detected
        ? {
            ...rawHand,
            x: Math.max(0, Math.min(1, mapX(rawHand.x) / Math.max(1, w))),
            y: Math.max(0, Math.min(1, mapY(rawHand.y) / Math.max(1, h))),
          }
        : rawHand;

      if (p.gestureControl) {
        p.onHandSignal?.(mappedHand);
      }
      if (p.gestureControl && rawHand.detected) {
        // 绘制 21 关节半透明科技感指骨连线（最多双手）
        if (rawHand.hands && rawHand.hands.length > 0) {
          ctx.save();
          const boneCol =
            rawHand.gesture === "pinch" || rawHand.gesture === "two_hand_zoom"
              ? "#34d399"
              : rawHand.gesture === "open_palm"
                ? "#fb7185"
                : rawHand.gesture === "thumbs_up"
                  ? "#fbbf24"
                  : "#38bdf8";
          ctx.strokeStyle = boneCol;
          ctx.fillStyle = "#e0f2fe";
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1.6;
          for (const pts of rawHand.hands) {
            ctx.beginPath();
            for (const [a, b] of HAND_SKELETON_EDGES) {
              const pa = pts[a];
              const pb = pts[b];
              if (!pa || !pb) continue;
              ctx.moveTo(mapX(pa.x), mapY(pa.y));
              ctx.lineTo(mapX(pb.x), mapY(pb.y));
            }
            ctx.stroke();
            for (let j = 0; j < pts.length; j++) {
              const pt = pts[j]!;
              const r = j === 4 || j === 8 ? 3.5 : 2;
              ctx.beginPath();
              ctx.arc(mapX(pt.x), mapY(pt.y), r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }

        const hx = mapX(rawHand.x);
        const hy = mapY(rawHand.y);
        ctx.save();
        ctx.translate(hx, hy);
        const col =
          rawHand.gesture === "open_palm"
            ? "#fb7185"
            : rawHand.gesture === "thumbs_up"
              ? "#fbbf24"
              : rawHand.gesture === "pinch" || rawHand.gesture === "two_hand_zoom"
                ? "#34d399"
                : "#38bdf8";
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, rawHand.gesture === "pinch" ? 13 : 18, 0, Math.PI * 2);
        ctx.stroke();
        if (rawHand.holdProgress > 0.05) {
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(0, 0, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rawHand.holdProgress);
          ctx.stroke();
        }
        const labelMap: Record<string, string> = {
          pinch: "PINCH DRAG",
          two_hand_zoom: "ZOOM",
          open_palm: "PALM STOP",
          thumbs_up: "APPROVE",
          point: "POINT",
          swipe_left: "SWIPE ←",
          swipe_right: "SWIPE →",
        };
        ctx.fillStyle = col;
        ctx.font = "12px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(labelMap[rawHand.gesture] || "HAND", 26, 4);
        ctx.restore();
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [videoRef, visionEngine, pointerRef]);

  return <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />;
};
