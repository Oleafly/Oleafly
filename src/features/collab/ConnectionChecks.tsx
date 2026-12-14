import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, CircleMinus, Info, XCircle } from "lucide-react";
import { CheckBadge } from "@/components/ui/check-badge";
import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";
import type { CollabCheckId, CollabConnectionCheck } from "@/lib/tauri";
import { COLLAB_ERROR_CODES, collabErrorMessage } from "./errors";

const CHECK_KEYS = {
  reachable: "reachable",
  https: "https",
  protocol: "protocol",
  websocket: "webSocket",
  sign_in_providers: "signInProviders",
  email: "email",
  clock: "clock",
} as const satisfies Record<CollabCheckId, string>;

type CheckKey = (typeof CHECK_KEYS)[keyof typeof CHECK_KEYS];

const CHECK_STATUSES = ["pass", "fail", "info", "skipped"] as const;

type CheckStatus = (typeof CHECK_STATUSES)[number];

const DETAIL_TOKENS: ReadonlySet<string> = new Set(["loopback", "configured", "not_configured", "fallback"]);

export function checkKey(id: string): CheckKey | null {
  return Object.hasOwn(CHECK_KEYS, id) ? CHECK_KEYS[id as keyof typeof CHECK_KEYS] : null;
}

export function checkStatus(status: string): CheckStatus {
  return CHECK_STATUSES.find((value) => value === status) ?? "info";
}

function checkSentence(key: CheckKey, status: CheckStatus, detail: string | null): CheckStatus {
  return key === "email" && detail === "configured" ? "pass" : status;
}

type CheckDetail = { note: string | null; raw: string | null };

const NO_DETAIL: CheckDetail = { note: null, raw: null };

function checkDetail(key: CheckKey, status: CheckStatus, detail: string | null): CheckDetail {
  if (detail === null || detail.trim() === "" || DETAIL_TOKENS.has(detail)) return NO_DETAIL;
  const code = COLLAB_ERROR_CODES.find((value) => value === detail);
  if (code) return { note: collabErrorMessage(code), raw: null };
  if (key === "clock") {
    const seconds = Number(detail);
    if (Number.isFinite(seconds)) {
      const note = i18n.t(($) => $.collab.section.checks.clockSkew, { seconds: formatNumber(Math.abs(Math.round(seconds))) });
      return { note, raw: null };
    }
  }
  if (key === "protocol" && status === "pass") return NO_DETAIL;
  return status === "fail" ? { note: null, raw: detail } : { note: detail, raw: null };
}

const STATUS_TEXT: Readonly<Record<CheckStatus, string>> = {
  fail: "text-destructive",
  info: "text-sky-600 dark:text-sky-400",
  skipped: "text-muted-foreground",
  pass: "text-success",
};

function StatusIcon({ status }: Readonly<{ status: CheckStatus }>) {
  if (status === "pass") return <CheckBadge />;
  if (status === "fail") return <XCircle aria-hidden className="size-4 shrink-0 text-destructive" />;
  if (status === "info") return <Info aria-hidden className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  return <CircleMinus aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

function firstFailure(checks: readonly CollabConnectionCheck[]): ReadonlySet<string> {
  const failed = checks.find((check) => checkKey(check.id) && checkStatus(check.status) === "fail");
  return new Set(failed ? [failed.id] : []);
}

export function ConnectionChecks({
  checks,
  lead,
  children,
}: Readonly<{ checks: readonly CollabConnectionCheck[]; lead?: ReactNode; children?: ReactNode }>) {
  const { t } = useTranslation(["collab"]);
  const titleId = useId();
  const rowId = useId();
  const [opened, setOpened] = useState(() => ({ source: checks, ids: firstFailure(checks) }));
  const ids = opened.source === checks ? opened.ids : firstFailure(checks);
  const toggle = (id: string) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    setOpened({ source: checks, ids: next });
  };
  const title = t(($) => $.collab.section.checks.title);
  const rows = checks.flatMap((check) => {
    const key = checkKey(check.id);
    if (!key) return [];
    const status = checkStatus(check.status);
    const detail = check.detail ?? null;
    return [
      {
        id: check.id,
        key,
        status,
        label: t(($) => $.collab.section.checks.items[key].label),
        sentence: t(($) => $.collab.section.checks.items[key][checkSentence(key, status, detail)]),
        ...checkDetail(key, status, detail),
      },
    ];
  });
  return (
    <section aria-labelledby={titleId} className="overflow-hidden rounded-lg border">
      <h4 id={titleId} className={lead ? "sr-only" : "px-3 py-2 text-xs font-medium"}>
        {title}
      </h4>
      {lead}
      {rows.length > 0 ? (
        <ul className="divide-y border-t">
          {rows.map((row) => {
            const open = ids.has(row.id);
            const panelId = `${rowId}-${row.id}`;
            return (
              <li key={row.id} data-check={row.key} data-status={row.status}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => toggle(row.id)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted/50 focus-visible:bg-focus focus-visible:text-focus-foreground"
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <StatusIcon status={row.status} />
                  </span>
                  <span className={cn("min-w-0 flex-1 truncate", row.status === "skipped" && "text-muted-foreground")}>
                    {row.label}
                  </span>
                  <span className={STATUS_TEXT[row.status]}>{t(($) => $.collab.section.checks.status[row.status])}</span>
                  <ChevronRight
                    aria-hidden
                    className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                  />
                </button>
                <div id={panelId} hidden={!open} className="space-y-1 pb-2 pl-9 pr-3 text-xs text-muted-foreground">
                  {open ? (
                    <>
                      <p>{row.sentence}</p>
                      {row.note ? <p className="select-text break-words">{row.note}</p> : null}
                      {row.raw ? <p className="select-text break-words font-mono text-[0.6875rem]">{row.raw}</p> : null}
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {children}
    </section>
  );
}
