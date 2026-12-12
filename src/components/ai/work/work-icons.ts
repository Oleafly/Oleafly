import {
  AppWindow,
  BookOpen,
  Bot,
  Brain,
  Eye,
  FileText,
  Globe,
  Hammer,
  Image,
  List,
  ListTodo,
  ScrollText,
  Search,
  SquarePen,
  Terminal,
  Wrench,
} from "lucide-react";
import type { ToolRowKind } from "./tool-kind";
import type { GroupGlyph } from "./work-groups";
import type { WorkRowIcon } from "./work-line";

export const KIND_ICONS: Readonly<Record<ToolRowKind, WorkRowIcon>> = {
  read: Eye,
  edit: SquarePen,
  command: Terminal,
  search: Search,
  list: List,
  web: Globe,
  fetch: Globe,
  mcp: Wrench,
  apps: AppWindow,
  agent: Bot,
  app: Wrench,
  thought: Brain,
  literature: BookOpen,
  citation: ScrollText,
  compile: FileText,
  figure: Image,
  subagent: Bot,
  todo: ListTodo,
};

export function groupIcon(glyph: GroupGlyph): WorkRowIcon {
  return glyph === "mixed" ? Hammer : KIND_ICONS[glyph];
}
