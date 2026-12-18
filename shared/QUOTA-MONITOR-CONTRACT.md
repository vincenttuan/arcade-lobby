# Quota monitor v2

This is an estimate of recorded Apps Script URL Fetch attempts, not Google's remaining-quota API. Google's consumer limit is currently 20,000/user/day. The actual Google reset boundary, other scripts, unreported failures and historical usage are unknown. Never show `available`, a midnight reset, a guaranteed remaining balance, or infer usage from scores/revisions.

## Existing consumer report

Pin the next owner-only ArcadeUsage library version (root supplies the version after cloud publication). Continue one `recordUsage({gameId,googleSubject,events,quotaExhausted})` call per doPost after all URL Fetch calls. `googleSubject` may now be null when authentication failed or rawId is unavailable. Every nonempty execution's actual attempt events count in the per-game aggregate; only verified subjects count in the existing personal 1,000-call advisory. No events means do not call the library. `quotaExhausted:true` means this execution observed an actual typed Google daily URL Fetch error; do not accept client-provided text or extend the observation on a zero-attempt cooldown request. Keep all original game results unchanged on library failure. No reporting retries.

The return is the existing personal `usage` envelope, or unavailable for an anonymous execution, plus a server-only `aggregateRecorded:boolean`. All consumer player-response allowlists MUST strip this flag. It is true only if the aggregate write for this execution succeeded, independent of the personal counter result. Mary quotaStatus must return unavailable rather than a fresh summary when this flag is not true. Aggregate statistics never enter player responses. Diagnostic player counters remain excluded from aggregate counters. Existing accounting adds no URL Fetch. Normal aggregate recording adds one Properties read and write to the existing personal-counter cost; first identities retain the existing capacity-scan cost.

## Aggregate representation and owner response

Each game has a private compact minute-bucket record, retaining the current minute and the previous 1,440 minutes. It therefore covers approximately 24 hours, including up to 59 seconds at the oldest boundary. No 1,000 truncation applies here. Safe integer/size violations return unavailable rather than resetting counts. First recording time is preserved; data are not backfilled.

`ArcadeUsage.getQuotaSummary()` is a server-only zero-UrlFetch method. It returns:

```
{schemaVersion:1,status:'ok'|'partial'|'unavailable',asOf,
 quotaLimit:20000,actualRemaining:null,referenceRemaining:number|null,
 windowMs:86400000,bucketMs:60000,completeWindow:boolean,
 recordedTotal:number|null,lastQuotaErrorAt:number|null,
 games:[{gameId,status:'ok'|'not-recorded'|'unavailable',recorded:number|null,
         trackingSince:number|null,lastRecordedAt:number|null,lastQuotaErrorAt:number|null}]}
```

`recordedTotal` sums available game records and is null if none exist. `status:partial` means at least one game is missing/corrupt. `referenceRemaining` is null until all three records exist and all tracking-start times precede the oldest retained minute boundary (a full window of collection). Afterwards it is `max(0,20000-recordedTotal)` and must still be labeled an estimate, not Google availability. Historical exhaustion is a dated observation, never a claim of current blockage or recovery. No Properties/Firebase quota remaining estimate is fabricated.

## Monitor only (Mary)

Add a separate read-only `quotaStatus` command. Validate actual Google identity with existing verifyPlayer and require isDeveloper server-side BEFORE reading library totals. Do not authorize by client identity, UI visibility, or unverified token claims. No balance changes, game revision, pending game command, maintenance bypass, RTDB writes, or new OAuth scope. Branch separately from game command validation; enforce a minimal exact payload. Preserve existing permissions for all other commands.

Count the authentication lookup for this query too. Prefer obtaining the summary after reporting the request's attempts, before final serialization. Reporting/query failures leave the last displayed snapshot with an explicit stale/unavailable message.

The monitor quota panel is global across all game tabs. It uses the verified Mary developer session and Mary's API URL, independently of the selected game. Provide a manual Update button with one in-flight request, bounded timeout, auth/session guards, and no auto-retry/timer/poll/tab-switch fetch. Existing daily quota cooldown may prevent verification: report that fresh data cannot be obtained, never bypass authentication or claim zero remaining from a generic network error. Clear private view on logout/account change. Avoid an automatic query on every reconnect or game tab change.

Show: published daily URL Fetch limit; approximate trailing-24h recorded total and each game's share; reference remaining only after complete collection; source/last update/tracking-start timestamps; the dated last Google exhaustion report if any. Say Google does not expose actual remaining/reset time and unrecorded/other-script usage is excluded. Put this aggregate panel outside player tables, with readable phone layout. No fake sample numbers in the production initial state.

## Verification

Test aggregate >1000 uncapped, minute expiry, partial/initial window null estimate, corrupt/unavailable data, cross-game sum, unknown identity counted only in aggregate, zero-attempt cooldown, anonymous denial of quotaStatus, generic player denial, developer success, session switch/late response, manual-only updates, and zero added URL Fetch from aggregation. Preserve all existing player-warning tests.

Root supplies isolated `recordDiagnosticQuota({runId,gameId,events})` and `getDiagnosticQuotaSummary({runId})` for cloud verification in a separate namespace. Never modify real aggregates for testing. Root will assign one runId and the 600/300/100 sequence after publishing the new library. No real-player actions or repeated runtime probes.
