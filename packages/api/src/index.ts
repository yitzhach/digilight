// index.ts — the hosted DigiLight for AI agents, the Worker studio-digilight-api (docs/phase-8.md).
// The JPEG decoder comes in as a compiled WebAssembly module; the routes are in routes.ts.
// Nothing is stored.

import wasm from '../wasm/jpeg.wasm';
import type { Env } from './auth.ts';
import { useJpegModule } from './jpeg.ts';
import { handle } from './routes.ts';

useJpegModule(wasm);

export default { fetch: handle } satisfies ExportedHandler<Env>;
