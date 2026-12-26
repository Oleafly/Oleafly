import { type MouseEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  ArrowRightToLine,
  Asterisk,
  Bold,
  Braces,
  ChevronsDown,
  Code,
  CodeXml,
  Divide,
  Eye,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Pencil,
  PenTool,
  Quote,
  Redo2,
  Rows3,
  Search,
  SearchCode,
  SeparatorHorizontal,
  SeparatorVertical,
  Sigma,
  Tag,
  Type,
  Underline,
  Undo2,
  Zap,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { EditorMode, MarkdownSplitLayout } from "@/lib/wysiwyg-mode";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { Tooltip } from "@/components/ui/tooltip";
import { editorFind, editorRedo, editorUndo, getEditorView } from "./cm/controller";
import { useEditorHistory } from "./history-signal";
import { goToDefinition, findReferences, startRename } from "@/lib/index/nav";
import { imageToLatex } from "@/features/image-to-latex";
import { useToolsImageReady } from "@/hooks/use-tools-image-ready";
import { goToSyncTex } from "@/features/synctex";
import { engineSyncsPath } from "@/lib/document-engine";
import { openDiagramComposer } from "@/features/open-tool";
import { LATEX_CODE_SOURCE } from "@oleafly/latex";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useActiveFileReadOnly } from "@/lib/read-only-files";
import { runCiteOleaflyAction } from "@/features/cite-oleafly";
import { LatexPackagesButton } from "@/components/packages/packages-popover";
import { toggleFastMath, useFastMath } from "@/features/snippets/fast-math";
import { cn } from "@/lib/utils";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { builtInKey } from "@/lib/built-in-keys";
import { useEditorActionKey } from "@/lib/editor-action-keys";
import { useShortcutKey } from "@/store/shortcuts";
import {
  HEADING_LEVELS,
  insertAlign,
  insertBlockquote,
  insertBold,
  insertCode,
  insertEnumerate,
  insertEquation,
  insertFigure,
  insertFootnote,
  insertFraction,
  insertHeading,
  insertItalic,
  insertItemize,
  insertLink,
  insertRef,
  insertUnderline,
} from "@/components/editor/latex-commands";
import { SymbolPicker } from "@/components/editor/SymbolPicker";
import { TableSizePicker } from "@/components/editor/TableSizePicker";
import { ProjectCitationPicker } from "@/components/editor/ProjectCitationPicker";
import {
  DROPDOWN_TRIGGER_WIDTH,
  ICON_BUTTON_WIDTH,
  type ToolbarControl,
  ToolbarDivider,
  ToolbarDropdown,
  type ToolbarDropdownItem,
  ToolbarMenuItem,
  ToolbarOverflow,
  dividerControl,
  toolbarPicker,
} from "@/components/ui/toolbar-overflow";
import { usePinnedActions } from "@/features/actions/pinned";
import { DocumentPanelButton } from "./DocumentPanelButton";

function withProjectSymbol(
  sourceAction: (view: import("@codemirror/view").EditorView) => void,
) {
  const v = getEditorView();
  if (v) sourceAction(v);
}

