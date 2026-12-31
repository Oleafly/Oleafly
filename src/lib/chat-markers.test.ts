import { describe, expect, it } from "vitest";
import {
  appendMarker,
  ERRORS_LEFT_MARKER,
  isMarker,
  localizeMarkers,
  OUTPUT_LIMIT_MARKER,
  REPEATED_MARKER,
  STEP_LIMIT_MARKER,
  STOPPED_MARKER,
  TOKEN_LIMIT_MARKER,
} from "./chat-markers";

const labels = {
  stopped: "Angehalten.",
  stepLimit: "Schrittlimit erreicht.",
  tokenLimit: "Tokenlimit erreicht.",
  outputLimit: "Ausgabelimit.",
  errorsLeft: "Fehler sind übrig.",
  repeated: "Schritt wiederholt.",
};

describe("chat markers", () => {
  it("appends a marker as its own paragraph", () => {
    expect(appendMarker("Started.", STOPPED_MARKER)).toBe("Started.\n\n_Stopped._");
    expect(appendMarker("", STOPPED_MARKER)).toBe("_Stopped._");
  });

  it("shows stored markers in the reader's language", () => {
    expect(localizeMarkers("Started.\n\n_Stopped._", labels)).toBe("Started.\n\n_Angehalten._");
    expect(localizeMarkers(`x\n\n${STEP_LIMIT_MARKER}`, labels)).toBe("x\n\n_Schrittlimit erreicht._");
    expect(localizeMarkers(OUTPUT_LIMIT_MARKER, labels)).toBe("_Ausgabelimit._");
    expect(localizeMarkers(`x\n\n${TOKEN_LIMIT_MARKER}`, labels)).toBe("x\n\n_Tokenlimit erreicht._");
    expect(localizeMarkers(`x\n\n${ERRORS_LEFT_MARKER}`, labels)).toBe("x\n\n_Fehler sind übrig._");
    expect(localizeMarkers(REPEATED_MARKER, labels)).toBe("_Schritt wiederholt._");
  });

  it("leaves marker text that is part of a longer paragraph alone", () => {
    const text = "The log said _Stopped._ at line 4.";
    expect(localizeMarkers(text, labels)).toBe(text);
    expect(isMarker(text)).toBe(false);
  });

  it("knows every marker it writes", () => {
    const markers = [
      STOPPED_MARKER,
      STEP_LIMIT_MARKER,
      TOKEN_LIMIT_MARKER,
      OUTPUT_LIMIT_MARKER,
      ERRORS_LEFT_MARKER,
      REPEATED_MARKER,
    ];
    expect(markers.filter(isMarker)).toEqual(markers);
  });
});
