import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { ExternalLink, Laptop, Plus, Server, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CheckBadge } from "@/components/ui/check-badge";
import { CopyableBlock } from "@/components/ui/copyable-block";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { TileButton } from "@/components/ui/tile-button";
import { cn } from "@/lib/utils";

type SetupPath = "join" | "local" | "host";

const LOCAL_ADDRESS = "http://localhost:8080";
const GITHUB_APPS = "https://github.com/settings/developers";
const SERVER_GUIDE = "https://github.com/Oleafly/oleafly-server#readme";
const LOCAL_RUN = [
  "docker run -d --name oleafly-server -p 127.0.0.1:8080:8080 -v oleafly-data:/data",
  `-e OLEAFLY_PUBLIC_URL=${LOCAL_ADDRESS}`,
  "-e OLEAFLY_GITHUB_CLIENT_ID=your-client-id",
  "-e OLEAFLY_GITHUB_CLIENT_SECRET=your-client-secret",
  "ghcr.io/oleafly/oleafly-server:0.1",
].join(" ");
const LOCAL_LOGS = "docker logs oleafly-server";
const HOST_INSTALL = "curl -fsSL https://oleafly.com/server/install.sh | sudo sh";
const HOST_STATUS = "sudo sh /opt/oleafly-server/install.sh status";

const PATH_ICONS = { join: Users, local: Laptop, host: Server } as const;

function open(url: string) {
  void openExternal(url).catch(() => undefined);
}

function Command({ source }: Readonly<{ source: string }>) {
  return (
    <CopyableBlock centered source={source} className="rounded-md border bg-muted/40">
      <pre className="select-text whitespace-pre-wrap break-all px-3 py-2 pr-10 font-mono text-xs">{source}</pre>
    </CopyableBlock>
  );
}

function Step({
  number,
  title,
  hint,
  last = false,
  children,
}: Readonly<{ number: number; title: string; hint?: string; last?: boolean; children: ReactNode }>) {
  return (
    <li className="relative flex gap-3">
      {last ? null : <span aria-hidden className="absolute bottom-0 left-3 top-7 w-px bg-border" />}
      <span
        aria-hidden
        className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
      >
        {number}
      </span>
      <div className={cn("min-w-0 flex-1 space-y-3", !last && "pb-5")}>
        <div>
          <h4 className="text-sm font-medium leading-6">{title}</h4>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

function Needs({ items }: Readonly<{ items: { key: string; content: ReactNode }[] }>) {
  const { t } = useTranslation(["collab"]);
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{t(($) => $.collab.section.setup.needs)}</p>
      <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed">
        {items.map((item) => (
          <li key={item.key}>{item.content}</li>
        ))}
      </ul>
    </div>
  );
}

function SubStep({ title, body, children }: Readonly<{ title: string; body: string; children?: ReactNode }>) {
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed">
        <span className="font-medium">{title}</span> <span className="text-muted-foreground">{body}</span>
      </p>
      {children}
    </div>
  );
}

