// env.d.ts — what the Worker's runtime gives that TypeScript's libraries do not name.
declare module '*.wasm' { const m: WebAssembly.Module; export default m; }
interface ExportedHandler<E> { fetch(req: Request, env: E): Response | Promise<Response> }
