import { createClient } from 'npm:@supabase/supabase-js@2';

export const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
/** Service-role client: bypasses RLS, so every handler must check the caller first. */
export const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** The signed-in player (anonymous or linked), or null. JWT check is done here, not by the gateway, so CORS preflight works on web. */
export async function caller(req: Request) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  return error ? null : data.user;
}

/** Shared entry: CORS preflight, POST only, signed-in caller required. */
export function handle(fn: (req: Request, userId: string) => Promise<Response>) {
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
    const user = await caller(req);
    if (!user) return json({ error: 'sign in required' }, 401);
    try { return await fn(req, user.id); } catch (e) { console.error(e); return json({ error: 'server error' }, 500); }
  });
}
