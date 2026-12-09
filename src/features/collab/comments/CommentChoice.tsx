import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Quote } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import type { CommentAuthor } from "@/components/ui/comments/comment-entry";
import { commentPlainText } from "@/components/ui/comments/comment-markdown";
import { AnchoredPopover } from "@/components/ui/anchored-popover";
import { PopoverItem } from "@/components/ui/popover";
import { useNow } from "@/hooks/use-now";
import { formatNumber, formatRelativeTimeFrom } from "@/lib/intl";
import type { CollabCommentMessage, CollabCommentThread } from "@/lib/tauri";
import { liveSelfId, useCollabLiveStore } from "../live/live-store";
import { peerHue } from "../live/peer-hue";
import { type ListedPerson, peopleById } from "../people";
import { closeCommentChoice, pickComment, useComments, type CommentChoice } from "./comments-store";
import { type AuthorNames, authorFor, useAuthorNames } from "./ThreadCard";

const TICK_MS = 60_000;

export function CommentChoiceMenu() {
  const choice = useComments((state) => state.choice);
  return choice ? <ChoiceList choice={choice} /> : null;
}

interface RowLabels {
  names: AuthorNames;
  deleted: string;
  replies: (count: number) => string;
}

function ChoiceList({ choice }: Readonly<{ choice: CommentChoice }>) {
  const { t } = useTranslation(["collab"]);
  const threads = useComments((state) => state.threads);
  const members = useCollabLiveStore((state) => state.members);
  const self = useCollabLiveStore(liveSelfId);
  const backend = useCollabLiveStore((state) => state.backend);
  const people = useMemo(() => peopleById(members), [members]);
  const now = useNow(TICK_MS);
  const names = useAuthorNames();
  const labels: RowLabels = {
    names,
    deleted: t(($) => $.collab.comments.deleted),
    replies: (count) => t(($) => $.collab.comments.replies, { number: formatNumber(count) }),
  };
  const listed = useMemo(() => {
    const byId = new Map(threads.map((thread) => [thread.id, thread]));
    return choice.threadIds.flatMap((id) => byId.get(id) ?? []);
  }, [choice, threads]);
  if (listed.length === 0) return null;
  return (
    <AnchoredPopover
      open
      onOpenChange={(open) => {
        if (!open) closeCommentChoice();
      }}
      anchor={choice.marker}
      contextElement={choice.marker}
      side="right"
      align="start"
      hideWhenDetached
      ariaLabel={t(($) => $.collab.comments.title)}
      className="w-80 space-y-0.5"
      onInteractOutside={(event) => {
        if (event.target instanceof Node && choice.marker.contains(event.target)) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      {listed.map((thread) => (
        <ChoiceRow
          key={thread.id}
          thread={thread}
          people={people}
          hue={(id) => peerHue(id, self, backend)}
          now={now}
          labels={labels}
        />
      ))}
    </AnchoredPopover>
  );
}

function rowAuthor(
  first: CollabCommentMessage | undefined,
  people: ReadonlyMap<string, ListedPerson>,
  names: AuthorNames,
): CommentAuthor {
  if (!first) return { id: "", name: names.unknown, verified: false };
  const person = first.verified ? people.get(first.author) : undefined;
  return authorFor(first, person, names);
}

function ChoiceRow({
  thread,
  people,
  hue,
  now,
  labels,
}: Readonly<{
  thread: CollabCommentThread;
  people: ReadonlyMap<string, ListedPerson>;
  hue: (id: string) => number;
  now: number;
  labels: RowLabels;
}>) {
  const [first] = thread.messages;
  const author = rowAuthor(first, people, labels.names);
  const body = first?.deleted ? labels.deleted : commentPlainText(first?.body ?? "");
  const replies = Math.max(0, thread.messages.length - 1);
  return (
    <PopoverItem
      data-comment-choice={thread.id}
      onClick={() => pickComment(thread.id)}
      className="items-start gap-2.5 whitespace-normal px-2 py-2"
    >
      <Avatar
        person={{
          id: author.id || "unknown",
          name: author.name,
          imageUrl: author.verified ? author.imageUrl : null,
          hue: hue(author.id || "unknown"),
        }}
        size="base"
      />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{author.name}</span>
          {first ? (
            <span className="shrink-0 text-[0.6875rem] text-muted-foreground">{formatRelativeTimeFrom(first.at, now)}</span>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1 rounded-md bg-comment-highlight px-1.5 py-0.5 text-[0.6875rem] text-comment-ink">
          <Quote aria-hidden className="size-3 shrink-0 text-comment-underline" />
          <span className="truncate">{thread.anchor.quote}</span>
        </span>
        {body ? <span className="line-clamp-2 text-xs text-foreground/80">{body}</span> : null}
        {replies > 0 ? <span className="block text-[0.6875rem] text-muted-foreground">{labels.replies(replies)}</span> : null}
      </span>
    </PopoverItem>
  );
}
