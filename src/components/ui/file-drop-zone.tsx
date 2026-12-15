import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { i18n } from "@/i18n";
import { isNativeFileDrop, takeNativeDrop } from "@/lib/native-drop";
import { notifyError } from "@/lib/toast";
import { cn } from "@/lib/utils";

async function readNativeDrop(onFile: (file: File | null) => void): Promise<void> {
  const [dropped] = await takeNativeDrop();
  if (!dropped) return;
  try {
    onFile(await dropped.read());
  } catch (error) {
    notifyError("read dropped file", error, i18n.t(($) => $.core.project.importFailed));
  }
}

export function FileDropZone({
  accept,
  icon,
  title,
  hint,
  onFile,
  inputLabel,
  testId,
  inputTestId,
  className,
}: Readonly<{
  accept?: string;
  icon: ReactNode;
  title: ReactNode;
  hint: ReactNode;
  onFile: (file: File | null) => void;
  inputLabel?: string;
  testId?: string;
  inputTestId?: string;
  className?: string;
}>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const acceptDrag = (event: DragEvent) => {
    event.preventDefault();
    setDragging(true);
  };
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        onClick={() => inputRef.current?.click()}
        onDragEnter={acceptDrag}
        onDragOver={acceptDrag}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const dropped = event.dataTransfer.files[0];
          if (dropped || !isNativeFileDrop(event.dataTransfer)) onFile(dropped ?? null);
          else void readNativeDrop(onFile);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed px-8 py-10 text-center transition-colors focus-visible:border-focus",
          dragging ? "border-primary bg-primary/5" : "border-border bg-muted/20 hover:border-primary/60",
          className,
        )}
      >
        <span className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary [&_svg]:size-5">
          {icon}
        </span>
        <span>
          <span className="block text-sm font-semibold text-foreground">{title}</span>
          <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={inputLabel}
        data-testid={inputTestId}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}
