import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

const FEW = 5;

export function FewChips<T>({
  items,
  onClear,
  children,
}: Readonly<{ items: readonly T[]; onClear?: () => void; children: (item: T) => ReactNode }>) {
  const { t } = useTranslation(["common"]);
  const [all, setAll] = useState(false);
  if (items.length <= FEW + 1) return items.map(children);
  return (
    <>
      {(all ? items : items.slice(0, FEW)).map(children)}
      <Button type="button" variant="ghost" size="xs" aria-expanded={all} onClick={() => setAll((shown) => !shown)}>
        {all ? t(($) => $.common.actions.showLess) : `${t(($) => $.common.actions.showMore)} (${items.length - FEW})`}
      </Button>
      {onClear ? (
        <Button type="button" variant="ghost" size="xs" onClick={onClear}>
          {t(($) => $.common.actions.clear)}
        </Button>
      ) : null}
    </>
  );
}
