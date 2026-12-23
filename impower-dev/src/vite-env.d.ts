/// <reference types="vite/client" />

interface ViteTypeOptions {
  strictImportMetaEnv: unknown;
}

interface ImportMetaEnv {
  readonly VITE_SPARKDOWN_PLAYER_ORIGIN: string;
  readonly VITE_SAME_ORIGIN_PREVIEW?: string;
  readonly BUILD_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*.md?html" {
  const html: string;
  export default html;
}
