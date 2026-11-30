import { db, handle, json } from '../_shared/http.ts';
import { pts, validate } from './game.ts';

const PER_IP_PER_MIN = 20;

async function sha256(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

handle(async (req, userId) => {
  let body: { day?: unknown; res?: unknown; late?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const late = body.late === true;
  const err = validate(body.day, body.res);
  if (err) return json({ error: err }, 422);
  const res = body.res as [string, number, number][];

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
  const ipHash = await sha256(ip + (Deno.env.get('IP_SALT') ?? ''));
  const { count } = await db.from('scores').select('id', { count: 'exact', head: true }).eq('ip_hash', ipHash).gte('created_at', new Date(Date.now() - 60_000).toISOString());
  if ((count ?? 0) >= PER_IP_PER_MIN) return json({ error: 'slow down' }, 429);

  const score = res.reduce((s, r) => s + pts(r), 0); // never trust a client-sent score
  const { error } = await db.from('scores').upsert({ day: body.day, user_id: userId, score, answers: res, late, ip_hash: ipHash }, { onConflict: 'day,user_id', ignoreDuplicates: true });
  if (error) throw error;
  return json({ ok: true, score });
});
