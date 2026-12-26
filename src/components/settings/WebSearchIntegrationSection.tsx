import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Brave from "@lobehub/icons/es/Brave/components/Color";
import Exa from "@lobehub/icons/es/Exa/components/Color";
import Firecrawl from "@lobehub/icons/es/Firecrawl/components/Color";
import Perplexity from "@lobehub/icons/es/Perplexity/components/Color";
import Tavily from "@lobehub/icons/es/Tavily/components/Color";
import { Globe } from "lucide-react";
import { GoogleScholarBrandIcon } from "@/components/settings/IntegrationBrandIcons";
import {
  ConnectedBadge,
  IntegrationAccordion,
  IntegrationBusyButton,
  IntegrationHeader,
  IntegrationKeyField,
} from "@/components/settings/IntegrationCard";
import { KeenableBrandIcon } from "@/components/settings/KeenableBrandIcon";
import { ParallelBrandIcon } from "@/components/settings/ParallelBrandIcon";
import { SearchApiBrandIcon } from "@/components/settings/SearchApiBrandIcon";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { useConnectorKeyUpdate } from "@/components/settings/use-connector-key-update";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { connectorKeySaved, setWebSearchProvider, webSearchProvider } from "@/lib/tauri";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";

type WebSearchConnector =
  | "brave-search"
  | "tavily"
  | "keenable"
  | "exa"
  | "perplexity-search"
  | "parallel"
  | "firecrawl"
  | "searchapi";

interface WebSearchProvider {
  connector: WebSearchConnector | "serper";
  name: string;
  logo: ReactNode;
}

interface WebSearchCard extends WebSearchProvider {
  connector: WebSearchConnector;
  docs: string;
}

const BRAVE: WebSearchCard = {
  connector: "brave-search",
  name: "Brave Search",
  logo: <Brave aria-hidden size={16} />,
  docs: "https://brave.com/search/api/",
};
const TAVILY: WebSearchCard = {
  connector: "tavily",
  name: "Tavily",
  logo: <Tavily aria-hidden size={16} />,
  docs: "https://docs.tavily.com/",
};
const SERPER: WebSearchProvider = {
  connector: "serper",
  name: "Serper",
  logo: <GoogleScholarBrandIcon className="size-4 text-[#4285F4]" />,
};
const KEENABLE: WebSearchCard = {
  connector: "keenable",
  name: "Keenable",
  logo: <KeenableBrandIcon size={16} />,
  docs: "https://docs.keenable.ai/api-keys",
};
const EXA: WebSearchCard = {
  connector: "exa",
  name: "Exa",
  logo: <Exa aria-hidden size={16} />,
  docs: "https://dashboard.exa.ai/api-keys",
};
const PERPLEXITY: WebSearchCard = {
  connector: "perplexity-search",
  name: "Perplexity",
  logo: <Perplexity aria-hidden size={16} />,
  docs: "https://docs.perplexity.ai/docs/search/quickstart",
};
const PARALLEL: WebSearchCard = {
  connector: "parallel",
  name: "Parallel",
  logo: <ParallelBrandIcon size={16} className="text-foreground" />,
  docs: "https://docs.parallel.ai/search/search-quickstart",
};
const FIRECRAWL: WebSearchCard = {
  connector: "firecrawl",
  name: "Firecrawl",
  logo: <Firecrawl aria-hidden size={16} />,
  docs: "https://docs.firecrawl.dev/features/search?utm_source=oleafly&utm_medium=integration",
};
const SEARCHAPI: WebSearchCard = {
  connector: "searchapi",
  name: "SearchApi",
  logo: <SearchApiBrandIcon size={16} />,
  docs: "https://www.searchapi.io/docs/google",
};

const WEB_SEARCH_CARDS: readonly WebSearchCard[] = [
  BRAVE,
  TAVILY,
  KEENABLE,
  EXA,
  PERPLEXITY,
  PARALLEL,
  FIRECRAWL,
  SEARCHAPI,
];
const WEB_SEARCH_PROVIDERS: readonly WebSearchProvider[] = [
  BRAVE,
  TAVILY,
  SERPER,
  KEENABLE,
  EXA,
  PERPLEXITY,
  PARALLEL,
  FIRECRAWL,
  SEARCHAPI,
];

const AUTOMATIC = "automatic";
const AUTOMATIC_LOGO = <Globe className="size-4 text-muted-foreground" />;

function perConnector<K extends string, T>(items: readonly { connector: K }[], value: T): Record<K, T> {
  return Object.fromEntries(items.map(({ connector }) => [connector, value])) as Record<K, T>;
}

