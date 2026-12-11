import { Shield } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { ApprovalOptionView, ApprovalRequestView } from "@/components/ai/assistant-contracts";
import { Contained } from "@/components/Contained";
import { announce } from "@/components/ui/announcer";
import type {
  AttachedNoticeAction,
  AttachedNoticeItem,
  AttachedNoticeMenuItem,
  AttachedNoticeStackProps,
} from "@/components/ui/attached-notice";
import { lazy } from "@/lib/preloadable";
import { summaryRuns } from "./approval-text";
import { ApprovalRuns } from "./ApprovalRuns";

const ApprovalDetail = lazy(
  () => import("./ApprovalDetail").then((module) => ({ default: module.ApprovalDetail })),
  { warm: true },
);
const AttachedNoticeStack = lazy(
  () => import("@/components/ui/attached-notice").then((module) => ({ default: module.AttachedNoticeStack })),
  { warm: true },
);

const LONGEST_TIMER_MS = 2_147_483_647;
const NO_FAILURES: Readonly<Record<string, string>> = {};
const LINE_BREAK = /[\r\n\u2028\u2029]/u;
const STRIP = "[data-notice-layout='approval']";
const STRIP_OR_ITS_MENU = `${STRIP}, [role='menu']`;

export function ApprovalDock({
  notice,
  placement,
  className,
}: Readonly<{
  notice: AttachedNoticeItem | null;
  placement?: AttachedNoticeStackProps["placement"];
  className?: string;
}>): ReactElement | null {
  if (!notice) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <AttachedNoticeStack items={[notice]} placement={placement} className={className} />
      </Suspense>
    </Contained>
  );
}

function useExpired(at: number | undefined): boolean {
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (at === undefined) return;
    let timer: number | undefined;
    const check = () => {
      const left = at - Date.now();
      if (left <= 0) setPassed(at);
      else timer = window.setTimeout(check, Math.min(left, LONGEST_TIMER_MS));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [at]);
  return at !== undefined && (passed === at || at <= Date.now());
}

function useArrivalOrder(requests: readonly ApprovalRequestView[]): readonly ApprovalRequestView[] {
  const seen = useRef(new Map<string, number>());
  const next = useRef(0);
  return useMemo(() => {
    const live = new Set(requests.map((request) => request.id));
    for (const id of seen.current.keys()) if (!live.has(id)) seen.current.delete(id);
    for (const request of requests) {
      if (!seen.current.has(request.id)) seen.current.set(request.id, next.current++);
    }
    const order = (request: ApprovalRequestView) => seen.current.get(request.id) ?? 0;
    return [...requests].sort((left, right) => order(left) - order(right));
  }, [requests]);
}

function useAnnounceNew(requests: readonly ApprovalRequestView[], message: string): void {
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const live = new Set(requests.map((request) => request.id));
    let fresh = false;
    for (const id of live) {
      if (announced.current.has(id)) continue;
      announced.current.add(id);
      fresh = true;
    }
    for (const id of announced.current) if (!live.has(id)) announced.current.delete(id);
    if (fresh) announce(message);
  }, [message, requests]);
}

function focusInStrip(): boolean {
  return document.activeElement?.closest(STRIP_OR_ITS_MENU) != null;
}

function focusLeftWithStrip(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.closest(STRIP) !== null;
}

