import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { createClient, Session, User } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { addDays, Answer, DayKey, History, mergeHistory, pickTasks, POOL, sampleWorld, scoreOf, SkillId, today, World } from '@/engine';
import { Account, getState, Pending, setState } from './store';

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const online = !!(URL && KEY);
const SYNC_WINDOW_DAYS = 15; // matches the server's validate() window

/** One client for auth + table reads. Session persists in AsyncStorage (localStorage on web). */
export const supabase = online ? createClient(URL!, KEY!, { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, flowType: 'pkce', detectSessionInUrl: Platform.OS === 'web' } }) : null;
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', s => (s === 'active' ? supabase.auth.startAutoRefresh() : supabase.auth.stopAutoRefresh()));
}

const toAccount = (u: User | null | undefined): Account | null =>
  u ? { id: u.id, anonymous: !!u.is_anonymous, email: u.email || undefined, providers: (u.identities ?? []).map(i => i.provider) } : null;
supabase?.auth.onAuthStateChange((_e, session) => setState({ account: toAccount(session?.user) }));

/** Existing session, or a silent guest account. Null when offline or anonymous sign-ins are off. */
async function ensureSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session;
  const { data: anon, error } = await supabase.auth.signInAnonymously();
  return error ? null : anon.session;
}

export async function call(path: string, init: RequestInit = {}, tries = 3): Promise<Response> {
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  // Publishable key goes in `apikey`; the player's JWT (when signed in) is the Bearer token.
  const headers = { apikey: KEY ?? '', 'content-type': 'application/json', ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) };
  for (let i = 0; ; i++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`${URL}${path}`, { ...init, headers, signal: ctl.signal });
      if (r.status < 500 && r.status !== 429) return r; // 4xx is final, don't hammer
      if (i >= tries - 1) return r;
    } catch (e) { if (i >= tries - 1) throw e; } finally { clearTimeout(t); }
    await new Promise(res => setTimeout(res, 500 * 2 ** i + Math.random() * 300)); // exponential backoff + jitter
  }
}

/** Queue then flush; the server keeps the first play per (day, player), so retrying is safe. */
export async function submit(p: Pending) {
  setState({ pending: [...getState().pending.filter(x => x.day !== p.day), p] });
  await flushPending();
}
export async function flushPending() {
  if (!(await ensureSession())) return;
  for (const p of getState().pending) {
    try {
      const r = await call('/functions/v1/submit-score', { method: 'POST', body: JSON.stringify(p) });
      if (r.status === 401) return; // session problem: keep the queue, retry after sign-in
      if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) setState({ pending: getState().pending.filter(x => x !== p) });
    } catch { return; } // offline: try again next launch
  }
}

/** Pull this player's history from the server, merge it with the phone's, upload what the server lacks. */
export async function sync() {
  if (!supabase || !(await ensureSession())) return;
  const { data, error } = await supabase.from('scores').select('day, answers, late').gte('day', addDays(today(), -400));
  if (!error && data) {
    const remote: History = {};
    for (const row of data) {
      const res = row.answers as Answer[];
      remote[row.day] = { score: scoreOf(res), res, tasks: pickTasks(row.day), late: row.late };
    }
    const st = getState(), { merged, toUpload } = mergeHistory(st.history, remote), oldest = addDays(today(), -SYNC_WINDOW_DAYS);
    const queued = new Set(st.pending.map(p => p.day));
    const fresh = toUpload.filter(d => d >= oldest && !queued.has(d)).map(d => ({ day: d, tasks: merged[d].tasks as SkillId[], res: merged[d].res, late: merged[d].late }));
    setState({ history: merged, pending: [...st.pending, ...fresh] });
  }
  await flushPending();
}

/* ---------- accounts ---------- */
export type Provider = 'google' | 'apple';
type Err = string | null; // Supabase error code, or null on success

