import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui/avatar";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { DetailChoiceList } from "@/components/ui/detail-list";
import { LoadingState } from "@/components/ui/empty";
import type { CollabProjectMember } from "@/lib/tauri";
import { InlineAlert, LoadFailed } from "../feedback";
import { collabPerson, personDetail } from "../people";

export type NewOwnerChoices =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string; readonly retry: () => void }
  | { readonly status: "ready"; readonly people: readonly CollabProjectMember[] };

export function NewOwnerDialog({
  title,
  description,
  confirmLabel,
  nobody,
  choices,
  busy,
  error,
  onConfirm,
  onCancel,
}: Readonly<{
  title: string;
  description: string;
  confirmLabel: string;
  nobody: string;
  choices: NewOwnerChoices;
  busy: boolean;
  error: string | null;
  onConfirm: (accountId: string) => void;
  onCancel: () => void;
}>) {
  const { t } = useTranslation(["collab"]);
  const [chosen, setChosen] = useState<string | null>(null);
  const people = choices.status === "ready" ? choices.people : [];
  const picked = people.some((member) => member.person.account_id === chosen) ? chosen : null;

  const renderChoices = () => {
    if (choices.status === "loading") {
      return <LoadingState size="compact" label={t(($) => $.collab.newOwner.loading)} />;
    }
    if (choices.status === "failed") {
      return <LoadFailed message={t(($) => $.collab.newOwner.loadFailed)} reason={choices.message} onRetry={choices.retry} />;
    }
    if (people.length === 0) return <p className="mt-3 text-xs text-muted-foreground">{nobody}</p>;
    return (
      <DetailChoiceList
        label={t(($) => $.collab.newOwner.choose)}
        value={picked}
        onValueChange={setChosen}
        testId="collab-new-owner-choices"
        items={people.map(({ person }) => ({
          key: person.account_id,
          title: person.display_name,
          detail: personDetail(person),
          leading: <Avatar person={collabPerson(person)} size="sm" />,
        }))}
      />
    );
  };

  return (
    <ConfirmationDialog
      open
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      confirmOnEnter={false}
      confirmDisabled={busy || picked === null}
      onConfirm={() => {
        if (picked !== null && !busy) onConfirm(picked);
      }}
      onCancel={onCancel}
    >
      {renderChoices()}
      {error ? <InlineAlert className="mt-3">{error}</InlineAlert> : null}
    </ConfirmationDialog>
  );
}
