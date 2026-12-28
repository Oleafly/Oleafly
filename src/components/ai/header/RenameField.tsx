import { useTranslation } from "react-i18next";
import { RenameField as Field, type RenameEnd } from "@/components/ui/rename-field";
import { cn } from "@/lib/utils";

export type { RenameEnd };

export function RenameField({
  initial,
  className,
  onDone,
}: Readonly<{
  initial: string;
  className?: string;
  onDone: (title: string | null, end: RenameEnd) => void;
}>) {
  const { t } = useTranslation(["ai"]);
  return (
    <Field
      initial={initial}
      label={t(($) => $.ai.acp.history.renameLabel)}
      maxLength={120}
      buttonsCancel
      className={cn("h-7 px-2 py-0 text-sm", className)}
      onDone={(title, end) => onDone(title, end)}
    />
  );
}
