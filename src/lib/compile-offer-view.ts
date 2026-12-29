import { i18n } from "@/i18n";
import { collabProjectShared, collabSettingsLocked } from "@/lib/collab-live-bridge";
import { formatDownloadSize } from "@/lib/download-size";
import type { NotebookTool } from "@/lib/notebook-commands";
import { notebookEngineId } from "@/lib/notebook-engines";
import { packageLabel } from "@/lib/runtime-needs";
import { tinytexActionLabel } from "@/lib/tinytex-label";
import {
  acceptCompileOffer,
  type CompileOffer,
  downloadMissingTypst,
  installMissingNotebookTool,
  installMissingTex,
  switchToDefaultTypst,
  switchToTectonic,
  useCompileStore,
} from "@/store/compile";
import { useEngineStore } from "@/store/engine";
import { useFilesStore } from "@/store/files";
import {
  NOTEBOOK_TOOL_LABELS,
  notebookInstallLabel,
  notebookToolBusy,
  openNotebookToolSettings,
  RUNTIME_LABELS,
  runtimeIn,
  runtimeTaskLabel,
  useNotebookToolchainStore,
} from "@/store/notebook-toolchain";
import { useSettingsStore } from "@/store/settings";
import { typstInstallBusy, typstInstallLabel, useTypstToolchainStore } from "@/store/typst-toolchain";

export type CompileOfferAction =
  | { kind: "accept" }
  | { kind: "install-typst"; version: string }
  | { kind: "default-typst" }
  | { kind: "install-tool"; tool: NotebookTool }
  | { kind: "tool-settings"; tool: NotebookTool }
  | { kind: "runtime" }
  | { kind: "install-tex" }
  | { kind: "tectonic" }
  | { kind: "tex-settings" };

export interface CompileOfferChoice {
  suffix: "" | "-default" | "-settings" | "-tectonic";
  label: string;
  primary: boolean;
  disabled: boolean;
  previewOnly?: boolean;
  need?: string;
  action: CompileOfferAction;
}

export type CompileOfferView = readonly CompileOfferChoice[];

type Store = "engine" | "typst" | "notebook";

function offerMatchesEngine(offer: CompileOffer, engineId: string): boolean {
  if (offer.kind === "despite-errors") return true;
  return offer.kind === "engine-gap" ? engineId === "latex" : engineId === "latexmk";
}

function typstChoices(version: string): CompileOfferChoice[] {
  const { status, install } = useTypstToolchainStore.getState();
  const busy = typstInstallBusy(install, status);
  const downloadable = !status || status.versions.some((entry) => entry.version === version && entry.inCatalog);
  const fallback = status && status.defaultVersion !== version ? status.defaultVersion : null;
  const choices: CompileOfferChoice[] = [];
  if (downloadable) {
    choices.push({
      suffix: "",
      label:
        install?.version === version
          ? typstInstallLabel(install)
          : i18n.t(($) => $.preview.actions.downloadTypst, { version }),
      primary: true,
      disabled: busy,
      action: { kind: "install-typst", version },
    });
  }
  if (fallback) {
    choices.push({
      suffix: "-default",
      label: i18n.t(($) => $.preview.actions.useTypst, { version: fallback }),
      primary: false,
      disabled: busy,
      action: { kind: "default-typst" },
    });
  }
  return choices;
}

function settingsChoice(action: CompileOfferAction): CompileOfferChoice {
  return {
    suffix: "-settings",
    label: i18n.t(($) => $.preview.actions.engineSettings),
    primary: false,
    disabled: false,
    action,
  };
}

function toolChoices(tool: NotebookTool): CompileOfferChoice[] {
  const { status, installs, removing } = useNotebookToolchainStore.getState();
  const toolStatus = status?.[tool] ?? null;
  const installing = installs[tool] ?? null;
  const values = { tool: NOTEBOOK_TOOL_LABELS[tool], version: toolStatus?.pinnedVersion ?? "" };
  const label = () => {
    if (installing) return notebookInstallLabel(installing);
    return toolStatus?.downloadBytes
      ? i18n.t(($) => $.preview.actions.installToolSize, { ...values, size: formatDownloadSize(toolStatus.downloadBytes) })
      : i18n.t(($) => $.preview.actions.installTool, values);
  };
  const choices: CompileOfferChoice[] = [];
  if (toolStatus?.offered && !toolStatus.managed) {
    choices.push({
      suffix: "",
      label: label(),
      primary: true,
      disabled: notebookToolBusy(tool, installs, status, removing),
      action: { kind: "install-tool", tool },
    });
  }
  return [...choices, settingsChoice({ kind: "tool-settings", tool })];
}

function runtimeChoices(offer: Extract<CompileOffer, { kind: "notebook-runtime" }>): CompileOfferChoice[] {
  const { need } = offer;
  const state = useNotebookToolchainStore.getState();
  const task = need.kind === "runtime" ? state.runtimeTasks[need.runtime] : state.runtimeTasks[need.runtime === "r" ? "r-packages" : "python-packages"];
  const label = (() => {
    if (task) return runtimeTaskLabel(task);
    if (need.kind === "packages") {
      return i18n.t(($) => $.preview.actions.installPackage, { name: packageLabel(need.packages[0] ?? "") });
    }
    if (state.awaitingInstaller.includes(need.runtime)) return i18n.t(($) => $.preview.actions.checkAgain);
    const installer = runtimeIn(state.status, need.runtime)?.installer;
    if (!installer) return null;
    return i18n.t(($) => $.preview.actions.installToolSize, {
      tool: RUNTIME_LABELS[need.runtime],
      version: installer.version,
      size: formatDownloadSize(installer.downloadBytes),
    });
  })();
  const choices: CompileOfferChoice[] = [];
  if (label) {
    choices.push({
      suffix: "",
      label,
      primary: true,
      disabled: task !== undefined,
      need: need.kind === "runtime" ? need.runtime : need.packages.join(","),
      action: { kind: "runtime" },
    });
  }
  return [...choices, settingsChoice({ kind: "tool-settings", tool: "quarto" })];
}

