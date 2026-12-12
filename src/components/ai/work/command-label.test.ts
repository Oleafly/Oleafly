import { describe, expect, it } from "vitest";
import { commandDisplayText, commandProgram } from "./command-label";

describe("commandProgram", () => {
  it.each([
    ["pnpm test", "pnpm"],
    ["cd app && pnpm test", "pnpm"],
    ["FOO=1 make", "make"],
    ["sudo -u me npm ci", "npm"],
    ["timeout 10 node x.js", "node"],
    ["timeout --preserve-status 10 node x.js", "node"],
    ["env -i PATH=/bin python3 run.py", "python3"],
    ["bash -lc 'pnpm test'", "pnpm"],
    ['/bin/zsh -lc "make all"', "make"],
    ['powershell -Command "Get-ChildItem"', "Get-ChildItem"],
    ["cmd /c dir", "dir"],
    ["source .venv/bin/activate && pytest -q", "pytest"],
    ["./gradlew build", "gradlew"],
    ["# build the paper\nlatexmk -pdf main.tex", "latexmk"],
    ["export CI=1; cargo test", "cargo"],
    ["git status | head", "git"],
  ])("finds %j as the program of %j", (command, program) => {
    expect(commandProgram(command)).toBe(program);
  });

  it.each([
    ["if [ -f x ]; then make; fi"],
    ["command -v node"],
    ["$EDITOR notes.md"],
    ["for f in *.tex; do wc -l $f; done"],
    [""],
    ["# only a comment"],
  ])("names no program for %j", (command) => {
    expect(commandProgram(command)).toBeNull();
  });
});

describe("commandDisplayText", () => {
  it("drops one shell wrapper whose script is its last argument", () => {
    expect(commandDisplayText("bash -lc 'pnpm test'")).toBe("pnpm test");
    expect(commandDisplayText('/bin/zsh -lc "make all"')).toBe("make all");
    expect(commandDisplayText('powershell -Command "Get-ChildItem"')).toBe("Get-ChildItem");
    expect(commandDisplayText("cmd /c dir")).toBe("dir");
  });

  it("keeps a command that is not a lone wrapper as written", () => {
    expect(commandDisplayText("  cd app && pnpm test  ")).toBe("cd app && pnpm test");
    expect(commandDisplayText("bash script.sh")).toBe("bash script.sh");
    expect(commandDisplayText("bash -lc 'pnpm test' && echo done")).toBe("bash -lc 'pnpm test' && echo done");
    expect(commandDisplayText("bash -lc 'unbalanced")).toBe("bash -lc 'unbalanced");
  });

  it("shows control characters as control pictures and leaves tabs and line breaks alone", () => {
    const esc = String.fromCodePoint(27);
    expect(commandDisplayText(`printf '${esc}[31mred'`)).toBe("printf '␛[31mred'");
    expect(commandDisplayText("printf 'a\tb\nc'")).toBe("printf 'a\tb\nc'");
    expect(commandDisplayText(`echo ${String.fromCodePoint(127)}`)).toBe("echo ␡");
  });
});
