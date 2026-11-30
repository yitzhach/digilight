// tools.ts — the hosted MCP server's tools (docs/phase-8.md section 3): Phase 7's list and words,
// minus undo, each taking the photo (photoUrl or photoBase64) and the document, and giving back
// the new document with its usual values and warnings. Nothing is kept between calls. The list is
// the local one's (a tool added there comes here too), minus undo and measure_relief (D-083).

import { LOOKS } from 'core';
import { INSTRUCTIONS as LOCAL, TOOLS as LOCAL_TOOLS } from '../../mcp/src/tools.ts';
import type { Result } from '../../mcp/src/session.ts';
import { b64, fetchPhoto, openHosted, wantsTexture, type Hosted } from './hosted.ts';
import { makePicture } from './picture.ts';

type Args = Record<string, unknown>;
export interface Content { type: 'text'; text: string }
export interface ImageContent { type: 'image'; data: string; mimeType: string }
export interface ToolReply { content: (Content | ImageContent)[]; structuredContent?: Record<string, unknown>; isError?: boolean }

const PHOTO = {
  photoUrl: { type: 'string', description: 'the photo (JPEG or PNG, up to 25 MB and 40 MP) at an https address' },
  photoBase64: { type: 'string', description: 'or the photo file itself, base64' },
  document: { type: 'object', description: 'the document the last call gave back (left out: the photo as taken); settings from get_settings or an export record also go on' },
};
const KEYS = new Set(Object.keys(PHOTO));

export const INSTRUCTIONS = `${LOCAL.split('\n\nThe loop:')[0]}

This is the hosted DigiLight: it keeps nothing between calls. Every tool but list_looks takes the photo (photoUrl, an https address, or photoBase64) and the document the last call gave back, and gives back the new document as JSON (in its last text and in structuredContent.document). Keep the documents: going back is sending an earlier one (there is no undo). The document opens in the DigiLight app as it is.

The loop:
1. open_image with the photo: its size and a starting document.
2. list_looks, then apply_look for a starting point. A strength under 1 keeps more of the photo's own light.
3. render_preview (1,024 px wide unless asked) and read its numbers: the shares of blown (luma 250 and over) and crushed (5 and under) pixels against the photo's, luma percentiles, and warnings in words. Look at the picture too.
4. Adjust: set_settings by path (describe_settings lists every path with its range and default), add_light, update_light, remove_light, set_relief for texture. Each change says what changed and warns of blown whites or crushed darks.
5. compare shows two states side by side with their difference: 'photo' (as taken), 'current', or settings from get_settings.
6. export_image gives the picture (PNG) and its record.
reset goes back to the photo as taken.

Sizes: photos up to 2,048 px on the long side are worked at their own size, the app's exact pixels; a larger one is worked from a copy of that size, close to the app's picture. With Texture on, the limit is 1,024 px, and its maps are built on every call that renders (about 5 s): adjust with the light alone, then add Texture. Texture here is 'estimated' (from this photo); a measured Texture (True Relief, from side-lit photos) needs DigiLight on a computer: a document with one is kept as it is, but cannot render here. For full size, use DigiLight on a computer.
${LOCAL.slice(LOCAL.indexOf('\nPlaces on the picture:'))}`;

interface Tool {
  name: string; title: string; description: string; readOnly?: boolean;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  /** The call renders: a measured Texture is refused. */
  renders?: boolean; photo?: false;
  run: (h: Hosted | null, a: Args) => Promise<{ result: Result; doc?: boolean }>;
}

const base = (name: string) => LOCAL_TOOLS.find((t) => t.name === name)!;
const own = (a: Args): Args => Object.fromEntries(Object.entries(a).filter(([k]) => !KEYS.has(k)));
const local = (name: string, extra: Partial<Tool> = {}): Tool => {
  const t = base(name);
  return {
    name, title: t.title, description: t.description, ...(t.readOnly ? { readOnly: true } : {}),
    inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...PHOTO } },
    run: async (h, a) => ({ result: await t.run(h!.session, own(a), () => undefined), doc: !t.readOnly }),
    ...extra,
  };
};
const reliefMode = (name: string, a: Args): boolean =>
  (name === 'set_relief' && a.mode !== undefined) || (name === 'set_settings' && !!a.values && typeof a.values === 'object' && 'relief.mode' in (a.values as object)) || name === 'reset';

