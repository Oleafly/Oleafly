import { describe, expect, it } from "vitest";
import { scriptFromCommand } from "./shell-script";
import { programStep } from "./types";

const script = (command: string, language: "shell" | "powershell") => {
  const { code, args } = scriptFromCommand(programStep(command), language);
  return [code, args];
};

describe("scriptFromCommand", () => {
  it("reads values as variables, quoted for where they stand", () => {
    expect(script('texcount ${MAIN_FILE} | tee "logs/${MAIN_NAME}.txt"', "shell")).toEqual(['texcount "${OLEAFLY_MAIN_FILE}" | tee "logs/${OLEAFLY_MAIN_NAME}.txt"', ""]);
    expect(script("echo '${WORD}' | cat", "shell")).toEqual([`echo ''"\${OLEAFLY_WORD}"'' | cat`, ""]);
    expect(script('texcount ${MAIN_FILE} | Out-File "x ${MAIN_NAME}.txt"', "powershell")).toEqual(['texcount $env:OLEAFLY_MAIN_FILE | Out-File "x $($env:OLEAFLY_MAIN_NAME).txt"', ""]);
  });

  it("passes answers as arguments, each once", () => {
    expect(script("grep ${2:TODO} ${1@file} | head -n ${3|5,10|}; echo ${1}", "shell")).toEqual(['grep "${1}" "${2}" | head -n "${3}"; echo "${2}"', "${2:TODO} ${1@file} ${3|5,10|}"]);
    expect(script("sort ${1:a b} | more", "powershell")).toEqual(["sort $args[0] | more", "${1:a b}"]);
  });
});
