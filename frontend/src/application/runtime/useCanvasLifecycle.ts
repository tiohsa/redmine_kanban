import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { scheduleAnimationFrame } from '../../infrastructure/runtime/frame';

type UseCanvasLifecycleOptions = {
  hostRef: RefObject<HTMLDivElement | null>;
  draw: () => void;
  onResize: () => void;
  onEscape?: () => void;
  onWheel?: (event: WheelEvent) => void;
};

export function useCanvasLifecycle({
  hostRef,
  draw,
  onResize,
  onEscape,
  onWheel,
}: UseCanvasLifecycleOptions): () => void {
  const cancelFrameRef = useRef<(() => void) | null>(null);
  const drawRef = useRef(draw);
  const onResizeRef = useRef(onResize);
  const onEscapeRef = useRef(onEscape);
  const onWheelRef = useRef(onWheel);
  const hasWheelHandler = Boolean(onWheel);

  useLayoutEffect(() => {
    drawRef.current = draw;
    onResizeRef.current = onResize;
    onEscapeRef.current = onEscape;
    onWheelRef.current = onWheel;
  });

  const scheduleDraw = useCallback(() => {
    if (cancelFrameRef.current !== null) return;
    cancelFrameRef.current = scheduleAnimationFrame(() => {
      cancelFrameRef.current = null;
      drawRef.current();
    });
  }, []);

  useLayoutEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const host = hostRef.current;
    onResizeRef.current();
    if (!host || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      onResizeRef.current();
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [hostRef]);

  useEffect(() => () => {
    cancelFrameRef.current?.();
    cancelFrameRef.current = null;
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscapeRef.current?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !hasWheelHandler) return undefined;
    const handleWheel = (event: WheelEvent) => {
      onWheelRef.current?.(event);
    };
    host.addEventListener('wheel', handleWheel, { passive: false });
    return () => host.removeEventListener('wheel', handleWheel);
  }, [hostRef, hasWheelHandler]);

  return scheduleDraw;
}
