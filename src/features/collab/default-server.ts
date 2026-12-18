import { collabServerProbe } from "@/lib/tauri-collab";
import { sameServer } from "./links/app-link";

export const OLEAFLY_SERVER = { name: "Oleafly", url: "https://collab.oleafly.com" } as const;

const ANSWER_WAIT_MS = 2500;

export async function oleaflyServerAnswers(): Promise<boolean> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<boolean>((resolve) => {
    deadline = setTimeout(() => resolve(false), ANSWER_WAIT_MS);
  });
  try {
    return await Promise.race([collabServerProbe(OLEAFLY_SERVER.url).then(() => true), tooLate]);
  } catch {
    return false;
  } finally {
    clearTimeout(deadline);
  }
}

export function hasOleaflyServer(servers: readonly { url: string }[]): boolean {
  return servers.some((entry) => sameServer(entry.url, OLEAFLY_SERVER.url));
}
