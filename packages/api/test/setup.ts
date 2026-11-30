// setup.ts — the Worker's modules in Node: the JPEG decoder from its .wasm file.
import { readFileSync } from 'node:fs';
import { useJpegModule } from '../src/jpeg.ts';

useJpegModule(new WebAssembly.Module(readFileSync(new URL('../wasm/jpeg.wasm', import.meta.url))));
export const FIX = new URL('../../../fixtures/', import.meta.url).pathname;
