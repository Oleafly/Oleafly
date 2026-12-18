import { createLucideIcon } from "lucide-react";

export const MessagesCircle = createLucideIcon("messages-circle", [
  [
    "path",
    {
      d: "M19.95 10.05a7 7 0 011.412 7.872 1 1 0 00-.058.787l.675 2.089a1 1 0 01-1.236 1.168l-2.155-.631a1 1 0 00-.745.06 7 7 0 01-7.793-1.445",
      key: "back",
    },
  ],
  [
    "path",
    {
      d: "M2.696 12.708a1 1 0 00-.058-.785 7 7 0 113.518 3.473 1 1 0 00-.744-.061l-2.155.63a1 1 0 01-1.236-1.167z",
      key: "front",
    },
  ],
]);

export const PencilSparkles = createLucideIcon("pencil-sparkles", [
  ["path", { d: "M10 3H8", key: "spark-top" }],
  ["path", { d: "m15.007 5.008 3.987 3.986", key: "pencil-band" }],
  ["path", { d: "M20 15v4", key: "spark-low-v" }],
  ["path", { d: "M21.174 6.813a2.82 2.82 0 0 0-3.986-3.987L3.842 16.175a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z", key: "pencil" }],
  ["path", { d: "M22 17h-4", key: "spark-low-h" }],
  ["path", { d: "M4 5v4", key: "spark-left-v" }],
  ["path", { d: "M6 7H2", key: "spark-left-h" }],
  ["path", { d: "M9 2v2", key: "spark-tick" }],
]);

export const FileTextSparkles = createLucideIcon("file-text-sparkles", [
  ["path", { d: "M10 9H8", key: "line-short" }],
  ["path", { d: "M12.536 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8", key: "page" }],
  ["path", { d: "M13.5 17H8", key: "line-low" }],
  ["path", { d: "M15 8a1 1 0 0 1-1-1V2a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8z", key: "fold" }],
  ["path", { d: "M16 13H8", key: "line-mid" }],
  ["path", { d: "M18 22v-4", key: "spark-low-v" }],
  ["path", { d: "M20 20h-4", key: "spark-low-h" }],
  ["path", { d: "M20 8v1.127", key: "fold-edge" }],
  ["path", { d: "M21 13v2", key: "spark-v" }],
  ["path", { d: "M22 14h-2", key: "spark-h" }],
]);

export const SquareArrowDownLeftEnter = createLucideIcon("square-arrow-down-left-enter", [
  ["path", { d: "M11 7v6h6", key: "head" }],
  ["path", { d: "m20 4-9 9", key: "shaft" }],
  ["path", { d: "M21 8.67V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10.33", key: "frame" }],
]);

export const DocumentPdf = createLucideIcon("document-pdf", [
  [
    "path",
    {
      d: "M4.998 9V1H19.5L23 4.5V23H4M18 1v5h5M3 12h1.5c2 0 2.25 1.25 2.25 2s-.25 2-2.25 2H3.25v2H3zm6.5 6v-6h1.705c1.137 0 2.295.5 2.295 3s-1.158 3-2.295 3zm7 1v-7h4m-4 3.5h3",
      key: "page",
    },
  ],
]);

export const FileCode2 = createLucideIcon("file-code-2", [
  ["path", { d: "M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4", key: "page" }],
  ["path", { d: "M14 2v4a2 2 0 0 0 2 2h4", key: "fold" }],
  ["path", { d: "m5 12-3 3 3 3", key: "open" }],
  ["path", { d: "m9 18 3-3-3-3", key: "close" }],
]);
