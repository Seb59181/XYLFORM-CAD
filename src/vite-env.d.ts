/// <reference types="vite/client" />

declare module 'libredwg-wasm?url' {
  const url: string;
  export default url;
}

interface ImportMetaEnv {
  /** Version de l'application (package.json), posée par vite.config.ts. */
  readonly VITE_APP_VERSION: string;
}

declare module '*/xydwg.mjs' {
  const create: (opts?: Record<string, unknown>) => Promise<unknown>;
  export default create;
}
