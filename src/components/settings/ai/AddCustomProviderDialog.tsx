import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { i18n } from "@/i18n";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { KbdShortcut } from "@/components/ui/kbd";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { CUSTOM_PROVIDER_PRESETS, type CustomProviderPreset } from "@/lib/ai-providers";
import { cn } from "@/lib/utils";
import { trimEndpointPath } from "./custom-provider-discovery";

export interface AddCustomProviderInput {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  reasoningEffort: boolean;
}

export interface CustomProviderEditTarget {
  id: string;
  name: string;
  baseURL: string;
  hasStoredKey: boolean;
  reasoningEffort: boolean;
}

export interface CustomProviderSubmitResult {
  ok: boolean;
  message?: string;
  canForce?: boolean;
}

export interface AddCustomProviderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    input: AddCustomProviderInput,
    options?: { force?: boolean },
  ) => Promise<CustomProviderSubmitResult>;
  editing?: CustomProviderEditTarget | null;
  takenIds?: readonly string[];
}

const EMPTY: AddCustomProviderInput = { id: "", name: "", baseURL: "", apiKey: "", reasoningEffort: false };

const MAX_ID_LENGTH = 64;

type TextField = "id" | "name" | "baseURL" | "apiKey";

type FieldErrors = Partial<Record<TextField, string>>;

export function normalizeBaseURL(url: string): string {
  return trimEndpointPath(url);
}

function baseURLError(raw: string): string | undefined {
  const baseURL = raw.trim();
  if (!baseURL) return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlRequired);
  let parsed: URL;
  try {
    parsed = new URL(baseURL);
  } catch {
    return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlInvalid);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlProtocol);
  }
  if (!parsed.hostname) return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlHost);
  // The agent appends its own paths, so a query string would end up in the
  // middle of every request URL, and credentials would sit in config.json.
  if (parsed.username || parsed.password) {
    return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlCredentials);
  }
  if (parsed.search || parsed.hash) {
    return i18n.t(($) => $.settings.ai.customProvider.errors.baseUrlQuery);
  }
  return undefined;
}

function validate(form: AddCustomProviderInput, editing: CustomProviderEditTarget | null): FieldErrors {
  const errors: FieldErrors = {};
  const id = form.id.trim();
  if (!editing) {
    if (!id) errors.id = i18n.t(($) => $.settings.ai.customProvider.errors.idRequired);
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      errors.id = i18n.t(($) => $.settings.ai.customProvider.errors.idFormat);
    } else if (id.length > MAX_ID_LENGTH) {
      errors.id = i18n.t(($) => $.settings.ai.customProvider.errors.idTooLong);
    }
  }
  if (!form.name.trim()) {
    errors.name = i18n.t(($) => $.settings.ai.customProvider.errors.nameRequired);
  }
  const urlError = baseURLError(form.baseURL);
  if (urlError) errors.baseURL = urlError;
  return errors;
}

function baseURLNeedsKeyAgain(
  form: AddCustomProviderInput,
  editing: CustomProviderEditTarget | null,
): boolean {
  if (!editing?.hasStoredKey) return false;
  return normalizeBaseURL(form.baseURL) !== editing.baseURL.trim();
}

