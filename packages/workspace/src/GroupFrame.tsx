import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { DockSize } from "./dock";
import { relativeRect, sameRects, shiftPair, type Rect } from "./geometry";
import { findNode, type GroupNode, type LayoutNode, type SplitNode } from "./layout";
import { elementRegistry } from "./registry";
import { Splitter } from "./Splitter";

export interface GroupFrameProps {
  root: LayoutNode;
  minimum: DockSize;
  resizeLabel: string;
  renderStrip: (group: GroupNode) => ReactNode;
  onResize: (splitId: string, weights: number[]) => void;
  onRects: (rects: Readonly<Record<string, Rect>>) => void;
}

const LINE = [
  "relative z-10 shrink-0 bg-border before:absolute before:content-['']",
  "after:pointer-events-none after:absolute after:opacity-0 after:transition-opacity after:content-['']",
  "after:bg-[color-mix(in_srgb,var(--ring)_40%,var(--background))] hover:after:opacity-100 focus-visible:after:opacity-100",
].join(" ");
const ROW_LINE = `${LINE} w-px cursor-col-resize before:inset-y-0 before:-left-0.5 before:-right-2 after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2`;
const COLUMN_LINE = `${LINE} h-px cursor-row-resize before:inset-x-0 before:-top-0.5 before:-bottom-2 after:inset-x-0 after:top-1/2 after:h-1 after:-translate-y-1/2`;

export function groupMinimum(node: LayoutNode, row: boolean, minimum: DockSize): number {
  if (node.kind === "group") return row ? minimum.width : minimum.height;
  const parts = node.children.map((child) => groupMinimum(child, row, minimum));
  return (node.direction === "row") === row ? parts.reduce((sum, part) => sum + part, 0) : Math.max(0, ...parts);
}

function extent(element: HTMLElement, row: boolean): number {
  const box = element.parentElement?.getBoundingClientRect();
  return box ? (row ? box.width : box.height) : 0;
}

export function GroupFrame({ root, minimum, resizeLabel, renderStrip, onResize, onRects }: Readonly<GroupFrameProps>) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [bodies] = useState(() => elementRegistry());
  const reported = useRef<Record<string, Rect> | null>(null);
  const rootRef = useRef(root);
  rootRef.current = root;
  const minimumRef = useRef(minimum);
  minimumRef.current = minimum;
  const onRectsRef = useRef(onRects);
  onRectsRef.current = onRects;
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  const measure = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const origin = frame.getBoundingClientRect();
    const next: Record<string, Rect> = {};
    for (const [id, body] of bodies.elements) if (body.isConnected) next[id] = relativeRect(body, origin);
    if (reported.current && sameRects(reported.current, next)) return;
    reported.current = next;
    onRectsRef.current(next);
  }, [bodies]);

  useLayoutEffect(measure);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [measure]);

  const shift = useCallback((splitId: string, first: number, second: number, delta: number, size: number) => {
    const node = findNode(rootRef.current, splitId);
    if (node?.kind !== "split" || second >= node.children.length) return;
    const row = node.direction === "row";
    const floor = (index: number) => groupMinimum(node.children[index], row, minimumRef.current);
    const next = shiftPair({ weights: node.weights, first, second, delta, size, total: 1, minFirst: floor(first), minSecond: floor(second) });
    if (next) onResizeRef.current(splitId, next);
  }, []);

  const even = useCallback((splitId: string, first: number, second: number) => {
    const node = findNode(rootRef.current, splitId);
    if (node?.kind !== "split" || node.weights[first] === node.weights[second]) return;
    const weights = [...node.weights];
    const share = (weights[first] + weights[second]) / 2;
    weights[first] = share;
    weights[second] = share;
    onResizeRef.current(splitId, weights);
  }, []);

  const renderGroup = (group: GroupNode): ReactNode => (
    <div data-group={group.id} className="flex h-full w-full min-h-0 min-w-0 flex-col">
      {renderStrip(group)}
      <div ref={bodies.ref(group.id)} data-dock-body={group.id} className="relative min-h-0 flex-1" />
    </div>
  );

  const renderSplit = (node: SplitNode): ReactNode => {
    const row = node.direction === "row";
    return (
      <div data-split={node.id} className={`flex h-full w-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
        {node.children.flatMap((child, index) => {
          const cell = (
            <div key={child.id} className="flex min-h-0 min-w-0" style={{ flex: `${node.weights[index] ?? 0} 1 0px` }}>
              {renderNode(child)}
            </div>
          );
          if (index === 0) return [cell];
          const before = node.weights[index - 1] ?? 0;
          const pair = before + (node.weights[index] ?? 0);
          return [
            <Splitter
              key={`${child.id}:line`}
              vertical={row}
              label={resizeLabel}
              value={pair > 0 ? Math.round((before / pair) * 100) : 50}
              attributes={{ "data-group-splitter": node.id }}
              size={(element) => extent(element, row)}
              onShift={(delta, size) => shift(node.id, index - 1, index, delta, size)}
              onEven={() => even(node.id, index - 1, index)}
              onResizing={() => {}}
              className={row ? ROW_LINE : COLUMN_LINE}
            />,
            cell,
          ];
        })}
      </div>
    );
  };

  const renderNode = (node: LayoutNode): ReactNode => (node.kind === "group" ? renderGroup(node) : renderSplit(node));

  return (
    <div ref={frameRef} data-group-frame="" className="relative flex h-full w-full min-h-0 min-w-0 flex-1">
      {renderNode(root)}
    </div>
  );
}
