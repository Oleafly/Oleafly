import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProjectImagePicker } from "@/components/editor/figure-image-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useFormImagePickerStore } from "@/store/form-image-picker";

const NONE: readonly string[] = [];

export function FormImageDialog() {
  const { t } = useTranslation(["common", "editor"]);
  const request = useFormImagePickerStore((state) => state.request);
  const finish = useFormImagePickerStore((state) => state.finish);
  const [selected, setSelected] = useState<readonly string[]>(NONE);
  const [limit, setLimit] = useState<number | null>(1);
  const multiple = limit !== 1;
  const atMost = (paths: readonly string[]) => (limit === null ? paths : paths.slice(0, limit));

  useEffect(() => {
    if (!request) return;
    setSelected(NONE);
    setLimit(request.limit);
  }, [request]);

  const choose = (path: string) => {
    if (!multiple) setSelected([path]);
    else setSelected((paths) => (paths.includes(path) ? paths.filter((other) => other !== path) : atMost([...paths, path])));
  };
  const imported = (paths: string[]) => setSelected((before) => atMost(multiple ? [...before, ...paths] : paths));

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && finish(NONE)}>
      <DialogContent
        data-testid="form-image-dialog"
        className="max-w-2xl gap-0 p-0"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="text-sm leading-tight">
            {multiple ? t(($) => $.editor.formImages.addTitle) : t(($) => $.editor.formImages.chooseTitle)}
          </DialogTitle>
          <DialogDescription className="text-xs">{t(($) => $.editor.formImages.description)}</DialogDescription>
        </DialogHeader>
        <div className="px-5 py-4">
          <ProjectImagePicker
            selected={selected}
            multiple={multiple}
            testId="form-image-dialog"
            onChoose={choose}
            onImported={imported}
          />
        </div>
        <DialogFooter className="items-center border-t px-5 py-3">
          {multiple && limit !== null ? (
            <p className="mr-auto text-xs text-muted-foreground" aria-live="polite">
              {t(($) => $.editor.formImages.chosen, { current: String(selected.length), max: String(limit) })}
            </p>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={() => finish(NONE)}>
            {t(($) => $.editor.figureDialog.cancel)}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={selected.length === 0}
            data-testid="form-image-dialog-use"
            onClick={() => finish(selected)}
          >
            {multiple ? t(($) => $.editor.formImages.addTitle) : t(($) => $.editor.formImages.use)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
