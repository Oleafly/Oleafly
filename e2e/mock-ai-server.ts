import { createServer, type Server } from "node:http";

export interface MockToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface MockAiServer {
  url: string;
  close: () => Promise<void>;
  setReply: (text: string) => void;
  setStreamDelay: (milliseconds: number) => void;
  setToolCall: (call: (MockToolCall & { then: string }) | null) => void;
  setToolCalls: (calls: readonly MockToolCall[], then?: string) => void;
  requestCount: () => number;
  requestBodies: () => string[];
  resetRequests: () => void;
}

export async function startMockAiServer(): Promise<MockAiServer> {
  let reply = "MOCKREPLY";
  let streamDelay = 0;
  let toolCalls: readonly MockToolCall[] = [];
  let afterTools: string | undefined;
  let requests = 0;
  let bodies: string[] = [];

  const server: Server = createServer((req, res) => {
    const url = req.url || "";
    // The webview fetches this cross-origin (app is served from localhost:1420),
    // so browser CORS applies. Real Ollama sends permissive CORS by default;
    // mirror that or every request is blocked before it reaches the handler.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Model listing (native Ollama + OpenAI shapes), in case the UI probes it.
    if (req.method === "GET" && url.startsWith("/api/tags")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "llama3.2" }, { name: "llava" }] }));
      return;
    }
    // Older Ollama versions list no capabilities in /api/tags, so the app
    // asks /api/show per model to learn which ones read images.
    if (req.method === "POST" && url.startsWith("/api/show")) {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        let name = "";
        try {
          name = String((JSON.parse(body) as { model?: unknown }).model ?? "");
        } catch {
          name = "";
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            capabilities: name === "llava" ? ["completion", "vision"] : ["completion"],
          }),
        );
      });
      return;
    }
    if (req.method === "GET" && url.startsWith("/v1/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        object: "list",
        data: [
          { id: "llama3.2", object: "model" },
          { id: "llava", object: "model" },
        ],
      }));
      return;
    }

    if (req.method === "POST" && url.startsWith("/v1/chat/completions")) {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        requests++;
        bodies.push(body);
        const hasToolResult = /"role"\s*:\s*"tool"/.test(body);
        // generateText (single-shot, e.g. image-to-LaTeX) posts stream:false and
        // expects a plain JSON completion instead of SSE.
        if (!/"stream"\s*:\s*true/.test(body)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: "chatcmpl-mock",
              object: "chat.completion",
              model: "llama3.2",
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: reply },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 13, completion_tokens: 9, total_tokens: 22 },
            }),
          );
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        const id = "chatcmpl-mock";
        const model = "llama3.2";
        const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        const chunk = (delta: unknown, finish: string | null = null, usage?: unknown) =>
          send({
            id,
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta, finish_reason: finish }],
            ...(usage ? { usage } : {}),
          });

        chunk({ role: "assistant" });
        if (streamDelay > 0) {
          await new Promise((resolve) => setTimeout(resolve, streamDelay));
        }

        // OpenAI streams usage as a FINAL chunk with empty choices (the shape
        // the AI SDK's `include_usage` path reads); emit it that way.
        const usage = (u: { p: number; c: number }) =>
          send({
            id,
            object: "chat.completion.chunk",
            model,
            choices: [],
            usage: { prompt_tokens: u.p, completion_tokens: u.c, total_tokens: u.p + u.c },
          });

        const answered = hasToolResult && afterTools !== undefined;
        if (toolCalls.length > 0 && !answered) {
          chunk({
            tool_calls: toolCalls.map((call, index) => ({
              index,
              id: `call_mock_${requests}_${index}`,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            })),
          });
          chunk({}, "tool_calls");
          usage({ p: 11, c: 7 });
        } else {
          const text = afterTools ?? reply;
          for (const piece of text.match(/[\s\S]{1,4}/g) ?? [text]) {
            chunk({ content: piece });
          }
          chunk({}, "stop");
          usage({ p: 13, c: 9 });
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(() => r())),
    setReply: (t) => {
      reply = t;
    },
    setStreamDelay: (milliseconds) => {
      streamDelay = milliseconds;
    },
    setToolCall: (call) => {
      toolCalls = call ? [call] : [];
      afterTools = call?.then;
    },
    setToolCalls: (calls, then) => {
      toolCalls = calls;
      afterTools = then;
    },
    requestCount: () => requests,
    requestBodies: () => [...bodies],
    resetRequests: () => {
      requests = 0;
      bodies = [];
    },
  };
}
