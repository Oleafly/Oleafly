import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookA } from "lucide-react";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { logError } from "@/lib/log";
import { dictionaryLanguageName } from "@/lib/proofreading/dictionary-catalog";
import { currentDictionaryLocale } from "@/lib/proofreading/effective-locale";
import { addThesaurusFile, askedWord, type AskedWord, lookUpSynonyms, replaceWithSynonym, type Synonyms } from "@/lib/thesaurus";
import { useFilesStore } from "@/store/files";
import { getEditorView } from "./cm/controller";

const SHOWN_MEANINGS = 5;
const SHOWN_WORDS = 14;

function SynonymChoices({ asked }: Readonly<{ asked: AskedWord }>) {
  const { t, i18n } = useTranslation(["editor"]);
  const [locale] = useState(currentDictionaryLocale);
  const [found, setFound] = useState<Synonyms | null | "failed">(null);
  useEffect(() => {
    let current = true;
    lookUpSynonyms(asked.text, locale).then(
      (synonyms) => current && setFound(synonyms),
      (error: unknown) => {
        void logError("look up synonyms", error);
        if (current) setFound("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [asked.text, locale]);

  if (found === null) return <ContextMenuItem disabled>{t(($) => $.editor.synonyms.looking)}</ContextMenuItem>;
  if (found === "failed") return <ContextMenuItem disabled>{t(($) => $.editor.synonyms.failed)}</ContextMenuItem>;
  if (found.meanings.length === 0) {
    return (
      <>
        <ContextMenuItem disabled data-testid="synonyms-none">
          {found.available
            ? t(($) => $.editor.synonyms.none, { word: asked.text })
            : t(($) => $.editor.synonyms.noThesaurus, { language: dictionaryLanguageName({ id: locale, language: locale }, i18n.language) })}
        </ContextMenuItem>
        {!found.available && (
          <ContextMenuItem data-testid="synonyms-add-file" onClick={() => void addThesaurusFile()}>
            {t(($) => $.editor.synonyms.addFile)}
          </ContextMenuItem>
        )}
      </>
    );
  }
  const several = found.meanings.length > 1;
  const perMeaning = several ? Math.max(4, Math.floor((SHOWN_WORDS * 1.5) / Math.min(found.meanings.length, SHOWN_MEANINGS))) : SHOWN_WORDS;
  return (
    <>
      {found.meanings.slice(0, SHOWN_MEANINGS).map((meaning, index) => (
        <Fragment key={`${meaning.kind ?? ""}-${meaning.words[0]}`}>
          {index > 0 && <ContextMenuSeparator />}
          {several && meaning.kind && <ContextMenuLabel>{meaning.kind}</ContextMenuLabel>}
          {meaning.words.slice(0, perMeaning).map((word) => (
            <ContextMenuItem
              key={word}
              data-testid="synonym"
              onClick={() => {
                const view = getEditorView();
                if (view) replaceWithSynonym(view, asked, word);
              }}
            >
              {word}
            </ContextMenuItem>
          ))}
        </Fragment>
      ))}
    </>
  );
}

export function SynonymsMenu() {
  const { t } = useTranslation(["editor"]);
  const path = useFilesStore((state) => state.activePath);
  const [asked] = useState(() => {
    const view = getEditorView();
    return view ? askedWord(view.state, path) : null;
  });
  if (!asked) return null;
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-testid="context-synonyms">
        <BookA className="mr-2 size-4" /> {t(($) => $.editor.synonyms.title)}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-h-96 w-52 overflow-y-auto">
        <SynonymChoices asked={asked} />
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
