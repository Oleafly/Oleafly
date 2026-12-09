import { Circle, CircleCheck, CircleDot, CircleX } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AgentTodo, AgentTodoStatus } from "@/store/agent-todos";
import { i18n } from "@/i18n";
import { useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import { WORK_ICON, type WorkRowIcon } from "./work-line";

const TODO_LOOK: Readonly<Record<AgentTodoStatus, { icon: WorkRowIcon; tone: string; text: string }>> = {
  completed: { icon: CircleCheck, tone: "opacity-70", text: "text-muted-foreground" },
  in_progress: { icon: CircleDot, tone: "text-foreground", text: "text-foreground" },
  pending: { icon: Circle, tone: "opacity-50", text: "text-foreground/80" },
  cancelled: { icon: CircleX, tone: "opacity-40", text: "text-muted-foreground/70 line-through" },
};

function todoStatusLabel(status: AgentTodoStatus): string {
  if (status === "completed") return i18n.t(($) => $.ai.chat.todos.status.completed);
  if (status === "in_progress") return i18n.t(($) => $.ai.chat.todos.status.inProgress);
  if (status === "cancelled") return i18n.t(($) => $.ai.chat.todos.status.cancelled);
  return i18n.t(($) => $.ai.chat.todos.status.pending);
}

export function TodoRows({ todos }: Readonly<{ todos: readonly AgentTodo[] }>) {
  const { t } = useTranslation(["common", "ai"]);
  const displayText = useDisplayText();
  if (todos.length === 0) return null;
  return (
    <ul data-testid="todo-rows" className="flex min-w-0 flex-col">
      {todos.map((todo) => {
        const look = TODO_LOOK[todo.status];
        const Icon = look.icon;
        const content = displayText(todo.content);
        return (
          <li
            key={todo.id}
            data-todo-status={todo.status}
            aria-label={t(($) => $.ai.chat.todos.ariaLabel, { status: todoStatusLabel(todo.status), content })}
            className="flex min-h-6 min-w-0 items-start gap-1.5 px-0.5 text-sm leading-relaxed"
          >
            <span className={WORK_ICON}>
              <Icon aria-hidden className={cn("size-4", look.tone)} />
            </span>
            <span className={cn("min-w-0 break-words", look.text)}>{content}</span>
          </li>
        );
      })}
    </ul>
  );
}
