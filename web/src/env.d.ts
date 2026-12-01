// Set by vite.config.js from package.json.
declare const __TP_VERSION__: string;
declare const __TP_REPO__: string;
// Vite handles CSS imports.
declare module '*.css';
// Vite turns `?url` imports into the asset's address.
declare module '*?url' {
  const url: string;
  export default url;
}
// proj4 ships no types; tracepoint uses only proj4(from, to).forward([x, y]).
declare module 'proj4' {
  interface Converter { forward(p: [number, number]): [number, number]; inverse(p: [number, number]): [number, number] }
  export default function proj4(from: string, to: string): Converter;
}
