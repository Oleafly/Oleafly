import { EmptyArt } from "@/components/ui/empty-art";
import { EmptyState } from "@/components/ui/empty";
import { Fragment, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { create } from "zustand";
import { isLocalePreference, LOCALE_INFO, SUPPORTED_LOCALES } from "@oleafly/i18n-contract";
import { CiteOleaflyCard } from "@/components/settings/CiteOleaflyCard";
import {
  DiscordBrandIcon,
  DiscordOnlineCount,
  XBrandIcon,
  YouTubeBrandIcon,
} from "@/components/community/DiscordJoin";
import {
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Compass,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  GitFork,
  Github,
  GraduationCap,
  RotateCcw,
  RefreshCw,
  Scale,
  ScrollText,
  Star,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { reportCrashToGithub } from "@/lib/crash-report";
import { isTauri } from "@tauri-apps/api/core";
import { leaveActionEditor } from "@/features/actions/open-settings";
import { platform as osPlatform, arch as osArch, version as osVersion } from "@tauri-apps/plugin-os";
import { Button } from "@/components/ui/button";
import { NAV_HIGHLIGHT, NavItem } from "@/components/ui/nav-item";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { Skeleton } from "@/components/ui/skeleton";
import { StatGrid } from "@/components/ui/stat-grid";
import { StorageBreakdown, StorageBreakdownSkeleton } from "@/components/settings/StorageBreakdown";
import { Tooltip } from "@/components/ui/tooltip";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import { SettingsPath } from "@/components/settings/SettingsPath";
import { SettingsNote } from "@/components/settings/SettingsNote";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { UpdateChecker } from "@/components/layout/UpdateChecker";
import { EngineSection } from "@/components/settings/EngineSection";
import { DownloadsSection } from "@/components/settings/DownloadsSection";
import { AISection } from "@/components/settings/AISection";
import { IntegrationsSection } from "@/components/settings/IntegrationsSection";
import { OverleafLiveSetting } from "@/components/layout/overleaf-sync/OverleafLiveSetting";
import { LivePagesSetting } from "@/components/settings/LivePagesSetting";
import { PhitexSetting } from "@/components/settings/PhitexSetting";
import { useEngineStore } from "@/store/engine";
import { ShellCommandRow } from "@/components/settings/ShellCommandRow";
import { SystemIntegrationSection } from "@/components/settings/SystemIntegrationSection";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ShortcutsSection } from "@/components/settings/ShortcutsSection";
import { LogsSection } from "@/components/settings/LogsSection";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useSettingsStore,
  GRAMMAR_DIALECTS,
  appIconSource,
  sectionDiffersFromDefaults,
  type GrammarDialect,
} from "@/store/settings";
import { useFilesStore } from "@/store/files";
import { setResearchTasksEnabled, useResearchTasksEnabled, useResearchTasksFlagStore } from "@/store/research-tasks-flag";
import { useForgeAccountsStore } from "@/store/forge-accounts";
import { useCloudStore } from "@/store/cloud";
import { useTemplateLinkStore } from "@/store/template-link";
import {
  appVersion,
  libraryRoot,
  libraryStorageSummary,
  listRecycledProjects,
  permanentlyDeleteRecycledProject,
  recycleProject,
  restoreRecycledProject,
  type LibraryStorageSummary,
  type RecycledProjectInfo,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { DISCORD_URL, TUTORIALS_URL, useDiscordOnlineCount, YOUTUBE_URL } from "@/lib/community";
import { currentLocale, i18n, loadNamespace } from "@/i18n";
import { formatBytes } from "@/lib/format-bytes";
import {
  dictionaryLabel,
  isEnglishDictionaryLocale,
} from "@/lib/proofreading/dictionary-catalog";
import { formatDateTime, formatNumber } from "@/lib/intl";
import {
  decodeAppError,
  PROJECT_LINKED_NOT_RECYCLABLE,
  PROJECT_NOT_FOUND,
} from "@/lib/app-error";
import { isLibraryProject } from "@/lib/project-location";
import { libraryProjects as projectsOutsideNotes } from "@/lib/library-projects";
import { logError } from "@/lib/log";
import { intended, lazy } from "@/lib/preloadable";
import { notifyError, toast } from "@/lib/toast";
import { ModalShell } from "@/components/ui/modal-shell";
import { startTour } from "@/lib/tour";
import {
  AVAILABLE_TOUR_IDS,
  resolveTourText,
  tourRegistry,
} from "@/lib/tours/registry";
import { useTourStore } from "@/store/tours";
import { ProofreadingDictionarySection } from "@/components/settings/ProofreadingDictionarySection";
import { DictionaryLocalePicker } from "@/components/settings/DictionaryLocalePicker";
import { DictionaryDownloads } from "@/components/settings/DictionaryDownloads";
import { useSettingsTab } from "@/components/settings/use-settings-tab";
import { AppearanceSection } from "@/components/settings/AppearanceSection";
import { CheckpointToggles } from "@/components/settings/CheckpointToggles";
import { ResetToDefaults } from "@/components/settings/ResetToDefaults";
import { LanguageToolSettings } from "@/components/settings/LanguageToolSettings";
import { PdfViewerSettings } from "@/components/settings/PdfViewerSettings";
import { SettingsRow } from "@/components/settings/SettingsRow";
import {
  SettingsSwitchIndicator,
  SettingsToggleRow,
} from "@/components/settings/SettingsToggleRow";
import {
  SETTINGS_SEARCH_HIT_CLASSES,
  SettingsSearchQueryField,
  SettingsSearchRows,
  SettingsSearchStatus,
  useSettingsSearch,
} from "@/components/settings/SettingsSearch";
import type { SettingsSearchSection } from "@/components/settings/settings-search";
import { SETTINGS_NAV } from "@/components/settings/settings-nav";
import { OleaflyAssistantMascot } from "@/components/branding/OleaflyAssistantMascot";
import {
  githubGetPublicRepoStats,
  type GitHubRepoStats,
} from "@/lib/forge";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { useSlideOnChange } from "@/hooks/use-slide-on-change";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
import { InfoHint } from "@/components/ui/info-hint";
import { Collapse } from "@/components/ui/collapse";

const SettingsFileCard = lazy(
  () =>
    Promise.all([
      import("@/components/settings/SettingsFileCard"),
      loadNamespace("settingsFile"),
      loadNamespace("cloud"),
    ]).then(([module]) => module),
  { warm: () => intended("settings") },
);
const CloudTab = lazy(
  () =>
    Promise.all([
      import("@/components/settings/cloud/CloudTab"),
      loadNamespace("cloud").catch((error: unknown) => logError("load cloud sync strings", error)),
    ]).then(([module]) => ({ default: module.CloudTab })),
  { warm: () => intended("settings") },
);
const ChangelogDialog = lazy(
  () => import("@/components/layout/ChangelogDialog").then((module) => ({ default: module.ChangelogDialog })),
  { warm: () => intended("settings") },
);

const ResearchSettingsSection = lazy(
  () =>
    Promise.all([
      import("@/components/settings/research/ResearchSettingsSection"),
      loadNamespace("researchTools"),
    ]).then(([module]) => ({ default: module.ResearchSettingsSection })),
  { warm: () => intended("settings") && useResearchTasksFlagStore.getState().enabled },
);

const CollaborationSection = lazy(
  () =>
    Promise.all([import("@/features/collab/CollaborationSection"), loadNamespace("collab")]).then(([module]) => ({
      default: module.CollaborationSection,
    })),
  { warm: () => intended("settings") },
);

const AutomationSection = lazy(
  () =>
    Promise.all([import("@/components/settings/automation/AutomationSection"), loadNamespace("automation")]).then(([module]) => ({
      default: module.AutomationSection,
    })),
  { warm: () => intended("settings") },
);

type Section = SettingsSearchSection;

type DeveloperSettingsModule = typeof import("@/developer/DeveloperSettings");

interface LibraryBulkActions {
  clearingRecycleBin: boolean;
  deletingAllProjects: boolean;
}

const useLibraryBulkActions = create<LibraryBulkActions>(() => ({
  clearingRecycleBin: false,
  deletingAllProjects: false,
}));


function availableNav(researchTasks: boolean) {
  return SETTINGS_NAV.filter((item) => item.id !== "research" || researchTasks);
}

const DATA_TABS = ["local", "cloud"] as const;
const GENERAL_TABS = ["general", "system"] as const;

function openingSection(requested: string | null): Section {
  const wanted = requested ?? useSettingsStore.getState().settingsLastSection;
  const available = availableNav(useResearchTasksFlagStore.getState().enabled);
  return available.find((item) => item.id === wanted)?.id ?? "general";
}
const TOUR_SECTION_TARGETS: Partial<Record<Section, string>> = {
  general: "settings-general",
  appearance: "settings-appearance",
  dictionary: "settings-dictionary",
  data: "settings-data",
  ai: "settings-ai",
  engine: "settings-compiler",
  downloads: "settings-downloads",
  integrations: "settings-integrations",
  shortcuts: "settings-shortcuts",
  help: "settings-help",
};

export function SettingsModal() {
  const open = useSettingsStore((s) => s.settingsOpen);
  const setOpen = useSettingsStore((s) => s.setSettingsOpen);
  const resetGeneralPreferences = useSettingsStore(
    (s) => s.resetGeneralPreferences,
  );
  const resetExperimentationPreferences = useSettingsStore(
    (s) => s.resetExperimentationPreferences,
  );
  const generalChanged = useSettingsStore((s) =>
    sectionDiffersFromDefaults("general", s),
  );
  const experimentationChanged = useSettingsStore((s) =>
    sectionDiffersFromDefaults("experimentation", s),
  );
  const spellcheck = useSettingsStore((s) => s.spellcheck);
  const toggleSpellcheck = useSettingsStore((s) => s.toggleSpellcheck);
  const harper = useSettingsStore((s) => s.harper);
  const setHarper = useSettingsStore((s) => s.setHarper);
  const languageTool = useSettingsStore((s) => s.languageTool);
  const dictionaryLocale = useSettingsStore((s) => s.dictionaryLocale);
  const grammarDialect = useSettingsStore((s) => s.grammarDialect);
  const setGrammarDialect = useSettingsStore((s) => s.setGrammarDialect);
  const uiLocalePreference = useSettingsStore((s) => s.uiLocalePreference);
  const setUiLocalePreference = useSettingsStore((s) => s.setUiLocalePreference);
  const { t } = useTranslation(["common", "settings", "shell"]);
  const showRegionalism = useSettingsStore((s) => s.showRegionalism);
  const setShowRegionalism = useSettingsStore((s) => s.setShowRegionalism);
  const showWordChoice = useSettingsStore((s) => s.showWordChoice);
  const setShowWordChoice = useSettingsStore((s) => s.setShowWordChoice);
  const showPreflightHints = useSettingsStore((s) => s.showPreflightHints);
  const setShowPreflightHints = useSettingsStore((s) => s.setShowPreflightHints);
  const offline = useSettingsStore((s) => s.offline);
  const setOffline = useSettingsStore((s) => s.setOffline);
  const latexTools = useSettingsStore((s) => s.latexTools);
  const setLatexTools = useSettingsStore((s) => s.setLatexTools);
  const notesEnabled = useSettingsStore((s) => s.notes);
  const setNotesEnabled = useSettingsStore((s) => s.setNotes);
  const aiCompletion = useSettingsStore((s) => s.aiCompletion);
  const setAiCompletion = useSettingsStore((s) => s.setAiCompletion);
  const researchTasks = useResearchTasksEnabled();
  const phitexEnabled = useEngineStore((s) => s.info?.phitex_enabled === true);
  const setPhitex = useEngineStore((s) => s.setPhitex);
  const [researchTasksBusy, setResearchTasksBusy] = useState(false);
  const [researchTasksFailed, setResearchTasksFailed] = useState(false);
  const toggleResearchTasks = (value: boolean) => {
    if (researchTasksBusy) return;
    setResearchTasksBusy(true);
    setResearchTasksFailed(false);
    void setResearchTasksEnabled(value)
      .catch(() => setResearchTasksFailed(true))
      .finally(() => setResearchTasksBusy(false));
  };

  const projectId = useFilesStore((s) => s.projectId);
  const projects = useFilesStore((s) => s.projects);
  const libraryProjects = projectsOutsideNotes(projects, notesEnabled).filter(isLibraryProject);
  const projectsStatLabel = notesEnabled
    ? t(($) => $.shell.settings.data.storage.stats.projectsAndNotes)
    : t(($) => $.shell.settings.data.storage.stats.projects);
  const closeProject = useFilesStore((s) => s.closeProject);
  const refreshProjects = useFilesStore((s) => s.refreshProjects);
  const forgeStatus = useForgeAccountsStore((s) => s.status);
  const forgeAccountCount = useForgeAccountsStore((s) => s.accounts.length);

  const [section, showSection] = useState<Section>(() =>
    openingSection(useSettingsStore.getState().settingsInitialSection),
  );
  const setSection = useCallback((next: Section) => {
    if (next === "snippets") showSection(next);
    else leaveActionEditor(() => showSection(next));
  }, []);
  const [dataTab, setDataTab] = useSettingsTab("data", "local", DATA_TABS);
  const [generalTab, setGeneralTab] = useSettingsTab("general", "general", GENERAL_TABS);
  const settingsNavRequest = useCloudStore((s) => s.navRequest);
  const requestSettingsNav = useCloudStore((s) => s.requestNav);
  useEffect(() => {
    if (!settingsNavRequest) return;
    if (settingsNavRequest === "data-cloud") {
      setSection("data");
      setDataTab("cloud");
    } else if (settingsNavRequest === "general") {
      setSection("general");
    }
    requestSettingsNav(null);
  }, [settingsNavRequest, requestSettingsNav, setDataTab, setSection]);
  useEffect(() => {
    loadNamespace("settingsFile").catch((error: unknown) => void logError("load settings file strings", error));
  }, []);
  const [developerSettings, setDeveloperSettings] =
    useState<DeveloperSettingsModule | null>(null);
  const [libRoot, setLibRoot] = useState("");
  const [storageSummary, setStorageSummary] =
    useState<LibraryStorageSummary | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [storageRefreshKey, setStorageRefreshKey] = useState(0);
  const [recycleRefreshKey, setRecycleRefreshKey] = useState(0);
  const [recycledProjects, setRecycledProjects] = useState<RecycledProjectInfo[]>([]);
  const [recycledLoading, setRecycledLoading] = useState(false);
  const [recycledLoaded, setRecycledLoaded] = useState(false);
  const [recycleActionId, setRecycleActionId] = useState<string | null>(null);
  const recycleActionRef = useRef(false);
  const recycleEpochRef = useRef(0);
  const storageEpochRef = useRef(0);
  const [permanentDeleteTarget, setPermanentDeleteTarget] =
    useState<RecycledProjectInfo | null>(null);
  const [confirmClearRecycleBin, setConfirmClearRecycleBin] = useState(false);
  const clearingRecycleBin = useLibraryBulkActions((s) => s.clearingRecycleBin);
  const [confirmDeleteAllProjects, setConfirmDeleteAllProjects] = useState(false);
  const deletingAllProjects = useLibraryBulkActions((s) => s.deletingAllProjects);
  const [tourConfirmation, setTourConfirmation] = useState<"disable" | "dismiss-all" | null>(
    null,
  );
  const [tourGuidesOpen, setTourGuidesOpen] = useState(false);
  const toursEnabled = useTourStore((s) => s.enabled);
  const tours = useTourStore((s) => s.tours);
  const completedTours = AVAILABLE_TOUR_IDS.filter(
    (id) => tours[id].status === "completed",
  ).length;
  const dismissedTours = AVAILABLE_TOUR_IDS.filter(
    (id) => tours[id].status === "dismissed",
  ).length;
  const sectionNav = availableNav(researchTasks);
  const navigation = developerSettings
    ? [
        ...sectionNav.slice(0, -1),
        developerSettings.DEVELOPER_NAV_ITEM,
        ...sectionNav.slice(-1),
      ]
    : sectionNav;
  const settingsInitialSection = useSettingsStore((s) => s.settingsInitialSection);
  const closeSettings = () => {
    if (useTourStore.getState().activeTourId === "settings") return;
    leaveActionEditor(() => setOpen(false));
  };
  const settingsBodyRef = useScrollTopOnChange(section);
  useSlideOnChange(settingsBodyRef, navigation.findIndex(({ id }) => id === section));
  const sectionListId = useId();
  const settingsTourActive = useTourStore((s) => s.activeTourId === "settings");
  const search = useSettingsSearch({
    open,
    resetKey: settingsInitialSection,
    sections: navigation,
    currentSection: section,
    onSelectSection: setSection,
    suspended: settingsTourActive,
    containerRef: settingsBodyRef,
  });
  const sectionListRef = useScrollTopOnChange(search.hits?.map((hit) => hit.id).join("\n") ?? "");
  const searchRows = new Map(search.hits?.map((hit) => [hit.id, hit.rows]));
  const visibleNavigation = search.hits
    ? navigation.filter((item) => searchRows.has(item.id))
    : navigation;

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let active = true;
    void import("@/developer/DeveloperSettings")
      .then((module) => {
        if (active) setDeveloperSettings(module);
      })
      .catch((error) => void logError("load developer settings", error));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setSection(openingSection(settingsInitialSection));
    libraryRoot().then(setLibRoot).catch((error: unknown) => void logError("read the library folder", error));
  }, [open, settingsInitialSection, setSection]);

  useEffect(() => {
    if (open) useSettingsStore.getState().rememberSettingsSection(section);
  }, [open, section]);

  const templateLinkSerial = useTemplateLinkStore((s) => s.serial);
  const seenTemplateLink = useRef(templateLinkSerial);
  useEffect(() => {
    if (templateLinkSerial === seenTemplateLink.current) return;
    seenTemplateLink.current = templateLinkSerial;
    setSection("downloads");
  }, [templateLinkSerial, setSection]);

  const cloudLibraryRevision = useCloudStore((s) => s.libraryRevision);
  useEffect(() => {
    if (!open) useCloudStore.getState().clearSettingsImport();
  }, [open]);

  useEffect(() => {
    if (cloudLibraryRevision > 0) setStorageRefreshKey((value) => value + 1);
  }, [cloudLibraryRevision]);

  useEffect(() => {
    if (!researchTasks && section === "research") setSection("general");
  }, [researchTasks, section, setSection]);

  useEffect(() => {
    if (open && section === "data") void useForgeAccountsStore.getState().ensureLoaded();
  }, [open, section]);

  useEffect(() => {
    if (!open || section !== "data" || !isTauri()) return;
    void storageRefreshKey;
    let cancelled = false;
    const epoch = storageEpochRef.current;
    setStorageLoading(true);
    setStorageError("");
    libraryStorageSummary()
      .then((summary) => {
        if (!cancelled && epoch === storageEpochRef.current) {
          setStorageSummary(summary);
        }
      })
      .catch(() => {
        if (!cancelled && epoch === storageEpochRef.current) {
          setStorageError(i18n.t(($) => $.shell.settings.data.storage.error));
        }
      })
      .finally(() => {
        if (!cancelled) setStorageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, section, storageRefreshKey]);

  useEffect(() => {
    if (!open || section !== "data" || !isTauri()) return;
    void storageRefreshKey;
    void recycleRefreshKey;
    let cancelled = false;
    const epoch = recycleEpochRef.current;
    setRecycledLoading(true);
    listRecycledProjects()
      .then((recycled) => {
        if (!cancelled && epoch === recycleEpochRef.current) {
          setRecycledProjects(recycled);
          setRecycledLoaded(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) void logError("list recycled projects", error);
      })
      .finally(() => {
        if (!cancelled) setRecycledLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, section, storageRefreshKey, recycleRefreshKey]);

  const removeRecycledEntry = (project: RecycledProjectInfo) => {
    setRecycledProjects((current) => current.filter((item) => item.id !== project.id));
    setStorageSummary((current) =>
      current
        ? {
            ...current,
            recycle_bin_bytes: Math.max(0, current.recycle_bin_bytes - project.size_bytes),
            recycled_project_count: Math.max(0, current.recycled_project_count - 1),
          }
        : current,
    );
  };

  const restoreProject = async (project: RecycledProjectInfo) => {
    if (recycleActionRef.current || useLibraryBulkActions.getState().clearingRecycleBin) return;
    recycleActionRef.current = true;
    recycleEpochRef.current += 1;
    setRecycleActionId(project.id);
    try {
      await restoreRecycledProject(project.id);
    } catch (error) {
      notifyError(
        "restore recycled project",
        error,
        i18n.t(($) => $.shell.settings.data.recycleBin.restoreFailed, { name: project.name }),
      );
      recycleEpochRef.current += 1;
      setRecycleRefreshKey((value) => value + 1);
      recycleActionRef.current = false;
      setRecycleActionId(null);
      return;
    }
    recycleEpochRef.current += 1;
    storageEpochRef.current += 1;
    removeRecycledEntry(project);
    try {
      await refreshProjects().catch((error: unknown) => {
        void logError("refresh projects after restore", error);
      });
      toast.success(i18n.t(($) => $.shell.settings.data.recycleBin.restored, { name: project.name }));
      setStorageRefreshKey((value) => value + 1);
    } finally {
      recycleActionRef.current = false;
      setRecycleActionId(null);
    }
  };

  const confirmPermanentProjectDeletion = async () => {
    const project = permanentDeleteTarget;
    if (!project || recycleActionRef.current || useLibraryBulkActions.getState().clearingRecycleBin) return;
    setPermanentDeleteTarget(null);
    recycleActionRef.current = true;
    recycleEpochRef.current += 1;
    setRecycleActionId(project.id);
    try {
      await permanentlyDeleteRecycledProject(project.id);
      recycleEpochRef.current += 1;
      storageEpochRef.current += 1;
      removeRecycledEntry(project);
      toast.success(
        i18n.t(($) => $.shell.settings.data.recycleBin.deleted, { name: project.name }),
      );
      setStorageRefreshKey((value) => value + 1);
    } catch (error) {
      notifyError(
        "permanently delete recycled project",
        error,
        i18n.t(($) => $.shell.settings.data.recycleBin.deleteFailed, { name: project.name }),
      );
      recycleEpochRef.current += 1;
      setRecycleRefreshKey((value) => value + 1);
    } finally {
      recycleActionRef.current = false;
      setRecycleActionId(null);
    }
  };

  const clearRecycleBin = async () => {
    setConfirmClearRecycleBin(false);
    if (recycleActionRef.current || useLibraryBulkActions.getState().clearingRecycleBin) return;
    useLibraryBulkActions.setState({ clearingRecycleBin: true });
    recycleEpochRef.current += 1;
    const projectsToDelete = [...recycledProjects];
    let deleted = 0;
    try {
      for (const project of projectsToDelete) {
        await permanentlyDeleteRecycledProject(project.id);
        deleted += 1;
        recycleEpochRef.current += 1;
        storageEpochRef.current += 1;
        removeRecycledEntry(project);
      }
      toast.success(
        i18n.t(($) => $.shell.settings.data.recycleBin.clearedCount, { count: deleted }),
      );
      setStorageRefreshKey((value) => value + 1);
    } catch (error) {
      recycleEpochRef.current += 1;
      setStorageRefreshKey((value) => value + 1);
      notifyError(
        "clear recycle bin",
        error,
        deleted > 0
          ? i18n.t(($) => $.shell.settings.data.recycleBin.clearPartial, { count: deleted })
          : i18n.t(($) => $.shell.settings.data.recycleBin.clearFailed),
      );
    } finally {
      useLibraryBulkActions.setState({ clearingRecycleBin: false });
    }
  };

  const deleteAllProjects = async () => {
    setConfirmDeleteAllProjects(false);
    if (useLibraryBulkActions.getState().deletingAllProjects) return;
    useLibraryBulkActions.setState({ deletingAllProjects: true });
    let moved = 0;
    try {
      if (useFilesStore.getState().projectId) {
        await closeProject();
        if (useFilesStore.getState().projectId) {
          void logError(
            "move all projects to recycle bin",
            "the open project stayed open, so nothing was moved",
          );
          return;
        }
      }
      recycleEpochRef.current += 1;
      for (const project of libraryProjects) {
        try {
          await recycleProject(project.id);
        } catch (error) {
          const code = decodeAppError(error)?.code;
          if (code !== PROJECT_NOT_FOUND && code !== PROJECT_LINKED_NOT_RECYCLABLE) throw error;
          continue;
        }
        moved += 1;
      }
      await refreshProjects().catch((error: unknown) => {
        void logError("refresh projects after moving them to the recycle bin", error);
      });
      toast.success(
        i18n.t(($) => $.shell.settings.data.danger.movedCount, { count: moved }),
      );
      recycleEpochRef.current += 1;
      storageEpochRef.current += 1;
      setStorageRefreshKey((value) => value + 1);
    } catch (error) {
      await refreshProjects().catch(() => {});
      recycleEpochRef.current += 1;
      storageEpochRef.current += 1;
      setStorageRefreshKey((value) => value + 1);
      notifyError(
        "move all projects to recycle bin",
        error,
        moved > 0
          ? i18n.t(($) => $.shell.settings.data.danger.movePartial, { count: moved })
          : i18n.t(($) => $.shell.settings.data.danger.moveFailed),
      );
    } finally {
      useLibraryBulkActions.setState({ deletingAllProjects: false });
    }
  };

  if (!open) return null;

  const renderStorageSummary = () => {
    if (storageError) {
      return (
        <p role="alert" className="px-4 py-5 text-sm text-destructive">
          {storageError}
        </p>
      );
    }
    if (storageLoading && !storageSummary) {
      const pending = { value: <Skeleton className="h-3.5 w-12" />, detail: <Skeleton className="h-2 w-10" /> };
      return (
        <output aria-busy="true" data-testid="storage-skeleton" className="block">
          <span className="sr-only">{t(($) => $.shell.settings.data.storage.calculating)}</span>
          <StatGrid
            stats={[
              { id: "projects", label: projectsStatLabel, ...pending },
              { id: "files", label: t(($) => $.shell.settings.data.storage.stats.files), ...pending },
              { id: "images", label: t(($) => $.shell.settings.data.storage.stats.images), ...pending },
              { id: "pdfs", label: t(($) => $.shell.settings.data.storage.stats.pdfs), ...pending },
            ]}
          />
          <StorageBreakdownSkeleton />
        </output>
      );
    }
    if (storageSummary) {
      return (
        <>
        <StatGrid
          stats={[
            {
              id: "projects",
              label: projectsStatLabel,
              value: formatNumber(storageSummary.project_count),
              detail: formatBytes(storageSummary.projects_bytes),
            },
            {
              id: "files",
              label: t(($) => $.shell.settings.data.storage.stats.files),
              value: formatNumber(storageSummary.file_count),
              detail: t(($) => $.shell.settings.data.storage.stats.folders, {
                count: storageSummary.directory_count,
              }),
            },
            {
              id: "images",
              label: t(($) => $.shell.settings.data.storage.stats.images),
              value: formatNumber(storageSummary.image_count),
              detail: formatBytes(storageSummary.image_bytes),
            },
            {
              id: "pdfs",
              label: t(($) => $.shell.settings.data.storage.stats.pdfs),
              value: formatNumber(storageSummary.pdf_count),
              detail: formatBytes(storageSummary.pdf_bytes),
            },
          ]}
        />
        <StorageBreakdown summary={storageSummary} />
        </>
      );
    }
    return (
      <p className="px-4 py-5 text-sm text-muted-foreground">
        {t(($) => $.shell.settings.data.storage.desktopOnly)}
      </p>
    );
  };

  const renderRecycleBin = () => {
    if (recycledLoading && !recycledLoaded) {
      return (
        <output aria-busy="true" data-testid="recycle-bin-skeleton" className="block px-4 py-3">
          <span className="sr-only">{t(($) => $.shell.settings.data.recycleBin.loading)}</span>
          <span aria-hidden className="block text-sm">
            <Skeleton className="h-3.5 w-40" />
          </span>
          <span aria-hidden className="mt-0.5 block text-[0.625rem]">
            <Skeleton className="h-2 w-28" />
          </span>
        </output>
      );
    }
    if (recycledProjects.length === 0) {
      return (
        <EmptyState
          size="compact"
          className="px-4 py-6"
          icon={<EmptyArt name="recycleBin" className="max-w-[10rem]" />}
          description={t(($) => $.shell.settings.data.recycleBin.empty)}
        />
      );
    }
    return (
      <ul className="divide-y">
        {recycledProjects.map((project) => {
          const busy = recycleActionId === project.id;
          return (
            <li
              key={project.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">
                  {project.name}
                </p>
                <p className="mt-0.5 truncate text-[0.625rem] text-muted-foreground">
                  {t(($) => $.shell.settings.data.recycleBin.deletedAt, {
                    date: formatDateTime(project.deleted_at * 1000),
                    size: formatBytes(project.size_bytes),
                  })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={recycleActionId !== null || clearingRecycleBin}
                  onClick={() => void restoreProject(project)}
                >
                  <RotateCcw
                    aria-hidden
                    className={cn(
                      "size-3.5",
                      busy && "animate-spin motion-reduce:animate-none",
                    )}
                  />
                  {t(($) => $.shell.settings.data.recycleBin.restore)}
                </Button>
                <Tooltip
                  label={t(($) => $.shell.settings.data.recycleBin.deleteOne, {
                    name: project.name,
                  })}
                >
                  <Button
                    danger
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground"
                    disabled={recycleActionId !== null || clearingRecycleBin}
                    aria-label={t(($) => $.shell.settings.data.recycleBin.deleteOne, {
                      name: project.name,
                    })}
                    onClick={() => setPermanentDeleteTarget(project)}
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                  </Button>
                </Tooltip>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  const renderExperimentationSection = () => (
    section === "experimentation" && (
      <div className="space-y-2">
        <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>{t(($) => $.shell.settings.experimentation.warning)}</span>
        </div>
        <SettingsToggleRow
          label={t(($) => $.shell.settings.experimentation.latexTools.label)}
          description={t(($) => $.shell.settings.experimentation.latexTools.description)}
          checked={latexTools}
          onChange={setLatexTools}
        />
        <LivePagesSetting />
        <PhitexSetting />
        <SettingsToggleRow
          testId="settings-notes"
          label={t(($) => $.shell.settings.experimentation.notes.label)}
          description={t(($) => $.shell.settings.experimentation.notes.description)}
          checked={notesEnabled}
          onChange={setNotesEnabled}
        />
        <OverleafLiveSetting />
        <SettingsToggleRow
          testId="settings-ai-completion"
          label={t(($) => $.shell.settings.experimentation.aiCompletion.label)}
          description={t(($) => $.shell.settings.experimentation.aiCompletion.description)}
          checked={aiCompletion}
          onChange={setAiCompletion}
        />
        <SettingsToggleRow
          testId="settings-research-tasks"
          label={t(($) => $.shell.settings.experimentation.researchTasks.label)}
          description={t(($) => $.shell.settings.experimentation.researchTasks.description)}
          checked={researchTasks}
          disabled={researchTasksBusy}
          onChange={toggleResearchTasks}
        />
        {researchTasksFailed ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {t(($) => $.shell.settings.experimentation.researchTasks.saveFailed)}
          </p>
        ) : null}
        <ResetToDefaults
          sectionName={t(($) => $.shell.settings.nav.experimentation)}
          onReset={() => {
            resetExperimentationPreferences();
            if (researchTasks) toggleResearchTasks(false);
            if (phitexEnabled) {
              void setPhitex(false).catch((error: unknown) => logError("reset the PhiTeX switch", error));
            }
          }}
          changed={experimentationChanged || researchTasks || phitexEnabled}
        />
      </div>
    )
  );

  const renderCollaborationSection = () =>
    section === "collaboration" ? (
      <Suspense fallback={<OpeningIndicator />}>
        <CollaborationSection />
      </Suspense>
    ) : null;
  const renderSettingsBody = () => (
    <div
      ref={settingsBodyRef}
      data-testid="settings-body"
      className={cn(
        "relative flex-1 select-text overflow-auto p-5 [&_button.bg-background:not(:hover):not(:focus-visible):not([data-state=checked])]:bg-transparent",
        SETTINGS_SEARCH_HIT_CLASSES,
      )}
    >
      {section === "appearance" && <AppearanceSection />}

      {renderGeneralSection()}

      {section === "dictionary" && <DictionarySection />}

      {section === "snippets" && (
        <Suspense fallback={<OpeningIndicator />}>
          <AutomationSection />
        </Suspense>
      )}

      {renderDataSection()}

      {section === "ai" && <AISection />}
      {section === "research" && (
        <Suspense fallback={null}>
          <ResearchSettingsSection />
        </Suspense>
      )}

      {section === "engine" && <EngineSection />}
      {section === "downloads" && <DownloadsSection />}

      {section === "integrations" && <IntegrationsSection />}

      {renderCollaborationSection()}

      {section === "shortcuts" && <ShortcutsSection />}

      {renderExperimentationSection()}

      {section === "developer" && developerSettings ? (
        <developerSettings.DeveloperSettings />
      ) : null}

      {section === "logs" && <LogsSection />}
      {section === "help" && <HelpSection />}
    </div>
  );

  const renderStorageUsageCard = () => (
    <section
      aria-labelledby="storage-usage-title"
      className="overflow-hidden rounded-xl border bg-card/60"
    >
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Database aria-hidden className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 id="storage-usage-title" className="font-medium">
              {t(($) => $.shell.settings.data.storage.title)}
            </h3>
            <p className="text-xs text-muted-foreground">
              {storageSummary
                ? t(($) => $.shell.settings.data.storage.total, {
                    size: formatBytes(storageSummary.total_bytes),
                  })
                : t(($) => $.shell.settings.data.storage.subtitle)}
            </p>
          </div>
        </div>
        <Tooltip label={t(($) => $.shell.settings.data.storage.refresh)}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            disabled={storageLoading || !isTauri()}
            aria-label={t(($) => $.shell.settings.data.storage.refresh)}
            onClick={() => setStorageRefreshKey((value) => value + 1)}
          >
            <RefreshCw
              aria-hidden
              className={cn(
                "size-4",
                storageLoading &&
                  "animate-spin motion-reduce:animate-none",
              )}
            />
          </Button>
        </Tooltip>
      </div>
      {renderStorageSummary()}
      {storageSummary && storageSummary.unreadable_entries > 0 ? (
        <p className="border-t px-4 py-2 text-[0.625rem] text-muted-foreground">
          {t(($) => $.shell.settings.data.storage.unreadable, {
            count: storageSummary.unreadable_entries,
          })}
        </p>
      ) : null}
    </section>
  );

  const renderDataSection = () => (
    section === "data" && (
      <Tabs value={dataTab} onValueChange={setDataTab} className="space-y-4 text-sm">
        <TabsList>
          <TabsTrigger value="local" data-testid="data-tab-local">
            {t(($) => $.shell.settings.data.tabs.local)}
          </TabsTrigger>
          <TabsTrigger value="cloud" data-testid="data-tab-cloud">
            {t(($) => $.shell.settings.data.tabs.cloud)}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="local" className="space-y-3">
        <p className="text-muted-foreground">
          {t(($) => $.shell.settings.data.localFirst)}
        </p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg border bg-background p-3 text-xs">
            <SettingsPath path={libRoot || "~/.oleafly/projects"} />
          </code>
          {import.meta.env.DEV && isTauri() && libRoot ? (
            <Tooltip label={t(($) => $.shell.settings.data.reveal)}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t(($) => $.shell.settings.data.reveal)}
                onClick={() => void openExternal(libRoot)}
              >
                <FolderOpen className="size-4" />
              </Button>
            </Tooltip>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(($) => $.shell.settings.data.plainFolders)}
        </p>
        {renderStorageUsageCard()}
        <CheckpointToggles />
        <CollapsibleSection
          id="recycle-bin"
          className="rounded-xl bg-card/60"
          leading={
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Trash2 aria-hidden className="size-4" />
            </span>
          }
          title={t(($) => $.shell.settings.data.recycleBin.title)}
          description={
            storageSummary
              ? t(($) => $.shell.settings.data.recycleBin.size, {
                  size: formatBytes(storageSummary.recycle_bin_bytes),
                })
              : t(($) => $.shell.settings.data.recycleBin.subtitle)
          }
          trailing={
            recycledProjects.length > 0 ? (
              <>
                <Badge variant="countTint" size="sm">
                  {formatNumber(recycledProjects.length)}
                </Badge>
                <Button
                  danger
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={recycleActionId !== null || clearingRecycleBin}
                  onClick={() => setConfirmClearRecycleBin(true)}
                >
                  <Trash2 aria-hidden className="size-3.5" />
                  {clearingRecycleBin
                    ? t(($) => $.shell.settings.data.recycleBin.clearing)
                    : t(($) => $.shell.settings.data.recycleBin.clearAll)}
                </Button>
              </>
            ) : null
          }
        >
          <div className="-mx-3 -mb-3 border-t">{renderRecycleBin()}</div>
        </CollapsibleSection>
        {forgeStatus === "ready" && forgeAccountCount === 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-dashed bg-card p-3 text-xs text-muted-foreground">
          <GitFork className="mt-0.5 size-4 shrink-0" />
          <span>
            <Trans
              ns="shell"
              i18nKey={($) => $.shell.settings.data.gitHostingHint}
              components={{
                push: <strong className="font-medium text-foreground" />,
                pull: <strong className="font-medium text-foreground" />,
                setup: (
                  <button
                    type="button"
                    onClick={() => {
                      useSettingsStore.getState().setSettingsScrollTarget("git-hosting");
                      setSection("integrations");
                    }}
                    className="font-medium text-primary hover:underline"
                  />
                ),
              }}
            />
          </span>
        </div>
        ) : null}
        <section
          aria-labelledby="data-danger-zone-title"
          className="overflow-hidden rounded-xl border border-destructive/40"
        >
          <div className="border-b border-destructive/25 px-4 py-3">
            <h3
              id="data-danger-zone-title"
              className="font-medium text-destructive"
            >
              {t(($) => $.shell.settings.data.danger.title)}
            </h3>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {t(($) => $.shell.settings.data.danger.deleteAll)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t(($) => $.shell.settings.data.danger.deleteAllDescription)}
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="shrink-0"
              disabled={libraryProjects.length === 0 || deletingAllProjects}
              onClick={() => setConfirmDeleteAllProjects(true)}
            >
              <Trash2 aria-hidden className="size-3.5" />
              {deletingAllProjects
                ? t(($) => $.shell.settings.data.danger.deleting)
                : t(($) => $.shell.settings.data.danger.deleteAllAction)}
            </Button>
          </div>
        </section>
        </TabsContent>
        <TabsContent value="cloud">
          <Suspense fallback={null}>
            <CloudTab />
          </Suspense>
        </TabsContent>
      </Tabs>
    )
  );

  const renderGeneralSection = () => (
    section === "general" && (
      <Tabs value={generalTab} onValueChange={setGeneralTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="general" data-testid="general-tab-general">
            {t(($) => $.shell.settings.nav.general)}
          </TabsTrigger>
          <TabsTrigger value="system" data-testid="general-tab-system">
            {t(($) => $.shell.settings.general.tabs.system)}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="space-y-2 [&>[role=switch]]:bg-card">
          <SettingsRow
            label={t(($) => $.settings.language.label)}
            adornment={
              <InfoHint
                label={t(($) => $.common.labels.about, { title: t(($) => $.settings.language.label) })}
                side="right"
              >
                {t(($) => $.settings.language.note)}
              </InfoHint>
            }
            description={t(($) => $.settings.language.description)}
            control={
              <Select
                value={uiLocalePreference}
                onValueChange={(value) => {
                  if (isLocalePreference(value)) setUiLocalePreference(value);
                }}
              >
                <SelectTrigger
                  aria-label={t(($) => $.settings.language.ariaLabel)}
                  className="w-[176px]"
                  data-testid="settings-language"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">{t(($) => $.settings.language.system)}</SelectItem>
                  {SUPPORTED_LOCALES.map((locale) => (
                    <SelectItem key={locale} value={locale}>
                      {LOCALE_INFO[locale].nativeName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsToggleRow
            label={t(($) => $.shell.settings.general.spellcheck.label)}
            description={t(($) => $.shell.settings.general.spellcheck.description)}
            checked={spellcheck}
            onChange={toggleSpellcheck}
          />
          <SettingsToggleRow
            label={t(($) => $.shell.settings.general.harper.label)}
            description={t(($) => $.shell.settings.general.harper.description)}
            checked={harper}
            onChange={setHarper}
          />
          {harper && !languageTool && !isEnglishDictionaryLocale(dictionaryLocale) && (
            <SettingsNote testId="settings-grammar-english-only">
              {t(($) => $.shell.settings.general.harper.englishOnly, {
                name: dictionaryLabel(
                  { id: dictionaryLocale, language: dictionaryLocale, region: null },
                  currentLocale(),
                ),
              })}
            </SettingsNote>
          )}
          {harper && <LanguageToolSettings />}
          {harper && (
            <>
              <SettingsRow
                testId="settings-row-grammar-dialect"
                label={t(($) => $.shell.settings.general.dialect.label)}
                description={t(($) => $.shell.settings.general.dialect.description)}
                control={
                  <Select
                    value={grammarDialect}
                    onValueChange={(value) =>
                      setGrammarDialect(value as GrammarDialect)
                    }
                  >
                    <SelectTrigger
                      aria-label={t(($) => $.shell.settings.general.dialect.ariaLabel)}
                      className="w-[176px]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GRAMMAR_DIALECTS.map((dialect) => (
                        <SelectItem key={dialect.id} value={dialect.id}>
                          {dialect.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                }
              />
              <SettingsToggleRow
                label={t(($) => $.shell.settings.general.regionalism.label)}
                description={t(($) => $.shell.settings.general.regionalism.description)}
                checked={showRegionalism}
                onChange={setShowRegionalism}
              />
              <SettingsToggleRow
                label={t(($) => $.shell.settings.general.wordChoice.label)}
                description={t(($) => $.shell.settings.general.wordChoice.description)}
                checked={showWordChoice}
                onChange={setShowWordChoice}
              />
            </>
          )}
          {spellcheck && (
            <SettingsRow
              label={t(($) => $.shell.settings.general.dictionary.label)}
              adornment={
                <InfoHint
                  label={t(($) => $.common.labels.about, { title: t(($) => $.shell.settings.general.dictionary.label) })}
                  side="right"
                >
                  {t(($) => $.shell.settings.general.proofreadingNote)}
                </InfoHint>
              }
              description={t(($) => $.shell.settings.general.dictionary.description)}
              control={<DictionaryLocalePicker />}
            />
          )}
          <SettingsToggleRow
            label={t(($) => $.shell.settings.general.preflightHints.label)}
            description={t(($) => $.shell.settings.general.preflightHints.description)}
            checked={showPreflightHints}
            onChange={setShowPreflightHints}
          />
          <SettingsToggleRow
            label={t(($) => $.shell.settings.general.offline.label)}
            description={t(($) => $.shell.settings.general.offline.description)}
            checked={offline}
            onChange={setOffline}
          />
          <div className="overflow-hidden rounded-lg border bg-card">
            <div className="relative flex items-center gap-2 p-3">
              <button
                type="button"
                aria-expanded={tourGuidesOpen}
                aria-controls="tour-guides-panel"
                onClick={() => setTourGuidesOpen((value) => !value)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left after:absolute after:inset-0 after:content-[''] focus-visible:bg-focus focus-visible:text-focus-foreground"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {t(($) => $.shell.settings.tours.enable)}
                  </span>
                  <span className="block mt-1 text-xs text-muted-foreground">
                    {t(($) => $.shell.settings.tours.summary, {
                      completed: completedTours,
                      dismissed: dismissedTours,
                      total: AVAILABLE_TOUR_IDS.length,
                    })}
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={toursEnabled}
                aria-label={t(($) => $.shell.settings.tours.enableAll)}
                onClick={() => {
                  if (toursEnabled) {
                    setTourConfirmation("disable");
                    return;
                  }
                  useTourStore.getState().resetAll();
                  setOpen(false);
                  window.requestAnimationFrame(() =>
                    startTour(projectId ? "workspace" : "home"),
                  );
                }}
                className="relative -m-1 rounded-full p-1 transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
              >
                <SettingsSwitchIndicator checked={toursEnabled} />
              </button>
              <ChevronRight
                aria-hidden
                className={cn(
                  "pointer-events-none size-4 shrink-0 text-muted-foreground motion-safe:transition-transform",
                  tourGuidesOpen && "rotate-90",
                )}
              />
            </div>
            <Collapse open={tourGuidesOpen} id="tour-guides-panel" className="space-y-2 border-t p-3">
              {AVAILABLE_TOUR_IDS.map((id) => {
                const status = tours[id].status;
                const checked = status === "pending";
                return (
                  <div
                    key={id}
                    className="flex items-center justify-between gap-3 rounded-md border bg-card px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {resolveTourText(tourRegistry[id].label)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t(($) => $.shell.settings.tours.status[status])}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={t(($) => $.shell.settings.tours.enableOne, {
                        name: resolveTourText(tourRegistry[id].label),
                      })}
                      onClick={() =>
                        useTourStore.getState().setTourEnabled(id, !checked)
                      }
                      className="-m-1 rounded-full p-1 transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
                    >
                      <SettingsSwitchIndicator checked={checked} />
                    </button>
                  </div>
                );
              })}
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <div>
                  <p className="text-sm font-medium">
                    {t(($) => $.shell.settings.tours.progress)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t(($) => $.shell.settings.tours.progressDetail, {
                      completed: completedTours,
                      dismissed: dismissedTours,
                    })}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    !toursEnabled && dismissedTours === AVAILABLE_TOUR_IDS.length
                  }
                  onClick={() => setTourConfirmation("dismiss-all")}
                >
                  {t(($) => $.shell.settings.tours.dismissAll)}
                </Button>
              </div>
            </Collapse>
          </div>
          <Suspense fallback={null}>
            <SettingsFileCard />
          </Suspense>
          <ResetToDefaults
            sectionName={t(($) => $.shell.settings.nav.general)}
            onReset={resetGeneralPreferences}
            changed={generalChanged}
          />
        </TabsContent>
        <TabsContent value="system" className="space-y-4">
          <div className="space-y-2">
            <PdfViewerSettings />
          </div>
          <SystemIntegrationSection shellCommandRow={<ShellCommandRow />} />
        </TabsContent>
      </Tabs>
    )
  );

  return (
    <>
      <ModalShell
        open
        onClose={closeSettings}
        closeLabel={t(($) => $.shell.settings.close)}
        label={t(($) => $.shell.settings.title)}
        className="flex h-(--settings-height) w-[min(1180px,94vw)] min-h-[min(540px,88vh)] min-w-[min(640px,94vw)] overflow-hidden [--settings-height:min(900px,88vh)]"
      >
        <nav
          aria-label={t(($) => $.shell.settings.sectionsNav)}
          data-tour="settings-navigation-panel"
          className="flex min-h-0 w-52 shrink-0 flex-col gap-0.5 border-r bg-muted/30 p-3 dark:bg-transparent"
        >
          <div
            data-tour="settings-navigation"
            className="mb-2 shrink-0 px-2 text-sm font-semibold"
          >
            {t(($) => $.shell.settings.title)}
          </div>
          <SettingsSearchQueryField search={search} controls={sectionListId} />
          <div
            ref={sectionListRef}
            data-testid="settings-section-scroll"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <div id={sectionListId} className="relative isolate flex flex-col gap-0.5">
            <SlidingHighlight className={NAV_HIGHLIGHT} />
            {visibleNavigation.map(({ id, label, icon: Icon }) => (
            <Fragment key={id}>
            <NavItem
              icon={Icon}
              label={label}
              active={section === id}
              data-testid={`settings-section-${id}`}
              onClick={() => setSection(id)}
            />
            <SettingsSearchRows
              label={label}
              rows={searchRows.get(id) ?? []}
              onReveal={(row) => search.revealRow(id, row)}
            />
            </Fragment>
            ))}
            </div>
            {search.hasQuery && (
              <SettingsSearchStatus count={search.hits ? search.hits.length : null} />
            )}
          </div>
          <div className="mt-2 shrink-0 border-t pt-3">
            <SettingsFooter />
          </div>
        </nav>

        <div
          data-tour={
            TOUR_SECTION_TARGETS[section]
              ? `${TOUR_SECTION_TARGETS[section]}-panel`
              : undefined
          }
          className="flex min-w-0 flex-1 flex-col bg-muted/30 dark:bg-transparent"
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-5">
            <h2
              data-tour={TOUR_SECTION_TARGETS[section]}
              className="text-sm font-semibold"
            >
              {navigation.find((n) => n.id === section)?.label}
            </h2>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t(($) => $.shell.settings.close)}
              data-testid="settings-close"
              onClick={closeSettings}
            >
              <X className="size-4" />
            </Button>
          </div>
          {renderSettingsBody()}
        </div>
      </ModalShell>
      <ConfirmationDialog
        open={tourConfirmation !== null}
        title={
          tourConfirmation === "disable"
            ? t(($) => $.shell.settings.tours.disableTitle)
            : t(($) => $.shell.settings.tours.dismissAllTitle)
        }
        description={t(($) => $.shell.settings.tours.confirmDescription)}
        confirmLabel={
          tourConfirmation === "disable"
            ? t(($) => $.shell.settings.tours.disableConfirm)
            : t(($) => $.shell.settings.tours.dismissAllConfirm)
        }
        destructive
        onCancel={() => setTourConfirmation(null)}
        onConfirm={() => {
          useTourStore.getState().dismissAll();
          setTourConfirmation(null);
        }}
      />
      <ConfirmationDialog
        open={permanentDeleteTarget !== null}
        title={t(($) => $.shell.settings.data.recycleBin.confirmDeleteTitle, {
          name: permanentDeleteTarget?.name ?? t(($) => $.shell.toolbar.untitledProject),
        })}
        description={t(($) => $.shell.settings.data.recycleBin.confirmDeleteDescription)}
        confirmLabel={t(($) => $.shell.settings.data.recycleBin.confirmDeleteAction)}
        destructive
        onCancel={() => setPermanentDeleteTarget(null)}
        onConfirm={() => void confirmPermanentProjectDeletion()}
      />
      <ConfirmationDialog
        open={confirmClearRecycleBin}
        title={t(($) => $.shell.settings.data.recycleBin.confirmClearTitle, {
          count: recycledProjects.length,
        })}
        description={t(($) => $.shell.settings.data.recycleBin.confirmClearDescription)}
        confirmLabel={t(($) => $.shell.settings.data.recycleBin.confirmClearAction)}
        destructive
        onCancel={() => setConfirmClearRecycleBin(false)}
        onConfirm={() => void clearRecycleBin()}
      />
      <ConfirmationDialog
        open={confirmDeleteAllProjects}
        title={t(($) => $.shell.settings.data.danger.confirmDeleteAllTitle, {
          count: libraryProjects.length,
        })}
        description={t(($) => $.shell.settings.data.danger.confirmDeleteAllDescription)}
        confirmLabel={t(($) => $.shell.settings.data.danger.confirmDeleteAllAction)}
        destructive
        onCancel={() => setConfirmDeleteAllProjects(false)}
        onConfirm={() => void deleteAllProjects()}
      />
    </>
  );
}

function DictionarySection() {
  return (
    <div className="space-y-6">
      <DictionaryDownloads />
      <ProofreadingDictionarySection />
    </div>
  );
}



const REPO_URL = "https://github.com/Oleafly/Oleafly";
const DOCS_URL = "https://oleafly.com/docs/";
const X_URL = "https://x.com/OleaflyHQ";
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

function SettingsFooter() {
  const { t } = useTranslation(["shell"]);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const links = [
    {
      id: "discord",
      icon: <DiscordBrandIcon className="size-3.5" />,
      label: t(($) => $.shell.settings.footer.joinDiscord),
      onClick: () => void openExternal(DISCORD_URL),
    },
    {
      id: "x",
      icon: <XBrandIcon className="size-3.5" />,
      label: t(($) => $.shell.settings.footer.followOnX),
      onClick: () => void openExternal(X_URL),
    },
    {
      id: "github",
      icon: <Github className="size-4" />,
      label: t(($) => $.shell.settings.footer.viewSource),
      onClick: () => void openExternal(REPO_URL),
    },
    {
      id: "docs",
      icon: <CircleHelp className="size-4" />,
      label: t(($) => $.shell.settings.help.resources.documentation),
      onClick: () => void openExternal(DOCS_URL),
    },
    {
      id: "changelog",
      icon: <ScrollText className="size-4" />,
      label: t(($) => $.shell.settings.footer.releaseNotes),
      onClick: () => setChangelogOpen(true),
    },
  ];
  return (
    <div data-testid="settings-footer">
      <div data-testid="settings-footer-links" className="flex items-center justify-between">
        {links.map((link, index) => (
          <Fragment key={link.id}>
            {index > 0 ? <span aria-hidden className="h-4 w-px shrink-0 bg-border" /> : null}
            <Tooltip label={link.label} side="top">
              <button
                type="button"
                data-testid={`settings-footer-${link.id}`}
                aria-label={link.label}
                onClick={link.onClick}
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
              >
                {link.icon}
              </button>
            </Tooltip>
          </Fragment>
        ))}
      </div>
      {changelogOpen ? (
        <Suspense fallback={null}>
          <ChangelogDialog open onClose={() => setChangelogOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}

function HelpSection() {
  const { t } = useTranslation(["common", "shell"]);
  const [version, setVersion] = useState("");
  const { copied, copy } = useCopyStatus();
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [repoStats, setRepoStats] = useState<GitHubRepoStats | null>(null);
  useEffect(() => {
    appVersion().then(setVersion).catch(() => setVersion(""));
  }, []);
  useEffect(() => {
    let active = true;
    githubGetPublicRepoStats("Oleafly/Oleafly")
      .then((stats) => {
        if (active) setRepoStats(stats);
      })
      .catch(() => {
        /* Keep the project link useful when offline or rate-limited. */
      });
    return () => {
      active = false;
    };
  }, []);
  const ext = (url: string) => () => void openExternal(url);
  const discordOnline = useDiscordOnlineCount();

  const setOpen = useSettingsStore((s) => s.setSettingsOpen);
  const appIcon = useSettingsStore((s) => s.appIcon);
  const projectId = useFilesStore((s) => s.projectId);
  const beginTour = () => {
    setOpen(false);
    window.requestAnimationFrame(() => startTour(projectId ? "workspace" : "home"));
  };

  const copyDiagnostics = async () => {
    const parts = [`Oleafly v${version || "?"}`];
    if (isTauri()) {
      try {
        parts.push(`${osPlatform()} ${osArch()}`, `OS ${osVersion()}`);
      } catch {
        /* os plugin unavailable */
      }
    }
    await copy(parts.join(" · "));
  };

  const resources: {
    icon: typeof BookOpen;
    label: string;
    onClick: () => void;
    external: boolean;
  }[] = [
    {
      icon: Compass,
      label: t(($) => $.shell.settings.help.resources.startTour),
      onClick: beginTour,
      external: false,
    },
    {
      icon: BookOpen,
      label: t(($) => $.shell.settings.help.resources.documentation),
      onClick: ext(DOCS_URL),
      external: true,
    },
    {
      icon: GraduationCap,
      label: t(($) => $.shell.settings.help.resources.learn),
      onClick: ext(TUTORIALS_URL),
      external: true,
    },
    {
      icon: TriangleAlert,
      label: t(($) => $.shell.settings.help.resources.reportCrash),
      onClick: () => void reportCrashToGithub(),
      external: true,
    },
    {
      icon: ScrollText,
      label: t(($) => $.shell.settings.help.resources.whatsNew),
      onClick: () => setChangelogOpen(true),
      external: false,
    },
    {
      icon: Scale,
      label: t(($) => $.shell.settings.help.resources.license),
      onClick: ext(LICENSE_URL),
      external: true,
    },
  ];

  const community = [
    {
      id: "discord",
      icon: DiscordBrandIcon,
      label: t(($) => $.shell.about.links.discord.label),
      description: t(($) => $.shell.about.links.discord.description),
      onClick: ext(DISCORD_URL),
    },
    {
      id: "youtube",
      icon: YouTubeBrandIcon,
      label: t(($) => $.shell.about.links.youtube.label),
      description: t(($) => $.shell.about.links.youtube.description),
      onClick: ext(YOUTUBE_URL),
    },
    {
      id: "social",
      icon: XBrandIcon,
      label: t(($) => $.shell.about.links.social.label),
      description: t(($) => $.shell.about.links.social.description),
      onClick: ext(X_URL),
    },
  ] as const;

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2 px-1">
        <OleaflyAssistantMascot className="size-20" />
        <div
          role="note"
          aria-label={t(($) => $.shell.settings.help.supportAriaLabel)}
          className="relative mt-1 min-w-0 flex-1 rounded-xl border border-border bg-[color-mix(in_srgb,var(--accent)_35%,var(--background))] px-3 py-2.5 text-left text-[0.6875rem] leading-relaxed text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="absolute -left-1.5 top-5 z-10 size-3 rotate-45 border-b border-l border-border bg-[color-mix(in_srgb,var(--accent)_35%,var(--background))]"
          />
          <span
            aria-hidden="true"
            className="absolute -left-px top-[18px] z-20 h-4 w-1 bg-[color-mix(in_srgb,var(--accent)_35%,var(--background))]"
          />
          <span className="relative z-30">
            <Trans
              ns="shell"
              i18nKey={($) => $.shell.settings.help.support}
              components={{
                star: (
                  <button
                    type="button"
                    onClick={ext(REPO_URL)}
                    className="font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:text-primary"
                  />
                ),
              }}
            />
          </span>
        </div>
      </div>

      <div
        data-testid="about-oleafly-section"
        className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-3 rounded-md border p-4"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="text-sm font-semibold">{"Oleafly"}</h3>
            {version && (
              <span className="text-[0.6875rem] text-muted-foreground">
                {t(($) => $.shell.settings.help.versionShort, { version })}
              </span>
            )}
          </div>
          <p className="mt-1 max-w-[42rem] text-xs leading-relaxed text-muted-foreground">
            {t(($) => $.shell.settings.help.tagline)}
          </p>
        </div>
        <img
          data-testid="about-oleafly-logo"
          src={appIconSource(appIcon)}
          alt={t(($) => $.shell.settings.help.logoAlt)}
          className="size-14 shrink-0 rounded-xl"
        />
        <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <UpdateChecker />
          <button
            type="button"
            data-testid="about-whats-new"
            onClick={() => setChangelogOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ScrollText className="size-3.5" />
            {t(($) => $.shell.settings.help.resources.whatsNew)}
          </button>
          <button
            type="button"
            onClick={copyDiagnostics}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied
              ? t(($) => $.common.actions.copied)
              : t(($) => $.shell.settings.help.copyInfo)}
          </button>
        </div>
      </div>

      <div className="space-y-1">
        <p className="text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
          {t(($) => $.shell.settings.help.community)}
        </p>
        {community.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            className="group flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left hover:bg-accent"
          >
            <item.icon className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{item.label}</span>
              <span className="block truncate text-[0.6875rem] text-muted-foreground">
                {item.description}
              </span>
            </span>
            {item.id === "discord" && (
              <DiscordOnlineCount
                online={discordOnline}
                className="shrink-0 text-[0.6875rem] text-muted-foreground"
              />
            )}
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>

      <div className="space-y-1">
        <p className="text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
          {t(($) => $.shell.settings.help.project)}
        </p>
        <button type="button"
          onClick={ext(REPO_URL)}
          className="flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
        >
          <Github className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex-1 truncate">{t(($) => $.shell.settings.help.starRepo)}</span>
          {repoStats && (
            <span className="flex shrink-0 items-center gap-3 text-[0.6875rem] tabular-nums text-muted-foreground">
              <span
                role="img"
                className="inline-flex items-center gap-1"
                aria-label={t(($) => $.shell.settings.help.stars, {
                  count: repoStats.stars,
                })}
                title={t(($) => $.shell.settings.help.starsTitle)}
              >
                <Star aria-hidden="true" className="size-3.5" />
                {formatNumber(repoStats.stars)}
              </span>
              <span
                role="img"
                className="inline-flex items-center gap-1"
                aria-label={t(($) => $.shell.settings.help.forks, {
                  count: repoStats.forks,
                })}
                title={t(($) => $.shell.settings.help.forksTitle)}
              >
                <GitFork aria-hidden="true" className="size-3.5" />
                {formatNumber(repoStats.forks)}
              </span>
            </span>
          )}
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </div>

      <div className="space-y-1">
        <p className="text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
          {t(($) => $.shell.settings.help.resourcesTitle)}
        </p>
        {resources.map((r) => (
          <button
            key={r.label}
            type="button"
            onClick={r.onClick}
            className="flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent"
          >
            <r.icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate">{r.label}</span>
            {r.external ? (
              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            )}
          </button>
        ))}
      </div>

      <CiteOleaflyCard version={version} />
      {changelogOpen ? (
        <Suspense fallback={null}>
          <ChangelogDialog open onClose={() => setChangelogOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
