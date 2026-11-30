import * as AppleAuthentication from 'expo-apple-authentication';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { deleteAccount, Provider, signIn, signOut } from '@/lib/api';
import { useStore } from '@/lib/store';
import { Btn, Card, s, T } from './kit';
import { useColors } from './theme';

const MESSAGES: Record<string, string> = {
  provider_disabled: 'This sign-in option isn’t switched on yet.',
  manual_linking_disabled: 'Account linking isn’t switched on yet.',
  offline: 'You’re offline. Try again when you’re connected.',
};
const message = (code: string) => MESSAGES[code] ?? 'Something went wrong. Please try again.';

/** Google + Apple buttons that keep the current guest's progress. Used in Settings and on the results page. */
export function SaveProgress({ title, body }: { title: string; body: string }) {
  const c = useColors(), [busy, setBusy] = useState<Provider | null>(null), [err, setErr] = useState<string | null>(null);
  const go = async (p: Provider) => { setBusy(p); setErr(null); const e = await signIn(p); setBusy(null); if (e) setErr(message(e)); };
  return (
    <View style={{ gap: 10 }}>
      <T v="b">{title}</T>
      <T v="mut">{body}</T>
      <Btn kind="pri" label={busy === 'google' ? 'Opening Google…' : 'Continue with Google'} disabled={!!busy} onPress={() => go('google')} />
      {Platform.OS === 'ios' ? (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={c.bg === '#ffffff' ? AppleAuthentication.AppleAuthenticationButtonStyle.BLACK : AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={16} style={{ height: 54 }} onPress={() => go('apple')} />
      ) : (
        <Btn label={busy === 'apple' ? 'Opening Apple…' : 'Continue with Apple'} disabled={!!busy} onPress={() => go('apple')} />
      )}
      {err && <T v="small" style={{ color: c.acc }} accessibilityLiveRegion="polite">{err}</T>}
    </View>
  );
}

export function AccountCard() {
  const c = useColors(), { account } = useStore(), [confirm, setConfirm] = useState(false), [err, setErr] = useState<string | null>(null);
  if (!account) return <Card><T v="mut">Offline. Your progress is saved on this phone and syncs when you’re connected.</T></Card>;
  if (account.anonymous) return <Card><SaveProgress title="Playing as a guest" body="Your streak lives on this phone only. Sign in to keep it if you change or reset your phone." /></Card>;
  const via = account.providers.filter(p => p !== 'anonymous').map(p => p[0].toUpperCase() + p.slice(1)).join(' and ');
  return (
    <Card>
      <View style={s.row}><View style={{ flex: 1 }}><T>{account.email ?? 'Signed in'}</T><T v="small">Signed in with {via}. Streak and history are backed up.</T></View></View>
      <Btn label="Sign out" onPress={() => signOut()} />
      <Btn label={confirm ? 'Tap again to delete everything' : 'Delete account'} state={confirm ? 'bad' : undefined}
        onPress={async () => { if (!confirm) return setConfirm(true); const e = await deleteAccount(); setConfirm(false); if (e) setErr(message(e)); }} />
      <T v="small">Deleting removes your account and all scores from our servers. It can’t be undone.</T>
      {err && <T v="small" style={{ color: c.acc }}>{err}</T>}
    </Card>
  );
}