/** Browser OAuth with PKCE. link=true attaches the provider to the current guest; false signs into that provider's existing account. */
async function oauth(provider: Provider, link: boolean): Promise<Err> {
  const web = Platform.OS === 'web', redirectTo = web ? window.location.origin : Linking.createURL('auth');
  const opts = { provider, options: { redirectTo, skipBrowserRedirect: !web } };
  const { data, error } = link ? await supabase!.auth.linkIdentity(opts) : await supabase!.auth.signInWithOAuth(opts);
  if (error) return error.code ?? 'failed';
  if (web) return null; // page leaves and comes back; detectSessionInUrl finishes the sign-in
  const res = await WebBrowser.openAuthSessionAsync(data.url!, redirectTo);
  if (res.type !== 'success') return 'cancelled';
  const u = new URL(res.url), params = new URLSearchParams(u.hash.slice(1));
  u.searchParams.forEach((v: string, k: string) => params.set(k, v));
  if (params.get('error_code')) return params.get('error_code');
  const code = params.get('code');
  if (!code) return 'failed';
  const { error: e } = await supabase!.auth.exchangeCodeForSession(code);
  return e ? e.code ?? 'failed' : null;
}

/** Native Sign in with Apple (iOS). One Apple sheet: link to the guest, or switch to the account that already owns this Apple ID. */
async function appleNative(): Promise<Err> {
  const cred = await AppleAuthentication.signInAsync({ requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL] });
  if (!cred.identityToken) return 'failed';
  const args = { provider: 'apple' as const, token: cred.identityToken };
  const linked = await supabase!.auth.linkIdentity(args);
  if (linked.error?.code !== 'identity_already_exists') return linked.error ? linked.error.code ?? 'failed' : null;
  const { error } = await supabase!.auth.signInWithIdToken(args);
  return error ? error.code ?? 'failed' : null;
}

/** "Save your progress": keep the guest's history under a Google/Apple login. If that login already has an account, switch to it and carry this phone's days over. */
export async function signIn(provider: Provider): Promise<Err> {
  if (!supabase) return 'offline';
  await ensureSession();
  try {
    let err = provider === 'apple' && Platform.OS === 'ios' ? await appleNative() : await oauth(provider, true);
    // shortcut: on web the existing-account case needs a second click; handle the callback error before launching the web build widely.
    if (err === 'identity_already_exists' && Platform.OS !== 'web') err = await oauth(provider, false);
    if (!err) await sync(); // merges this phone's days into whichever account is now signed in
    return err === 'cancelled' ? null : err;
  } catch (e) {
    return (e as { code?: string }).code === 'ERR_REQUEST_CANCELED' ? null : 'failed';
  }
}

/** Sign out of a linked account; the phone starts fresh as a new guest. */
export async function signOut(scope: 'global' | 'local' = 'global') {
  await supabase?.auth.signOut({ scope }).catch(() => {});
  setState({ history: {}, drills: [], pending: [] });
  await sync();
}

/** Erase the account and every score on the server (App Store 5.1.1(v)), then start fresh. */
export async function deleteAccount(): Promise<Err> {
  try {
    const r = await call('/functions/v1/delete-account', { method: 'POST' });
    if (!r.ok) return 'failed';
  } catch { return 'offline'; }
  await signOut('local'); // the user no longer exists server-side
  return null;
}

const cache = new Map<DayKey, World>();
async function fetchWorld(day: DayKey): Promise<World> {
  const fallback = sampleWorld(day);
  if (!online) return fallback;
  try {
    const r = await call(`/rest/v1/day_stats?day=eq.${day}&select=players,mean,sd,skill`, {}, 2);
    const [row] = r.ok ? await r.json() : [];
    if (!row || row.players < 20) return fallback; // too few players for a meaningful curve
    const skill = { ...fallback.skill };
    for (const id of POOL) if (row.skill?.[id]) skill[id] = { acc: Number(row.skill[id].acc), ms: Number(row.skill[id].ms) || fallback.skill[id].ms };
    return { players: row.players, mean: row.mean, sd: Math.max(60, row.sd), skill, sample: false };
  } catch { return fallback; }
}
export function useWorld(day: DayKey) {
  const [w, setW] = useState<World>(() => cache.get(day) ?? sampleWorld(day));
  useEffect(() => {
    let live = true;
    if (!cache.has(day)) fetchWorld(day).then(x => { if (!x.sample) cache.set(day, x); if (live) setW(x); });
    return () => { live = false; };
  }, [day]);
  return w;
}
