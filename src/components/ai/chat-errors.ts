import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";

export function formatToolOutput(output: unknown): string {
  if (typeof output === "string") return output;
  if (output && typeof output === "object") {
    const record = output as Record<string, unknown>;
    if (typeof record.content === "string") return record.content;
    if (typeof record.error === "string") {
      return i18n.t(($) => $.ai.chat.toolOutputError, { message: describeError(record.error) });
    }
  }
  return JSON.stringify(output, null, 2) ?? String(output);
}

type AiHintSurface = "chat" | "settings";

const ERROR_HINTS: ReadonlyArray<{
  codes?: readonly number[];
  pattern?: RegExp;
  hint: (where: string) => string;
}> = [
  {
    codes: [402],
    pattern: /insufficient balance|no resource package|recharge|out of credit|insufficient[_ ]?quota|exceeded your current quota|billing|payment required/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.outOfCredits, { where }),
  },
  {
    codes: [401, 403],
    pattern: /invalid api key|incorrect api key|unauthorized|invalid[_ ]?api[_ ]?key|authentication|no api key/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.invalidKey, { where }),
  },
  {
    codes: [429],
    pattern: /rate limit|too many requests|\b429\b/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.rateLimited, { where }),
  },
  {
    pattern: /no longer available|has been retired|model.{0,40}(deprecated|discontinued|not found|does not exist)|unknown model|model_not_found/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.retiredModel, { where }),
  },
  {
    codes: [503],
    pattern: /high demand|overloaded|over capacity|service unavailable|\b503\b/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.overloaded, { where }),
  },
  {
    codes: [422],
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.invalidRequest, { where }),
  },
  {
    pattern: /the request timed out/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.timedOut, { where }),
  },
  {
    pattern: /the model returned nothing/,
    hint: (where) => i18n.t(($) => $.ai.chat.errorHints.emptyReply, { where }),
  },
  {
    pattern: /could not reach the provider|econnrefused|failed to fetch|fetch failed|load failed|network error|not reachable|connection refused/,
    hint: () => i18n.t(($) => $.ai.chat.errorHints.unreachable),
  },
];

function errorKindHint(
  errorKind: string | null | undefined,
  statusCode: number | undefined,
  where: string,
): string | null {
  if (errorKind === "transport") return i18n.t(($) => $.ai.chat.errorHints.unreachable);
  if (errorKind === "timeout") return i18n.t(($) => $.ai.chat.errorHints.timedOut, { where });
  if (errorKind !== "provider" || statusCode === undefined || statusCode < 500) return null;
  return statusCode === 503 || statusCode === 529
    ? i18n.t(($) => $.ai.chat.errorHints.overloaded, { where })
    : i18n.t(($) => $.ai.chat.errorHints.serverError, { where });
}

export function friendlyHint(
  text: string,
  statusCode?: number,
  surface: AiHintSurface = "chat",
  errorKind?: string | null,
): string | null {
  const t = text.toLowerCase();
  const where =
    surface === "settings"
      ? i18n.t(($) => $.ai.chat.errorHints.where.inSettings)
      : i18n.t(($) => $.ai.chat.errorHints.where.modelMenu);
  const byKind = errorKindHint(errorKind, statusCode, where);
  if (byKind) return byKind;
  for (const rule of ERROR_HINTS) {
    const matched =
      (statusCode !== undefined && rule.codes?.includes(statusCode)) || rule.pattern?.test(t);
    if (matched) return rule.hint(where);
  }
  return null;
}

function responseBodyMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const parsed = JSON.parse(value) as { error?: { message?: string } };
    return parsed.error?.message ?? value;
  } catch {
    return String(value);
  }
}

function rawErrorDetail(bodyMsg: string, bodyIsExtra: boolean, statusCode?: number): string {
  const statusSuffix = statusCode ? `, HTTP ${statusCode}` : "";
  if (bodyIsExtra) return ` (${bodyMsg.slice(0, 160)}${statusSuffix})`;
  if (statusCode) return ` (HTTP ${statusCode})`;
  return "";
}

function detailedError(
  head: string,
  detail: Readonly<{
    name: string;
    message: string;
    statusCode?: number;
    bodyMsg: string;
    bodyIsExtra: boolean;
    fallback: unknown;
  }>,
): string {
  const parts: string[] = [head];
  if (detail.name) parts.push(detail.name);
  if (detail.message) parts.push(detail.message);
  if (detail.statusCode) parts.push(`(HTTP ${detail.statusCode})`);
  if (detail.bodyIsExtra) parts.push(`→ ${detail.bodyMsg.slice(0, 300)}`);
  if (parts.length <= 1) parts.push(String(detail.fallback));
  return parts.join(" ");
}

const PROVIDER_STATUS = /\bprovider returned (\d{3})\b/i;
const KIND_TAG = /^\[([a-z_]+)\]/;

function statusInMessage(message: string): number | undefined {
  const match = PROVIDER_STATUS.exec(message);
  return match ? Number(match[1]) : undefined;
}

export function formatError(e: unknown, providerLabel?: string, errorKind?: string | null): string {
  const err = typeof e === "object" && e !== null
    ? e as Record<string, unknown>
    : {};
  const message = typeof err.message === "string" ? err.message : String(e);
  const statusValue = err.statusCode ?? err.status;
  const statusCode = typeof statusValue === "number" ? statusValue : statusInMessage(message);
  const bodyMsg = responseBodyMessage(err.responseBody);
  const bodyIsExtra = Boolean(bodyMsg) && bodyMsg !== err.message;
  const who = providerLabel ? `${providerLabel}: ` : "";
  const rawDetail = rawErrorDetail(bodyMsg, bodyIsExtra, statusCode);
  const name = typeof err.name === "string" ? err.name : "";
  const kind = errorKind ?? KIND_TAG.exec(message.trim())?.[1];
  const hint = friendlyHint(`${message} ${bodyMsg}`, statusCode, "chat", kind);
  if (hint) return `⚠ ${who}${hint}${rawDetail}`;
  return detailedError(`⚠ ${who}`.trimEnd(), {
    name,
    message,
    statusCode,
    bodyMsg,
    bodyIsExtra,
    fallback: e,
  });
}