export function AddCustomProviderDialog({
  open,
  onOpenChange,
  onSubmit,
  editing = null,
  takenIds = [],
}: Readonly<AddCustomProviderDialogProps>) {
  const { t } = useTranslation(["common", "settings"]);
  const [form, setForm] = useState<AddCustomProviderInput>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const keyRef = useRef<HTMLInputElement>(null);
  const presets = editing ? [] : CUSTOM_PROVIDER_PRESETS.filter((preset) => !takenIds.includes(preset.id));
  const [forceReady, setForceReady] = useState(false);
  const editingId = editing?.id ?? "";
  const editingName = editing?.name ?? "";
  const editingBaseURL = editing?.baseURL ?? "";
  const editingReasoningEffort = editing?.reasoningEffort ?? false;

  useEffect(() => {
    if (!open) return;
    setForm(
      editingId
        ? {
            id: editingId,
            name: editingName,
            baseURL: editingBaseURL,
            apiKey: "",
            reasoningEffort: editingReasoningEffort,
          }
        : EMPTY,
    );
    setError("");
    setFieldErrors({});
    setForceReady(false);
  }, [open, editingId, editingName, editingBaseURL, editingReasoningEffort]);

  const reset = () => {
    setForm(EMPTY);
    setError("");
    setFieldErrors({});
    setForceReady(false);
    setBusy(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const setField = (key: TextField) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((e) => ({ ...e, [key]: undefined }));
    setForceReady(false);
  };

  const applyPreset = (preset: CustomProviderPreset) => {
    setForm((f) => ({ ...f, id: preset.id, name: preset.name, baseURL: preset.baseURL }));
    setFieldErrors({});
    setError("");
    setForceReady(false);
    keyRef.current?.focus();
  };

  const submit = async () => {
    const errors = validate(form, editing);
    setFieldErrors(errors);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError("");
    try {
      const input: AddCustomProviderInput = {
        id: form.id.trim(),
        name: form.name.trim(),
        baseURL: form.baseURL.trim(),
        apiKey: form.apiKey.trim(),
        reasoningEffort: form.reasoningEffort,
      };
      const res = forceReady ? await onSubmit(input, { force: true }) : await onSubmit(input);
      if (!res.ok) {
        setForceReady(Boolean(res.canForce));
        setError(
          res.message ??
            (editing
              ? t(($) => $.settings.ai.customProvider.errors.saveFailed)
              : t(($) => $.settings.ai.customProvider.errors.addFailed)),
        );
        return;
      }
      handleOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const showKeyResendNote = baseURLNeedsKeyAgain(form, editing);
  const keepsSavedKey = Boolean(editing?.hasStoredKey) && !showKeyResendNote;
  const keyLabel = keepsSavedKey
    ? t(($) => $.settings.ai.customProvider.keyLabelKeepSaved)
    : t(($) => $.settings.ai.customProvider.keyLabel);
  let submitLabel = editing
    ? t(($) => $.common.actions.save)
    : t(($) => $.settings.ai.customProvider.submitAdd);
  if (forceReady) {
    submitLabel = editing
      ? t(($) => $.settings.ai.customProvider.saveAnyway)
      : t(($) => $.settings.ai.customProvider.submitAddAnyway);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            void submit();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t(($) => $.settings.ai.customProvider.editTitle)
              : t(($) => $.settings.ai.customProvider.addTitle)}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? t(($) => $.settings.ai.customProvider.editDescription)
              : t(($) => $.settings.ai.customProvider.addDescription)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {presets.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="text-xs font-medium text-muted-foreground">
                {t(($) => $.settings.ai.customProvider.presetsLabel)}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => {
                  const chosen = form.id === preset.id && normalizeBaseURL(form.baseURL) === preset.baseURL;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`custom-provider-preset-${preset.id}`}
                      aria-pressed={chosen}
                      disabled={busy}
                      onClick={() => applyPreset(preset)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-2 text-xs transition-colors focus-visible:border-focus disabled:opacity-50",
                        chosen ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-accent",
                      )}
                    >
                      <ProviderLogo providerId={preset.id} size={14} />
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <div className="space-y-1">
            <label htmlFor="custom-provider-id" className="text-xs font-medium text-muted-foreground">
              {t(($) => $.settings.ai.customProvider.idLabel)}
            </label>
            <Input
              {...LITERAL_INPUT}
              id="custom-provider-id"
              data-testid="custom-provider-id"
              value={form.id}
              disabled={Boolean(editing)}
              onChange={(e) => setField("id")(e.target.value)}
              placeholder={t(($) => $.settings.ai.customProvider.idPlaceholder)}
              aria-invalid={Boolean(fieldErrors.id)}
              className="h-10 font-mono text-sm aria-[invalid=true]:border-destructive"
            />
            {fieldErrors.id && (
              <p data-testid="custom-provider-id-error" className="text-xs text-destructive">
                {fieldErrors.id}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="custom-provider-name" className="text-xs font-medium text-muted-foreground">
              {t(($) => $.common.labels.name)}
            </label>
            <Input
              id="custom-provider-name"
              data-testid="custom-provider-name"
              value={form.name}
              onChange={(e) => setField("name")(e.target.value)}
              placeholder={t(($) => $.settings.ai.customProvider.namePlaceholder)}
              aria-invalid={Boolean(fieldErrors.name)}
              className="h-10 aria-[invalid=true]:border-destructive"
            />
            {fieldErrors.name && (
              <p data-testid="custom-provider-name-error" className="text-xs text-destructive">
                {fieldErrors.name}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="custom-provider-baseurl" className="text-xs font-medium text-muted-foreground">
              {t(($) => $.settings.ai.customProvider.baseUrlLabel)}
            </label>
            <Input
              {...LITERAL_INPUT}
              id="custom-provider-baseurl"
              data-testid="custom-provider-baseurl"
              value={form.baseURL}
              onChange={(e) => setField("baseURL")(e.target.value)}
              placeholder={t(($) => $.settings.ai.customProvider.baseUrlPlaceholder)}
              aria-invalid={Boolean(fieldErrors.baseURL)}
              className="h-10 font-mono text-sm aria-[invalid=true]:border-destructive"
            />
            {fieldErrors.baseURL && (
              <p data-testid="custom-provider-baseurl-error" className="text-xs text-destructive">
                {fieldErrors.baseURL}
              </p>
            )}
            {!fieldErrors.baseURL && showKeyResendNote && (
              <p data-testid="custom-provider-baseurl-note" className="text-xs text-muted-foreground">
                {t(($) => $.settings.ai.customProvider.baseUrlNote)}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="custom-provider-key" className="text-xs font-medium text-muted-foreground">
              {keyLabel}
            </label>
            <Input
              ref={keyRef}
              id="custom-provider-key"
              data-testid="custom-provider-key"
              type="password"
              value={form.apiKey}
              onChange={(e) => setField("apiKey")(e.target.value)}
              placeholder={
                keepsSavedKey
                  ? t(($) => $.settings.ai.customProvider.keyPlaceholderStored)
                  : t(($) => $.settings.ai.customProvider.keyPlaceholder)
              }
              aria-invalid={Boolean(fieldErrors.apiKey)}
              className="h-10 font-mono text-sm aria-[invalid=true]:border-destructive"
            />
            {fieldErrors.apiKey && (
              <p data-testid="custom-provider-key-error" className="text-xs text-destructive">
                {fieldErrors.apiKey}
              </p>
            )}
          </div>
          <label htmlFor="custom-provider-reasoning-effort" className="flex cursor-pointer items-start gap-2.5 text-xs">
            <Checkbox
              id="custom-provider-reasoning-effort"
              data-testid="custom-provider-reasoning-effort"
              className="mt-0.5"
              checked={form.reasoningEffort}
              disabled={busy}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, reasoningEffort: checked === true }))}
            />
            <span>
              <span className="font-medium text-foreground">
                {t(($) => $.settings.ai.customProvider.reasoningEffortLabel)}
              </span>
              <span className="mt-0.5 block text-muted-foreground">
                {t(($) => $.settings.ai.customProvider.reasoningEffortDescription)}
              </span>
            </span>
          </label>
          {error && (
            <p data-testid="custom-provider-error" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            data-testid="custom-provider-submit"
            disabled={busy}
            aria-keyshortcuts={ariaKeyShortcuts("Enter")}
            onClick={() => void submit()}
          >
            {busy ? <Spinner size="sm" /> : null}
            {submitLabel}
            <KbdShortcut aria-hidden keys="Enter" size="sm" kbdClassName="bg-background/25 text-current" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
