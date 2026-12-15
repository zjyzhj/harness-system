/**
 * 灵境 2.0 · 虚拟形象实时跟随引擎（Live2D Cubism 4 真驱动 + 零依赖全息形象兜底）
 *
 * 直接复用仓库已内置的：
 * - ../renderer/vendor/live2dcubismcore.min.js
 * - ../renderer/vendor/pixi.min.js
 * - ../renderer/vendor/cubism4.min.js
 * - ../renderer/live2d/{Hiyori,Haru,Mao}/*.model3.json
 *
 * 支持两种实时驱动模式：
 * 1. vtuber（皮套面捕分身）：由用户面部姿态 `FaceRigState` 实时驱动头/身/眼/眨眼/口型；
 * 2. companion（AI 全息伴侣眼神跟随）：反向根据用户脸部坐标驱动 `model.focus()` 真实眼神对视 + AI 声纹共振口型 + 情绪表情。
 */
import React, { useEffect, useRef, useState } from "react";
import type { FaceRigState, RealmEmotionTag } from "@shared/realm-hud";

export interface Live2dAvatarOption {
  id: string;
  name: string;
  model: string;
}

export const BUILTIN_LIVE2D_AVATARS: Live2dAvatarOption[] = [
  { id: "live2d-hiyori", name: "日和 Hiyori", model: "../renderer/live2d/Hiyori/Hiyori.model3.json" },
  { id: "live2d-haru", name: "春 Haru", model: "../renderer/live2d/Haru/Haru.model3.json" },
  { id: "live2d-mao", name: "真央 Mao", model: "../renderer/live2d/Mao/Mao.model3.json" },
];

export function resolveLive2dModelUrl(rawModel: string): string {
  const m = String(rawModel || "").trim();
  if (!m) return BUILTIN_LIVE2D_AVATARS[0]!.model;
  if (/^(https?:|file:|harness-model:|data:|\.\.\/)/i.test(m)) return m;
  if (m.startsWith("/")) return `file://${encodeURI(m).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
  return `../renderer/${m.replace(/^\.\//, "")}`;
}

const EMOTION_POSE: Record<RealmEmotionTag, { smile: number; browY: number; mouthForm: number; angleZ: number }> = {
  neutral: { smile: 0.08, browY: 0, mouthForm: 0.1, angleZ: 0 },
  joy: { smile: 0.9, browY: 0.25, mouthForm: 0.8, angleZ: 5 },
  proud: { smile: 0.6, browY: 0.35, mouthForm: 0.55, angleZ: -4 },
  focus: { smile: 0.05, browY: -0.22, mouthForm: -0.08, angleZ: -2 },
  warn: { smile: 0, browY: -0.5, mouthForm: -0.4, angleZ: -5 },
  empathetic: { smile: 0.45, browY: 0.12, mouthForm: 0.3, angleZ: 6 },
  shy: { smile: 0.85, browY: -0.15, mouthForm: 0.4, angleZ: 8 },
};

let live2dRuntimePromise: Promise<boolean> | null = null;

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-realm-l2d="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.async = false;
    s.dataset.realmL2d = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`加载失败: ${src}`));
    document.head.appendChild(s);
  });
}

async function ensureLive2dRuntime(): Promise<boolean> {
  if ((window as any).PIXI?.live2d?.Live2DModel) return true;
  if (!live2dRuntimePromise) {
    live2dRuntimePromise = (async () => {
      try {
        await loadScriptOnce("../renderer/vendor/live2dcubismcore.min.js");
        await loadScriptOnce("../renderer/vendor/pixi.min.js");
        await loadScriptOnce("../renderer/vendor/unsafe-eval.min.js").catch(() => {});
        await loadScriptOnce("../renderer/vendor/cubism4.min.js");
        return Boolean((window as any).PIXI?.live2d?.Live2DModel);
      } catch {
        return false;
      }
    })();
  }
  return live2dRuntimePromise;
}

interface LiveAvatarLayerProps {
  role: "vtuber" | "companion";
  skinId: string;
  customModelUrl?: string;
  emotion: RealmEmotionTag;
  calmMotion: boolean;
  /** 读取最新实时面部骨骼姿态与音频能量的回调（零 React 60Hz 重渲染） */
  sampleState: () => {
    rig: FaceRigState;
    micLevel: number;
    aiLevel: number;
    pointerX: number;
    pointerY: number;
  };
  onTap?: () => void;
  className?: string;
  width?: number;
  height?: number;
}

