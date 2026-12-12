import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { PanelBottomClose, GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AgentTabsHost } from "@/components/ai/tabs/AgentTabsHost";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";
import { clampRect, type Rect } from "@/lib/overlay-rect";
import { assistantMinimumWidth } from "@/lib/assistant-layout";

const KEY = "oleafly.ai.overlay.rect";

function savedRect(): Rect | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Rect) : null;
  } catch {
    return null;
  }
}

function loadRect(): Rect {
  const saved = savedRect();
  if (saved) return saved;
  const w = Math.max(440, Math.round(window.innerWidth * 0.32));
  const h = Math.min(720, window.innerHeight - 80);
  return { x: window.innerWidth - w - 24, y: 64, w, h };
}

export function CopilotOverlay() {
  const { t } = useTranslation(["common", "ai"]);
  const floating = useSettingsStore((s) => s.chatFloating);
  const appFontSize = useSettingsStore((s) => s.appFontSize);
  const setFloating = useSettingsStore((s) => s.setChatFloating);
  const minimumWidth = assistantMinimumWidth(appFontSize);
  const [rect, setRect] = useState<Rect>(() =>
    clampRect(
      loadRect(),
      { width: window.innerWidth, height: window.innerHeight },
      minimumWidth,
    ),
  );

  const persist = useCallback((r: Rect) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(r));
    } catch (error) {
      void logError("save the assistant overlay position", error);
    }
  }, []);

  useEffect(() => {
    if (!floating) return;
    setRect((r) =>
      clampRect(
        r,
        { width: window.innerWidth, height: window.innerHeight },
        minimumWidth,
      ),
    );
    const onResize = () =>
      setRect((r) =>
        clampRect(
          r,
          { width: window.innerWidth, height: window.innerHeight },
          minimumWidth,
        ),
      );
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [floating, minimumWidth]);

  const startDrag = (mode: "move" | "resize", e: ReactPointerEvent) => {
    e.preventDefault();
    let current = rect;
    const dx = e.clientX - rect.x;
    const dy = e.clientY - rect.y;

    const move = (ev: PointerEvent) => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      const next =
        mode === "move"
          ? { ...current, x: ev.clientX - dx, y: ev.clientY - dy }
          : { ...current, w: ev.clientX - current.x, h: ev.clientY - current.y };
      current = clampRect(next, vp, minimumWidth);
      setRect(current);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      persist(current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (!floating) return null;

  return createPortal(
    <div
      role="dialog"
      aria-label={t(($) => $.ai.shell.overlayTitle)}
      data-testid="copilot-overlay"
      className="fixed z-[70] flex flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
    >
      <div
        data-testid="copilot-overlay-drag"
        onPointerDown={(e) => startDrag("move", e)}
        className="flex h-8 cursor-move items-center justify-between border-b bg-muted/40 px-2"
      >
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <GripVertical className="size-3.5" /> {t(($) => $.ai.shell.overlayTitle)}
        </span>
        <TooltipIconButton
          label={t(($) => $.ai.shell.dockAriaLabel)}
          tone="muted"
          data-testid="copilot-overlay-dock"
          onClick={() => setFloating(false)}
          className="size-6 [&_svg]:size-3.5"
        >
          <PanelBottomClose />
        </TooltipIconButton>
      </div>
      <div className="min-h-0 flex-1">
        <AgentTabsHost />
      </div>
      <div
        data-testid="copilot-overlay-resize"
        onPointerDown={(e) => startDrag("resize", e)}
        className="absolute bottom-0 right-0 size-4 cursor-nwse-resize"
      />
    </div>,
    document.body,
  );
}
