# Shared API contract v1

JSON responses. Failures: `{error:{code,message}}`; no raw upstream errors or secrets. Authenticated routes require `Authorization: Bearer <token>`. Date-only fields use YYYY-MM-DD; server `today` uses Asia/Shanghai.

## Sessions
- POST /api/session, no auth -> `{token,user:{id,email:null,emailVerified:false}}`; isolated guest.
- GET /api/session, auth -> `{user:{id,email,emailVerified},capabilities:{inventoryV4,portionEnabled,aiConfigured,aiAvailable,aiUnavailableReason,smtpConfigured},today}`.
- DELETE /api/session revokes current token.

## Inventory extensions in 0.4.0

`inventoryV4:true` in the session and health responses enables the new operations. Authenticate all inventory requests. Use `expectedRevision` from the latest item for mutations, or explicit null for legacy rows without a revision. HTTP 409 means reload before trying again. POST actions return `{item}`.

- `POST /api/items/:id/open` accepts `{amount,expectedRevision,openedAt?,reconcile?}`. Increment openedQuantity within the remaining balance. A pre-existing multi-unit opening of unknown size requires explicit reconciliation first. The legacy no-amount action remains idempotent. Unopen accepts the displayed opening date, expectedOpenedOperationId and expectedRevision.
- `POST /api/items/:id/portion` accepts `{amount,expectedRevision}` or `{undo:true,expectedRevision}`. Amount must be positive, less than the balance and exact to at most two decimal places. Open units are consumed first. Only the last unchanged deduction can be undone.
- `POST /api/items/:id/snooze` accepts `{days,expectedRevision}`. Days are 1, 3 or 7. Zero resumes. snoozeUntil is the first eligible Shanghai day. Both channels include a due item through day +3, then every 7th day after expiry or on its due resume day.
- `POST /api/items/:id/discard` accepts `{reason?,expectedRevision}`. Allowed reasons are 忘记使用, 买多了, 包装破损, 其他 and 未说明. discardedAt identifies a discard. The compatibility field consumedAt also closes older shelf readers. Count a discard separately from consumption. Restore removes the disposition. Barcode groups may include discardedCount when positive.
- `GET /api/items/report?month=YYYY-MM` defaults to the current Shanghai month. The report object includes added, pending among added, consumed, near among consumed, discarded, forgotten by category and daysBefore. Counts measure records using current disposition and the current reminder window. Removed records are excluded.
- `POST /api/identify` also returns evidence in request order. The raw production, expiry, life and quantity labels are for review only. When a printed expiry predates production it remains pending. Saving inconsistent dates returns DATE_CONFLICT.

