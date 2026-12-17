// Advisory browser backoff, shared by the three GitHub Pages paths. This is
// not an authorization check, a balance cache, or Google's remaining quota.
export const QUOTA_STORAGE_KEY = 'arcade:google-urlfetch-cooldown:v1';
export const QUOTA_MAX_WAIT_MS = 300000;

export function createQuotaGuard({ storage, now = Date.now } = {}) {
  if (storage === undefined) {
    try { storage = globalThis.localStorage; } catch { storage = null; }
  }
  let memory = null;
  function valid(record, time) {
    return record?.version === 1 && record.reason === 'google-urlfetch-daily'
      && Number.isFinite(record.at) && Number.isFinite(record.until)
      && record.until > record.at && record.until - record.at <= QUOTA_MAX_WAIT_MS
      && record.at <= time + 1000 && record.until > time;
  }
  function remainingMs() {
    const time = now();
    let saved;
    try { saved = JSON.parse(storage?.getItem(QUOTA_STORAGE_KEY) || 'null'); } catch {}
    if (valid(saved, time) && (!valid(memory, time) || saved.until > memory.until)) memory = saved;
    return valid(memory, time) ? Math.min(QUOTA_MAX_WAIT_MS, Math.ceil(memory.until - time)) : 0;
  }
  function observe(error) {
    // A project's budget, throttling, a transport timeout, or a generic 429
    // cannot establish that the shared owner's daily URL Fetch quota is gone.
    if (error?.code !== 'resource-exhausted' || error.reason !== 'google-urlfetch-daily'
      || error.scope !== 'owner' || !Number.isFinite(error.retryAfterMs) || error.retryAfterMs <= 0) return false;
    const delay = Math.min(QUOTA_MAX_WAIT_MS, Math.ceil(error.retryAfterMs));
    const remaining = remainingMs(), time = now();
    memory = { version: 1, reason: 'google-urlfetch-daily', at: time, until: time + Math.max(delay, remaining) };
    // Persist only the bounded delay, never the response, account, token or ID.
    try { storage?.setItem(QUOTA_STORAGE_KEY, JSON.stringify(memory)); } catch {}
    return true;
  }
  function assertAllowed() {
    const wait = remainingMs();
    if (wait) throw Object.assign(new Error(`Google 每日連線額度暫時用盡，請約 ${Math.ceil(wait / 1000)} 秒後再手動確認；未確認操作已保留。`), {
      code: 'resource-exhausted', reason: 'google-urlfetch-daily', scope: 'owner', retryAfterMs: wait,
    });
  }
  // There is intentionally no automatic timer, POST, sign-out, or pending-ID
  // mutation. Expiry only allows a later user action; it proves no quota reset.
  return { observe, assertAllowed, remainingMs };
}
