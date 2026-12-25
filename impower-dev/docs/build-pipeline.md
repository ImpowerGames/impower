# impower-dev build pipeline

Why this package has a `build.ts` instead of a plain `vite build`, and how the
dev server, the production build, workers, and deployment fit together.

## Why not stock `vite build`?

The app needs three things Vite's single-config / static-`index.html` model
doesn't cover:

1. **A multi-target build** — an SSR'd API bundle, browser page bundles, a
   service worker, and several workers built by a *different* bundler (esbuild,
   in sibling packages).
2. **Custom SSG** — inline the editor's compiled Tailwind into the page shell,
   so it's styled before JS runs. `<div id="root">` ships empty and the client
   renders the editor into it, so no control is on screen before its handlers.
3. **A Fastify-mounted dev server** — the dev server is the Fastify app with
   Vite attached as middleware, not Vite's own server.

So the Vite-native surface lives in **`vite.config.ts`** (config + plugins) and
**`build.ts`** orchestrates it. `build.ts` is the entry point for both dev
(`--watch`) and prod; `configFile: false` everywhere means Vite never
auto-loads `vite.config.ts` behind our back — `build.ts` imports the pieces it
needs explicitly.

## `vite.config.ts` — the config + plugins

- **`alias` / `dedupe`** — built from the package's `peerDependencies` via
  `resolvePkgDir(name)`, which resolves a dependency's directory in a way that's
  robust to **npm-workspace hoisting** *and* restrictive `exports` maps. (Three
  tiers: resolve `<name>/package.json`; else resolve the entry and slice back to
  `node_modules/<name>`; else walk up the `node_modules` chain. The last tier is
  what makes `@impower/impower-ui` — whose `exports` exposes neither
  `package.json` nor a main — resolvable.) `react`/`react-dom` alias to
  `preact/compat`.
- **`browserEnvDefine`** — Vite `define` entries replacing `import.meta.env.VITE_*`
  at build time. (Standard Vite; replaced an old per-module
  `var process = {...}` banner.)
- **`viteStaticallyRenderedPagesPlugin`** — the dev SSG middleware *and* dev
  worker hot-reload (below).
- **`getServiceWorkerDefine()`** — Vite `define` that injects the service-worker
  build values (`SW_VERSION` / `SW_RESOURCES` / `NODE_ENV`) as `SW_*_INJECTED`
  token literals in `sw.ts`. Replaced a `renderChunk` banner that was dead code:
  `process.env.SW_VERSION` folded to `{}.SW_VERSION` ("v1") before the banner
  applied, so the SW looked unchanged every deploy and PWA auto-update never
  fired. Tokens (not `process.env`) survive minification + dodge the fold.
- **`readEditorGlobalCss()`** — reads `normalize.css` + `theme.css` to inline
  into the SSG `<style>` block.

Asset imports use Vite's **native `?raw`** (e.g. `import css from "./x.css?raw"`);
there is no custom asset-loader plugin.

## `build.ts` — the production targets

`npm run build` runs, in order (`npm run build -- --outdir=<dir>` writes to `<dir>`
instead of `out/`, a path relative to `impower-dev`):

1. **`clean`** — wipe `out/`.
2. **`copyPublic`** — copy `src/public` → `out/public` (fonts, icons, manifest).
3. **`buildApi`** — bundle `src/api/index.ts` → `out/api/index.js` (SSR/ESM).
   The runtime image installs the remaining external packages. (Verify with
   `grep -oE "from ['\"][^.][^'\"]+" out/api/index.js | sort -u`.) See *Deployment*.
4. **`buildPages`** — bundle `src/pages/**/*.ts` browser entries → `out/public`.
5. **`expandPageComponents`** (the SSG) — for each page HTML shell: leave
   `<div id="root">` empty for the client to render, compile the editor's Tailwind
   from its entry `src/modules/spark-editor/styles/editor-tailwind.css`, which imports
   impower-ui's `style.css` and keeps tests, galleries and docs out of the class scan (via a
   transient middleware-mode Vite server hitting `editorTailwindCss?direct`), and inline `normalize + theme + Tailwind` into a
   `<style id="ssg-css">` block. Writes the styled HTML to `out/public`.
6. **`buildWorkers`** — run each sibling package's `esbuild.js` to emit the
   worker bundles, rename each to `<name>.<BUILD_ID>.js`, then build the service
   worker (with the `SW_RESOURCES` cache manifest).

## The dev server (`serve`, `--watch`)

`npm run dev` (`tsx ./build.ts --watch`) starts the Fastify app with a Vite
server mounted in middleware mode:

- Page requests hit **`viteStaticallyRenderedPagesPlugin`**, which builds the
  page with `renderDevPage` on the fly (the same empty root and Tailwind inline
  as the prod build, via `server.transformRequest`).
- `optimizeDeps.entries` points the dep scanner at the **page JS**
  (`src/pages/**/*.{js,mjs,ts}`), not the contentless HTML shells — otherwise
  Vite auto-globs the `*.html` and (on Windows) the scan aborts.
- **Worker hot-reload:** the plugin spawns each external worker's
  `esbuild.js --watch` into `out/.dev`; a `chokidar` watcher on those outputs
  sends a Vite `full-reload` when a worker rebuilds, so editing a worker (or its
  transitively-bundled engine/compiler deps) re-instantiates it without a
  dev-server restart. Worker responses are served `Cache-Control: no-store`.

