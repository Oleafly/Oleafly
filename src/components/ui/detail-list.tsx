import { type ReactNode, useId } from "react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export interface DetailListItem {
  key: string;
  title: string;
  detail: string;
}

export interface DetailChoice extends DetailListItem {
  leading?: ReactNode;
}

const FRAME = "mt-3 max-h-48 divide-y overflow-y-auto rounded-md border text-xs";

export function DetailList({ items, testId }: Readonly<{ items: readonly DetailListItem[]; testId?: string }>) {
  return (
    <ul className={FRAME} data-testid={testId}>
      {items.map((item) => (
        <li key={item.key} className="px-3 py-2">
          <p className="truncate font-medium">{item.title}</p>
          <p className="text-muted-foreground">{item.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export function DetailChoiceList({
  items,
  value,
  onValueChange,
  label,
  testId,
}: Readonly<{
  items: readonly DetailChoice[];
  value: string | null;
  onValueChange: (key: string) => void;
  label: string;
  testId?: string;
}>) {
  const id = useId();
  return (
    <RadioGroup
      value={value ?? ""}
      onValueChange={onValueChange}
      aria-label={label}
      className={`${FRAME} gap-0`}
      data-testid={testId}
    >
      {items.map((item) => {
        const itemId = `${id}-${item.key}`;
        return (
          <label
            key={item.key}
            htmlFor={itemId}
            className="flex cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/60 has-[[data-state=checked]]:bg-primary/10 motion-reduce:transition-none"
          >
            <RadioGroupItem id={itemId} value={item.key} />
            {item.leading}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{item.title}</span>
              {item.detail ? <span className="block truncate text-muted-foreground">{item.detail}</span> : null}
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}