export function IconBtn({
  onClick,
  title,
  keys,
  children,
  wide,
  active,
  disabled,
  "data-tour": dataTour,
}: Readonly<{
  onClick: () => void;
  title: string;
  keys?: string;
  children: ReactNode;
  wide?: boolean;
  active?: boolean;
  disabled?: boolean;
  "data-tour"?: string;
}>) {
  return (
    <Tooltip label={title} keys={keys} side="bottom">
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        aria-label={title}
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        aria-pressed={active}
        disabled={disabled}
        data-tour={dataTour}
        className={cn(
          "flex h-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground disabled:pointer-events-none disabled:opacity-50",
          wide ? "w-auto px-1.5" : "w-7",
          active && "bg-primary/10 text-foreground",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function modeSegmentWidth(wide: boolean, icon: boolean): string {
  if (!wide) return "w-6";
  return icon ? "pl-1.5 pr-2" : "px-2";
}

const NARROW_ICON = "hidden @max-[34rem]:block";
const NARROW_LABEL = "@max-[34rem]:sr-only";

function modeSegment(selected: boolean, wide = false, icon = true): string {
  return cn(
    "flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border-2 border-transparent transition-colors [&_svg]:size-4 [&_svg]:shrink-0",
    modeSegmentWidth(wide, icon),
    selected
      ? "text-primary-foreground focus-visible:border-primary-foreground"
      : "text-muted-foreground hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
  );
}

export function WysiwygModeSwitch({
  wysiwyg,
  onToggle,
  secondLabel,
  mode = wysiwyg ? "visual" : "code",
  splitLayout = "split",
  onModeChange,
  collapsible = false,
  "data-tour": dataTour,
}: Readonly<{
  wysiwyg: boolean;
  onToggle: () => void;
  secondLabel?: string;
  mode?: EditorMode;
  splitLayout?: MarkdownSplitLayout;
  onModeChange?: (mode: EditorMode, layout?: MarkdownSplitLayout) => void;
  collapsible?: boolean;
  "data-tour"?: string;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const style = useSettingsStore((state) => state.editorModeSwitchStyle);
  const icons = style !== "labels";
  const labels = style !== "icons";
  const codeLabel = t(($) => $.editor.toolbar.code);
  const visualLabel = secondLabel ?? t(($) => $.editor.toolbar.visual);
  const bothLabel = t(($) => $.editor.toolbar.both);
  const iconClass = collapsible && !icons ? NARROW_ICON : undefined;
  const labelClass = collapsible ? NARROW_LABEL : undefined;
  const showIcon = icons || collapsible;
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const selectMode = (next: EditorMode) => {
    if (next === mode) return;
    if (onModeChange) onModeChange(next);
    else onToggle();
  };
  const pressBoth = (event: MouseEvent<HTMLButtonElement>) => {
    if (mode !== "both") {
      onModeChange?.("both", splitLayout);
      return;
    }
    if (event.detail === 0) setLayoutMenuOpen((current) => !current);
  };
  return (
    <div
      data-tour={dataTour}
      className={cn(
        "relative isolate flex h-7 shrink-0 items-center rounded-full bg-muted px-0.5 text-xs font-medium",
        labels ? "gap-0.5" : "gap-2 px-1",
      )}
    >
      <SlidingHighlight className="rounded-full bg-primary" />
      <Tooltip label={t(($) => $.editor.toolbar.switchToSource)}>
        <button
          type="button"
          data-testid="editor-mode-code"
          onClick={() => selectMode("code")}
          aria-pressed={mode === "code"}
          aria-label={codeLabel}
          className={modeSegment(mode === "code", labels, icons)}
        >
          {showIcon && <CodeXml aria-hidden className={iconClass} />}
          {labels && <span className={labelClass}>{codeLabel}</span>}
        </button>
      </Tooltip>
      <Tooltip label={t(($) => $.editor.toolbar.switchToVisual)}>
        <button
          type="button"
          data-testid="editor-mode-visual"
          onClick={() => selectMode("visual")}
          aria-pressed={mode === "visual"}
          aria-label={visualLabel}
          className={modeSegment(mode === "visual", labels, icons)}
        >
          {showIcon && <Eye aria-hidden className={iconClass} />}
          {labels && <span className={labelClass}>{visualLabel}</span>}
        </button>
      </Tooltip>
      {onModeChange && <DropdownMenu open={layoutMenuOpen} onOpenChange={(next) => setLayoutMenuOpen(next && mode === "both")}>
        <Tooltip label={bothLabel}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid="editor-mode-both"
              onClick={pressBoth}
              aria-pressed={mode === "both"}
              aria-label={bothLabel}
              className={modeSegment(mode === "both", labels, icons)}
            >
              {showIcon && <ChevronsDown aria-hidden className={iconClass} />}
              {labels && <span className={labelClass}>{bothLabel}</span>}
            </button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup value={mode === "both" ? splitLayout : ""}>
            <DropdownMenuRadioItem value="stacked" className="gap-2" onSelect={() => onModeChange("both", "stacked")}>
              <SeparatorHorizontal aria-hidden className="size-4" />
              {t(($) => $.editor.toolbar.stacked)}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="split" className="gap-2" onSelect={() => onModeChange("both", "split")}>
              <SeparatorVertical aria-hidden className="size-4" />
              {t(($) => $.editor.toolbar.split)}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  );
}


export function btnControl(
  id: string,
  Icon: LucideIcon,
  label: string,
  onClick: () => void,
  extra: { active?: boolean; disabled?: boolean; tooltip?: string; keys?: string; flagsMore?: boolean } = {},
): ToolbarControl {
  return {
    id,
    width: ICON_BUTTON_WIDTH,
    active: extra.flagsMore ?? extra.active,
    render: () => (
      <IconBtn onClick={onClick} title={extra.tooltip ?? label} keys={extra.keys} active={extra.active} disabled={extra.disabled}>
        <Icon className="size-4" />
      </IconBtn>
    ),
    renderMenu: () => (
      <ToolbarMenuItem
        key={id}
        icon={Icon}
        label={label}
        keys={extra.keys}
        disabled={extra.disabled}
        checked={extra.active}
        onSelect={onClick}
      />
    ),
  };
}

export function headingItems<L extends { hLabel: string; className: string; label: () => string }>(
  levels: readonly L[],
  insert: (level: L) => void,
  checked?: (level: L) => boolean,
): ToolbarDropdownItem[] {
  return levels.map((level) => ({
    key: level.hLabel,
    onSelect: () => insert(level),
    checked: checked?.(level),
    content: (
      <>
        <span className="w-6 shrink-0 text-[0.625rem] font-medium text-muted-foreground">{level.hLabel}</span>
        <span className={level.className}>{level.label()}</span>
      </>
    ),
  }));
}

export function HeadingDropdown<L extends { hLabel: string; className: string; label: () => string }>({
  variant,
  levels,
  insert,
  checked,
}: Readonly<{ variant: "bar" | "menu"; levels: readonly L[]; insert: (level: L) => void; checked?: (level: L) => boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <ToolbarDropdown
      variant={variant}
      active={checked !== undefined && levels.some(checked)}
      icon={Type}
      label={t(($) => $.editor.toolbar.heading)}
      ariaLabel={t(($) => $.editor.toolbar.headingLevel)}
      heading={t(($) => $.editor.toolbar.heading)}
      className="w-fit min-w-0 max-w-56"
      items={headingItems(levels, insert, checked)}
    />
  );
}

function ListDropdown({ variant }: Readonly<{ variant: "bar" | "menu" }>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <ToolbarDropdown
      variant={variant}
      icon={List}
      chevron={false}
      label={t(($) => $.editor.toolbar.list)}
      ariaLabel={t(($) => $.editor.toolbar.insertList)}
      items={[
        { key: "bullet", onSelect: insertItemize, content: <><List className="size-4" /> {t(($) => $.editor.toolbar.bulletedList)}</> },
        { key: "number", onSelect: insertEnumerate, content: <><ListOrdered className="size-4" /> {t(($) => $.editor.toolbar.numberedList)}</> },
      ]}
    />
  );
}

const CODE_ACTIONS = [
  { key: "definition", icon: ArrowRightToLine, action: goToDefinition, label: "goToDefinition" },
  { key: "references", icon: SearchCode, action: findReferences, label: "findReferences" },
  { key: "rename", icon: Pencil, action: startRename, label: "renameSymbol" },
] as const;

export function CodeIntelDropdown({ variant }: Readonly<{ variant: "bar" | "menu" }>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <ToolbarDropdown
      variant={variant}
      icon={Braces}
      label={t(($) => $.editor.toolbar.code)}
      ariaLabel={t(($) => $.editor.toolbar.codeIntelligence)}
      heading={t(($) => $.editor.toolbar.code)}
      items={CODE_ACTIONS.map(({ key, icon: Icon, action, label }) => ({
        key,
        onSelect: () => withProjectSymbol(action),
        keys: builtInKey(label),
        content: (
          <>
            <Icon className="size-4" /> {t(($) => $.editor.toolbar[label])}
          </>
        ),
      }))}
    />
  );
}


export function EditorToolbar({
  wysiwyg,
  onToggleWysiwyg,
  path,
}: Readonly<{
  wysiwyg: boolean;
  onToggleWysiwyg: () => void;
  path?: string;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const visionReady = useToolsImageReady();
  const imageInputRef = useRef<HTMLInputElement>(null);
  const projectKind = useFilesStore((s) => s.projectKind);
  const activePath = useFilesStore((s) => path ?? s.activePath);
  const activeReadOnly = useActiveFileReadOnly();
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const engine = useFilesStore((s) => s.engine);
  const syncTexSupported =
    projectKind !== "image" && projectKind !== "diagram" && engineLoaded && engineSyncsPath(engine, activePath);
  const latexProject = engineLoaded && engine.source_format === "latex";
  const latexDocument = latexProject && projectKind !== "diagram" && projectKind !== "image";
  const fastMath = useFastMath("latex");
  const forwardSyncKey = useShortcutKey("forwardSync");
  const actionKey = useEditorActionKey();

  const controls = useMemo<ToolbarControl[]>(() => {
    const list: ToolbarControl[] = [
      {
        id: "heading",
        width: DROPDOWN_TRIGGER_WIDTH,
        render: () => <HeadingDropdown variant="bar" levels={HEADING_LEVELS} insert={insertHeading} />,
        renderMenu: () => <HeadingDropdown key="heading" variant="menu" levels={HEADING_LEVELS} insert={insertHeading} />,
      },
      dividerControl("divider-1"),
      btnControl("bold", Bold, t(($) => $.editor.toolbar.bold), insertBold, { keys: builtInKey("bold") }),
      btnControl("italic", Italic, t(($) => $.editor.toolbar.italic), insertItalic, { keys: builtInKey("italic") }),
      btnControl("underline", Underline, t(($) => $.editor.toolbar.underline), insertUnderline, { keys: actionKey("underline") }),
      dividerControl("divider-2"),
      btnControl("code", Code, t(($) => $.editor.toolbar.inlineCode), insertCode, { keys: actionKey("typewriter") }),
      btnControl("link", LinkIcon, t(($) => $.editor.toolbar.insertLink), insertLink),
      toolbarPicker("cite", ICON_BUTTON_WIDTH, (menu) => <ProjectCitationPicker variant={menu ? "menu" : "bar"} />),
      btnControl("ref", Tag, t(($) => $.editor.toolbar.insertCrossReference), insertRef),
      btnControl("footnote", Asterisk, t(($) => $.editor.toolbar.insertFootnote), insertFootnote),
      btnControl("blockquote", Quote, t(($) => $.editor.toolbar.insertBlockquote), insertBlockquote),
      dividerControl("divider-3"),
      btnControl("figure", ImageIcon, t(($) => $.editor.toolbar.insertFigure), insertFigure),
      toolbarPicker("table", ICON_BUTTON_WIDTH, (menuRow) => <TableSizePicker menuRow={menuRow} />),
      btnControl("diagram", PenTool, t(($) => $.editor.toolbar.drawDiagram), () => void openDiagramComposer("tikz")),
    ];

    if (visionReady) {
      list.push({
        id: "image-to-latex",
        width: ICON_BUTTON_WIDTH,
        render: () => (
          <IconBtn
            onClick={() => imageInputRef.current?.click()}
            title={t(($) => $.editor.toolbar.imageToLatexTooltip)}
          >
            <ImagePlus data-testid="image-to-latex" className="size-4" />
          </IconBtn>
        ),
        renderMenu: () => (
          <ToolbarMenuItem
            key="image-to-latex"
            icon={ImagePlus}
            label={t(($) => $.editor.toolbar.imageToLatex)}
            onSelect={() => imageInputRef.current?.click()}
          />
        ),
      });
    }

    list.push(
      dividerControl("divider-4"),
      {
        id: "list",
        width: ICON_BUTTON_WIDTH,
        render: () => <ListDropdown variant="bar" />,
        renderMenu: () => <ListDropdown key="list" variant="menu" />,
      },
      btnControl(
        "align",
        Rows3,
        t(($) => $.editor.toolbar.alignEnvironment),
        insertAlign,
        { tooltip: t(($) => $.editor.toolbar.insertAlignEnvironment) },
      ),
      btnControl(
        "equation",
        Sigma,
        t(($) => $.editor.toolbar.equationEnvironment),
        insertEquation,
        { tooltip: t(($) => $.editor.toolbar.insertEquationEnvironment), keys: actionKey("equation") },
      ),
      btnControl(
        "fraction",
        Divide,
        t(($) => $.editor.toolbar.fraction),
        insertFraction,
        { tooltip: t(($) => $.editor.toolbar.insertFraction), keys: actionKey("fraction") },
      ),
      btnControl("fast-math", Zap, t(($) => $.editor.toolbar.fastMath), () => void toggleFastMath("latex"), {
        active: fastMath,
      }),
      dividerControl("divider-5"),
      toolbarPicker("symbols", ICON_BUTTON_WIDTH, (menuRow) => <SymbolPicker menuRow={menuRow} />),
      {
        id: "code-intel",
        width: DROPDOWN_TRIGGER_WIDTH,
        render: () => <CodeIntelDropdown variant="bar" />,
        renderMenu: () => <CodeIntelDropdown key="code-intel" variant="menu" />,
      },
    );

    return list;
  }, [t, visionReady, fastMath, actionKey]);

  const history = useEditorHistory();
  const codeDocument = useFilesStore((state) => LATEX_CODE_SOURCE.test(state.activePath ?? ""));
  const pinned = usePinnedActions();
  const allControls = useMemo(() => [...controls, ...pinned], [controls, pinned]);

  return (
    <div data-testid="editor-toolbar" className="flex h-9 items-center gap-0.5 border-b pl-2 pr-1">
      {!codeDocument && (
        <>
          <WysiwygModeSwitch
            wysiwyg={wysiwyg}
            onToggle={onToggleWysiwyg}
            secondLabel={
              projectKind === "diagram"
                ? t(($) => $.editor.toolbar.canvas)
                : t(($) => $.editor.toolbar.visual)
            }
            data-tour="wysiwyg-toggle"
          />
          <ToolbarDivider />
        </>
      )}

      <IconBtn onClick={editorUndo} disabled={!history.canUndo} title={t(($) => $.editor.toolbar.undo)} keys={builtInKey("undo")}>
        <Undo2 className="size-4" />
      </IconBtn>
      <IconBtn onClick={editorRedo} disabled={!history.canRedo} title={t(($) => $.editor.toolbar.redo)} keys={builtInKey("redo")}>
        <Redo2 className="size-4" />
      </IconBtn>

      <ToolbarDivider />

      {visionReady && (
        <input
          ref={imageInputRef}
          data-testid="image-to-latex-input"
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void imageToLatex(f);
          }}
        />
      )}

      <ToolbarOverflow controls={allControls} label={t(($) => $.editor.toolbar.moreOptions)} />

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {activePath?.toLowerCase().endsWith(".bib") && !activeReadOnly && (
          <IconBtn
            onClick={() => void runCiteOleaflyAction({ path: activePath })}
            title={t(($) => $.editor.toolbar.citeOleafly)}
          >
            <Quote className="size-4" />
          </IconBtn>
        )}
        {latexProject && (
          <LatexPackagesButton label={t(($) => $.editor.toolbar.latexPackages)} loading={t(($) => $.common.state.loading)} />
        )}
        {latexDocument && <DocumentPanelButton panel="insights" testId="document-insights-button" />}
        {latexDocument && <DocumentPanelButton panel="settings" testId="document-settings-button" />}
        <IconBtn onClick={editorFind} title={t(($) => $.editor.toolbar.find)} keys={builtInKey("findAndReplace")}>
          <Search className="size-4" />
        </IconBtn>
        {syncTexSupported && (
          <>
            <ToolbarDivider className="mr-0" />
            <IconBtn onClick={goToSyncTex} title={t(($) => $.editor.toolbar.goToPdf)} keys={forwardSyncKey}>
              <ArrowRight className="size-4" />
            </IconBtn>
          </>
        )}
      </div>
    </div>
  );
}
