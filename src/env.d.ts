/// <reference types="vite/client" />

declare module '*?url' {
  const src: string;
  export default src;
}

declare var __APP_VERSION__: string;
