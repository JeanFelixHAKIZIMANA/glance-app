import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { Answer, DayKey, History, Mode, SetRecord, SkillId } from '@/engine';

export type Prefs = { am: boolean; pm: boolean; unlocked: boolean };
export type Pending = { day: DayKey; tasks: SkillId[]; res: Answer[]; late: boolean };
export type Account = { id: string; anonymous: boolean; email?: string; providers: string[] };
type Saved = { history: History; drills: Answer[][]; prefs: Prefs; pending: Pending[] };
type State = Saved & { ready: boolean; account: Account | null; last?: { rec: SetRecord; day: DayKey; mode: Mode } };

const KEY = 'glance-v1';
let state: State = { history: {}, drills: [], prefs: { am: true, pm: true, unlocked: false }, pending: [], ready: false, account: null };
const subs = new Set<() => void>();

export const getState = () => state;
export function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  subs.forEach(f => f());
  const { history, drills, prefs, pending } = state;
  AsyncStorage.setItem(KEY, JSON.stringify({ history, drills, prefs, pending })).catch(() => {});
}
export async function loadStore() {
  let saved: Partial<Saved> = {};
  try { saved = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}'); } catch {}
  const { history = {}, drills = [], prefs = state.prefs, pending = [] } = saved; // ignore retired fields (deviceId)
  setState({ history, drills, prefs, pending: pending.map(p => ({ ...p, late: !!p.late })), ready: true });
}
export const useStore = () => useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, getState, getState);