`.env.development` supplies the cross-origin defaults (player at `:5173`); the
server reads `PORT` (default 8080) and binds `0.0.0.0` only under Cloud Run
(`K_SERVICE`).

## Workers

The three external workers — `sparkdown-language-server`, `opfs-workspace`,
`sparkdown-screenplay-pdf` — live in sibling packages and are bundled by their
own `esbuild.js`. In dev, `--watch` rebuilds them from file-change events
(`scripts/esbuild-watch.mjs`) rather than esbuild's `ctx.watch()`, which polls
every file of the build graph. The app loads them through
`getWorkerUrl(name, import.meta.env.BUILD_ID)` (`src/workers/workerUrl.ts`).
A production build takes one `BUILD_ID`, which is also the service worker's
cache version. `buildPages` injects it into the client, and `buildWorkers`
renames each worker to `/<name>.<BUILD_ID>.js`, so a page can only start the
workers of its own build. Development has no `BUILD_ID` and serves
`/<name>.js`. The service worker's install waits for the whole precache, so a
new build activates only once every file is cached. The language server's build
also writes the type checker, `luau-analysis.<hash>.wasm`, which the page fetches
from the root when the language server asks for it and the service worker
precaches with the rest. They're a separate bundler from Vite on purpose:
they're reusable packages with their own build, also consumed by the VS Code
extension.

## Sharing UI with the VS Code webviews

`@impower/sparkdown-document-views` (the CodeMirror editor + screenplay
preview) is consumed by **both** this app (Vite, via `@preact/preset-vite`) and
**vscode-sparkdown's webviews** (plain esbuild). When a shared component imports
`@impower/impower-ui`, the webview's esbuild has to reproduce four things Vite's
preset does for free — see `vscode-sparkdown/webviews/screenplay-webview/esbuild.js`:

1. **Resolve to source.** `conditions: ["development"]` so the package's
   `development` export condition points at TS source. Otherwise esbuild falls
   through to the `import` condition's built `dist/impower-ui.js`, which is
   gitignored and never produced by this chain.
2. **Preact JSX, build-wide.** `jsx: "automatic"` + `jsxImportSource: "preact"`.
   impower-ui `.tsx` use the automatic runtime with no `React`/`h` import; without
   this esbuild emits classic `React.createElement` and the component throws
   `ReferenceError: React is not defined` at render. Set it at the build level —
   esbuild's per-file tsconfig discovery is unreliable for this.
3. **Import via a subpath, not the barrel.** Use a per-component export
   (`@impower/impower-ui/loading-bar`), not `@impower/impower-ui/components`.
   esbuild can't tree-shake the barrel's Radix-based re-exports (its
   `sideEffects` honoring is node_modules-only, and the workspace package
   resolves to its real path under `packages/`), so the barrel would drag all of
   Radix — and its `react` imports — into the bundle.
4. **Inject scoped, preflight-free CSS.** The webview has no global Tailwind
   stylesheet. Do **not** inject `dist/impower-ui.css` — it includes Tailwind
   preflight (a global reset) that fights the CodeMirror preview's styling. A
   `?tw` esbuild loader compiles a tiny entry (`impower-ui-utilities.css` — only
   `tailwindcss/theme` + `tailwindcss/utilities`, no preflight, `@source`ing the
   rendered components) via `@tailwindcss/node`, and the webview entry injects
   the result into `<head>`.

Worker delivery in vscode-sparkdown has a related workspace gotcha: its esbuild
copy plugin must read worker/codicons dists from `../packages/<pkg>/dist` and
`../node_modules/@vscode/...` (the npm-workspaces migration hoists those deps to
the monorepo root, so the old local `./node_modules/...` paths copy nothing).

## Deployment (Cloud Run)

A **multi-stage `Dockerfile`** built from the **monorepo root** (so `npm ci`
uses the single root lockfile):

1. *builder* — `npm ci` the workspace, `npm run build --workspace=impower-dev`.
2. *runtime* — a slim `node:20-slim` with only the API bundle's external
   closure installed (`collect-runtime-deps.mjs` derives it from
   `out/api/index.js`), plus `out/`. Entry: `node out/api/index.js`.

`impower-dev.cloudbuild.yaml` builds that image, pushes to Artifact Registry,
and deploys to Cloud Run. The build passes the player origin through the
`VITE_SPARKDOWN_PLAYER_ORIGIN` build argument. The player app serves its static
`dist/` with nginx.

> **Traffic must serve "latest".** The deploy step is `gcloud run services
> update --image=…`, which creates a new revision but only migrates traffic if
> the service is set to serve the latest revision. If traffic is ever *pinned*
> to a specific revision (`spec.traffic[].revisionName` instead of
> `latestRevision: true`), new deploys build and report "deployed" but sit at
> **0% traffic** with no "Routing traffic" phase in the log — the old revision
> keeps serving. Fix and prevent recurrence with a one-time
> `gcloud run services update-traffic <service> --to-latest --region=us-central1`
> (sets `latestRevision: true`). Diagnose with
> `gcloud run services describe <service> --format="json(spec.traffic,status.latestReadyRevisionName)"`.