## Inventory
- GET /api/items -> `{items,summary:{total,soon,expired,unknown},today}`; active only, expiry first, unknown last.
- POST /api/items body `{requestId?,name,brand?,barcode?,category?,quantity?,unit?,location?,expiryDate?,expirySource?,expiryPending?,productionDate?,shelfLife?,expiryRaw?,productionRaw?,shelfLifeRaw?,quantityRaw?,storageHint?,openedAdvice?,openedAt?,imageDataUrl?,photos?}` -> 201 `{item,replayed:false}`. Optional UUID requestId is deduplicated per user; exact replay returns 200 `{item,replayed:true}`, changed payload 409 REQUEST_ID_CONFLICT. Legacy callers may omit it.
- GET /api/items/:id -> `{item}`, including retained owner-only archive records.
- GET /api/items/archive?state=consumed|discarded|removed -> `{items,today}`. Consumed excludes removed and discarded records. Sort descending by consumedAt or removedAt respectively, then descending createdAt, then ascending item ID for stable ties.
- GET /api/items/requests/:requestId -> `{item}`; 404 REQUEST_NOT_FOUND, 410 REQUEST_EXPIRED after retained record purge. Mapping tombstones prevent re-creation.
- PATCH /api/items/:id, same editable fields -> `{item}`. Removed records require restoration before editing/opening/consumption (409 ITEM_REMOVED). Lifecycle is rechecked transactionally after reading the request body.
- POST /api/items/:id/open, optional `{openedAt}` -> `{item}`; repeated open preserves original time.
- POST /api/items/:id/unopen `{openedAt}` -> `{item}`; transaction compares displayed opening date, returns 409 ITEM_CHANGED on mismatch. No expiry change.
- POST /api/items/:id/consume -> `{item}`. POST /api/items/:id/restore -> `{item}`. Consumption undo supplies `{expectedConsumedAt,expectedConsumedOperationId}`; removal undo supplies `{expectedRemovedAt,expectedRemovedOperationId}`. Removal undo requires both non-empty values to match the currently removed record, otherwise 409 ITEM_CHANGED; it preserves any pre-existing consumption. Explicit archive restore with `{}` clears removal and consumption as before. Operation IDs distinguish repeat operations at the same timestamp; authorization and transaction checks still apply.
- DELETE /api/items/:id -> soft removal `{ok:true,didRemove,item}`; didRemove is true only for this request's new transition. A new removal assigns removedOperationId; repeated removal returns didRemove:false without changing the operation or retention timestamp. Retain record and photo for 30 full days from removedAt. Cleanup runs at startup and reminder ticks, including when SMTP is unavailable. Legacy removal with unknown timestamp starts retention at upgrade. Consumed-only records are not age-purged.
- GET /api/items/:id/photo -> authenticated image bytes; other owner gets 404.
- Item: `{id,name,brand,barcode,category,quantity,unit,location,expiryDate,expirySource,expiryPending,productionDate,shelfLife,expiryRaw,productionRaw,shelfLifeRaw,quantityRaw,storageHint,openedAdvice,openedAt,createdAt,consumedAt,removedAt,isRemoved,hasPhoto,photos,photoRevision,productionDateRaw,status,daysLeft}`. Lifecycle responses also expose server-owned openedOperationId, consumedOperationId and removedOperationId for guarded undo; editable input cannot assign them. Raw evidence strings are optional on input and retained for human verification.
- expiryPending: optional boolean, default false for older records. True preserves an unresolved expiry conflict when expiryDate is absent, preventing automatic derivation from production date and shelf life. PATCH omission preserves the flag; a valid explicit expiryDate clears it. Non-boolean input returns 400 INVALID_INPUT.
- expirySource: `label`, `computed`, `manual` or null. A valid explicit label/manual expiry takes precedence; manual means user-confirmed input, not independently read label text. Unsourced legacy explicit dates remain label for compatibility. Missing expiry plus complete production date/shelf life is computed using the shared calendar helper. Computed entries are recomputed after fact edits and cleared when facts become incomplete; they are not treated as independent label facts. The client previews the result/basis and resets confirmation after changes.
- status: unknown, expired, today, soon (1..user's saved daysBefore days; default 3), later. category: dairy, bread, snack, drink, other. location: fridge, freezer, pantry. unit: 份, 盒, 瓶, 袋, 个, 包 (default 份). Empty dates null.

Client display scopes: “需关注” includes expired/today/soon; “即将到期” includes today/soon only, using the saved reminder threshold. As of 2026-11-15, overview, upcoming preview and filter-tab counts use current search/location before the date or opened filter; preview displays at most three records. The list and list count additionally apply the selected date/opened filter. Statistics are clickable: all, upcoming (today/soon), expired and opened. The all statistic preserves search/location; View All and Clear Filters reset all conditions and cancel pending search debounce. The sidebar count remains all active records. Counts represent inventory records, not the sum of quantity. Date colors depend only on server status, never filtered position.

## Photo collections

- Items expose ordered `photos:[{id}]`, `photoRevision` (an opaque ordered content version), and `hasPhoto`. Metadata reads omit image bytes. Old single-photo records expose one stable ID without rewriting the old BLOB on reads; the first photo modification migrates it atomically.
- POST/PATCH optionally accept `photos:[{id}|{imageDataUrl}]`. Existing IDs belong to the same item and owner. New entries carry a data URL; responses carry IDs only. Duplicate bytes are kept once. At most 5 entries, each at most 5 MiB, total at most 12 MiB binary content; JPEG, PNG and WebP only. All input is validated before writing.
- PATCH with `photos` requires the current `photoRevision`; missing/stale versions return 409 PHOTO_CHANGED. Omitting `photos` preserves the collection; `photos:[]` removes all. Failed updates preserve metadata and photos together.
- Do not mix `photos` and legacy `imageDataUrl`. Legacy `imageDataUrl` replaces only the first photo; null/empty removes only the first, preserving later photos. `GET /api/items/:id/photo` remains a first-photo alias.
- `GET /api/items/:id/photos/:photoId` returns authenticated image bytes, including retained consumed/removed records. Another owner or an ID from another item receives 404. Photo rows are deleted with item retention cleanup.
- `productionDateRaw` is the canonical alias of `productionRaw`; either input is accepted and both are persisted/exposed identically. Different simultaneous values return 400 INVALID_INPUT. Raw label text is retained verbatim. Raw evidence, storage hints and opening advice accept up to 10,000 characters to retain combined multi-photo evidence (name and brand remain limited to 100 characters).

## Local barcode lookup

- Optional new-entry camera UI uses the browser's native `BarcodeDetector` only, with runtime supported-format detection: ean_8/8 digits, upc_a/12, ean_13/13, itf/14 only. It requests video (no audio) only after an explicit click, processes frames locally, stops after the first valid single result, then fills the string barcode and calls the same inventory lookup once. No scanner endpoint, frame upload, AI call or external product database is added. Existing record editing keeps its manual-only barcode rule.
- Unsupported browsers or formats keep scanning disabled with a manual-input explanation. Permission denial, missing/busy camera, 15-second permission/startup timeout, 20-second scan timeout, no barcode and multiple barcodes have explicit statuses. Stop, editor close, account/context changes, backgrounding and page exit release tracks; delayed permission/decode results cannot fill another record. Each scan is one-shot, duplicates within a frame are ignored, invalid/five-digit results are not filled, and scan filling invalidates final confirmation. Candidate reuse remains the four-field whitelist below.

- `barcode` is an optional string in the existing item JSON, never a number. Trim surrounding whitespace; accept only ASCII digits of length 8, 12, 13 or 14. Leading zeros are preserved. Null, empty or whitespace-only input becomes `null`; old records without the field are presented with `barcode: null`.
- A non-empty invalid value, including five digits, returns `400 INVALID_BARCODE` on POST/PATCH. A correctly formatted code with a mismatched GTIN check digit is allowed; the client displays an advisory warning. No missing digits are inferred or padded.
- PATCH without `barcode` preserves it. Explicit `barcode: null` or `barcode: ""` clears it. Opening, consumption and restoration preserve the field.
- `GET /api/items/barcode-lookup?barcode=6901234567892` requires the normal bearer session. A full code performs string-exact matching (`mode: "exact"`); five digits perform string-suffix matching (`mode: "suffix"`). Invalid/empty/missing input returns `400 INVALID_BARCODE`. Five digits are never a saveable product identifier.
- This searches only the current user's undeleted inventory, including consumed records. It does not change `GET /api/items` or search an external product catalog.

Response:

```json
{
  "mode": "exact",
  "matches": [{
    "barcode": "6901234567892",
    "name": "示例牛奶",
    "brand": "示例品牌",
    "category": "dairy",
    "unit": "盒",
    "activeCount": 2,
    "consumedCount": 1,
    "lastSeenAt": "2026-10-25T10:00:00.000Z"
  }],
  "truncated": false
}
```

Group by the exact tuple `(barcode, name, brand)`. Counts are numbers of undeleted inventory records, independent of `quantity`. `lastSeenAt` is `MAX(createdAt)` of the group, or null when no usable creation timestamp exists; it is not the last edit, opening or consumption time. Use the newest-created record's category/unit, with a stable record-ID tie break. Results have deterministic ordering, at most 20 groups; an existing 21st group makes `truncated: true`. Each candidate contains only the eight keys shown above: no dates, raw labels, quantity, photos, location or opening/advice fields.

Candidate selection in a new editor copies only `name`, `brand`, `category`, `unit`. The entered full barcode stays unchanged; suffix lookup does not populate any full barcode. Selection never creates/merges inventory. User verification and explicit Save still create a separate record. Editing supports barcode changes but no candidate reuse. AI draft filling does not touch barcode.

## Recognition
- Session AI availability is read-only: aiAvailable=false with aiUnavailableReason=`budget` or `not-configured`; aiConfigured alone does not mean usable quota. No budget reset or automatic provider call.
- POST /api/identify accepts legacy `{imageDataUrl}`, new `{imageDataUrls:[dataUrl,...]}`, or `{itemId,photos:[{id}|{imageDataUrl}],photoRevision}`. Choose exactly one shape. Stored references belong to the current owner/item and require the current revision (409 PHOTO_CHANGED). Images are parsed, limited and deduplicated before identification; at least one image is required. New shapes send the complete collection in one AI invocation. Response -> `{draft,warnings,usage,requiresConfirmation:true}`; no automatic save.
- Draft uses inventory fields, plus confidence high/mid/low. shelfLife: `{value,unit:'days'|'months'|'years'}`. Extract productionDate and shelfLife separately; server computes only from complete valid facts. No missing year/day inference.
- New collection requests send all images in one provider message. The provider returns one fact object per image; the server checks evidence before combining it. Conflicting explicit expiry labels set `expiryPending:true`, retained across save/edit, and cannot silently fall back to a computed expiry. `pendingDates` is transient draft metadata; clients must respect a server-blocked date before attempting raw-date normalization.
- `productionDateRaw` and legacy `productionRaw` are equivalent raw-evidence fields; both are returned. Differing simultaneous values on item input are rejected. Complete unambiguous production raw text (for example `20261006`) may recover `productionDate:'2026-10-06'`; extra text, invalid dates and incomplete precision remain raw-only. Names/brands are limited to 100 characters, other evidence/advice strings to 10000.
- New collection recognition is deduplicated by user/model/image-set bytes: concurrent requests share one call; successful results stay in a bounded in-memory cache for 10 minutes, failures for 30 seconds. A reused result has `reused:true` and `usage.reservedCny:0`. Cache is not persisted across server restarts; no automatic provider retry. Legacy single-string recognition retains its existing reservation/rate semantics. Provider token counts and budget reservations remain separate from actual billing.
- Recognition validates each candidate date against its own verbatim field evidence (`productionRaw` or `expiryRaw`); incomplete, missing, conflicting or ambiguous evidence leaves the date null with a warning. `shelfLifeRaw` must support a literal numeric period/unit before deriving expiry. Net grams/millilitres are not inventory portions: absent supported printed count evidence, quantity defaults to one. These checks do not certify the accuracy of model OCR; photo/evidence still require human confirmation.
- Image JPEG/PNG/WebP data URL <=5MB decoded; reject SVG/invalid formats. No configured model -> 503 AI_NOT_CONFIGURED and manual entry, never fake recognition.

## Email and reminders
- POST /api/email/request `{email}` -> `{ok:true}`; configured SMTP sends short-lived code, never returned by API.
- POST /api/email/verify `{email,code}` -> `{user,token}` for a new verified mailbox (revoke previous guest sessions). An existing different account instead returns `{requiresMergeConfirmation:true,mergeToken,email,guestCount,targetCount}` without moving inventory or changing the current session.
- POST /api/email/confirm-merge `{mergeToken}` -> `{user,token}`. Five-minute single-use hashed challenge bound to the exact requesting guest session. Explicit confirmation moves guest records, revokes every old guest session and creates only the current target session; target account existing sessions remain valid. Cancellation leaves accounts unchanged. Expired/replayed challenge requires a new OTP. Already verified users cannot silently relink a different mailbox (ACCOUNT_ALREADY_VERIFIED).
- GET /api/reminders -> `{enabled,time:'09:00',daysBefore:3,email,emailVerified,smtpConfigured,lastSentAt,lastError}`.
- PATCH /api/reminders `{enabled,time,daysBefore}` -> settings; enabling requires verified email and SMTP.
- POST /api/reminders/test -> `{ok:true}` after real mail transport acceptance, not a delivery claim.
- Reminder/test email contains the sanitized PUBLIC_ORIGIN + `/#inventory` entry when configured, with no session or private query parameters. Each recipient must own a verified mailbox; sender credentials remain server-only.
- Native planner uses inventory and settings; resync on edits, consume, foreground resume, login and logout. Browser displays truthful native availability.
- Native bridge status includes `error`, `errorOperation` and `scheduled` (number or null when uncertain). Schedule/cancel failures persist as visible errors until a relevant successful retry; a granted permission alone is not a scheduling-success signal.

## Hosting
GET /api/health public -> `{ok:true,version:'0.1.0',today,aiConfigured,smtpConfigured}`.
Serve dist/ (public/ fallback in development). Data stays outside static root. Allow packaged origins https://localhost and capacitor://localhost; reject arbitrary third-party origins. Default bind 127.0.0.1 port 3417. Web API_BASE empty; native production builds preset their HTTPS API origin and automatically start or restore a session; custom server input is enabled only in developer builds. HTTP local development only behind explicit debug configuration.

Only `/shared/date-facts.mjs`, `/shared/barcode.mjs`, and `/shared/label-date.mjs` are explicitly served from outside the static root for source ESM development. Other files outside the static root remain unavailable. Production bundles these rules into `dist/app.js`.

Session creation is limited to 30/minute per visitor IP; email-code requests retain 3/hour per account, 3/hour per mailbox and 10/hour per visitor IP. `TRUSTED_PROXY_IPS` is a comma-separated explicit proxy-peer IP allowlist, empty by default. Only a request from a listed peer may supply one valid `X-Forwarded-For` IP; missing, invalid or multiple addresses fall back to the socket peer. Untrusted forwarding headers are ignored. IPv4-mapped IPv6 is normalized to IPv4. The proxy must overwrite this header with the visitor IP; see deployment instructions for Docker peer addresses. Hostnames, CIDRs and wildcard trust are rejected at startup.

## Text speech input

Android uses the app-local ShijiSpeech Capacitor bridge (SpeechRecognizer, zh-CN, RECORD_AUDIO runtime permission and RecognitionService visibility). The bridge returns text only and destroys the recognizer on finish/cancel/background. Browser/system services may process audio remotely; per-session disclosure and consent are required. Web SpeechRecognition remains supported but its provider may be unavailable. TTS is absent.

POST /api/speech/transcribe `{consent:true,audioDataUrl:'data:audio/webm;base64,...'}` -> `{text,provider:'aliyun',model:'qwen3-asr-flash',usage:{reservedCny},reused?}`. Requires the current bearer session, same host/origin policy and explicit consent. Accepts canonical Base64 WebM/Opus, Ogg/Opus, WAV or MP4 with container signatures, max 2MiB decoded / bounded JSON body. No URL input, public audio endpoint or stored audio. `speechConfigured` is exposed in health/session capabilities and indicates configuration, not guaranteed service/model availability.

The separate ASR adapter uses the server-only DASHSCOPE_API_KEY and official regional AI_BASE_URL, never the packaging identify endpoint. Shared AI ledger reservation 0.1 CNY per new call (not actual billing); the existing total budget applies, plus six ASR calls per user per ten minutes. Same-user identical bytes share a bounded in-memory request/result for 60 seconds; failures for 10 seconds, no automatic provider retry. Cancellation aborts local capture/request and upstream where possible, but accepted upstream work can still bill. Provider results/transcripts are transient in memory; audio is not written to DB/files/logs. Ledger stores reservation/status/token counts only.

Compatible input requires HTTPS, getUserMedia, MediaRecorder and a supported audio container. No capture/upload before disclosure and agreement; explicit Finish submits, while the 30-second deadline discards without upload. All tracks stop before upload. The system-recognition button can cancel; compatible recording also has a separate Cancel action. Unsupported/denied/no speech/error/timeout leave manual input available.

Final text is inserted only into name, brand, storageHint, openedAdvice or local search via existing input/draft events; never directly patches dates, quantity, location or barcode and never auto-saves. A cancelled, stale or overlength result preserves original text. Navigation/background/account change/manual input/packaging identify/save cancel the session. Native and browser device microphone behavior requires physical-device verification.

## Account profile

Authenticated `PATCH /api/profile` accepts only `{avatarId?,nickname?}` and returns `{user}`. IDs: panda (default), cat, rabbit, fox, bear, penguin. Nickname is trimmed and NFC-normalized; empty clears to the display default “食记用户”, otherwise 2–20 Unicode code points, no control/format characters. Invalid fields return 400 INVALID_PROFILE without changing stored values. The target always comes from the bearer session, never a supplied user ID. Session/user responses include avatarId and nickname. A separate profiles table stores only IDs/text; static WebP assets with PNG fallback are shared. Guest-to-new-mailbox verification keeps that account's profile; login/merge into an existing account keeps the target profile.
