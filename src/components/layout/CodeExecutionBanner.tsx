import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldAlert } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { WorkspaceBanner, WorkspaceBannerButton } from "@/components/ui/workspace-banner";
import { useCollabSettingsLocked } from "@/lib/collab-live-bridge";
import { LATEX_CODE_SOURCE } from "@oleafly/latex";
import { applyShellEscape } from "@/lib/latex-compile-actions";
import { basename } from "@/lib/path-utils";
import { useCompileTarget } from "@/lib/tex-root";
import { codeExecutionNeed, runsDocumentCode } from "@/lib/notebook-engines";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { notifyError } from "@/lib/toast";
import { chooseMainDocument } from "@/store/main-document";
import { codeNeededText } from "@/lib/compile-error-codes";

export function CodeExecutionBanner() {
  const { t } = useTranslation(["shell"]);
  const projectId = useFilesStore((state) => state.projectId);
  const allowed = useFilesStore((state) => state.engine.allow_shell_escape);
  const canAllow = useFilesStore((state) => runsDocumentCode(state.engine) || state.engine.id === "latexmk");
  const need = useCompileStore((state) => codeExecutionNeed(state.errors));
  const reason = useCompileStore(
    (state) => state.errors.find((error) => error.code === "notebook.code_needed")?.params?.reason,
  );
  const target = useCompileTarget((root) => {
    const otherCode = root.overriddenBy !== null && LATEX_CODE_SOURCE.test(root.mainDoc) && !canAllow;
    return root.format === null && !otherCode ? null : root.mainDoc;
  });
  const compiled = useCompileStore((state) => state.lastAttemptIdentity?.mainDocument ?? null);
  const followed = target !== null && target === compiled ? target : null;
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, projectId));
  const viewer = useCollabSettingsLocked(projectId);
  const [saving, setSaving] = useState(false);
  if (!projectId || !need || restricted) return null;
  if (followed === null ? allowed || !canAllow : viewer) return null;
  const allow = async () => {
    setSaving(true);
    try {
      if (followed === null) await applyShellEscape(true, { recompile: true });
      else await chooseMainDocument(followed, { compile: true });
    } catch (error) {
      notifyError("choose the main document", error);
    } finally {
      setSaving(false);
    }
  };
  const message = () => {
    if (followed !== null) {
      return t(($) => $.shell.codeExecution.followed, { name: basename(followed) });
    }
    if (need === "needed") return codeNeededText(reason);
    if (need === "skipped") return t(($) => $.shell.codeExecution.skipped);
    return t(($) => $.shell.codeExecution.storedResults);
  };
  return (
    <WorkspaceBanner tone="primary" data-testid="code-execution-banner" data-need={need}>
      <ShieldAlert aria-hidden className="size-3.5 shrink-0 text-primary" />
      <p className="min-w-0 flex-1">{message()}</p>
      <WorkspaceBannerButton
        tone="primary"
        className="text-primary"
        disabled={saving}
        onClick={() => void allow()}
      >
        {saving ? <Spinner size="xs" /> : null}
        {followed === null
          ? t(($) => $.shell.codeExecution.allow)
          : t(($) => $.shell.openedFolder.picker.use)}
      </WorkspaceBannerButton>
    </WorkspaceBanner>
  );
}
