# Food Inventory and Date Assistant

## Product constraints

- Build a shared web experience and a lightweight Android application. Initial trials use university students; large text and optional text dictation support older users. Speech playback was removed by the user on 2026-10-27; retain microphone input and large-text mode.
- The core flow is photo identification, user verification, inventory entry, opening records, consumption marking, and expiry reminders.
- Provide email reminders and Android notifications after the interface is closed. Verify notification permissions and delivery on actual devices before claiming success.
- AI extracts packaging facts. Preserve label text and date precision; unknown dates stay pending until the user supplies or confirms them. Compute date arithmetic in deterministic application code.
- Treat the output as inventory and label information. Food safety verdicts are outside the product scope.
- Maintain private inventories. Verify email ownership when enabling email reminders.
- Allow barcode exact and five-digit suffix lookup only within the current user's inventory. On 2026-10-27 the user authorized optional native-browser camera barcode scanning for new food entry; it fills the complete barcode and uses the same inventory lookup, with manual fallback. Keep external product databases, family dashboards, shared households, recipes, and shopping lists outside the first release.

## Working boundaries

- EverShelf and the separate liuxian project are reference sources. Make this product's changes in this workspace.
- Store API and SMTP credentials on the server. Keep secrets, personal photos, runtime databases, signing keys, and work/ out of Git and logs.
- On 2026-10-27 the user explicitly removed the Qwen API total budget cap, superseding the initial CNY 5 authorization. Preserve the usage ledger and per-request/rate limits. Use a replacement private key provided locally; do not use the key previously pasted in chat. Record test usage and keep calls bounded.
- Ask before meaningful system-wide changes or operations requiring credentials. Prefer project-local tools over changes to global configuration.
- Validate actual web, Android, reminder, and AI behavior before reporting it as working.

## Agent skills

### Issue tracker

Track issues and specifications as local Markdown under `.scratch/`. Read `docs/agents/issue-tracker.md` before creating, fetching, triaging, or publishing tickets and specs.

### Triage labels

Use the default canonical triage role strings. Read `docs/agents/triage-labels.md` before applying or changing an issue's triage status.

### Domain docs

Use a single-context glossary and ADR layout. Read `docs/agents/domain.md` before exploring domain terminology or architectural decisions.
