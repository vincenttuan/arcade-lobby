# Rolling usage advisory v1

User approved: notify at 1,000 recorded Google URL Fetch attempts per verified Google identity across all three games in the trailing 24 hours. Advisory only; never deny a game command or alter a balance. No extra URL Fetch for accounting or polling.

## Central owner-only Apps Script library

Library identifier `ArcadeUsage`. Public server-side method:

```js
ArcadeUsage.recordUsage({gameId, googleSubject, events: [{at, count}]})
```

`gameId` is `small-mary`, `golden-poker-5pk`, or `golden-poker-7pk`. `googleSubject` is only the rawId of providerId `google.com` in a successfully verified Google accounts:lookup result. Never accept a client-supplied identity or derive identity from an unverified JWT. Keep subject server-only; the library hashes it for its private property key and never returns it. Missing subject means statistics unavailable, not failed gameplay.

Record the actual attempt timestamp immediately before each UrlFetchApp.fetch. fetchAll contributes its array length at its dispatch timestamp; Google may not disclose the exact billed count after a partial failure. Include authentication lookup when it succeeds and identifies the caller, failed fetch attempts, CAS conflicts, projections, and actual retries. Do not count local validations, blocked cooldowns, GET health checks, editor diagnostics, or simulated tests as player activity. Authentication failures without a trusted subject remain unattributed.

One report at most per HTTP execution, after all game network calls, including the error path. Same game requestId retried in a different execution still consumes calls and must be counted again. Do not retry a library report. Release the game's own lock before calling the library. Refactor responses so final serialization occurs AFTER usage has been obtained; finally after an already-serialized return cannot add the field.

The library uses its own ScriptProperties and a short ScriptLock, shared across importing scripts (Google Library resource-scoping contract). It stores a compact, time-sorted list of the newest 1,000 attempt timestamps, grouped with counts, dropping events at or before now minus 24 hours. This is sufficient to determine the threshold and its expiry exactly for recorded events: omitted events are older than every retained event. It intentionally reports `1,000 or more` instead of inventing an exact total beyond the threshold. Delta/base36 encoding bounds each property below 9 KB. No minute/hour rounding or midnight reset.

Normal report cost: one property read and one property write, zero URL Fetch; short lock only around these operations. Never hold the lock during network work. No trigger, polling endpoint, new OAuth scope, access grant to players, or public Web App for this library. Deployment is a pinned owner-only library version. Library failure/lock contention/storage exhaustion must not replace any game result.

Every first-seen identity additionally reads the private property store once to check capacity. Above 400 KB it deletes at most 20 fully expired records. This first-seen scan and cleanup have additional Properties cost. Future-dated incoming events are rejected as unavailable instead of shifting their timestamps; valid event timestamps are preserved exactly.

Zero-URL cloud integration uses `recordDiagnosticUsage({gameId,runId,events})`, which stores only in the separate `d1:` namespace. The three consumer projects report 600, 300, and 100 synthetic attempts with the same runId and must see 600, 900, and 1000 respectively. This never changes any player's usage, account, or score.

Successful HTTP response envelope (also allowed on error responses after identity verification):

```json
{"ok":true,"state":{},"usage":{"schemaVersion":1,"status":"ok","windowMs":86400000,"limit":1000,"count":1000,"isLowerBound":true,"warning":true,"asOf":1797580000000,"nextExpiryAt":1797660000000,"warningClearsAt":1797660000000}}
```

Below the threshold `count` is exact for recorded events and `isLowerBound:false`; `warning:false` and `warningClearsAt:null`. `nextExpiryAt` is the oldest retained attempt plus 24 hours, or null if none. When saturated, `warningClearsAt` is when the oldest of the newest 1,000 attempts expires, assuming no later activity. For an unavailable report return `usage:{schemaVersion:1,status:'unavailable'}` (optional `reason` from a fixed safe allowlist); no fabricated zero, no identity, no token. Return original successful game state even if usage reporting failed. Do not place `usage` inside the existing quota breaker or mutate pending request IDs.

Platform hard termination can prevent the report from running. This is a count of recorded external-call attempts, not a full Google billing ledger. No historical backfill from revisions or rounds. No claim that totals before this release are known.

## Shared UI

Root will provide `shared/arcade-usage.js` copied unchanged. Observe top-level `usage` before dropping response metadata. Deliver late HTTP usage even if a trusted RTDB receipt already completed the command, but only to the same live account/session. Never surface a late previous account's notice.

Contract will be `createUsageNotice({container,gameId,getAccountKey,storage?})` returning `observe(usage), refresh(), destroy()`. `getAccountKey()` returns the current verified Google provider UID (`user.providerData.find(p=>p.providerId==='google.com')?.uid`), used only to namespace advisory browser storage, not for server authorization. Missing identity disables cross-tab persistence; never use a common anonymous key. Do not pass ID tokens. `refresh()` on auth change; remove/clear the previous view, never show another account's notice. Root implementation hashes the storage key and stores no raw subject.

Nonblocking compact banner below the game controls/account area, not over cards or the machine. At threshold: “近 24 小時已記錄至少 1,000 次服務連線，建議稍後再玩，讓其他玩家也能使用。” Include an estimated expiry time and “若持續操作，時間會延後”. No modal, disabled play buttons, forced signout, or punitive language.

Warnings update from the newest server response and same-account localStorage changes. No background POST when expiry is reached. Because another device may have continued playing, reaching the last snapshot's expiry must show an expired/awaiting-update state, not assert the global count is now zero. The next ordinary operation's response clears the warning if the recorded total is below threshold. If statistics are unavailable, preserve the last warning with an uncertainty message; never silently claim a reset.

Library and game integration must test exact 24-hour boundaries, >1,000 saturation, old events arriving after newer ones, mixed games/same subject, distinct subjects, failed reports preserving success, duplicated game commands consuming new attempts, no additional fetch calls, property size, auth switch, late HTTP, and no timed network requests. Cloud verification uses only synthetic identities and no UrlFetch, before game deployments.
