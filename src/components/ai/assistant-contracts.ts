import type { ComponentType, ReactElement, ReactNode } from "react";
import type { ModelMetadata, ModelTrust } from "@/lib/tauri";
import type { UsageSnapshot } from "@/components/ai/usage/types";
import type { AssistantRuntime } from "@/store/assistant-runtime";
import type { AssistantScopeModelMemory } from "@/components/ai/scope-model-memory";
import type { ProposedChange } from "@/components/ai/acp/ChangeList";

type ContractIcon = ComponentType<{ className?: string }>;

export interface ContractAction {
  readonly label: string;
  readonly run: () => void;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly testId?: string;
}

export interface HeaderAction {
  readonly id: string;
  readonly label: string;
  readonly icon: ContractIcon;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly testId?: string;
  readonly dataTour?: string;
}

export interface HeaderMenuItem {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly icon?: ContractIcon;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly destructive?: boolean;
  readonly separatorBefore?: boolean;
  readonly testId?: string;
}

export interface AssistantHeaderModel {
  readonly title: string | null;
  readonly untitledLabel: string;
  readonly titleTooltip?: string;
  readonly onRename?: (title: string) => void;
  readonly menu: readonly HeaderMenuItem[];
  readonly actions: readonly HeaderAction[];
  readonly badge?: ReactNode;
  readonly host?: ReactNode;
  readonly testId?: string;
}

export type ApprovalKind = "command" | "edit" | "read" | "internet" | "tool" | "task" | "note" | "permission";

type ApprovalDecision = "accept" | "acceptForSession" | "acceptAlways" | "decline" | "cancel";

export interface ApprovalOptionView {
  readonly id: string;
  readonly label: string;
  readonly decision?: ApprovalDecision;
  readonly warning?: string;
  readonly testId?: string;
}

export interface ApprovalField {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

export interface ApprovalRequestView {
  readonly id: string;
  readonly kind: ApprovalKind;
  readonly title: string;
  readonly summary: string;
  readonly stat?: { readonly added: number; readonly removed: number };
  readonly agentName?: string;
  readonly code?: string;
  readonly note?: string;
  readonly fields?: readonly ApprovalField[];
  readonly text?: { readonly label: string; readonly value: string; readonly more?: string };
  readonly image?: { readonly src: string; readonly alt: string };
  readonly paths?: readonly string[];
  readonly changes?: readonly ProposedChange[];
  readonly review?: () => void;
  readonly options: readonly ApprovalOptionView[];
  readonly expiry?: { readonly at: number; readonly text: string };
  readonly error?: string;
  readonly onChoose: (optionId: string) => Promise<void> | void;
}

type QueuedPromptState = "queued" | "sending" | "failed";

export interface QueuedPromptView {
  readonly id: string;
  readonly text: string;
  readonly attachments: number;
  readonly state: QueuedPromptState;
  readonly status: string;
  readonly sendNow?: ContractAction;
  readonly edit?: ContractAction;
  readonly retry?: ContractAction;
  readonly remove: ContractAction;
  readonly testId?: string;
}

export interface QueuedPromptsProps {
  readonly items: readonly QueuedPromptView[];
}

export type PickerReadiness = "ready" | "setup" | "unavailable";

export interface PickerEntry {
  readonly id: string;
  readonly kind: "provider" | "agent";
  readonly name: string;
  readonly logo: (size: number) => ReactNode;
  readonly readiness: PickerReadiness;
  readonly reason?: string;
  readonly setup?: ContractAction;
  readonly providerId?: string;
  readonly agentId?: string;
  readonly testId?: string;
}

export interface PickerModel {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly trust?: ModelTrust;
  readonly blockedReason?: string;
  readonly metadata?: ModelMetadata;
  readonly testId?: string;
  readonly unavailable?: boolean;
}

export interface PickerModelGroup {
  readonly id: string;
  readonly heading?: string;
  readonly models: readonly PickerModel[];
}

export interface PickerSource {
  readonly id: "built-in" | "acp";
  readonly entries: readonly PickerEntry[];
  readonly state: "ready" | "loading" | "error";
  readonly retry?: ContractAction;
  readonly groupsFor: (entryId: string) => readonly PickerModelGroup[] | "after-start";
  readonly noteFor?: (entryId: string) => string | null;
}

export interface PickerStatus {
  readonly tone: "ready" | "busy" | "attention" | "error" | "idle";
  readonly label: string;
}

interface PickerUsage {
  readonly snapshot: UsageSnapshot;
  readonly line: string | null;
}

export interface ConversationUsage {
  readonly snapshot: UsageSnapshot;
  readonly loadExtras?: () => Promise<Partial<UsageSnapshot>>;
  readonly onRefreshPlan?: () => void;
  readonly refreshing?: boolean;
}

export interface ModelPickerModel {
  readonly runtime: AssistantRuntime;
  readonly sources: readonly PickerSource[];
  readonly selectedEntryId: string | null;
  readonly selectedModelId: string | null;
  readonly selectedLabel: string;
  readonly effortLabel?: string;
  readonly usage?: PickerUsage;
  readonly status?: PickerStatus;
  readonly disabled?: boolean;
  readonly onPick: (entryId: string, modelId: string | null) => void;
  readonly onOpenProviderSettings?: () => void;
}

export interface AssistantModelPickerProps {
  readonly model: ModelPickerModel;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly dataTour?: string;
}

export interface ChoiceItem {
  readonly value: string;
  readonly label: string;
  readonly barLabel?: string;
  readonly description?: string;
  readonly icon?: ContractIcon;
  readonly marker?: ReactNode;
  readonly badge?: string;
  readonly destructive?: boolean;
  readonly testId?: string;
}

export interface ContextStripItem {
  readonly id: string;
  readonly icon?: ContractIcon;
  readonly mark?: ReactNode;
  readonly label: string;
  readonly align: "start" | "end";
  readonly tooltip?: string;
  readonly ariaLabel?: string;
  readonly truncate?: "end" | "middle";
  readonly disabled?: boolean;
  readonly menu?: (trigger: ReactElement) => ReactNode;
  readonly testId?: string;
}

export interface RuntimeTarget {
  readonly setRuntime: (runtime: AssistantRuntime) => void;
  readonly acpSlot: string;
  readonly builtInMemory?: AssistantScopeModelMemory;
  readonly fromComposerId?: string;
}
