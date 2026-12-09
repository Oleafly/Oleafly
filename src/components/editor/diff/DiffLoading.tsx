import { useTranslation } from "react-i18next";
import { LoadingState } from "@/components/ui/empty";
import { cn } from "@/lib/utils";

export function DiffLoading({ overlay = false }: Readonly<{ overlay?: boolean }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <div className={cn("flex items-center justify-center", overlay ? "absolute inset-0" : "h-full")}>
      <LoadingState label={t(($) => $.editor.diff.loading)} />
    </div>
  );
}
