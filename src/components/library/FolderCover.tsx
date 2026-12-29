import { type CSSProperties, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { brightness, inkOn, safeBookColor, shade } from "@/components/library/Book";
import {
  type CoverSpot,
  coverSpots,
  CURVED_FRONT,
  FOLDER_BACK,
  FOLDER_BOX,
  FRONT_TOP,
  frostedColors,
  MAX_FOLDER_COVERS,
} from "@/components/library/folder-art";
import type { FolderLook } from "@/lib/folder-look";
import { cn } from "@/lib/utils";

export interface CoverProject {
  id: string;
  name: string;
  color: string;
  locked?: boolean;
}

export type FolderPose = "closed" | "open" | "drop";

const FRONT_POSE: Record<FolderPose, string | undefined> = {
  closed: undefined,
  open: "rotateX(-18deg) scaleY(0.94)",
  drop: "rotateX(-32deg) scaleY(0.9)",
};
const MOTION = "transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] motion-reduce:transition-none";
const FULL = "absolute inset-0 size-full overflow-visible";
const EDGE_LIGHT = [
  [0, 0.8],
  [0.22, 0.7],
  [0.5, 0.3],
  [1, 0.22],
] as const;
const LONG_WORD = /\S{12}/u;
const SPINE_SHEEN =
  "linear-gradient(90deg, rgb(0 0 0 / 0.17), rgb(255 255 255 / 0.26) 24%, rgb(255 255 255 / 0) 58%, rgb(0 0 0 / 0.13))";

function CoverFace({ project, spot, spine }: Readonly<{ project: CoverProject; spot: CoverSpot; spine: boolean }>) {
  const ink = inkOn(project.color);
  const band = `color-mix(in srgb, ${ink} 26%, transparent)`;
  return (
    <>
      {spine ? (
        <span className="absolute inset-x-0 top-2 h-1 border-y" style={{ borderColor: band }} />
      ) : (
        <span
          className="absolute inset-y-0 left-0 w-2.5 rounded-tl-[6px]"
          style={{
            background: `linear-gradient(90deg, ${shade(project.color, -42)} 8px, rgb(0 0 0 / 0.14) 8px, transparent)`,
          }}
        />
      )}
      <span className="absolute inset-0 rounded-[inherit] border border-black/[0.13]" />
      <span
        data-folder-cover-name=""
        className={cn(
          "absolute font-semibold transition-opacity duration-[250ms] motion-reduce:transition-none",
          spine
            ? "inset-x-0 top-[17px] flex justify-center text-[0.59375rem] leading-[0.71875rem]"
            : "left-[15px] right-2 top-0.5 truncate text-[0.65625rem] leading-[0.875rem] group-hover/cover:underline group-hover/cover:underline-offset-2",
          "opacity-[var(--cover-name)]",
        )}
        style={{ color: ink, height: spot.nameHeight }}
      >
        {spine ? (
          <span
            className={cn(
              "h-full max-w-[23px] overflow-hidden [overflow-wrap:anywhere] [writing-mode:vertical-rl]",
              LONG_WORD.test(project.name) ? "hyphens-auto" : "hyphens-manual",
            )}
          >
            {project.name}
          </span>
        ) : (
          project.name
        )}
      </span>
    </>
  );
}

function coverStyle(project: CoverProject, spot: CoverSpot, spine: boolean, open: boolean): CSSProperties {
  return {
    width: spot.width,
    height: spot.height,
    transform: open ? spot.open : spot.rest,
    transformOrigin: spine ? "0 100%" : undefined,
    background: spine ? `${SPINE_SHEEN}, ${project.color}` : project.color,
  };
}

function FolderFront({
  look,
  color,
  covers,
}: Readonly<{ look: FolderLook; color: string; covers: readonly string[] }>) {
  const id = useId();
  const edge = Math.min(1, Math.max(0.25, brightness(color) * 1.25 - 0.1));
  const curved = look.folderShape === "curved";
  return (
    <>
      <div
        data-folder-frost=""
        className={cn("absolute inset-x-0 bottom-0", !curved && "rounded-[8px]")}
        style={{
          top: curved ? 0 : FRONT_TOP,
          clipPath: curved ? `path("${CURVED_FRONT}")` : undefined,
          background: `linear-gradient(to bottom, color-mix(in srgb, ${color} 40%, transparent) ${curved ? "108px" : "0"}, color-mix(in srgb, ${color} 90%, transparent) ${curved ? "77%" : "56%"}, ${color} ${curved ? "88%" : "78%"}), ${frostedColors(look, shade(color, -22), covers)}`,
        }}
      />
      {curved ? (
        <svg className={FULL} viewBox={FOLDER_BOX} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={`${id}-light`} x1="0" y1="0" x2="0" y2="1">
              {EDGE_LIGHT.map(([offset, opacity]) => (
                <stop key={offset} offset={offset} stopColor="#fff" stopOpacity={opacity} />
              ))}
            </linearGradient>
            <clipPath id={`${id}-front`}>
              <path d={CURVED_FRONT} />
            </clipPath>
          </defs>
          <path
            d={CURVED_FRONT}
            fill="none"
            stroke={`url(#${id}-light)`}
            strokeWidth={2.4}
            strokeOpacity={edge}
            clipPath={`url(#${id}-front)`}
          />
        </svg>
      ) : (
        <div
          className="absolute inset-x-0 bottom-0 rounded-[8px] border border-white/[0.28] border-t-white/75"
          style={{ top: FRONT_TOP, opacity: edge }}
        />
      )}
    </>
  );
}

export function FolderCover({
  name,
  color: wanted,
  projects,
  look,
  pose = "closed",
  nameField,
  openLabel,
  onOpenProject,
  onOpen,
  dimmedProjects,
}: Readonly<{
  name: string;
  color: string;
  projects: readonly CoverProject[];
  look: FolderLook;
  pose?: FolderPose;
  nameField?: ReactNode;
  openLabel?: string;
  onOpenProject?: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  onOpen?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  dimmedProjects?: ReadonlySet<string>;
}>) {
  const { t } = useTranslation(["library"]);
  const color = safeBookColor(wanted);
  const shown = projects.slice(0, MAX_FOLDER_COVERS);
  const spots = coverSpots(look, shown.length);
  const spine = look.folderContents === "bookshelf";
  const open = pose !== "closed";
  const covers = shown.map((project, index) => ({ project, spot: spots[index] }));
  const layered = spine ? covers : [...covers].reverse();
  const namesShown = pose === "open" ? 1 : look.folderProjectNames ? 0.88 : 0;
  const curved = look.folderShape === "curved";
  return (
    <div
      data-folder-pose={pose}
      className="relative aspect-[8.5/11] w-full text-left"
      style={{ perspective: "1600px", ["--cover-name" as string]: namesShown }}
    >
      <div
        className="absolute inset-x-0 bottom-0 top-3.5 translate-y-1.5 rounded-[8px] shadow-[0_1px_8px_rgb(0_0_0/0.12)]"
        style={{ background: shade(color, -42) }}
      />
      <svg className={FULL} viewBox={FOLDER_BOX} preserveAspectRatio="none" aria-hidden="true">
        <path d={FOLDER_BACK} fill={shade(color, -22)} />
        <path d={FOLDER_BACK} fill="none" stroke="#000" strokeOpacity={0.12} />
      </svg>
      {onOpen ? (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onOpen}
          className="absolute inset-0 cursor-pointer rounded-[8px]"
        />
      ) : null}
      {layered.map(({ project, spot }) => {
        const className = cn(
          "group/cover absolute left-0 top-0 block text-left",
          MOTION,
          spine ? "rounded-t-[4px]" : "rounded-t-[6px]",
          dimmedProjects?.has(project.id) && "opacity-35",
        );
        const style = coverStyle(project, spot, spine, open);
        return onOpenProject ? (
          <button
            key={project.id}
            type="button"
            tabIndex={-1}
            aria-label={t(($) => $.library.projects.open, { name: project.name })}
            data-folder-project={project.locked ? undefined : project.id}
            onClick={(event) => onOpenProject(project.id, event)}
            className={cn(className, "cursor-pointer")}
            style={style}
          >
            <CoverFace project={project} spot={spot} spine={spine} />
          </button>
        ) : (
          <span key={project.id} className={className} style={style}>
            <CoverFace project={project} spot={spot} spine={spine} />
          </span>
        );
      })}
      <div
        className={cn("pointer-events-none absolute inset-0 origin-bottom", MOTION)}
        style={{ transform: FRONT_POSE[pose] }}
      >
        <FolderFront look={look} color={color} covers={shown.map((project) => project.color)} />
        {onOpen ? (
          <button
            type="button"
            aria-label={openLabel}
            data-folder-open=""
            onClick={onOpen}
            className="pointer-events-auto absolute inset-x-0 bottom-0 cursor-pointer rounded-[8px]"
            style={curved ? { top: 0, clipPath: `path("${CURVED_FRONT}")` } : { top: FRONT_TOP }}
          />
        ) : null}
      </div>
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end px-3.5 py-3"
        style={{ top: FRONT_TOP, color: inkOn(color) }}
      >
        <span className="mb-1 text-[0.5625rem] font-semibold uppercase leading-none tracking-wide opacity-55">
          {t(($) => $.library.organize.folder)}
        </span>
        {nameField ?? (
          <span className="line-clamp-3 text-[0.8125rem] font-semibold leading-snug [overflow-wrap:anywhere]">{name}</span>
        )}
      </div>
    </div>
  );
}
