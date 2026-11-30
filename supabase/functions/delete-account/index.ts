import { db, handle, json } from '../_shared/http.ts';

// Deleting the auth user cascades to all of their scores (scores.user_id ... on delete cascade).
// shortcut: Sign in with Apple tokens are not revoked yet; add the Apple REST revoke call when the Apple provider is configured (App Store 5.1.1(v)).
handle(async (_req, userId) => {
  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) throw error;
  return json({ ok: true });
});
