import { Plus, X } from "lucide-react";
import { type KeyboardEvent, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { SearchField } from "@/components/ui/search-field";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const ENABLED_ITEM = '[role="menuitem"]:not([data-disabled])';

export interface BranchSwitcherProps {
  readonly children: ReactElement;
  readonly branches: readonly string[];
  readonly current: string | null;
  readonly worktrees?: readonly string[];
  readonly loading?: boolean;
  readonly busy?: boolean;
  readonly switchBlocked?: string | null;
  readonly error?: string | null;
  readonly align?: "start" | "end";
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onCheckout: (branch: string) => Promise<boolean> | undefined;
  readonly onCreateRequest?: () => void;
  readonly onCreate?: (name: string) => Promise<boolean>;
}

function typed(event: KeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

function keepKeysFromMenu(event: KeyboardEvent) {
  if (typed(event) || event.key === "Backspace") event.stopPropagation();
}

export function BranchNameForm({
  value,
  onChange,
  onSubmit,
  onCancel,
  busy = false,
  className,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  busy?: boolean;
  className?: string;
}>) {
  const { t } = useTranslation(["common", "shell"]);
  const name = t(($) => $.shell.sourceControl.branchName);
  return (
    <div className={cn("flex gap-1.5", className)}>
      <Input
        {...LITERAL_INPUT}
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !isImeEnter(event)) onSubmit();
          if (event.key === "Escape") onCancel();
        }}
        placeholder={name}
        aria-label={name}
        className="h-7 text-xs"
      />
      <Button size="xs" disabled={!value.trim() || busy} onClick={onSubmit}>
        {t(($) => $.shell.sourceControl.create)}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t(($) => $.common.actions.cancel)}
        onClick={onCancel}
      >
        <X />
      </Button>
    </div>
  );
}

export function BranchSwitcher({
  children,
  branches,
  current,
  worktrees = [],
  loading = false,
  busy = false,
  switchBlocked = null,
  error = null,
  align = "end",
  open: openProp,
  onOpenChange,
  onCheckout,
  onCreateRequest,
  onCreate,
}: Readonly<BranchSwitcherProps>) {
  const { t } = useTranslation(["common", "shell"]);
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? branches.filter((name) => name.toLocaleLowerCase().includes(needle)) : branches;
  const switchable = (name: string) => !busy && !switchBlocked && name !== current;

  const setOpen = (next: boolean) => {
    if (!next) {
      setQuery("");
      setCreating(false);
    }
    setOwnOpen(next);
    onOpenChange?.(next);
  };

  const holdContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    if (node) searchRef.current?.focus();
  }, []);

  useEffect(() => {
    if (open && !creating) searchRef.current?.focus();
  }, [open, creating]);

  const choose = (name: string): boolean => {
    const result = onCheckout(name);
    if (!result) return true;
    setPending(name);
    void result.then((done) => {
      setPending(null);
      if (done) setOpen(false);
    });
    return false;
  };

  const startCreate = () => {
    if (!onCreate) {
      onCreateRequest?.();
      return true;
    }
    setDraft(query.trim());
    setCreating(true);
    return false;
  };

  const submitCreate = async () => {
    const name = draft.trim();
    if (!name || !onCreate || busy) return;
    if (await onCreate(name)) {
      setDraft("");
      setQuery("");
      setCreating(false);
    }
  };

  const enabledItems = () => [...(contentRef.current?.querySelectorAll<HTMLElement>(ENABLED_ITEM) ?? [])];

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (typed(event)) {
      event.stopPropagation();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = enabledItems();
      (event.key === "ArrowDown" ? items[0] : items.at(-1))?.focus();
      return;
    }
    if (event.key !== "Enter" || isImeEnter(event)) return;
    event.preventDefault();
    const first = shown.find(switchable);
    if (first && choose(first)) setOpen(false);
  };

  const onContentKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const search = searchRef.current;
    if (creating || !search || event.target === search) return;
    if (event.key === "ArrowUp" && event.target === enabledItems()[0]) {
      event.preventDefault();
      search.focus();
      return;
    }
    if (event.defaultPrevented) return;
    const character = typed(event);
    if (!character && event.key !== "Backspace") return;
    event.preventDefault();
    search.focus();
    setQuery((value) => (character ? value + event.key : value.slice(0, -1)));
  };

  const tagOf = (name: string) => {
    if (name === current) return t(($) => $.shell.sourceControl.currentBranchTag);
    return worktrees.includes(name) ? t(($) => $.shell.sourceControl.worktreeBranchTag) : null;
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        ref={holdContent}
        align={align}
        className="w-64"
        onKeyDown={onContentKey}
        onEscapeKeyDown={(event) => {
          if (creating) {
            event.preventDefault();
            setCreating(false);
          } else if (query) {
            event.preventDefault();
            setQuery("");
          }
        }}
      >
        {creating ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: keeps keys typed into the name field away from the menu's typeahead; the field and its buttons stay keyboard reachable
          <div onKeyDown={keepKeysFromMenu} className="space-y-1.5 p-1">
            <DropdownMenuLabel className="px-1 py-0.5">{t(($) => $.shell.sourceControl.createBranch)}</DropdownMenuLabel>
            {error ? <InlineAlert>{error}</InlineAlert> : null}
            <BranchNameForm
              value={draft}
              onChange={setDraft}
              onSubmit={() => void submitCreate()}
              onCancel={() => setCreating(false)}
              busy={busy}
            />
          </div>
        ) : (
          <>
            <SearchField
              value={query}
              onChange={setQuery}
              inputRef={searchRef}
              onKeyDown={onSearchKey}
              label={t(($) => $.shell.sourceControl.searchRefsLabel)}
              placeholder={t(($) => $.shell.sourceControl.searchRefs)}
              variant="underline"
              className="mx-1 mb-1"
            />
            {error ? <InlineAlert className="m-1">{error}</InlineAlert> : null}
            {switchBlocked ? <p className="px-2 py-1 text-xs text-muted-foreground">{switchBlocked}</p> : null}
            <DropdownMenuLabel>{t(($) => $.shell.sourceControl.branch)}</DropdownMenuLabel>
            <div className="max-h-64 overflow-y-auto">
              {loading ? (
                <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
                  <Spinner size="xs" />
                  {t(($) => $.common.state.loading)}
                </p>
              ) : null}
              {!loading && shown.length === 0 && (branches.length > 0 || !error) ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  {t(($) => $.shell.sourceControl.noBranchMatch)}
                </p>
              ) : null}
              {loading
                ? null
                : shown.map((name) => {
                    const tag = tagOf(name);
                    return (
                      <DropdownMenuItem
                        key={name}
                        disabled={!switchable(name)}
                        onSelect={(event) => {
                          if (!choose(name)) event.preventDefault();
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">{name}</span>
                        {pending === name ? <Spinner size="xs" /> : null}
                        {tag ? " " : null}
                        {tag ? <span className="shrink-0 text-xs text-muted-foreground">{tag}</span> : null}
                      </DropdownMenuItem>
                    );
                  })}
            </div>
            <DropdownMenuItem
              disabled={busy || (!onCreate && !onCreateRequest)}
              onSelect={(event) => {
                if (!startCreate()) event.preventDefault();
              }}
            >
              <Plus aria-hidden className="size-3.5 shrink-0" />
              {t(($) => $.shell.sourceControl.createBranch)}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
