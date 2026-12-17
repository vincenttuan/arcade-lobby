# Arcade transfer contract v1

Games: `small-mary`, `golden-poker-5pk`, `golden-poker-7pk`. Virtual points only, positive safe integers 1..100000 per transfer. No fees or automatic account creation. Sender must finish/collect the current game first. Existing accounts, Google identities and balances remain in their original projects.

## Public transport

POST to the existing Small Mary Apps Script `/exec`, JSON body via `Content-Type: text/plain;charset=UTF-8`:

`{idToken, command:{action,args}, targetIdToken?}`.

`idToken` belongs to `args.sourceGame`. Verify with that game's configured Google API key and check issuer, audience, subject, expiry, Google provider, verified email and disabled user. Derive sender UID from verified identity only. Never log/store tokens. `targetIdToken` is required only when sending to one's own account in another game; verify it against `targetGame`, compare verified Google provider rawId and require its UID to match targetUid. Never assume Firebase UIDs match across projects.

Actions (strict argument allowlists):

- `arcadeSearch`: `{sourceGame,targetGame,query,offset}`. query max40 chars; offset multiple20, 0..100000. Returns `{players:[{uid,name,photoURL}],offset,hasMore}`. Authenticated public directory only; no email/balance/private state. Exclude exact sender game+UID, not all equal UID strings across projects.
- `arcadeTransfer`: `{sourceGame,targetGame,targetUid,recipientMode,amount,sourceRevision,requestId}`. recipientMode `self` or `other`; requestId UUID string; sourceRevision nonnegative safe integer. Derive sourceUid from token; target account must exist and be valid. Return a receipt as below.
- `arcadeStatus`: `{sourceGame,requestId}`. Only the verified sender may query. Returns receipt, or `{status:'not-found',requestId}`. Not-found is not permission to issue a replacement transfer: retry the same immutable request.
- `arcadeHistory`: `{sourceGame}`. Returns `{transfers:[receipt...]}` latest20 incoming/outgoing involving this exact game and verified UID. No other user's private history.

Envelope `{ok:true,data}` or `{ok:false,error:{code,message}}`. Transfer errors after a valid request's identity/fingerprint is bound must persist a terminal `rejected` journal when it is certain no debit can occur. Ambiguous network/write responses remain pending. Repeated requestId with changed fields must reject without modifying the original journal.

Receipt: `{id,requestId,status,sourceGame,sourceUid,sourceName,targetGame,targetUid,targetName,amount,at,completedAt?,message?,code?}`. status `pending`, `completed`, or `rejected`. UI only announces success for `completed`; pending remains recoverable across close/reload and uses the SAME requestId. History can include direction `sent`/`received`.

## Coordinator and persistence

Run in Small Mary's existing ScriptLock, including retry worker, to serialize against Mary game/admin/gift writes. Every canonical writer also uses an ETag captured when reading its planning snapshot: ordinary Mary/poker game actions use account CAS; rare legacy Mary gift/admin batches use a root snapshot and conditional root PUT to preserve their all-or-nothing behavior. A lock alone cannot fence a remote write that commits after its HTTP call timed out. No expanded browser database write permissions.

Before money moves, create the immutable journal with an ETag CAS from a missing-record snapshot. Its indexed `nextAttemptAt` field is the authoritative pending queue, so journal creation and discoverability are atomic. Subsequent journal updates and each account's bounded history use CAS too; delayed create/finish/heartbeat requests must not overwrite a newer state or resurrect a terminal request. The worker queries due journals with `startAt=0`, excluding terminal null values; history repairs complete before clearing `nextAttemptAt`. A stable safe id must include sourceGame+sourceUid+requestId, fit RTDB path syntax, and be collision-free. Immutable fingerprint includes sourceGame/sourceUid/targetGame/targetUid/recipientMode/amount/sourceRevision. Timestamp/names are server-owned and fixed by the first successful create. Two attempts with the same ID cannot select a new recipient or amount.

