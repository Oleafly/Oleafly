import type {
  CollabChatMessage,
  CollabCommentThread,
  CollabPresenceActivity,
  CollabReaction,
  CollabSuggestion,
  CollabTextOperation,
} from "@oleafly/backend-port";
import {
  type ClientFrame,
  type CompileSettings,
  count,
  finite,
  isRecord,
  list,
  parseFeatures,
  parseFile,
  parseOutput,
  parsePerson,
  parseRole,
  type Raw,
  type ServerFrame,
  text,
  type WebPeer,
} from "./protocol";

export function presenceFrame(
  fileId: string | null,
  anchor: number | null,
  head: number | null,
  activity?: CollabPresenceActivity | null,
): Extract<ClientFrame, { t: "presence" }> {
  return activity === undefined ? { t: "presence", fileId, anchor, head } : { t: "presence", fileId, anchor, head, activity };
}

function parseCompileSettings(value: unknown): CompileSettings {
  if (!isRecord(value)) return {};
  const settings: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) if (typeof entry === "string") settings[key] = entry;
  return settings;
}

function parseActivity(value: unknown): CollabPresenceActivity | null {
  if (!isRecord(value) || (value.kind !== "reply" && value.kind !== "chat")) return null;
  return { kind: value.kind, threadId: text(value.threadId) ?? text(value.thread_id) };
}

function parsePeer(value: unknown): WebPeer | null {
  if (!isRecord(value)) return null;
  const accountId = text(value.accountId) ?? text(value.account_id);
  const deviceId = text(value.deviceId) ?? text(value.device_id) ?? accountId;
  if (!accountId || !deviceId) return null;
  return {
    deviceId,
    accountId,
    name: text(value.name) ?? text(value.displayName) ?? text(value.display_name),
    fileId: text(value.fileId) ?? text(value.file_id),
    anchor: count(value.anchor),
    head: count(value.head) ?? count(value.cursor),
    activity: parseActivity(value.activity),
    seq: count(value.seq) ?? 0,
  };
}

function parseSuggestion(value: unknown, frameFile: string): CollabSuggestion | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const fileId = text(value.fileId) ?? frameFile;
  const from = count(value.from);
  const to = count(value.to);
  if (!id || !fileId || from === null || to === null || to < from) return null;
  if (value.kind !== "insert" && value.kind !== "delete") return null;
  return {
    id,
    fileId,
    kind: value.kind,
    author: text(value.author) ?? "",
    createdAt: finite(value.createdAt),
    from,
    to: value.kind === "delete" ? from : to,
    text: text(value.text) ?? "",
    threadId: text(value.threadId),
    verified: value.verified === true,
  };
}

function parseReaction(value: unknown): CollabReaction | null {
  if (!isRecord(value)) return null;
  const emoji = text(value.emoji);
  const by = list(value.by, text);
  return emoji && by.length > 0 ? { emoji, by } : null;
}

function parseMessage(value: unknown): CollabCommentThread["messages"][number] | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  if (!id) return null;
  return {
    id,
    author: text(value.author) ?? "",
    at: finite(value.at),
    body: text(value.body) ?? "",
    editedAt: typeof value.editedAt === "number" ? value.editedAt : null,
    deleted: value.deleted === true,
    mentions: list(value.mentions, text),
    verified: value.verified === true,
    reactions: list(value.reactions, parseReaction),
    removed: value.removed === true,
    pending: value.pending === true,
  };
}

function parseThread(value: unknown, frameFile: string): CollabCommentThread | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const fileId = text(value.fileId) ?? frameFile;
  if (!id || !fileId) return null;
  const anchor = isRecord(value.anchor) ? value.anchor : {};
  const range = isRecord(anchor.range) ? anchor.range : null;
  const from = range ? count(range.from) : null;
  const to = range ? count(range.to) : null;
  const resolved = isRecord(value.resolved) ? value.resolved : null;
  return {
    id,
    fileId,
    anchor: {
      quote: text(anchor.quote) ?? "",
      range: from !== null && to !== null && to >= from ? { from, to } : null,
    },
    createdBy: text(value.createdBy) ?? "",
    createdAt: finite(value.createdAt),
    resolved: resolved
      ? { by: text(resolved.by) ?? "", at: finite(resolved.at), verified: resolved.verified === true }
      : null,
    messages: list(value.messages, parseMessage),
    verified: value.verified === true,
  };
}

function parseChatMessage(value: unknown): CollabChatMessage | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  if (!id) return null;
  return {
    id,
    author: text(value.author) ?? "",
    at: finite(value.at),
    body: text(value.body) ?? "",
    editedAt: typeof value.editedAt === "number" ? value.editedAt : null,
    deleted: value.deleted === true,
    verified: value.verified === true,
    reactions: list(value.reactions, parseReaction),
    pending: value.pending === true,
    mentions: list(value.mentions, text),
  };
}

function parseOperation(value: unknown): CollabTextOperation | null {
  if (!Array.isArray(value)) return null;
  for (const step of value) {
    if (typeof step === "string") continue;
    if (typeof step !== "number" || !Number.isSafeInteger(step)) return null;
  }
  return value as CollabTextOperation;
}

function parseKnown(frame: Raw): ServerFrame | null {
  const fileId = text(frame.fileId);
  const rev = count(frame.rev);
  switch (frame.t) {
    case "hello":
      return {
        t: "hello",
        role: parseRole(frame.role),
        features: parseFeatures(frame.features),
        files: list(frame.files, parseFile),
        people: list(frame.people ?? frame.members, parsePerson),
        compile: parseCompileSettings(frame.compile),
      };
    case "opened":
      return fileId && rev !== null && typeof frame.text === "string"
        ? { t: "opened", fileId, rev, text: frame.text, resumed: typeof frame.resumed === "boolean" ? frame.resumed : null }
        : null;
    case "ack":
      return fileId && rev !== null ? { t: "ack", fileId, rev, length: count(frame.length) } : null;
    case "remote": {
      const op = parseOperation(frame.op);
      const length = count(frame.length);
      return fileId && rev !== null && op && length !== null ? { t: "remote", fileId, rev, op, length } : null;
    }
    case "reset":
      return fileId && rev !== null && typeof frame.text === "string"
        ? { t: "reset", fileId, rev, text: frame.text }
        : null;
    case "tree":
      return { t: "tree", files: list(frame.files, parseFile) };
    case "presence":
      return { t: "presence", peers: list(frame.peers, parsePeer) };
    case "threads":
      return fileId
        ? { t: "threads", fileId, rev, threads: list(frame.threads, (item) => parseThread(item, fileId)) }
        : null;
    case "suggestions":
      return fileId
        ? {
            t: "suggestions",
            fileId,
            rev,
            suggestions: list(frame.suggestions, (item) => parseSuggestion(item, fileId)),
          }
        : null;
    case "chat":
      return { t: "chat", messages: list(frame.messages, parseChatMessage) };
    case "output":
      return { t: "output", items: list(frame.items, parseOutput) };
    case "compile":
      return { t: "compile", settings: parseCompileSettings(frame.settings) };
    case "access":
      return { t: "access", role: parseRole(frame.role) };
    case "done": {
      const reqId = text(frame.reqId);
      return reqId ? { t: "done", reqId } : null;
    }
    case "error":
      return {
        t: "error",
        code: text(frame.code) ?? "server",
        message: text(frame.message) ?? "",
        reqId: text(frame.reqId),
      };
    default:
      return null;
  }
}

export function parseServerFrame(data: string): ServerFrame | null {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  return isRecord(raw) ? parseKnown(raw) : null;
}
