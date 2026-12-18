import { builtinComposerId, useComposerDrafts } from "@/store/composer-drafts";

const SCOPE_PREFIX = "template:";

export function templateScopeKey(session: string): string {
  return `${SCOPE_PREFIX}${session}`;
}

export function templateDraftId(session: string): string {
  return builtinComposerId(templateScopeKey(session));
}

export function forgetTemplateDrafts(session: string): void {
  const prefix = templateDraftId(session);
  const drafts = useComposerDrafts.getState();
  for (const id of Object.keys(drafts.drafts)) {
    if (id !== prefix && !id.startsWith(`${prefix}:`)) continue;
    drafts.setText(id, "");
    drafts.setAttachments(id, []);
    drafts.clearContext(id);
  }
}