function afterAnswer(focused: boolean, returnFocus: () => (() => void) | undefined): () => void {
  return () => {
    if (!focused) return;
    requestAnimationFrame(() => {
      if (focusLeftWithStrip()) returnFocus()?.();
    });
  };
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function without(failures: Readonly<Record<string, string>>, id: string): Readonly<Record<string, string>> {
  if (!(id in failures)) return failures;
  const { [id]: _cleared, ...rest } = failures;
  return rest;
}

function inlineOptions(options: readonly ApprovalOptionView[]) {
  const decline = options.find((option) => option.decision === "decline");
  const accept = options.find((option) => option.decision === "accept");
  return { decline, accept, rest: options.filter((option) => option !== decline && option !== accept) };
}

function showsMoreThanItsLine({ kind, code, fields = [] }: ApprovalRequestView): boolean {
  return kind === "task" || (kind === "command" && fields.length > 0) || LINE_BREAK.test(code?.trim() ?? "");
}

export function approvalBlocks(notice: AttachedNoticeItem | null): boolean {
  return notice !== null && notice.note === undefined;
}

export function useApprovalStrip(
  requests: readonly ApprovalRequestView[],
  returnFocus?: () => void,
): AttachedNoticeItem | null {
  const { t } = useTranslation(["common", "ai"]);
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const ordered = useArrivalOrder(requests);
  const active = ordered.at(0);
  const answeringRef = useRef<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>(NO_FAILURES);
  const expired = useExpired(active?.expiry?.at);
  useAnnounceNew(requests, t(($) => $.ai.approvalRow.announce));

  useEffect(() => {
    const live = new Set(requests.map((request) => request.id));
    setFailures((current) => {
      const kept = Object.entries(current).filter(([id]) => live.has(id));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
  }, [requests]);

  const choose = useCallback((request: ApprovalRequestView, optionId: string) => {
    if (answeringRef.current === request.id) return;
    const answered = afterAnswer(focusInStrip(), () => returnFocusRef.current);
    let pending: Promise<void> | void;
    try {
      pending = request.onChoose(optionId);
    } catch (error) {
      setFailures((current) => ({ ...current, [request.id]: failureText(error) }));
      return;
    }
    setFailures((current) => without(current, request.id));
    if (!pending) {
      answered();
      return;
    }
    answeringRef.current = request.id;
    setAnswering(request.id);
    const settle = () => {
      if (answeringRef.current === request.id) answeringRef.current = null;
      setAnswering((current) => (current === request.id ? null : current));
    };
    pending.then(
      () => {
        settle();
        answered();
      },
      (error: unknown) => {
        settle();
        setFailures((current) => ({ ...current, [request.id]: failureText(error) }));
      },
    );
  }, []);

  return useMemo(() => {
    if (!active) return null;
    const { decline, accept, rest } = inlineOptions(active.options);
    const actions: AttachedNoticeAction[] = [];
    if (decline) {
      actions.push({ id: decline.id, label: decline.label, variant: "outline", onSelect: () => choose(active, decline.id), testId: decline.testId });
    }
    if (accept) {
      actions.push({ id: accept.id, label: accept.label, variant: "primary", onSelect: () => choose(active, accept.id), testId: accept.testId });
    }
    const menu: AttachedNoticeMenuItem[] = rest.map((option) => ({
      id: option.id,
      label: option.label,
      onSelect: () => choose(active, option.id),
      ...(option.warning ? { warning: option.warning } : {}),
      ...(option.testId ? { testId: option.testId } : {}),
    }));
    const note = expired ? active.expiry?.text : undefined;
    const error = active.error ?? failures[active.id];
    const reviewable = (active.changes ?? []).some((change) => !change.truncated);
    return {
      id: `approval:${active.id}`,
      group: "attention",
      tone: "warning",
      layout: "approval",
      icon: Shield,
      title: active.title,
      ...(active.summary ? { summary: <ApprovalRuns runs={summaryRuns(active.summary)} /> } : {}),
      ...(active.stat ? { stat: active.stat } : {}),
      ...(ordered.length > 1 ? { count: t(($) => $.ai.approvalRow.count, { index: 1, total: ordered.length }) } : {}),
      actions,
      ...(menu.length > 0 ? { menu: { label: t(($) => $.ai.approvalRow.more), items: menu, testId: "approval-more" } } : {}),
      detail: {
        showLabel: reviewable ? t(($) => $.ai.approvalRow.review) : t(($) => $.ai.approvalRow.showDetails),
        initiallyOpen: reviewable || showsMoreThanItsLine(active),
        coversSummary: active.code !== undefined || (active.fields?.length ?? 0) > 0,
        hideLabel: t(($) => $.ai.approvalRow.hideDetails),
        content: (
          <Suspense fallback={null}>
            <ApprovalDetail request={active} />
          </Suspense>
        ),
        toggleTestId: "approval-details",
        testId: "approval-detail",
      },
      ...(note ? { note } : {}),
      ...(error ? { error } : {}),
      busy: answering === active.id,
      testId: "approval-strip",
    };
  }, [active, answering, choose, expired, failures, ordered.length, t]);
}
