import type { ChatMessage, TurnTiming } from "@/store/chats";
import type { MessageActionState } from "@/components/ai/chat-replay";
import type { AgentTodo } from "@/store/agent-todos";

export type { TurnTiming } from "@/store/chats";

export interface RenderedMessage {
  key: string;
  index: number;
  live: boolean;
  activity?: string | null;
  approvalWaiting?: boolean;
  approvalWaitingId?: string;
  isLatestAssistant: boolean;
  msg: ChatMessage;
  actions?: MessageActionState;
  turn?: TurnTiming;
  todos?: readonly AgentTodo[];
}
