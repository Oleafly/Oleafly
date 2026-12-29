import { fileURLToPath } from "node:url";
import type { AcpDefinition, AcpSnapshot } from "../src/lib/acp";
import { expect } from "./fixtures";
import type { Page } from "./helpers";
import { scriptValue } from "./script-value";

export function fixtureAgent(id: string, name: string, args: string[] = []): AcpDefinition {
  return {
    id,
    name,
    version: "1.0.0",
    description: "Local ACP protocol fixture",
    builtin: false,
    distribution: {
      command: { executable: process.execPath, args: [fileURLToPath(new URL("./fixtures/acp-agent.mjs", import.meta.url)), ...args] },
    },
  };
}

export async function acp<T>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return page.evaluate<T>(
    `import("/src/lib/acp.ts").then((acp) => acp[${scriptValue(method)}](${args.map((arg) => scriptValue(arg)).join(",")}))`,
  );
}

export async function idleAgent(page: Page, projectId: string, sessionId: string): Promise<void> {
  const status = async () => (await acp<AcpSnapshot>(page, "acpSnapshot", projectId, sessionId)).session.status;
  await expect.poll(status, { timeout: 30_000 }).toBe("ready");
}

export async function askAgent(page: Page, projectId: string, sessionId: string, text: string): Promise<void> {
  await idleAgent(page, projectId, sessionId);
  await acp(page, "acpPrompt", projectId, sessionId, { text, images: [], files: [], selections: [], skillId: null });
}