Debit and its permanent outgoing receipt commit in ONE source account CAS. Credit and its permanent incoming receipt commit in ONE destination account CAS. Receipts live at `record.arcadeTransfers.outgoing[id]` / `incoming[id]` and are never evicted with short game ack/audit rings. Each receipt must bind all immutable transfer fields; duplicates with mismatched fields reject. Duplicate lookup occurs before revision, balance or current phase checks, so post-commit retry succeeds even after subsequent play.

After uncertain writes, reread the authoritative receipt; do not compensate/refund based on timeout. Debit receipt must exist before credit. Destination can receive during a game without overwriting the private deck/state. After a debit, a later suspension/maintenance/phase change must not strand the already accepted transfer: delivery is idempotent and retryable. Numeric/account corruption must remain pending for repair, never silently declared completed. Persist completed only after both monetary receipts are proven. Scheduled bounded worker retries the pending index, not all player records, and repairs projections/history before removing work. New-transfer service flags do not block completion of accepted debits.

New request validation can reject stale sourceRevision, insufficient spendable credits, active source round, unavailable/invalid target, same game+same UID, suspended sender/receiver, or invalid amount. No startup/daily/refill rewards are triggered by transfer operations.

## Poker wallet bundle

Each owner produces a self-contained `server/arcade-wallet-bundle.js` with IIFE global `ArcadeWallet5PK` / `ArcadeWallet7PK`, copied by Mary into `server/arcade/`. No Apps Script endpoint globals or imports. Public methods:

- `validate(record,direction,transfer,now)` throws coded error on invalid new debit/credit. direction `outgoing` or `incoming`. `transfer` includes id/requestId/sourceGame/sourceUid/sourceName/targetGame/targetUid/targetName/recipientMode/amount/sourceRevision/at. Incoming after debit must not reject merely for a live game, later suspension or normal maintenance. Coordinator handles preflight suspended recipient check separately.
- `plan(record,transfer,direction,now)` => `{record,receipt,duplicate}`. Permanent duplicate check first. Safe integer/range checks, debit sourceRevision and ready-state check, preserve game state, revision+1 (7PK also game.revision), public snapshot, audit and transferIn/transferOut counters all in the same record. Receipt fields include immutable identity, beforeCredits, afterCredits, revision and direction.
- `projections(record,profile)` => `[{path,value,revisionField}]`, relative paths including `leaderboard/{uid}`, `auditEvents/{uid}`, `monitorPlayers/{uid}`. Profile `{uid,displayName,photoURL}`. Coordinator publishes each with its own ETag CAS, skips older revisions, and retries failures without repeating monetary writes.

Game owners update ordinary future game actions/projections to retain transfer counters and calculate balance = baseline + gameNet + daily + transferIn - transferOut. Transfer metadata in audit/public receipts may expose only that player's own transaction; never private cards or tokens. Browser clients remain unable to write balances or transfer receipts.

## Frontend integration

Root supplies `shared/arcade-transfers.js` (dependency-free UI/client): `mountArcadeTransfers({gameId,button,getState,getUser,onChanged,endpoint?,document?,storage?})`.

`getState()` => `{uid,credits,revision,canSend,reason?,enabled?}`; `getUser(gameId)` returns corresponding Firebase currentUser or null. `onChanged()` requests/reconciles latest authoritative game state (do not locally subtract/add). Mount returns `{refresh,destroy}`; invoke refresh when game/auth state changes. Existing game owns the entry button position. Module creates its own scrollable mobile dialog. Only user confirmation initiates the debit. Source account pending operation is persisted without tokens in localStorage and survives reload; status/retry remains tied to the original UID. Account switching never sends an old user's request under the new identity.

## Required validation

Test 1/100000 boundaries; zero/fraction/100001 rejected server-side; all game pairs including same game other player; own cross-game verified Google subject mismatch; no same-account same-game; insufficient balance; unfinished source game; active recipient's private game unchanged; duplicate/mutated request; debit/credit response loss; crash at each journal/write boundary; concurrent game actions/CAS conflict; long-lived replay after game ack eviction; resumption after maintenance; monitor conservation and projections; authorization/rules deny browser writes. Runtime checks use isolated backendChecks in all three projects, not real player balances. Do not claim live player transfer tested unless separately authorized and actually done.
