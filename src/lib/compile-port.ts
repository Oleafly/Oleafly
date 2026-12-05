import { type CompilePort, CompileStopped } from "@oleafly/compile-port";
import { cancelCompile, compileProject, readCompiledPdf, synctexForward, synctexInverse } from "@/lib/tauri";

export function createDesktopCompilePort(projectId: string): CompilePort {
  let running = 0;
  return {
    supports: (target) => target.engine !== "unknown",
    async compile(target) {
      if (running > 0) await cancelCompile(projectId);
      running += 1;
      try {
        const result = await compileProject(projectId, target.mainDocument);
        if (result.stopped) throw new CompileStopped();
        const pdf = result.has_pdf ? new Uint8Array(await readCompiledPdf(projectId)) : null;
        return {
          target,
          ok: result.ok,
          pdf,
          synctex: null,
          log: result.log,
          diagnostics: result.diagnostics ?? [],
          timeMs: result.compile_time_ms,
        };
      } finally {
        running -= 1;
      }
    },
    stop() {
      if (running > 0) void cancelCompile(projectId);
    },
    syncTex(output) {
      if (!output.pdf) return Promise.resolve(null);
      const main = output.target.mainDocument;
      return Promise.resolve({
        forward: (file, line) => synctexForward(projectId, main, file, line),
        inverse: (page, x, y) => synctexInverse(projectId, main, page, x, y),
        dispose: () => {},
      });
    },
  };
}
