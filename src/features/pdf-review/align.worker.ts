import "@/lib/polyfills";
import { alignWords, type AlignLine } from "./align";

interface AlignRequest {
  id: number;
  before: AlignLine[];
  after: AlignLine[];
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<AlignRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  const { id, before, after } = event.data;
  try {
    const result = alignWords(before, after);
    scope.postMessage({ id, result }, [
      result.beforeChanged.buffer,
      result.afterChanged.buffer,
      result.afterToBefore.buffer,
    ]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
