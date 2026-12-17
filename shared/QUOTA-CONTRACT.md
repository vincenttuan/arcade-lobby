# Shared Apps Script quota handling

Reference checked 2026-12-17:
https://developers.google.com/apps-script/guides/services/quotas?hl=zh-tw

The three Web Apps execute as the same owner. Consumer URL Fetch allowance is
20,000 calls per user/day, not per game. Properties read/write allowance is 50,000
per user/day; simultaneous executions are 30 per user. Reset is 24 hours after
the first request, not necessarily midnight. Treat each external URL in fetchAll
as a request in our conservative accounting. No internal counter is Google's
authoritative remaining quota, and the owner's other scripts also consume it.

## Typed response

Only an actual Google **daily URL Fetch** exception may create this owner-wide
signal. A local budget, general resource-exhausted, HTTP 429, network timeout,
or a short-term throttle must not create it.

```json
{"code":"resource-exhausted","reason":"google-urlfetch-daily","scope":"owner","retryAfterMs":300000,"message":"Google 每日連線額度暫時用盡，未確認操作已保留，請稍後再試。"}
```

If no successful canonical result is known, return the object in `error` with
`ok:false`. If the canonical operation already committed and only a later
projection encountered the limit, return `ok:true,state,...` and the typed object
as `quota`; never misrepresent the committed operation as a failed debit.
Return the remaining cooldown instead of extending it on every rejected click.

`retryAfterMs` means defer another attempt, **not** that Google resets then.
An expired local cooldown does not demonstrate server availability. No client
must automatically POST on expiry or repeatedly poll a health endpoint.

## Frontend integration

Copy `arcade-quota.js` unchanged. Create one `createQuotaGuard()` per service.
Before a backend POST call `assertAllowed()` (also recheck after token waiting).
Call `observe(result.error)` and `observe(result.quota)` when parsing a response,
before discarding metadata into a generic Error. Copy reason/scope/retryAfterMs
onto thrown errors. A quota error must retain the original pending command.

Already-known authoritative receipts can resolve pending operations **before**
the guard. Realtime/one-off Firebase reads for receipts and normal login can
continue; they do not invoke Apps Script UrlFetch. Do not cache balances, auth,
private cards or success in the guard. No speculative refunds or new request IDs.

The three github.io paths share an origin and a bounded localStorage cooldown.
Storage failures use memory only. Cross-browser/device suppression is not claimed;
each backend also needs a bounded circuit breaker. Browser backoff is advisory
and must never be treated as a security control or global quota counter.

## Backend constraints

No URL Fetch calls may be made while a known cooldown blocks a request. Use a
short local lock only for breaker/Properties state changes; do not hold it across
network calls. Handle quota exceptions during projections too. Cache eviction
must not lose account safety. Keep canonical accounts, identity verification,
permission/suspension decisions and monetary receipts authoritative.

Use exact local VM call counters for cold, warm, conflict, duplicate, expiry,
missing-cache and ambiguous-response paths. Count successful and failed attempts.
Do not claim that projection savings after canonical commit proportionally reduce
the user's acknowledgement latency. Cloud quota recovery requires a minimal,
coordinated real backend check; doGet HTTP 200 is insufficient.
