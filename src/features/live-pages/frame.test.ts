import { describe, expect, it } from "vitest";
import { decodeFrame, decodeRasters, type LiveRaster } from "./frame";

function reply(head: object, pixels: number[]): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(head));
  const body = new Uint8Array(4 + json.length + pixels.length);
  new DataView(body.buffer).setUint32(0, json.length, true);
  body.set(json, 4);
  body.set(pixels, 4 + json.length);
  return body.buffer;
}

const raster = (index: number, at: [number, number] | null) => ({ index, at, width: 1, height: 1, bytes: 4 });

describe("live frames", () => {
  it("gives each page its own pixels, in order", () => {
    const frame = decodeFrame(
      reply({ published: true, pageCount: 2, rasters: [raster(0, null), raster(1, [3, 4])] }, [1, 2, 3, 4, 5, 6, 7, 8]),
    );
    expect(frame.pageCount).toBe(2);
    expect((frame.rasters as readonly LiveRaster[]).map(({ index, at, pixels }) => [index, at, [...pixels]])).toEqual([
      [0, null, [1, 2, 3, 4]],
      [1, [3, 4], [5, 6, 7, 8]],
    ]);
  });

  it("reads a reply that arrives as plain numbers", () => {
    const numbers = [...new Uint8Array(reply({ rasters: [raster(2, null)] }, [9, 8, 7, 6]))];
    expect([...(decodeRasters(numbers)[0]?.pixels ?? [])]).toEqual([9, 8, 7, 6]);
  });

  it("refuses pixels that don't fill the page", () => {
    expect(() => decodeRasters(reply({ rasters: [{ ...raster(0, null), width: 2 }] }, [1, 2, 3, 4]))).toThrow("page 0");
  });
});
