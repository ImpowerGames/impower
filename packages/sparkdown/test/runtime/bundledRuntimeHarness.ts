import { build, type Plugin } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type Harness = typeof import("./runtimeTestHarness");

export interface BundledRuntimeHarness {
  readonly text: string;
  readonly harness: Harness;
  remove(): void;
}

const here = dirname(fileURLToPath(import.meta.url));

const rawPlugin: Plugin = {
  name: "raw",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.slice(0, -4)),
      namespace: "raw-loader",
    }));
    b.onLoad({ filter: /.*/, namespace: "raw-loader" }, (args) => ({
      contents: readFileSync(args.path, "utf8"),
      loader: "text",
    }));
  },
};

const dirnamePlugin: Plugin = {
  name: "dirname",
  setup(b) {
    b.onLoad({ filter: /[\\/]test[\\/].*\.ts$/, namespace: "file" }, (args) => ({
      contents: readFileSync(args.path, "utf8").replaceAll("import.meta.dirname", JSON.stringify(dirname(args.path))),
      loader: "ts",
    }));
  },
};

export async function bundleRuntimeHarness(): Promise<BundledRuntimeHarness> {
  const result = await build({
    stdin: {
      contents: 'export * from "./runtimeTestHarness";',
      resolveDir: here,
      loader: "ts",
      sourcefile: "entry.ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    plugins: [rawPlugin, dirnamePlugin],
  });
  const text = result.outputFiles[0]!.text;
  const dir = mkdtempSync(join(tmpdir(), "bundled-runtime-"));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    const file = join(dir, "harness.mjs");
    writeFileSync(file, text);
    const harness = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as Harness;
    return { text, harness, remove };
  } catch (error) {
    remove();
    throw error;
  }
}
