import { clear, del, get, set } from 'idb-keyval';
import type { AnalyticsData, SessionUser } from './types';

const key = (userId: string) => `latest-analytics:${userId}`;
const sessionKey = 'latest-session';
export async function cacheAnalytics(userId: string, data: AnalyticsData) { await set(key(userId), { data, cachedAt: new Date().toISOString() }); }
export async function readCachedAnalytics(userId: string) { return get<{ data: AnalyticsData; cachedAt: string } | undefined>(key(userId)); }
export async function cacheOfflineSession(user: SessionUser | null) {
  if (user) await set(sessionKey, user);
  else await del(sessionKey);
}
export async function readOfflineSession() { return get<SessionUser | undefined>(sessionKey); }
export async function clearPrivateOfflineData() {
  await clear();
  const keys = await caches.keys();
  await Promise.all(keys.map((name) => caches.delete(name)));
}
