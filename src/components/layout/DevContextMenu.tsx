import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bug, DatabaseZap, RefreshCw } from "lucide-react";
import { MenuRow } from "@/components/ui/menu-row";
import { useDismiss } from "@/components/ui/use-dismiss";
import { lazy } from "@/lib/preloadable";
import { openDevtools } from "@/lib/tauri";
import { cn, FROSTED } from "@/lib/utils";

const QueryDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@tanstack/react-query-devtools").then((module) => ({ default: module.ReactQueryDevtoolsPanel })),
    )
  : null;

export function DevContextMenu() {
  const { t } = useTranslation(["shell"]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [queries, setQueries] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onContext = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY });
    };
    document.addEventListener("contextmenu", onContext);
    return () => document.removeEventListener("contextmenu", onContext);
  }, []);

  useDismiss(menu !== null, [menuRef], () => setMenu(null), {
    closeOnEscape: true,
    pointerEvent: "mousedown",
  });

  useEffect(() => {
    if (!menu) return;
    const closeAlways = () => setMenu(null);
    window.addEventListener("resize", closeAlways);
    window.addEventListener("blur", closeAlways);
    return () => {
      window.removeEventListener("resize", closeAlways);
      window.removeEventListener("blur", closeAlways);
    };
  }, [menu]);

  if (!import.meta.env.DEV) return null;

  const devtools =
    queries && QueryDevtools ? (
      <div className="fixed inset-x-0 bottom-0 z-[290] h-[45vh] border-t bg-background">
        <Suspense fallback={null}>
          <QueryDevtools style={{ height: "100%" }} onClose={() => setQueries(false)} />
        </Suspense>
      </div>
    ) : null;
  if (!menu) return devtools;

  const left = Math.min(menu.x, window.innerWidth - 176);
  const top = Math.min(menu.y, window.innerHeight - 120);

  return (
    <>
    {devtools}
    <div
      ref={menuRef}
      className={cn("fixed z-[300] min-w-[160px] overflow-hidden rounded-md border p-1 text-sm shadow-lg", FROSTED)}
      style={{ top, left }}
    >
      <MenuRow
        icon={<RefreshCw className="size-3.5" />}
        label={t(($) => $.shell.devMenu.refreshApp)}
        onClick={() => {
          setMenu(null);
          window.location.reload();
        }}
      />
      <MenuRow
        icon={<Bug className="size-3.5" />}
        label={t(($) => $.shell.devMenu.inspect)}
        onClick={() => {
          setMenu(null);
          void openDevtools();
        }}
      />
      <MenuRow
        icon={<DatabaseZap className="size-3.5" />}
        label={t(($) => $.shell.devMenu.queryDevtools)}
        onClick={() => {
          setMenu(null);
          setQueries((shown) => !shown);
        }}
      />
    </div>
    </>
  );
}
