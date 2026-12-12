import type {
  CollabChatMessage,
  CollabCommentMember,
  CollabCommentThread,
  CollabEditMode,
  CollabOutputInfo,
  CollabPresenceActivity,
  CollabProjectRole,
  CollabSuggestion,
  CollabTextOperation,
} from "@oleafly/backend-port";

export type {
  CollabChatMessage,
  CollabEditMode,
  CollabOutputInfo,
  CollabPresenceActivity,
  CollabProjectRole,
  CollabReaction,
  CollabSuggestion,
  CollabSuggestionKind,
} from "@oleafly/backend-port";

export type WebFileKind = "dir" | "text" | "blob";

export interface WebFile {
  fileId: string;
  path: string;
  kind: WebFileKind;
  blob: string | null;
}

export interface WebFeatures {
  comments: boolean;
  suggestions: boolean;
  chat: boolean;
  reactions: boolean;
}

export interface WebPeer {
  deviceId: string;
  accountId: string;
  name: string | null;
  fileId: string | null;
  anchor: number | null;
  head: number | null;
  activity: CollabPresenceActivity | null;
  seq: number;
}

export type CompileSettings = Readonly<Record<string, string>>;

export interface WebPerson {
  accountId: string;
  name: string;
  avatarUrl: string | null;
  login: string | null;
  role?: CollabProjectRole | null;
}

export type ServerFrame =
  | {
      t: "hello";
      role: CollabProjectRole;
      features: WebFeatures;
      files: WebFile[];
      people: WebPerson[];
      compile: CompileSettings;
    }
  | { t: "opened"; fileId: string; rev: number; text: string; resumed: boolean | null }
  | { t: "ack"; fileId: string; rev: number; length: number | null }
  | { t: "remote"; fileId: string; rev: number; op: CollabTextOperation; length: number }
  | { t: "reset"; fileId: string; rev: number; text: string }
  | { t: "tree"; files: WebFile[] }
  | { t: "presence"; peers: WebPeer[] }
  | { t: "threads"; fileId: string; rev: number | null; threads: CollabCommentThread[] }
  | { t: "suggestions"; fileId: string; rev: number | null; suggestions: CollabSuggestion[] }
  | { t: "chat"; messages: CollabChatMessage[] }
  | { t: "output"; items: CollabOutputInfo[] }
  | { t: "compile"; settings: CompileSettings }
  | { t: "access"; role: CollabProjectRole }
  | { t: "done"; reqId: string }
  | { t: "error"; code: string; message: string; reqId: string | null };

export type ThreadsFrame = Extract<ServerFrame, { t: "threads" }>;
export type SuggestionsFrame = Extract<ServerFrame, { t: "suggestions" }>;

export type CommentFrame =
  | {
      action: "create";
      fileId: string;
      path: string;
      from: number;
      to: number;
      rev: number | null;
      body: string;
      members: CollabCommentMember[];
      clientId?: string;
    }
  | {
      action: "reply";
      fileId: string;
      threadId: string;
      body: string;
      members: CollabCommentMember[];
      clientId?: string;
    }
  | {
      action: "edit";
      fileId: string;
      threadId: string;
      messageId: string;
      body: string;
      members: CollabCommentMember[];
    }
  | { action: "delete"; fileId: string; threadId: string; messageId: string }
  | { action: "resolve"; fileId: string; threadId: string }
  | { action: "reopen"; fileId: string; threadId: string }
  | { action: "react"; fileId: string; threadId: string; messageId: string; emoji: string; on: boolean };

export type SuggestionFrame =
  | { action: "accept" | "reject" | "withdraw"; ids: string[] }
  | { action: "accept_file" | "reject_file"; fileId: string };

export type ChatFrame =
  | { action: "send"; body: string; members?: CollabCommentMember[]; clientId?: string }
  | { action: "delete"; id: string }
  | { action: "react"; id: string; emoji: string; on: boolean }
  | { action: "clear" };

export type RequestFrame = ({ t: "comment" } & CommentFrame) | ({ t: "suggestion" } & SuggestionFrame) | ({ t: "chat" } & ChatFrame);

export type ClientFrame =
  | { t: "open"; fileId: string; resume?: string }
  | { t: "change"; fileId: string; rev: number; op: CollabTextOperation; id?: string }
  | { t: "close"; fileId: string }
  | { t: "mode"; mode: CollabEditMode }
  | {
      t: "presence";
      fileId: string | null;
      anchor: number | null;
      head: number | null;
      activity?: CollabPresenceActivity | null;
    }
  | (RequestFrame & { reqId?: string });

const ROLES = new Set<CollabProjectRole>(["owner", "editor", "reviewer", "commenter", "viewer"]);

export type Raw = Record<string, unknown>;

export function isRecord(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

export function count(value: unknown): number | null {
  const number = whole(value);
  return number !== null && number >= 0 ? number : null;
}

export function finite(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function list<T>(value: unknown, parse: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const parsed: T[] = [];
  for (const item of value) {
    const entry = parse(item);
    if (entry !== null) parsed.push(entry);
  }
  return parsed;
}

export function parseRole(value: unknown): CollabProjectRole {
  return typeof value === "string" && ROLES.has(value as CollabProjectRole) ? (value as CollabProjectRole) : "unknown";
}

export function parseFeatures(value: unknown): WebFeatures {
  const raw = isRecord(value) ? value : {};
  const flag = (key: string) => raw[key] !== false;
  return { comments: flag("comments"), suggestions: flag("suggestions"), chat: flag("chat"), reactions: raw.reactions === true };
}

export function parseFile(value: unknown): WebFile | null {
  if (!isRecord(value)) return null;
  const fileId = text(value.fileId) ?? text(value.file_id) ?? text(value.id);
  const path = text(value.path);
  if (!fileId || path === null || path === "") return null;
  const kind = value.kind === "dir" || value.kind === "blob" ? value.kind : "text";
  return { fileId, path, kind, blob: text(value.blob) ?? text(value.hash) };
}

export function parsePerson(value: unknown): WebPerson | null {
  if (!isRecord(value)) return null;
  const accountId = text(value.accountId) ?? text(value.account_id) ?? text(value.id);
  if (!accountId) return null;
  const name = text(value.displayName) ?? text(value.display_name) ?? text(value.name) ?? "";
  const role = parseRole(value.role);
  return {
    accountId,
    name,
    avatarUrl: text(value.avatarUrl) ?? text(value.avatar_url),
    login: text(value.login),
    ...(role === "unknown" ? {} : { role }),
  };
}

export function parseOutput(value: unknown): CollabOutputInfo | null {
  if (!isRecord(value)) return null;
  if (value.kind !== "pdf" && value.kind !== "synctex") return null;
  return {
    kind: value.kind,
    size: count(value.size) ?? 0,
    compiledBy: text(value.compiledBy) ?? "",
    compiledAt: finite(value.compiledAt),
    mainFile: text(value.mainFile) ?? "",
  };
}
