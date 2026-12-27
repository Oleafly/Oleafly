import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Box, FolderOpen, Layers, type LucideIcon, Package, Plus, User } from "lucide-react";
import type { LayerId, SnippetRecord } from "@oleafly/snippets";
import { Button } from "@/components/ui/button";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { SectionHeading } from "@/components/ui/section-heading";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export interface SnippetCollection {
  id: string;
  name: string;
  layer: LayerId;
  count: number;
  enabled: boolean;
}

const LAYER_ICONS: Readonly<Record<LayerId, LucideIcon>> = { user: User, project: FolderOpen, pack: Package, builtin: Box };

export function collectionsOf(
  records: readonly SnippetRecord[],
  names: (collection: string) => string,
  disabled: ReadonlySet<string>,
  extra: readonly { id: string; layer: LayerId }[],
): SnippetCollection[] {
  const found = new Map<string, SnippetCollection>();
  for (const { id, layer } of extra) {
    found.set(id, { id, name: names(id), layer, count: 0, enabled: !disabled.has(id) });
  }
  for (const record of records) {
    const known = found.get(record.collection);
    if (known) known.count += 1;
    else found.set(record.collection, { id: record.collection, name: names(record.collection), layer: record.layer, count: 1, enabled: !disabled.has(record.collection) });
  }
  return [...found.values()];
}

const ROW = "relative flex h-10 items-center rounded-lg border bg-card transition-colors hover:bg-muted/55 has-[button:focus-visible]:border-focus";

function CollectionRow({
  icon: Icon,
  name,
  count,
  active,
  off = false,
  onSelect,
  children,
}: Readonly<{
  icon: LucideIcon;
  name: string;
  count: number;
  active: boolean;
  off?: boolean;
  onSelect: () => void;
  children?: ReactNode;
}>) {
  return (
    <div className={cn(ROW, active && cn(SELECTED_BORDER, "bg-primary/15 hover:bg-primary/15"))}>
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={onSelect}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-2.5 whitespace-nowrap rounded-[inherit] px-2.5 text-left text-sm",
          active && "font-medium",
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className={cn("min-w-0 truncate", off && !active && "text-muted-foreground")}>{name}</span>
        <span className="ml-auto font-mono text-xs text-muted-foreground">{count}</span>
      </button>
      <span className="mr-2.5 flex w-9 shrink-0 justify-end">{children}</span>
    </div>
  );
}

export function SnippetCollections({
  collections,
  total,
  selected,
  onSelect,
  onToggle,
  onAdd,
}: Readonly<{
  collections: readonly SnippetCollection[];
  total: number;
  selected: string | null;
  onSelect: (collection: string | null) => void;
  onToggle: (collection: string, enabled: boolean) => void;
  onAdd: () => void;
}>) {
  const { t } = useTranslation(["settings"]);
  const groups = [
    { key: "mine", label: t(($) => $.settings.snippets.library.mine), layers: ["user", "project"] },
    { key: "packs", label: t(($) => $.settings.snippets.library.packs), layers: ["pack"] },
    { key: "builtIn", label: t(($) => $.settings.snippets.library.builtIn), layers: ["builtin"] },
  ] as const;
  return (
    <nav aria-label={t(($) => $.settings.snippets.library.collections)} className="flex flex-col gap-1.5">
      <CollectionRow
        icon={Layers}
        name={t(($) => $.settings.snippets.library.all)}
        count={total}
        active={selected === null}
        onSelect={() => onSelect(null)}
      />
      {groups.map((group) => {
        const members = collections.filter((collection) => (group.layers as readonly LayerId[]).includes(collection.layer));
        if (members.length === 0) return null;
        return (
          <div key={group.key} className="flex flex-col gap-1.5">
            <SectionHeading as="h4" className="mt-2 px-2.5">
              {group.label}
            </SectionHeading>
            {members.map((collection) => (
              <CollectionRow
                key={collection.id}
                icon={LAYER_ICONS[collection.layer]}
                name={collection.name}
                count={collection.count}
                active={selected === collection.id}
                off={!collection.enabled}
                onSelect={() => onSelect(collection.id)}
              >
                <Switch
                  checked={collection.enabled}
                  onCheckedChange={(enabled) => onToggle(collection.id, enabled)}
                  aria-label={t(($) => $.settings.snippets.library.useCollection, { name: collection.name })}
                />
              </CollectionRow>
            ))}
          </div>
        );
      })}
      <Button
        type="button"
        variant="ghost"
        className="mt-2 h-10 justify-start gap-2.5 rounded-lg border border-dashed border-input px-2.5 text-muted-foreground"
        onClick={onAdd}
      >
        <Plus aria-hidden />
        {t(($) => $.settings.snippets.library.add)}
      </Button>
    </nav>
  );
}
