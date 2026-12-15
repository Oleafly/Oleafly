import { type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/button";

interface FilePickerButtonProps {
  readonly accept: string;
  readonly icon: ReactNode;
  readonly label: ReactNode;
  readonly onFile: (file: File) => unknown;
  readonly busy?: boolean;
  readonly size?: "xs" | "sm";
  readonly className?: string;
  readonly inputLabel?: string;
  readonly testId?: string;
}

export function FilePickerButton({
  accept,
  icon,
  label,
  onFile,
  busy = false,
  size = "sm",
  className,
  inputLabel,
  testId,
}: FilePickerButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        type="button"
        size={size}
        variant="secondary"
        className={className}
        disabled={busy}
        data-testid={testId}
        onClick={() => input.current?.click()}
      >
        {icon}
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={inputLabel}
        data-testid={testId ? `${testId}-input` : undefined}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void onFile(file);
        }}
      />
    </>
  );
}
