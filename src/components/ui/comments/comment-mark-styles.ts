export function commentMarkStyle(active: boolean) {
  const [background, underline] = active
    ? ["--comment-active", "--comment-active-underline"]
    : ["--comment-highlight", "--comment-underline"];
  return {
    backgroundColor: `var(${background})`,
    borderRadius: "2px",
    textDecorationLine: "underline",
    textDecorationColor: `var(${underline})`,
    textDecorationThickness: "2px",
    textDecorationSkipInk: "none",
    textUnderlinePosition: "under",
    textUnderlineOffset: "0.2em",
  } as const;
}

export const COMMENT_RANGE_STYLES = {
  ".cm-comment-range": commentMarkStyle(false),
  ".cm-comment-range.cm-comment-active, .cm-comment-draft": commentMarkStyle(true),
  ".cm-comment-range.cm-comment-flash": {
    ...commentMarkStyle(true),
    backgroundColor: "color-mix(in oklab, var(--comment-active-underline) 28%, var(--comment-active))",
  },
};

export function commentCountBadge(count: number): HTMLElement {
  const badge = document.createElement("span");
  badge.dataset.commentCount = String(count);
  badge.className =
    "pointer-events-none absolute bottom-1/2 left-1/2 flex h-2.75 min-w-2.75 translate-x-0.5 -translate-y-0.5 items-center justify-center rounded-full bg-comment-active-underline px-0.5 font-sans text-[0.5625rem] font-semibold leading-none text-background tabular-nums";
  badge.textContent = String(count);
  return badge;
}