export const LiveAvatarLayer: React.FC<LiveAvatarLayerProps> = ({
  role,
  skinId,
  customModelUrl,
  emotion,
  calmMotion,
  sampleState,
  onTap,
  className = "",
  width = 240,
  height = 300,
}) => {
  const l2dCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [l2dReady, setL2dReady] = useState(false);

  const stateFnRef = useRef(sampleState);
  stateFnRef.current = sampleState;
  const emotionRef = useRef(emotion);
  emotionRef.current = emotion;
  const calmRef = useRef(calmMotion);
  calmRef.current = calmMotion;

  // 1. 尝试挂载真实 Live2D Cubism 4 模型
  useEffect(() => {
    let cancelled = false;
    let app: any = null;
    let model: any = null;

    const mount = async () => {
      const ok = await ensureLive2dRuntime();
      if (!ok || cancelled || !l2dCanvasRef.current) {
        setL2dReady(false);
        return;
      }
      const PIXI = (window as any).PIXI;
      const { Live2DModel } = PIXI.live2d;
      try {
        Live2DModel.registerTicker(PIXI.Ticker);
      } catch {
        /* already registered */
      }

      const spec = BUILTIN_LIVE2D_AVATARS.find((a) => a.id === skinId) ?? BUILTIN_LIVE2D_AVATARS[0]!;
      const modelUrl = customModelUrl ? resolveLive2dModelUrl(customModelUrl) : spec.model;
      try {
        app = new PIXI.Application({
          view: l2dCanvasRef.current,
          width,
          height,
          backgroundAlpha: 0,
          antialias: true,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
        });
        model = await Live2DModel.from(modelUrl, { autoInteract: false });
        if (cancelled) {
          model.destroy();
          app.destroy(false);
          return;
        }
        const bw = model.width || 1;
        const bh = model.height || 1;
        // 半身特写安全构图：保证头顶与眼神清晰呈现
        const sc = Math.min((width * 1.45) / bw, (height * 1.62) / bh);
        model.anchor.set(0.5, 0);
        model.scale.set(sc);
        model.position.set(width / 2, 6);
        app.stage.addChild(model);

        const smoothPose = { yaw: 0, pitch: 0, roll: 0, mouth: 0, smile: 0, browY: 0, mouthForm: 0 };

        model.internalModel.on("beforeModelUpdate", () => {
          const core = model.internalModel.coreModel;
          const { rig, micLevel, aiLevel, pointerX, pointerY } = stateFnRef.current();
          const expr = EMOTION_POSE[emotionRef.current] ?? EMOTION_POSE.neutral;
          const k = calmRef.current ? 0.08 : 0.22;

          let targetYaw = 0;
          let targetPitch = 0;
          let targetRoll = 0;
          let targetMouth = 0;

          if (role === "vtuber") {
            // 真 52 维 ARKit 面捕（neural）或离线兜底（optical）：头动、独立眨眼、视线、微笑、挑眉、鼓腮、口型全映射！
            const isNeural = rig.source === "neural" && rig.confidence > 0.25;
            targetYaw = (rig.confidence > 0.15 ? rig.yaw : pointerX * 0.65) * 28;
            targetPitch = (rig.confidence > 0.15 ? -rig.pitch : -pointerY * 0.5) * 22;
            targetRoll = (rig.confidence > 0.15 ? rig.roll : pointerX * 0.12) * (isNeural ? 52 : 38);
            targetMouth = Math.max(rig.mouthOpen, micLevel * 1.3);
            if (isNeural) {
              smoothPose.smile += (rig.smile - smoothPose.smile) * 0.35;
              smoothPose.browY += (rig.browY - smoothPose.browY) * 0.35;
              smoothPose.mouthForm += (rig.mouthForm - smoothPose.mouthForm) * 0.35;
            } else {
              smoothPose.smile += (expr.smile - smoothPose.smile) * 0.12;
              smoothPose.browY += (expr.browY - smoothPose.browY) * 0.12;
              smoothPose.mouthForm += (expr.mouthForm - smoothPose.mouthForm) * 0.12;
            }
          } else {
            // AI 全息伴侣眼神跟随：反向盯着用户在屏幕中的人脸位置看！
            const lookUserX = (rig.faceCenterX - 0.68) * 1.8;
            const lookUserY = (0.42 - rig.faceCenterY) * 1.5;
            targetYaw = Math.max(-24, Math.min(24, lookUserX * 22 + pointerX * 5));
            targetPitch = Math.max(-18, Math.min(18, lookUserY * 18 - pointerY * 4));
            targetRoll = expr.angleZ;
            targetMouth = Math.min(1, aiLevel * 1.55);
            // 伴侣温和情绪共振（你大笑时伴侣也微微带笑意）
            const resSmile = Math.max(expr.smile, rig.source === "neural" ? rig.smile * 0.65 : 0);
            smoothPose.smile += (resSmile - smoothPose.smile) * 0.12;
            smoothPose.browY += (expr.browY - smoothPose.browY) * 0.12;
            smoothPose.mouthForm += (expr.mouthForm - smoothPose.mouthForm) * 0.12;
          }

          smoothPose.yaw += (targetYaw - smoothPose.yaw) * k;
          smoothPose.pitch += (targetPitch - smoothPose.pitch) * k;
          smoothPose.roll += (targetRoll - smoothPose.roll) * k;
          smoothPose.mouth += (targetMouth - smoothPose.mouth) * 0.42;

          try {
            core.setParameterValueById("ParamAngleX", smoothPose.yaw);
            core.setParameterValueById("ParamAngleY", smoothPose.pitch);
            core.setParameterValueById("ParamAngleZ", smoothPose.roll);
            core.setParameterValueById("ParamBodyAngleX", smoothPose.yaw * 0.32);
            core.setParameterValueById("ParamBodyAngleZ", smoothPose.roll * 0.25);
            const eyeX = role === "vtuber" && rig.source === "neural" ? rig.lookX : Math.max(-1, Math.min(1, smoothPose.yaw / 24));
            const eyeY = role === "vtuber" && rig.source === "neural" ? rig.lookY : Math.max(-1, Math.min(1, smoothPose.pitch / 20));
            core.setParameterValueById("ParamEyeBallX", eyeX);
            core.setParameterValueById("ParamEyeBallY", eyeY);
            if (role === "vtuber") {
              core.setParameterValueById("ParamEyeLOpen", rig.eyeLeftOpen);
              core.setParameterValueById("ParamEyeROpen", rig.eyeRightOpen);
              if (rig.cheek > 0.05) core.setParameterValueById("ParamCheek", rig.cheek);
            }
            core.setParameterValueById("ParamMouthOpenY", Math.min(1, smoothPose.mouth));
            core.setParameterValueById("ParamMouthForm", smoothPose.mouthForm);
            core.setParameterValueById("ParamEyeLSmile", smoothPose.smile);
            core.setParameterValueById("ParamEyeRSmile", smoothPose.smile);
            core.setParameterValueById("ParamBrowLY", smoothPose.browY);
            core.setParameterValueById("ParamBrowRY", smoothPose.browY);
          } catch {
            /* 兼容缺省参数的自定义模型 */
          }
        });

        setL2dReady(true);
      } catch {
        setL2dReady(false);
      }
    };

    void mount();
    return () => {
      cancelled = true;
      try {
        if (model && app?.stage) app.stage.removeChild(model);
        model?.destroy?.();
        app?.destroy?.(false);
      } catch {
        /* ignore */
      }
    };
  }, [role, skinId, customModelUrl, width, height]);

  // 2. 精致 Canvas2D 全息虚拟形象兜底（当 Vite 开发服务或 Live2D 未加载时仍 60fps 惊艳呈现）
  useEffect(() => {
    if (l2dReady) return;
    const canvas = fallbackCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf = 0;
    const draw = (now: number) => {
      if (document.hidden) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const { rig, micLevel, aiLevel, pointerX, pointerY } = stateFnRef.current();
      const t = now * 0.001;
      const isComp = role === "companion";
      const sc = Math.min(width / 170, height / 210);
      const cx = width / 2;
      const cy = height * 0.56 + (calmRef.current ? 0 : Math.sin(t * 1.6) * 3);

      const yaw = isComp ? (rig.faceCenterX - 0.65) * 1.4 : rig.confidence > 0.15 ? rig.yaw : pointerX * 0.65;
      const pitch = isComp ? (rig.faceCenterY - 0.44) * 1.2 : rig.confidence > 0.15 ? rig.pitch : pointerY * 0.5;
      const mouth = isComp ? Math.min(1, aiLevel * 1.6) : Math.min(1, Math.max(rig.mouthOpen, micLevel * 1.4));
      const blink = isComp ? (Math.sin(t * 0.78 + 1.2) > 0.975 ? 0.92 : 0) : 1 - rig.eyeLeftOpen;
      const accent = isComp ? "#38bdf8" : "#7dd3fc";

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(cx, cy);

      if (isComp) {
        const cone = ctx.createLinearGradient(0, 56 * sc, 0, 96 * sc);
        cone.addColorStop(0, "rgba(56,189,248,0.22)");
        cone.addColorStop(1, "rgba(56,189,248,0)");
        ctx.fillStyle = cone;
        ctx.beginPath();
        ctx.moveTo(-36 * sc, 56 * sc);
        ctx.lineTo(36 * sc, 56 * sc);
        ctx.lineTo(14 * sc, 96 * sc);
        ctx.lineTo(-14 * sc, 96 * sc);
        ctx.closePath();
        ctx.fill();
      }

      // 躯干与领口光效
      ctx.save();
      ctx.translate(yaw * 4 * sc, 0);
      ctx.beginPath();
      ctx.moveTo(-52 * sc, 86 * sc);
      ctx.quadraticCurveTo(-40 * sc, 32 * sc, -14 * sc, 24 * sc);
      ctx.lineTo(14 * sc, 24 * sc);
      ctx.quadraticCurveTo(40 * sc, 32 * sc, 52 * sc, 86 * sc);
      ctx.closePath();
      ctx.fillStyle = isComp ? "rgba(22,46,78,0.88)" : "#1c2c4a";
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      // 头部三轴转动
      ctx.save();
      ctx.translate(yaw * 8 * sc, -22 * sc + pitch * 6 * sc);
      ctx.rotate(yaw * 0.1);

      ctx.beginPath();
      ctx.ellipse(0, -4 * sc, 39 * sc, 43 * sc, 0, 0, Math.PI * 2);
      ctx.fillStyle = isComp ? "rgba(20,38,68,0.9)" : "#18243d";
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(yaw * 4 * sc, 4 * sc + pitch * 2 * sc, 28 * sc, 33 * sc, 0, 0, Math.PI * 2);
      ctx.fillStyle = isComp ? "rgba(224,242,254,0.92)" : "#f3e6df";
      ctx.fill();

      const fx = yaw * 6 * sc;
      const fy = 4 * sc + pitch * 4 * sc;
      const eyeOpen = Math.max(0.08, 1 - blink);
      [-11 * sc, 11 * sc].forEach((ex) => {
        ctx.save();
        ctx.translate(fx + ex, fy - 2 * sc);
        ctx.scale(1, eyeOpen);
        ctx.beginPath();
        ctx.ellipse(0, 0, 5.4 * sc, 4.6 * sc, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(yaw * 2.2 * sc, pitch * 1.6 * sc, 2.8 * sc, 0, Math.PI * 2);
        ctx.fillStyle = isComp ? "#0284c7" : "#2563eb";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(yaw * 2.4 * sc, pitch * 1.7 * sc, 1.3 * sc, 0, Math.PI * 2);
        ctx.fillStyle = "#0b1120";
        ctx.fill();
        ctx.restore();
      });

      ctx.beginPath();
      ctx.ellipse(fx, fy + 13 * sc, (5 + (1 - mouth * 0.2) * 2) * sc, (1.4 + mouth * 7.2) * sc, 0, 0, Math.PI * 2);
      ctx.fillStyle = isComp ? "#0369a1" : "#c0566b";
      ctx.fill();

      ctx.restore();
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [l2dReady, role, width, height]);

  return (
    <div
      onClick={onTap}
      role={onTap ? "button" : undefined}
      title={onTap ? "点击与 AI 全息伴侣互动" : undefined}
      className={`relative flex items-center justify-center ${onTap ? "pointer-events-auto cursor-pointer" : "pointer-events-none"} ${className}`}
      style={{ width, height }}
    >
      <canvas
        ref={l2dCanvasRef}
        className={`h-full w-full transition-opacity duration-300 ${l2dReady ? "opacity-100" : "opacity-0 absolute"}`}
        style={
          role === "companion"
            ? { filter: "drop-shadow(0 0 18px rgba(56,189,248,0.42))" }
            : { filter: "drop-shadow(0 8px 24px rgba(14,165,233,0.28))" }
        }
      />
      {!l2dReady && <canvas ref={fallbackCanvasRef} className="h-full w-full" />}
    </div>
  );
};