function PathDetails({ path }: Readonly<{ path: SetupPath }>) {
  const { t } = useTranslation(["collab"]);
  if (path === "join") {
    return (
      <div className="space-y-2 text-xs leading-relaxed" data-testid="collab-setup-join">
        <p>{t(($) => $.collab.section.setup.join.ask)}</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{t(($) => $.collab.section.setup.join.address, { example: "collab.example.edu" })}</li>
          <li>{t(($) => $.collab.section.setup.join.wayIn)}</li>
        </ul>
        <p className="text-muted-foreground">{t(($) => $.collab.section.setup.join.link)}</p>
      </div>
    );
  }
  if (path === "local") {
    return (
      <div className="space-y-4" data-testid="collab-setup-local">
        <Needs
          items={[
            { key: "docker", content: t(($) => $.collab.section.setup.local.docker) },
            { key: "github", content: t(($) => $.collab.section.setup.local.github) },
          ]}
        />
        <SubStep title={t(($) => $.collab.section.setup.local.appTitle)} body={t(($) => $.collab.section.setup.local.appBody)}>
          <dl className="grid gap-1.5 text-xs">
            <dt className="text-muted-foreground">{t(($) => $.collab.section.setup.local.homepage)}</dt>
            <dd>
              <Command source={LOCAL_ADDRESS} />
            </dd>
            <dt className="text-muted-foreground">{t(($) => $.collab.section.setup.local.callback)}</dt>
            <dd>
              <Command source={`${LOCAL_ADDRESS}/auth/callback/github`} />
            </dd>
          </dl>
          <Button type="button" variant="secondary" size="sm" onClick={() => open(GITHUB_APPS)}>
            <ExternalLink aria-hidden />
            {t(($) => $.collab.section.setup.local.openGithub)}
          </Button>
        </SubStep>
        <SubStep title={t(($) => $.collab.section.setup.local.startTitle)} body={t(($) => $.collab.section.setup.local.startBody)}>
          <Command source={LOCAL_RUN} />
        </SubStep>
        <SubStep title={t(($) => $.collab.section.setup.local.codeTitle)} body={t(($) => $.collab.section.setup.local.codeBody)}>
          <Command source={LOCAL_LOGS} />
        </SubStep>
        <p className="text-xs text-muted-foreground">{t(($) => $.collab.section.setup.local.note)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="collab-setup-host">
      <Needs
        items={[
          {
            key: "machine",
            content: (
              <>
                <span className="font-medium">{t(($) => $.collab.section.setup.host.machineTitle)}</span>{" "}
                {t(($) => $.collab.section.setup.host.machineBody)}
              </>
            ),
          },
          { key: "domain", content: t(($) => $.collab.section.setup.host.domain, { example: "collab.example.org" }) },
          {
            key: "sign-in",
            content: (
              <>
                <span className="font-medium">{t(($) => $.collab.section.setup.host.signInTitle)}</span>{" "}
                {t(($) => $.collab.section.setup.host.signInBody)}
              </>
            ),
          },
        ]}
      />
      <SubStep title={t(($) => $.collab.section.setup.host.installTitle)} body={t(($) => $.collab.section.setup.host.installBody)}>
        <Command source={HOST_INSTALL} />
      </SubStep>
      <SubStep title={t(($) => $.collab.section.setup.host.codeTitle)} body={t(($) => $.collab.section.setup.host.codeBody)}>
        <Command source={HOST_STATUS} />
      </SubStep>
      <p className="text-xs text-muted-foreground">{t(($) => $.collab.section.setup.host.note)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => open(SERVER_GUIDE)}>
          <ExternalLink aria-hidden />
          {t(($) => $.collab.section.setup.host.guide)}
        </Button>
        <span className="text-xs text-muted-foreground">{t(($) => $.collab.section.setup.host.guideHint)}</span>
      </div>
    </div>
  );
}

export function CollaborationSetupGuide({ onAddServer }: Readonly<{ onAddServer: () => void }>) {
  const { t } = useTranslation(["collab"]);
  const [path, setPath] = useState<SetupPath>("join");
  const paths: { id: SetupPath; name: string; hint: string }[] = [
    { id: "join", name: t(($) => $.collab.section.setup.paths.join.name), hint: t(($) => $.collab.section.setup.paths.join.hint) },
    { id: "local", name: t(($) => $.collab.section.setup.paths.local.name), hint: t(($) => $.collab.section.setup.paths.local.hint) },
    { id: "host", name: t(($) => $.collab.section.setup.paths.host.name), hint: t(($) => $.collab.section.setup.paths.host.hint) },
  ];
  const addText = {
    join: t(($) => $.collab.section.setup.stepAdd.join),
    local: t(($) => $.collab.section.setup.stepAdd.local, { address: LOCAL_ADDRESS }),
    host: t(($) => $.collab.section.setup.stepAdd.host),
  }[path];
  const next = {
    join: { title: t(($) => $.collab.section.setup.stepNext.join.title), body: t(($) => $.collab.section.setup.stepNext.join.body) },
    local: { title: t(($) => $.collab.section.setup.stepNext.local.title), body: t(($) => $.collab.section.setup.stepNext.local.body) },
    host: { title: t(($) => $.collab.section.setup.stepNext.host.title), body: t(($) => $.collab.section.setup.stepNext.host.body) },
  }[path];
  return (
    <section data-testid="collab-setup-guide" aria-labelledby="collab-setup-title" className="space-y-5 rounded-lg border bg-card p-4">
      <div className="space-y-1">
        <h3 id="collab-setup-title" className="text-sm font-medium">
          {t(($) => $.collab.section.setup.title)}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">{t(($) => $.collab.section.setup.intro)}</p>
      </div>
      <ol className="space-y-0">
        <Step number={1} title={t(($) => $.collab.section.setup.stepGet.title)} hint={t(($) => $.collab.section.setup.stepGet.hint)}>
          <div role="radiogroup" aria-label={t(($) => $.collab.section.setup.stepGet.title)} className="grid gap-2 sm:grid-cols-3">
            {paths.map((entry) => {
              const Icon = PATH_ICONS[entry.id];
              const selected = entry.id === path;
              return (
                <div key={entry.id} className="relative">
                  <TileButton
                    role="radio"
                    aria-checked={selected}
                    data-testid={`collab-setup-path-${entry.id}`}
                    icon={<Icon aria-hidden className="size-4" />}
                    name={entry.name}
                    hint={entry.hint}
                    onClick={() => setPath(entry.id)}
                    className={cn(
                      "h-full w-full justify-start gap-2 whitespace-normal [&_span]:whitespace-normal",
                      selected && cn(SELECTED_BORDER, "bg-primary/5"),
                    )}
                  />
                  {selected ? <CheckBadge className="absolute right-2 top-2" /> : null}
                </div>
              );
            })}
          </div>
          <PathDetails path={path} />
        </Step>
        <Step number={2} title={t(($) => $.collab.section.setup.stepAdd.title)}>
          <p className="text-xs leading-relaxed text-muted-foreground">{addText}</p>
          <Button type="button" size="sm" onClick={onAddServer} data-testid="collab-setup-add">
            <Plus aria-hidden />
            {t(($) => $.collab.section.servers.add)}
          </Button>
        </Step>
        <Step number={3} title={next.title} last>
          <p className="text-xs leading-relaxed text-muted-foreground">{next.body}</p>
        </Step>
      </ol>
    </section>
  );
}
