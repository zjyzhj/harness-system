import React, { useEffect, useLayoutEffect, useRef } from "react";

interface KeepAlivePaneProps {
  /** 当前面板是否处于可见激活态 */
  active: boolean;
  /** 是否已完成首次访问并挂载（未访问前不创建 DOM，避免拖慢冷启动） */
  mounted: boolean;
  /** 激活态容器样式，默认占满剩余弹性空间 */
  className?: string;
  children: React.ReactNode;
}

/**
 * 视图保活容器：
 * - 非激活态使用 `hidden`（display: none）彻底释放 GPU 合成层、backdrop-filter 与 CSS 动画开销，同时保留 React 组件树与 DOM 状态；
 * - 激活期间以 capture passive 方式轻量记录子滚动容器位置；再次切回时在绘制前（useLayoutEffect）精准恢复滚动位置；
 * - 若滚动容器声明了 `data-keepalive-scroll-stick="bottom"`（例如处于贴底态的对话流），恢复时自动吸附最新底部而非回到旧位置。
 */
export function KeepAlivePane({
  active,
  mounted,
  className = "flex min-h-0 min-w-0 flex-1",
  children,
}: KeepAlivePaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const scrollMapRef = useRef<Map<HTMLElement, { top: number; left: number }>>(new Map());
  const wasActiveRef = useRef(active);

  useEffect(() => {
    const host = hostRef.current;
    if (!mounted || !active || !host) return;
    const onScroll = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      scrollMapRef.current.set(target, { top: target.scrollTop, left: target.scrollLeft });
    };
    host.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      host.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [mounted, active]);

  useLayoutEffect(() => {
    const prevActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (!mounted || !active || prevActive) return;

    const host = hostRef.current;
    const map = scrollMapRef.current;
    for (const [el, pos] of Array.from(map.entries())) {
      if (!el.isConnected) {
        map.delete(el);
        continue;
      }
      if (el.dataset.keepaliveScrollStick === "bottom") {
        el.scrollTop = el.scrollHeight;
      } else {
        el.scrollTop = pos.top;
        el.scrollLeft = pos.left;
      }
    }
    if (host) {
      const stickBottomEls = host.querySelectorAll<HTMLElement>('[data-keepalive-scroll-stick="bottom"]');
      stickBottomEls.forEach((el) => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [mounted, active]);

  if (!mounted) return null;

  return (
    <div ref={hostRef} className={active ? className : "hidden"} aria-hidden={!active || undefined}>
      {children}
    </div>
  );
}
