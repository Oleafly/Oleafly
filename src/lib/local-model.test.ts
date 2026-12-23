import { describe, expect, it } from "vitest";
import { isLocalNetworkHost, isLoopbackHost, ollamaModelIsRemote, runsOnLocalModel } from "./local-model";

describe("local model hosts", () => {
  it.each([
    ["http://127.0.0.1:11434", true],
    ["http://localhost:11434/v1", true],
    ["localhost:11434", true],
    ["http://[::1]:11434", true],
    ["http://0.0.0.0:11434", true],
    ["http://127.0.0.2:11434", true],
    ["http://ollama.localhost:11434", true],
    ["http://192.168.1.9:11434", false],
    ["https://ollama.example.org", false],
    ["http://127.0.0.1.example.org", false],
    ["not a host", false],
    ["", false],
  ])("isLoopbackHost(%s) is %s", (host, loopback) => expect(isLoopbackHost(host)).toBe(loopback));

  it.each([
    ["http://localhost:13305/v1", true],
    ["http://192.168.1.9:1234/v1", true],
    ["http://10.0.0.4:8080/v1", true],
    ["http://172.20.1.2:8080/v1", true],
    ["http://169.254.3.4:8080", true],
    ["http://[fd12:3456::1]:8080", true],
    ["http://gpu-box.local:11434", true],
    ["http://nas.home.arpa:8000/v1", true],
    ["http://172.32.0.1:8080", false],
    ["http://8.8.8.8/v1", false],
    ["https://api.example.com/v1", false],
    ["https://local.example.com/v1", false],
    ["", false],
  ])("isLocalNetworkHost(%s) is %s", (host, local) => expect(isLocalNetworkHost(host)).toBe(local));

  it("knows an Ollama Cloud model by Ollama's flag or its cloud tag", () => {
    expect(ollamaModelIsRemote({ name: "shared-vl", remote: true })).toBe(true);
    expect(ollamaModelIsRemote({ name: "qwen3-vl:235b-cloud" })).toBe(true);
    expect(ollamaModelIsRemote({ name: "minimax-m2:cloud" })).toBe(true);
    expect(ollamaModelIsRemote({ name: "GPT-OSS:120B-Cloud" })).toBe(true);
    expect(ollamaModelIsRemote({ name: "qwen2.5vl:7b", remote: false })).toBe(false);
    expect(ollamaModelIsRemote({ name: "wordcloud:latest" })).toBe(false);
  });

  it("treats Ollama and custom providers on this computer or network as local", () => {
    const custom = [
      { id: "lemonade", baseURL: "http://localhost:13305/v1" },
      { id: "lab", baseURL: "http://192.168.1.20:1234/v1" },
      { id: "gateway", baseURL: "https://gateway.example.com/v1" },
    ];
    expect(runsOnLocalModel("ollama", "qwen3.5:4b", custom)).toBe(true);
    expect(runsOnLocalModel("ollama", "gpt-oss:120b-cloud", custom)).toBe(false);
    expect(runsOnLocalModel("lemonade", "Qwen3.5-4B-GGUF", custom)).toBe(true);
    expect(runsOnLocalModel("lab", "qwen", custom)).toBe(true);
    expect(runsOnLocalModel("gateway", "qwen", custom)).toBe(false);
    expect(runsOnLocalModel("anthropic", "claude-opus-5-5", custom)).toBe(false);
    expect(runsOnLocalModel("unknown", "model", custom)).toBe(false);
  });
});
