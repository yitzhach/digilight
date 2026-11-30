// auth.ts — the key (docs/phase-8.md section 6): one secret, DIGILIGHT_API_KEY, sent as
// "Authorization: Bearer <key>". Both are hashed and compared in constant time. No secret set:
// every call is refused (it fails closed). Changing the secret revokes the old key.

export interface Env { DIGILIGHT_API_KEY?: string }

const digest = async (s: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

/** Workers have crypto.subtle.timingSafeEqual; elsewhere (tests in Node) a loop with no early exit. */
function same(a: Uint8Array, b: Uint8Array): boolean {
  const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(a, b);
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ (b[i] ?? 0);
  return d === 0;
}

/** null when the request may go on; otherwise the refusal (503 with no key set, 401 without the right key). */
export async function refuse(req: Request, env: Env): Promise<{ status: number; code: string; message: string } | null> {
  const key = env.DIGILIGHT_API_KEY;
  if (!key) return { status: 503, code: 'no_key_set', message: 'This DigiLight has no key set yet (DIGILIGHT_API_KEY), so it answers no one.' };
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
  if (!m || !same(await digest(m[1]!.trim()), await digest(key))) return { status: 401, code: 'unauthorized', message: 'Send the key as "Authorization: Bearer <key>".' };
  return null;
}