function texChoices(projectId: string, offerTectonic: boolean): CompileOfferChoice[] {
  const engine = useEngineStore.getState();
  const info = engine.info;
  const choices: CompileOfferChoice[] = [];
  if (!info?.phitex && info?.kind !== "tinytex" && (!info?.tex_complete || !!info?.latexmk_blocker)) {
    choices.push({
      suffix: "",
      label: tinytexActionLabel(engine),
      primary: true,
      disabled: engine.installing,
      action: { kind: "install-tex" },
    });
  }
  if (offerTectonic && !collabSettingsLocked(projectId)) {
    choices.push({
      suffix: "-tectonic",
      label: collabProjectShared(projectId)
        ? i18n.t(($) => $.preview.actions.useTectonicForEveryone)
        : i18n.t(($) => $.preview.actions.useTectonic),
      primary: false,
      disabled: false,
      previewOnly: true,
      action: { kind: "tectonic" },
    });
  }
  return [...choices, settingsChoice({ kind: "tex-settings" })];
}

function genericLabel(offer: CompileOffer): string {
  if (offer.kind === "despite-errors") return i18n.t(($) => $.preview.actions.compileDespiteErrors);
  if (offer.kind === "missing-packages") {
    return i18n.t(($) => $.preview.actions.installPackages, { count: offer.packages.length, name: offer.packages[0] });
  }
  if (offer.kind === "tex-packages") return i18n.t(($) => $.preview.actions.installJapanese);
  if (offer.kind === "switch-compiler") return i18n.t(($) => $.preview.actions.useCompiler, { compiler: offer.label });
  return i18n.t(($) => $.preview.actions.chooseEngine);
}

function offerStore(projectId: string | null): { store: Store; choices: () => CompileOfferChoice[] } | null {
  const offer = useCompileStore.getState().offer;
  const { engine } = useFilesStore.getState();
  if (!projectId) return null;
  const pinned = engine.id === "typst" ? (engine.typst_missing ?? null) : null;
  const typstVersion =
    pinned ?? (engine.id === "typst" && offer?.kind === "typst-version-missing" && offer.projectId === projectId ? offer.version : null);
  if (typstVersion) return { store: "typst", choices: () => typstChoices(typstVersion) };
  if (!offer || offer.projectId !== projectId) return null;
  if (offer.kind === "notebook-tool-missing" && offer.tool === notebookEngineId(engine)) {
    return { store: "notebook", choices: () => toolChoices(offer.tool) };
  }
  if (offer.kind === "notebook-runtime") return { store: "notebook", choices: () => runtimeChoices(offer) };
  if (offer.kind === "tex-missing" && (engine.id === "latexmk" || engine.id === "quarto")) {
    return { store: "engine", choices: () => texChoices(projectId, engine.id === "latexmk") };
  }
  return null;
}

export function compileOfferView(projectId: string | null): CompileOfferView | null {
  const offer = useCompileStore.getState().offer;
  const special = offerStore(projectId);
  if (special) {
    const choices = special.choices();
    return choices.length > 0 ? choices : null;
  }
  if (
    !projectId ||
    !offer ||
    offer.projectId !== projectId ||
    offer.kind === "typst-version-missing" ||
    offer.kind === "notebook-tool-missing" ||
    offer.kind === "tex-missing" ||
    offer.kind === "notebook-runtime" ||
    !offerMatchesEngine(offer, useFilesStore.getState().engine.id)
  ) {
    return null;
  }
  return [{ suffix: "", label: genericLabel(offer), primary: true, disabled: false, action: { kind: "accept" } }];
}

export function loadOfferStores(projectId: string | null): void {
  const store = offerStore(projectId)?.store;
  if (store === "engine") void useEngineStore.getState().ensureLoaded();
  if (store === "typst") void useTypstToolchainStore.getState().ensureLoaded();
  if (store === "notebook") void useNotebookToolchainStore.getState().ensureLoaded();
}

function openTexSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("engine");
  settings.setSettingsOpen(true);
}

export async function runCompileOffer(projectId: string, action: CompileOfferAction): Promise<void> {
  const offered = compileOfferView(projectId)?.some((choice) => JSON.stringify(choice.action) === JSON.stringify(action));
  const offer = useCompileStore.getState().offer;
  if (!offered) return;
  switch (action.kind) {
    case "accept":
      if (offer) acceptCompileOffer(offer);
      return;
    case "install-typst":
      return downloadMissingTypst(projectId, action.version);
    case "default-typst":
      return switchToDefaultTypst(projectId);
    case "install-tool":
      return installMissingNotebookTool(projectId, action.tool);
    case "tool-settings":
      openNotebookToolSettings(action.tool);
      return;
    case "runtime":
      if (offer?.kind === "notebook-runtime") {
        const { acceptRuntimeNeed } = await import("@/features/runtime-setup");
        await acceptRuntimeNeed(projectId, offer.need);
      }
      return;
    case "install-tex":
      return installMissingTex(projectId);
    case "tectonic":
      return switchToTectonic(projectId);
    case "tex-settings":
      openTexSettings();
      return;
  }
}