const OWN: Record<string, Tool> = {
  open_image: { name: 'open_image', title: 'Open a photo', description: 'Checks the photo (JPEG or PNG, up to 25 MB and 40 MP; turned upright by its EXIF) and gives its size, colour space, SHA-256 and a starting document: the photo as photographed, or the document given moved onto it. Every other tool takes the same photo and the document.',
    inputSchema: { type: 'object', properties: { ...PHOTO }, additionalProperties: false },
    run: async (h, a) => {
      const d = h!.session.cmd.getDoc();
      return { result: { text: `${h!.openText}${a.document ? `\nThe document given is on: ${d.lights.length} lights, Texture ${d.relief.mode}${h!.keepMeasured ? ' (measured, kept as given)' : ''}.` : ''}` }, doc: true };
    } },
  list_looks: { ...local('list_looks'), photo: false, inputSchema: base('list_looks').inputSchema,
    run: async () => ({ result: { text: LOOKS.map((l) => `${l.id}: ${l.label}`).join('\n') } }) },
  render_preview: local('render_preview', { renders: true }),
  compare: local('compare', { renders: true }),
  export_image: { name: 'export_image', title: 'Export the picture', renders: true, readOnly: true, description: 'Renders at the working size (or a width) and gives the picture as PNG with its record (JSON: the document, the SHA-256 of the photo file, of its decoded pixels, of the picture\'s pixels and of the PNG).',
    inputSchema: { type: 'object', properties: { width: { type: 'integer', minimum: 1 }, ...PHOTO }, additionalProperties: false },
    run: async (h, a) => {
      const m = await makePicture(h!, typeof a.width === 'number' ? a.width : undefined);
      return { result: { text: `Picture ${m.record.picture.width} x ${m.record.picture.height} px, PNG; pixels SHA-256 ${m.record.picture.pixelsSha256}.\n${m.warnings.length ? `Warnings:\n- ${m.warnings.join('\n- ')}` : 'Warnings: none'}\nRecord:\n${JSON.stringify(m.record)}`, pictures: [{ data: m.png, mimeType: 'image/png' }] } };
    } },
};
const LEFT_OUT = new Set(['undo', 'measure_relief']);

export const TOOLS: Tool[] = LOCAL_TOOLS.filter((t) => !LEFT_OUT.has(t.name)).map((t) => OWN[t.name] ?? local(t.name));

/** One tool call: the photo opened, the tool run, the document back. */
export async function callTool(name: unknown, args: Args): Promise<ToolReply> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: 'text', text: `No tool "${String(name)}". The tools are ${TOOLS.map((t) => t.name).join(', ')}.` }], isError: true };
  try {
    let h: Hosted | null = null;
    if (tool.photo !== false) {
      h = await openHosted({ photo: await fetchPhoto(args), document: args.document, renders: !!tool.renders, texture: wantsTexture(args) });
    }
    const was = !!h?.keepMeasured;
    if (h && reliefMode(tool.name, args)) h.keepMeasured = false;
    const { result, doc } = await tool.run(h, args);
    const now = h?.document().relief.mode, left = was && now !== 'measured' ? `Texture: relief.mode "measured" -> "${now}".\n` : '';
    const list = (h?.notes ?? []).filter((n) => !left || !n.startsWith('The measured Texture is kept'));
    const notes = list.length && tool.name !== 'export_image' ? `\nNotes:\n- ${list.join('\n- ')}` : '';
    const content: ToolReply['content'] = [{ type: 'text', text: left + result.text + notes }];
    for (const p of result.pictures ?? []) content.push({ type: 'image', data: b64(p.data), mimeType: p.mimeType });
    if (!h || !doc) return { content };
    const document = h.document();
    content.push({ type: 'text', text: `Document (send it with the next call):\n${JSON.stringify(document)}` });
    return { content, structuredContent: { document } };
  } catch (e) {
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}