export function WebSearchIntegrationSection() {
  const { t } = useTranslation(["common", "settings"]);
  const { announcement, updateCredential } = useConnectorKeyUpdate("web search");
  const [keys, setKeys] = useState(() => perConnector(WEB_SEARCH_CARDS, ""));
  const [saved, setSaved] = useState(() => perConnector(WEB_SEARCH_PROVIDERS, false));
  const [busy, setBusy] = useState(() => perConnector(WEB_SEARCH_CARDS, false));
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    for (const { connector } of WEB_SEARCH_PROVIDERS) {
      void connectorKeySaved(connector)
        .then((isSaved) => {
          if (!cancelled) setSaved((current) => ({ ...current, [connector]: isSaved }));
        })
        .catch(() => {});
    }
    void webSearchProvider()
      .then((provider) => {
        if (!cancelled) setChosen(provider);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const strings = (name: string) => ({
    docsLink: t(($) => $.settings.webSearch.docsLink, { name }),
    keyLabel: t(($) => $.settings.webSearch.keyLabel, { name }),
    keySaved: t(($) => $.settings.webSearch.keySaved, { name }),
    keySaveFailed: t(($) => $.settings.webSearch.keySaveFailed, { name }),
    keyRemoved: t(($) => $.settings.webSearch.keyRemoved, { name }),
    keyRemoveFailed: t(($) => $.settings.webSearch.keyRemoveFailed, { name }),
  });

  const setPending = (connector: WebSearchConnector) => (pending: boolean) =>
    setBusy((current) => ({ ...current, [connector]: pending }));

  const saveKey = async ({ connector, name }: WebSearchCard) => {
    const key = keys[connector].trim();
    if (!key) return;
    const text = strings(name);
    await updateCredential(
      connector,
      key,
      setPending(connector),
      () => {
        setKeys((current) => ({ ...current, [connector]: "" }));
        setSaved((current) => ({ ...current, [connector]: true }));
      },
      text.keySaved,
      text.keySaveFailed,
    );
  };

  const removeKey = ({ connector, name }: WebSearchCard) => {
    const text = strings(name);
    return updateCredential(
      connector,
      "",
      setPending(connector),
      () => setSaved((current) => ({ ...current, [connector]: false })),
      text.keyRemoved,
      text.keyRemoveFailed,
    );
  };

  const savedProviders = WEB_SEARCH_PROVIDERS.filter(({ connector }) => saved[connector]);
  const automaticLabel = t(($) => $.settings.webSearch.automatic);
  const shown = savedProviders.find(({ connector }) => connector === chosen) ?? {
    connector: AUTOMATIC,
    name: automaticLabel,
    logo: AUTOMATIC_LOGO,
  };

  const choose = async (value: string) => {
    const previous = chosen;
    const provider = value === AUTOMATIC ? null : value;
    setChosen(provider);
    try {
      await setWebSearchProvider(provider);
    } catch (error) {
      setChosen(previous);
      void logError("web search provider", error);
      toast.error(t(($) => $.settings.webSearch.providerSaveFailed));
    }
  };

  const connectedLabel = t(($) => $.settings.citations.connected);
  const providerLabel = t(($) => $.settings.webSearch.providerLabel);

  return (
    <div data-testid="web-search-integration" className="space-y-4">
      <output className="sr-only">{announcement}</output>
      <IntegrationHeader
        icon={<Globe className="size-5" />}
        tone="bg-blue-500/10 text-blue-700 dark:text-blue-300"
        title={t(($) => $.settings.webSearch.title)}
        description={t(($) => $.settings.webSearch.description)}
      />
      <SettingsRow
        label={providerLabel}
        description={t(($) => $.settings.webSearch.providerDescription)}
        control={
          <Select value={shown.connector} onValueChange={(value) => void choose(value)}>
            <SelectTrigger className="w-[200px]" aria-label={providerLabel}>
              <SelectValue>
                <span className="flex min-w-0 items-center gap-1.5">
                  {shown.logo}
                  <span className="truncate">{shown.name}</span>
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTOMATIC} icon={AUTOMATIC_LOGO} indicator="right-circle">
                {automaticLabel}
              </SelectItem>
              {savedProviders.map(({ connector, name, logo }) => (
                <SelectItem key={connector} value={connector} icon={logo} indicator="right-circle">
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {WEB_SEARCH_CARDS.map((card) => {
        const { connector, name, docs, logo } = card;
        const text = strings(name);
        return (
          <IntegrationAccordion
            key={connector}
            id={`${connector}-web-search`}
            icon={logo}
            title={name}
            badge={saved[connector] ? <ConnectedBadge label={connectedLabel} /> : null}
            docs={{ href: docs, label: text.docsLink }}
            actions={
              saved[connector] && (
                <IntegrationBusyButton
                  variant="secondary"
                  busy={busy[connector]}
                  onClick={() => void removeKey(card)}
                >
                  {t(($) => $.settings.citations.actions.removeKey)}
                </IntegrationBusyButton>
              )
            }
          >
            {!saved[connector] && (
              <IntegrationKeyField
                inputTestId={`${connector}-api-key-input`}
                submitTestId={`${connector}-api-key-save`}
                value={keys[connector]}
                onChange={(value) => setKeys((current) => ({ ...current, [connector]: value }))}
                label={text.keyLabel}
                busy={busy[connector]}
                submitLabel={t(($) => $.settings.citations.actions.saveKey)}
                onSubmit={() => void saveKey(card)}
              />
            )}
          </IntegrationAccordion>
        );
      })}
    </div>
  );
}
