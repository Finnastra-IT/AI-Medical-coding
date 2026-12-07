# Project Conventions — MediCode AI

This section is hand-maintained. It exists so
that any agent picking up this repo can orient quickly. **Whenever you add a feature,
introduce a new pattern, or change a convention described below, update this section in
the same change** — treat it as part of the diff, not a follow-up.

## What this app is

A single-page **reference tool** for a medical coder: paste a SOAP note → AI-structured
clinical summary, **with OpenAI already assigning a code to each diagnosis and
procedure as part of that same analysis** → those codes populate the Suggested Codes
table automatically, no extra click needed → coder can add a code manually if the AI
missed one, or pull one from Optum (see below). See `src/app/(protected)/page.tsx` for the
end-to-end flow, especially `codesFromSummary` (the analysis → codes-table bridge).

There used to be a second, bulk "Get Codes via Optum (Optional)" button here that sent
the whole summary to `POST /api/generate-codes` for a second, independently-sourced set
of suggestions — it was removed (route deleted, button and its handler removed from
`SummaryPanel.tsx`/`page.tsx`) because that endpoint was never more than a `501` stub
("coming soon") with no concrete API behind it, unlike the two Optum features below,
which hit a real endpoint. If bulk Optum code generation is ever scoped again, it needs
a fresh design, not a revival of the old stub — don't resurrect `generateCodes`/
`GenerateCodesRequest`/`generateCodesRequestSchema` from git history without rethinking
what the endpoint should actually do.

This is deliberately **reference-only, not a review workflow**: the app does not track
accept/reject/modify decisions or any accuracy score — see "Reference-only tool" below
for what used to be here and why it was removed.

Codes aren't limited to plain ICD-10/CPT: the model also distinguishes the encounter's
own **E/M code** (evaluation & management level, e.g. 99214) from other **CPT** Level I
procedures and from **HCPCS Level II** codes (alphanumeric, for drugs/supplies/DME/
ambulance), and attaches a **modifier** and/or **units** to a procedure when the note
supports one. See "Domain model quirks worth knowing" below for the full shape.

The model doesn't just transcribe whatever code the note already has, either — see
"Codes are validated, not copied" below.

The coder also picks a **payer type** (Medicare or Commercial) per case before
Analyze, since some coding conventions differ between them (telehealth modifier vs.
place-of-service, `59` vs. `XE`/`XS`/`XP`/`XU`, Medicare-only G-codes). The model is
told the payer and applies most of these from its own knowledge; only telehealth is
spelled out explicitly — see "Payer type — Medicare vs. Commercial" below.

Before any of that, the coder can **import** a note (.txt/.docx/.pdf) or paste one in,
then must explicitly run **"Clean Note"** to strip patient-identifying details before
Analyze is meaningful to click — see "SOAP note import & de-identification" below. This
is a real, live feature, and it's separate from — and stricter than — the older soft PHI
guard described under "PHI / name handling" below.

**The whole app is gated behind a login** — nothing here is reachable anonymously
anymore, not even a read-only glance. A coder signs in at `/login`; an admin creates and
manages who's allowed to sign in at all via `/admin`. See "Authentication & admin user
management" below for the full picture (session design, the two-layer security model,
the `users`/`sessions` schema, bootstrapping the first admin). This replaced what used
to be a fully open app with zero auth — if you find old context (docs, comments, your
own assumptions) describing this as an open tool, it's stale.

There are **two separate, unrelated Optum-related things** — don't conflate them (a
third, the bulk "Get Codes via Optum" button, existed earlier and was removed — see
above):
1. The per-field "Search Optum" option next to any blank ICD-10/CPT/HCPCS code — this
   one is **live**, hits Optum's real RealTime eContent term-search API, and is
   documented in full under "Per-field Optum code search" below.
2. The standalone "Look up a code" tool in the Suggested Codes table — also **live**,
   hits the same real term-search API but with a coder-typed term instead of a field's
   own text, and adds a fresh row instead of filling an existing field. Documented
   under "Standalone Optum code lookup" below.

## Stack

- Next.js 16 (App Router, Turbopack), React 19, TypeScript (`strict: true`, no `any`)
- Tailwind CSS v4 (utility classes only — no CSS modules, no styled-components)
- Zod for request validation, Axios for the HTTP client, react-hot-toast for toasts
- `pg` (server-only Postgres pool, `lib/db.ts`) and `bcryptjs` (password hashing,
  `lib/auth.ts`) — the auth stack; see "Authentication & admin user management" below
- `openai` — official OpenAI SDK (v7, Responses API), used server-side only in
  `src/lib/openai.ts`
- `mammoth` (.docx) and `pdf-parse` (.pdf) — server-side-only text extraction for
  imported note files, used only in `api/import-note/route.ts`. `pdf-parse` (via
  `pdfjs-dist`) is listed in `next.config.ts`'s `serverExternalPackages` — bundling it
  breaks its internal worker-script lookup (see that file's comment and "SOAP note
  import & de-identification" below); don't remove that entry.
- `xlsx` (SheetJS) — client-side-only, used only in `src/lib/excelExport.ts` to read/
  write the `.xlsx` binary format for the "Export to Excel" feature. See "Exporting
  suggested codes to a persistent Excel file" below.
- Package manager: pnpm. Path alias `@/*` → `./src/*`

## Directory layout

- `src/app/(protected)/` — a route group (the parens don't affect the URL) wrapping
  every page that requires a logged-in user: `(protected)/layout.tsx` (the real,
  server-side auth gate — see "Authentication & admin user management" below),
  `(protected)/page.tsx` (the main coder workspace, moved here from `src/app/page.tsx`
  via `git mv` when auth was added — same component, same top-level state, just a new
  location), and `(protected)/admin/page.tsx` (the admin panel). `src/app/login/page.tsx`
  deliberately sits *outside* this group, since it's the one page that must render
  without a session.
- `src/app/api/*/route.ts` — Next.js Route Handlers. Each validates its body with a Zod
  schema from `lib/schemas.ts` and returns `NextResponse.json(...)`. Every route except
  `/api/auth/login` requires a valid session (`getSessionUser()`/`requireAdminUser()`
  from `lib/auth.ts`) — see "Authentication & admin user management" below.
- `src/components/` — one component per file, small and focused. A component with a
  loading state exports its skeleton as a named export alongside the default export
  (e.g. `SummaryPanelSkeleton`, `CodesTableSkeleton`) rather than a separate file.
- `src/lib/types.ts` — hand-written TS interfaces (the domain model). This is the source
  of truth for shapes; don't infer types from Zod schemas or duplicate them ad hoc.
- `src/lib/schemas.ts` — Zod schemas mirroring `types.ts`, used only for validating
  incoming API request bodies (not for client-side form validation).
- `src/lib/api.ts` — the only place that calls `axios` / hits `/api/*`. Components and
  `page.tsx` call these functions, never `fetch`/`axios` directly. `getErrorMessage`
  centralizes turning a caught error into a user-facing string.
- `src/lib/dxReference.ts` — `computeDiagnosisLetters`/`resolveDxReference`, the
  single shared implementation of the CMS-1500 diagnosis-pointer lettering. Pure and
  dependency-free; used by both `CodesTable.tsx` (the on-screen "Dx Ref" column) and
  `excelExport.ts` (the exported "Dx Ref" column) so the two can never disagree. See
  "Diagnosis pointer hint" below.
- `src/lib/placeholders.ts` — `SOAP_NOTE_PLACEHOLDER`, the example text shown as the
  textarea's `placeholder` in `SoapInput.tsx`. This is illustrative UI copy, not mock
  data — **there is no mock data or `MOCK_MODE` anywhere in this app**; every route
  always hits its real backend. Don't reintroduce a mock path without being explicitly
  asked.
- `src/lib/deidentify.ts` — pure, dependency-free, framework-agnostic function
  (`deidentifySoapNote`); safe to import client- or server-side. See "SOAP note import
  & de-identification" below.
- `src/lib/excelExport.ts` — client-side-only (uses browser-only APIs; never import it
  from a route handler). Powers "Export to Excel" in `CodesTable.tsx`. See "Exporting
  suggested codes to a persistent Excel file" below.
- `src/lib/fileSystemAccess.d.ts` — minimal ambient types for the File System Access
  API (`showSaveFilePicker`, `FileSystemFileHandle.queryPermission`/
  `requestPermission`) that TypeScript's bundled `dom.d.ts` doesn't include yet.
  Scoped to exactly what `excelExport.ts` uses — extend it if that file starts using
  more of the API, don't pull in a third-party types package for this.
- `src/lib/db.ts` — the one place that opens a Postgres connection (a pooled `pg.Pool`,
  server-only). `lib/auth.ts` is its only consumer. See "Authentication & admin user
  management" below.
- `src/lib/auth.ts` — server-only auth core: password hashing/verification, session
  token generation/validation, `getSessionUser()`/`requireAdminUser()`. See
  "Authentication & admin user management" below.
- `src/lib/userContext.tsx` — a thin React Context (`UserProvider`/`useCurrentUser`)
  that hands the session user resolved in `(protected)/layout.tsx` (a Server Component)
  down to `(protected)/page.tsx` (a Client Component), which needs it to pass into
  `<Header>` alongside its own client-side `currentStep` state. Context was the right
  tool here specifically because a Server Component layout can't receive props back
  from a Client Component rendered below it — don't reach for this pattern anywhere
  else unless a second page genuinely needs the same cross-boundary value.
- `src/proxy.ts` — Edge-runtime request gate (Next.js 16's `middleware.ts` replacement —
  see "Authentication & admin user management" below for why it was renamed and what it
  actually checks vs. doesn't).
- `scripts/setup-auth-db.mjs` — one-time idempotent script (`pnpm run db:setup-auth`)
  that creates the `users`/`sessions` tables and seeds the first admin account. See
  "Authentication & admin user management" below.

## API routes: all three live, no stubs

- `POST /api/analyze` → **live, always**. Body `{ soapNote, payerType }`
  (`analyzeRequestSchema`; `payerType` is required, `"Medicare" | "Commercial"`).
  Calls OpenAI via `analyzeWithOpenAI` in
  `src/lib/openai.ts`, using `OPENAI_API_KEY` (and optional `OPENAI_MODEL`, default
  `gpt-5.4-mini` — chosen for interactive-latency structured extraction; bump to a
  `-pro` tier via env if accuracy matters more than speed) from `process.env` —
  server-side only, never exposed to the client. It uses the Responses API's
  `responses.parse` with `zodTextFormat(clinicalSummarySchema, ...)` (from
  `openai/helpers/zod`) for strict structured JSON output — the SDK validates against
  the schema and returns `response.output_parsed` already typed, so there's no manual
  `JSON.parse`/`safeParse` step here. On failure it returns `502` with a message.

  **Model in use: `gpt-6.2-sol`** (set via `OPENAI_MODEL` in `.env.local` — and it
  must also be set in the Vercel project's env vars, or production silently falls
  back to `DEFAULT_MODEL`, the much smaller `gpt-5.4-mini`). Switched from
  `gpt-5.6-sol` in Dec 2026 after a side-by-side run (5 test notes × 2–3 runs per
  model, both payers): 6.2 gave the same codes on the sacral, injection and
  telehealth notes; picked a stable E/M level where 5.6 flipped between 99213 and
  99214; left an ambiguous device's generator code blank instead of guessing; used
  `XU` consistently for Medicare and added JW/JZ single-dose-drug notes. Measured
  cost per note was ~$0.019 vs. ~$0.046–$0.064 (6.2 is $2/$10 per 1M tokens vs. 5.6's
  $4–5/$20–30, and wrote fewer reasoning tokens), but latency roughly doubled
  (~13s → ~29s average, up to ~48s). The slowness is per-token, not more reasoning
  (6.2 used about a third of 5.6's reasoning tokens), so lowering `reasoning.effort`
  isn't expected to help much. A newer model's later knowledge cutoff (June 2026 vs.
  Feb 2026) reduces but cannot eliminate stale/deleted codes — every model lags the
  code sets; validating codes against Optum would be the real fix. When switching
  models again, re-run the regression notes with the harness under "Verifying
  changes" on both the old and new model first.
- `POST /api/optum-search` → **live, always**. Body `{ term, codeType }` (validated by
  `optumSearchRequestSchema`), calls `searchOptumCodes` in `src/lib/optum.ts`, returns
  `{ results: OptumSearchNode[] }` or `{ error }` with `502`. This is the per-field
  "Search Optum" feature — see "Per-field Optum code search" below for the full
  picture (it is NOT the same thing as the route below).
- `POST /api/import-note` → **live, always**. Takes a `multipart/form-data` upload
  (field name `file`), extracts plain text from a `.docx` (via `mammoth`) or `.pdf`
  (via `pdf-parse`), returns `{ text }` or `{ error }` with `502`. **This is the one
  route that doesn't validate via a `lib/schemas.ts` Zod schema** — it's a file upload,
  not a JSON body, so it just checks the file exists and is under 10MB by hand; there's
  no secret/AI call here, just local text extraction on our own server. `.txt` files
  never reach this route — `SoapInput.tsx` reads those directly in the browser via
  `file.text()`. See "SOAP note import & de-identification" below.
**`POST /api/generate-codes` was removed** — it was the optional bulk "Get Codes via
Optum" button's endpoint, but it never got past a `501` ("coming soon") stub since
nobody defined what a whole-summary-to-codes Optum call should look like. The route
file, `handleGenerateCodes`/the button in `page.tsx`/`SummaryPanel.tsx`, the
`generateCodes` client function in `lib/api.ts`, `GenerateCodesRequest` in
`lib/types.ts`, and `generateCodesRequestSchema` in `lib/schemas.ts` were all deleted
together — if you find a reference to any of them, it's stale and should be removed, not
reconnected. `lib/optum.ts`'s auth/token-fetch logic is untouched by this removal — it's
still very much in use by `searchOptumCodes`, which backs both live per-field/standalone
Optum features below.

**Auth routes, also live, no stubs** — see "Authentication & admin user management"
below for the full design:
- `POST /api/auth/login` → validates via `loginRequestSchema`, verifies the
  username/password against the `users` table, creates a session. Returns a generic
  401 "Invalid username or password" for a wrong username, wrong password, *or* a
  deactivated account — deliberately indistinguishable, to prevent enumeration.
- `POST /api/auth/logout` → destroys the current session.
- `POST /api/auth/change-password` → self-service password change for the
  logged-in user's own account (requires their current password). See
  "Authentication & admin user management" below for why this exists
  alongside, not instead of, the admin password-reset action.
- `GET /api/admin/users` / `POST /api/admin/users` → list all users / create a user.
  Admin-only (`requireAdminUser()`).
- `PATCH /api/admin/users/[id]` / `DELETE /api/admin/users/[id]` → update
  role/active-status/reset password, or delete a user. Admin-only; both block an admin
  from acting on their *own* account (deactivate/demote/delete) to prevent a
  self-inflicted lockout.

Keep the Zod validation at the top of each handler, and update `.env.example` (with a
blank placeholder — never a real value) if you add new env vars.

**Secret hygiene**: `.env.example` is tracked in git (see the `!.env.example` line in
`.gitignore`) — it must only ever contain blank placeholders. Real values, including
ones a user pastes into chat, go in `.env.local` (gitignored) instead.

## Authentication & admin user management

The app gates **everything** behind a login — no anonymous usage anywhere, including
the API routes. This is a **custom username/password system backed by a `users` table
in the project's own Postgres database** (reached via `DATABASE_CONNECTION_STRING`,
already in `.env.local`) — deliberately **not** Supabase's managed Auth product, even
though the database happens to be hosted on Supabase. That was an explicit choice: the
app needed admin-driven account creation with a username/password (not email-centric
self-signup), and standing up Supabase Auth for that would have added a second identity
system to reason about for no real benefit over a plain table this app already fully
owns. `SUPABASE_SECRET_KEY`/`PROJECT_URL`/`PUBLISHABLE_KEY` exist in `.env.local` from
before this decision was finalized but **are unused by the current implementation** —
don't assume they're load-bearing, and don't wire up `@supabase/supabase-js` auth calls
expecting them to already be configured for that purpose.

**Schema** (created by `scripts/setup-auth-db.mjs`, see below):
- `users`: `id` (UUID, generated in JS via `crypto.randomUUID()` at insert time — not a
  DB-side default, specifically so nothing here depends on a Postgres extension like
  `pgcrypto`), `username` (unique), `password_hash`, `role` (`'admin' | 'user'`),
  `is_active` (boolean), `created_at`.
- `sessions`: `id`, `user_id` (FK), `token_hash`, `expires_at`, `created_at`. Indexed on
  `user_id` and `expires_at`.

**Password storage**: `bcryptjs` (12 rounds) via `hashPassword`/`verifyPassword` in
`lib/auth.ts` — the pure-JS `bcryptjs` was chosen over native `bcrypt` specifically to
avoid native-binding compilation issues under Turbopack; don't swap it for `bcrypt`
without checking that still isn't a problem.

**Session design**: on login, `createSession(userId)` generates an opaque 32-byte random
token (`crypto.randomBytes(32).toString("hex")`), sets it as an httpOnly cookie
(`medicode_session`; `secure` in production, `sameSite: "lax"`, 7-day expiry), and
stores only a **SHA-256 hash of the token** in `sessions.token_hash` — never the raw
token. This mirrors password hashing's own rationale: a leaked `sessions` row alone
can't be replayed as a working session cookie. `destroySession()` deletes the row and
clears the cookie on logout.

**Two-layer security model — don't mistake the first layer for the real one**:
1. `src/proxy.ts` (Edge runtime, Next.js 16's renamed `middleware.ts` — see below) only
   checks whether the `medicode_session` cookie is *present*. That's all it can do: Edge
   middleware can't open a raw TCP connection to Postgres, so it can't actually validate
   anything. Its only job is to bounce an obviously logged-out visitor to `/login` (or
   return a `401` for an API route) before a protected page even starts rendering.
2. The *real* check is `getSessionUser()` (`lib/auth.ts`, Node runtime), which joins
   `sessions` → `users` and requires the session to exist, be unexpired
   (`expires_at > now()`), **and** the user to still be `is_active`. This runs in
   `(protected)/layout.tsx` (redirects to `/login` if null) and again at the top of
   every API route handler (`getSessionUser()`/`requireAdminUser()`, returning a `401`
   JSON error if null). This is also why deactivating a user takes effect immediately on
   their *very next request* — not just their next login attempt — since every request
   re-checks `is_active`, not just session validity.

If you ever touch auth, keep both layers: removing the Node-side check because "the
proxy already handles it" would silently remove the only check that's actually
authoritative.

**`middleware.ts` → `proxy.ts`**: Next.js 16 deprecated the `middleware.ts` file
convention in favor of `proxy.ts` (identical semantics, just the file and the exported
function renamed from `middleware` to `proxy`). This repo already uses the new
convention — if you ever see stack-overflow-era docs or a dependency referencing
`middleware.ts`, that's the old name; don't reintroduce it.

**Bootstrapping the first admin**: since only an admin can create a user, and there's no
self-signup, `pnpm run db:setup-auth` (`scripts/setup-auth-db.mjs`) is a standalone,
idempotent script — not run through Next.js, so it parses `.env.local` itself — that
creates the `users`/`sessions` tables if they don't exist and seeds exactly one admin
account (username `admin`, a random 16-character password) *only if no admin exists
yet*. Re-running it is a safe no-op once an admin exists. This was run once already;
there's no need to run it again unless the `users` table is ever wiped.

**Self-protection guards**: an admin can't deactivate, demote, or delete their *own*
account via `/api/admin/users/[id]` (checked via `id === admin.id` in both `PATCH` and
`DELETE`) — prevents an admin accidentally locking out the only admin account.

**Why the generic login error**: `/api/auth/login` returns the exact same 401 "Invalid
username or password" whether the username doesn't exist, the password is wrong, or the
account is deactivated. This is deliberate — distinguishing any of those cases in the
response would let an attacker enumerate valid usernames or detect deactivated accounts.

**Self-service password change, alongside — not instead of — admin reset.**
`POST /api/auth/change-password` (`changePasswordRequestSchema` in `lib/schemas.ts`)
lets any logged-in user change their own password: requires their *current* password
(verified via `verifyPassword`/`findUserById` — a new internal-only lookup in
`lib/auth.ts`, mirroring `findUserByUsername`'s existing "includes `password_hash`,
never return the row to the client" pattern), then hashes and stores the new one. The
UI lives inside `SettingsModal.tsx` — a self-contained gear-icon trigger + `Modal.tsx`
dialog (the same self-contained-trigger pattern as `OptumLookup.tsx`), dropped into
`Header.tsx` for every logged-in user regardless of role (takes `user: AppUser` as its
only prop), so it shows on both the main app and the admin panel.

**The gear icon opens a Settings destination, not a single action directly** — an
earlier version wired the gear straight to a change-password form, which was a
semantic mismatch (a gear conventionally means "there's a menu here," not "click to
trigger this one specific thing"). `SettingsModal` instead renders two internal views
via its own `view` state (`"menu" | "change-password"`), both inside the *same* `Modal`
— swapping `Modal`'s `title` between "Settings" and "Change Password" rather than
stacking a second modal on top (nested modals are generally worth avoiding: messier
focus/Escape/backdrop-click handling across two layers). The menu view shows a
read-only account info block (username, role, member-since — all already on `AppUser`,
not new data) plus a "Change Password →" row; clicking it swaps to the password form,
which has its own "← Back to Settings" link back to the menu. Closing the modal
(Escape, backdrop click, the "×") always resets back to the menu view for next time,
regardless of which view was showing. This is deliberately NOT a general "settings
framework" (no item registry, no routing, no extensibility scaffolding) — it's a plain
two-view component sized to what's actually needed today; add a real second settings
item before generalizing the structure further, don't build for a hypothetical one.

This was added specifically *alongside* the existing admin "Reset password" action in
`/api/admin/users/[id]` (see `ResetPasswordModal` in `AdminUsersPanel.tsx`) — **the
admin capability was deliberately kept, not removed, when self-service shipped.**
Self-service covers routine password hygiene; admin reset remains the only account-
recovery path for a user who's forgotten their password and can't satisfy
`currentPassword` in the self-service flow. There's no email/SMTP infrastructure
anywhere in this app for a "forgot password" self-recovery flow, so removing admin
reset would mean a forgotten password = permanent lockout except by deleting and
re-creating the account — a materially worse outcome than keeping a capability that's
also completely standard practice elsewhere (AWS IAM, Google Workspace, Okta, etc. all
keep this exact admin/self-service split). If a self-service "forgot password" flow is
ever built, revisit this — but don't remove admin reset as a side effect of adding
self-service without that replacement actually existing.

A few deliberate differences from the login route's error handling, both already
covered above but easy to miss on a skim: unlike login's generic "Invalid username or
password," a wrong `currentPassword` here returns a specific "Current password is
incorrect" — safe to be specific because the request is already authenticated as this
exact user, so there's no username-enumeration risk to guard against the way there is
pre-login. And changing the password does NOT invalidate the current session or any
other active session for that user (no session-table changes at all) — the user stays
logged in through the change, and any other device they're logged in on keeps working
too; building "log out everywhere else on password change" would be a reasonable
security hardening later, but nothing like it exists anywhere in this app today, so it
wasn't added here without being asked.

## PHI / name handling on `/api/analyze` — tried, reverted, revisit with care

A regex-based pre-check (`detectPersonName`, formerly `src/lib/phi.ts`) used to scan the
raw SOAP note and hard-reject anything that looked like a person's name before any LLM
call. It was removed because it wasn't reliable enough in practice (see the deleted
file's history for the approach). At the time, the only guard left was a soft one: the
system instruction in `lib/openai.ts` telling the model never to emit a person's name in
its output — the raw note itself wasn't screened before being sent to OpenAI.

**That hard requirement came back** — see "SOAP note import & de-identification" below,
which is a deliberately different strategy from the reverted `detectPersonName` attempt
(scrub known-labeled fields + their exact values, rather than trying to detect "is this
a name" in arbitrary free text) precisely because free text alone was already tried and
found lacking here. It still isn't foolproof (see that section for the honest limits) —
the soft output-side instruction in `lib/openai.ts` stays in place as a second layer,
not a replacement.

## Non-medical input is hard-rejected — the gate lives in the model, not a regex

`POST /api/analyze` refuses to analyze input that isn't a genuine clinical note (a
random question, an off-topic request, a prompt-injection attempt like "ignore
previous instructions...", casual conversation, etc.). Unlike the PHI check above,
this is **not** a regex pre-filter — the same OpenAI call already analyzing the note
first decides `isMedicalNote`/`rejectionReason` (required fields on
`openAiClinicalSummarySchema` in `lib/openai.ts`, instructed at the very top of
`SYSTEM_INSTRUCTION`, before any of the actual analysis instructions). When the model
says it isn't medical, `analyzeWithOpenAI` throws `NotMedicalNoteError` (exported from
`lib/openai.ts`) with the model's one-sentence reason as the message; the route maps
that specific error type to `400` (a real analysis failure stays `502`). The frontend
needed zero changes for this — `handleAnalyze`'s existing catch block already turns
any thrown error into a `toast.error(...)`, so the model's rejection reason surfaces
as-is. If you ever need to tighten or loosen this gate, edit the instruction text and/
or the examples of what counts as "not medical" — don't bolt on a separate regex/
keyword check in front of it; that pattern already failed once for PHI detection (see
above) for the same underlying reason: free text is too varied for a heuristic to gate
reliably, and the model doing the analysis is already the best classifier available.

## SOAP note import & de-identification

Before a note goes anywhere near OpenAI, the coder can (a) **Import** a `.txt`/`.docx`/
`.pdf` file or paste text directly into `SoapInput.tsx`'s textarea, then (b) must
explicitly click **"Clean Note"**, which runs `deidentifySoapNote` (`lib/deidentify.ts`)
over the current textarea contents and replaces it with the cleaned result in place.
Analyze itself was deliberately left untouched (still just requires non-empty text) —
this is a workflow convention enforced by the UI copy and the review step, not a code
gate, per an explicit product decision; don't add a hard code-level gate forcing Clean
before Analyze without being asked.

**"Reset"** (also in `SoapInput.tsx`, next to Clean Note/Analyze Note) clears all of
the case's top-level state at once — `soapNote`, `summary`, and `codes` (plus `caseId`
and `payerType`/`analyzedPayerType`, which are just as case-specific — `payerType`
goes back to its Commercial default, see "Payer type" below) — via
`handleReset` in `page.tsx`, not just the textarea; this is deliberate, since a
half-reset (e.g. clearing the note but leaving a stale summary/codes table on screen)
would be more confusing than not resetting at all. It's disabled whenever there's
nothing to reset (`canReset`, computed in `page.tsx` from all three pieces of state,
not just whether the textarea is empty — the note could be cleared by hand while a
summary/codes from an earlier analysis are still showing) and, importantly, **while
`isAnalyzing` is true** — resetting mid-request doesn't cancel the in-flight
`analyzeNote` call, so if it were allowed, a just-cleared page could get silently
overwritten a moment later when that stale response resolves and calls
`setSummary`/`setCodes`. Don't remove that `isAnalyzing` guard without also handling
that race (e.g. an abort controller) some other way.

**What "Clean Note" actually does** (`lib/deidentify.ts`, pure/dependency-free, no
network call, works on any text regardless of where it came from). Several iterations so
far, each driven by a real failure — see the full history comment at the top of that
file, summarized here:
- **v1**: single-line `Label: value` pairs against an exact label list. A real
  EHR-exported header broke every assumption at once (name in running prose with no
  label, `Label value` with no colon, unmatched label wording) — nothing got redacted.
- **v2**: added format-based detectors (name shape, DOB, ID, SSN, phone, email) plus a
  keyword-contains label scanner, and replaced matched values **in place**, broadcasting
  every match across the whole document. That broadcast was itself a bug: a pharmacy
  address like `"ALEXANDRIA, VA"` has the exact same shape as a patient's `"SURNAME,
  First"` name, so it false-positive-matched — and because matches were replaced
  *everywhere*, the unrelated `"VA"` in the clinic's own address at the top got wiped
  too. Partial, in-place redaction of a fundamentally noisy administrative block turned
  out to be the wrong strategy, not just under-tuned.
- **v3**: stopped trying to surgically redact values inside
  administrative/demographic content and instead **drops that content wholesale** —
  none of a scheduling header, insurance block, care-team roster, or pharmacy list is
  needed for coding, so there's no reason to keep fighting to redact individual values
  inside it (an explicit product decision: send *none* of it, not a redacted version of
  it). Concretely:
  1. Find the first line that looks like real clinical content (originally
     `CLINICAL_CONTENT_MARKER`, matching only a SOAP marker or "Chief
     Complaint"/"History of Present Illness"/"HPI"/"Reason for Visit" — broadened
     and renamed to `CHART_CONTENT_MARKER` in v4 below, see that entry for why).
     Everything **before** it is dropped wholesale — not redacted, removed —
     including otherwise-harmless fields like an appointment date, since the
     product call here is "don't send any of the header," not "send a scrubbed
     version of it." If no such line is found at all, nothing is dropped (safer to
     fall back to per-line scrubbing than risk deleting an entire note that just
     doesn't use recognizable section markers).
  2. In whatever comes after the header, whole lines are dropped (not redacted) when
     they're clearly administrative/contact content regardless of position: a
     `Patient's Care Team`/`Patient's Pharmacies` section title, a `Prescription:
     ... eligible` benefit-check line, or a line containing an NPI number, a `Fax
     (...)`, or a `Ph (...)` — these shapes only ever appear in provider/pharmacy
     contact blocks, never clinical narrative.
  3. Every other line is scanned for DOB/ID/SSN/phone/email shapes and PHI-labeled
     `Label: value` pairs (same keyword-contains label list as before), **strictly
     per-line** — a match is never broadcast beyond the line it's found on. If
     stripping the matched span(s) leaves nothing substantial behind
     (`lineHasSubstantialContent` — a boilerplate/filler-word check), the whole line is
     dropped; otherwise the line is kept with just that value replaced by `[PATIENT]`.
- **v3.1**: v3 only carried the patient's *name* forward from the dropped header
  (broadcasting it across the surviving clinical content so "Jane reports..." still
  got caught). Everything else extracted from the header was discarded along with
  it — so if e.g. the header's MRN showed up again in the body in a form no per-line
  detector recognized on its own (a bare number with no "mrn"/"id#" keyword next to
  it the second time), it slipped through. v3.1 stores *every* identifier
  `collectIdentifiers` finds in the header — not just the name — in
  `confirmedIdentifiers`, and broadcasts all of them the same way. Still safe against
  the v2 broadcast bug because the *source* is bounded to the header region
  specifically (already-confirmed administrative content, about to be dropped
  entirely) rather than a name-shaped match found anywhere in the document.
- **v3.2**: a real multi-page EHR export exposed two more gaps, both from
  content that recurs *past* the header/footer boundaries v3/v3.1 relied on:
  1. A clinic letterhead/address line (e.g. `"Privia - KOHU - Alexandria Medical
     Associates • 6355 Walker Lane, ALEXANDRIA VA 22310-3247"`) repeats as a running
     page header throughout the export, not just once before the clinical marker —
     so only the first occurrence (inside the dropped header) was ever caught; every
     later recurrence survived untouched. Fixed with a new whole-line drop,
     `STREET_ADDRESS_LINE`, checked position-independently like `NPI_LINE`/`FAX_LINE`
     — a `"<number> <street>, <CITY> <ST> <ZIP>"` shape only ever appears in a
     letterhead/mailing address, never clinical narrative, and it's shape-based (not
     tied to any one clinic's actual name/address, so it generalizes to other
     practices' letterheads too).
  2. Provider names in a closing "Return to Office" / "Encounter Sign-Off" block
     (follow-up scheduling instructions, sign-off attestation) were never caught,
     because `NAME_PATTERN` deliberately only runs on the header (see the
     COPD/Exacerbation note below for why) and this block sits well past it, in the
     clinical body. That block has zero coding value regardless of whose name is in
     it, so — same call as the header — it's dropped wholesale rather than patched
     with another per-line name detector. `FOOTER_MARKER` finds the first line
     matching `"Return to Office"` or `"Encounter Sign-Off"` and everything from
     there to the end of the note is removed, the same way the pre-clinical header
     is removed. Same safe-fallback rule as the header: if no such line is found,
     nothing is dropped, rather than risking truncating a note that ends differently.
- **v3.3**: the same repeating per-page banner that motivated
  `STREET_ADDRESS_LINE` above also carries the patient's own name/id/dob on every
  page (`"NAME (id #12345678, dob: 01/02/1980)"`), and a real export had this written
  in a different name order/format on one occurrence than the header's — leaving a
  partially-redacted `"[PATIENT] SURNAME (id #[PATIENT], dob: [PATIENT])"` fragment
  instead of a clean removal once broadcast only matched some of the name's tokens.
  Rather than chasing every name-formatting variant `collectIdentifiers`'s tokenizer
  might miss, this banner now gets the same wholesale-drop treatment as the
  letterhead line: `PATIENT_BANNER_LINE` matches the `"(id #..., dob:
  .../.../...)"` signature — a shape that only ever appears in this exact
  demographic banner, never clinical narrative — and drops the whole line, whatever
  name precedes it, wherever it recurs. Explicit product call (per the "remove
  entirely, don't redact-and-hope" principle above): don't depend on correctly
  tokenizing/broadcasting a name inside this banner every time; just remove it.
- **v4** fixed a much bigger problem than any single missed identifier: on
  a real ~12,500-word visit summary, Clean Note collapsed it to ~2,500 words,
  silently deleting Vitals, Allergies, Medications, Vaccines, Problems, Family
  History, Social History, Surgical History, GYN History, Obstetric History, and
  Past Medical History — all genuine, coding-relevant documentation, not
  administrative noise. The cause: the header/body boundary (previously
  `CLINICAL_CONTENT_MARKER`) only recognized narrative SOAP/HPI-style section names
  as "real clinical content starts here." On a note whose layout puts a full chart
  review *before* the HPI narrative (a very common EHR visit-summary shape), all of
  that chart review got treated as pre-clinical "header" and dropped wholesale
  right along with the actual demographic banner. Fixed by renaming it to
  `CHART_CONTENT_MARKER` and broadening it to also recognize these standard EHR
  review-section headers (Vitals, Allergies, Medications, Vaccines, Problems,
  Family/Social/Surgical/Past Medical/GYN/Obstetric History, Screening, ROS,
  Physical Exam) as equally valid starts of real documentation — narrowing the
  dropped region back down to whatever genuinely comes before the *first* real
  section (typically just a short letterhead/demographic banner, if the export even
  has one), not everything before the narrative specifically. The same real note
  also reproduced the v2 "VA" bug in a new spot: with the header containing both the
  clinic's letterhead/address and the patient banner, `NAME_PATTERN` scanning that
  whole header for "ALLCAPS, Word" shapes pulled a false identifier straight out of
  the address text, and v3.1's broadcast then replaced it everywhere — corrupting
  the clinical abbreviation `"US"` (ultrasound) and the pharmacy name `"WEGMANS
  ALEXANDRIA PHARMACY"`. Fixed by filtering `STREET_ADDRESS_LINE`/`NPI_LINE`/
  `FAX_LINE`/`PROVIDER_PHONE_LINE`/`SECTION_TITLE_LINE`/
  `PRESCRIPTION_ELIGIBILITY_LINE`-shaped lines out of the header *before* running
  `collectIdentifiers` on it, so `NAME_PATTERN` never sees that text at all.
- **v4.1**: verifying v4 against another real note surfaced a pre-existing,
  unrelated bug — a bare `"(703) 922-0264"` (the patient's own contact number) sitting
  on its own line right under Chief Complaint was never redacted at all.
  `PHONE_PATTERN`'s shared leading `\b` sat before an alternation whose first branch
  starts with `"("`, but `\b` only holds at a word/non-word transition, and `"("` is
  non-word on both sides when preceded by whitespace or line-start (the normal case)
  — so the parenthesized-format branch, `"(XXX) XXX-XXXX"`, the single most common
  US phone format, silently never matched anything, in any context, since this
  pattern was added in v2. Fixing detection surfaced a second instance of the exact
  same root cause: the per-line and header-broadcast redaction steps each rebuild a
  fresh `` `\b${escapeRegExp(value)}\b` `` from the raw matched string, which fails
  identically whenever that string itself starts or ends with a non-word character —
  so a line with other real content around the phone number would detect it but then
  silently fail to redact it. Fixed both by adding `toBoundaryPattern`, which only
  adds `\b` at an edge whose own character is a word character, and using it
  everywhere a captured identifier value gets turned into a replace pattern.
- **v5 (current)**: a real behavioral-health (Spravato) note from a different EHR came
  back **empty** after Clean Note when pasted as one long line, and badly corrupted
  otherwise ("History [PATIENT] Present Illness"). Its banner — `"Patient : NAME Date
  of Birth : Aug 30, 2002 Provider Visit Type : ... Date of Visit : PAT0718 : 24 / F :
  Nov 02, 2026"` — repeats on every page, often glued mid-sentence to clinical text.
  Three causes, three fixes:
  1. `LABELED_LINE` captured everything after `"Patient :"` to the end of the line as
     the patient's *name*: the whole line then looked like "nothing but identifiers"
     and was dropped (the entire note, on a one-line paste), and that "name" was split
     into tokens (`of`, `Visit`, `Nov`, `24`...) and broadcast everywhere. Fixed with
     `boundLabelValue` (cut a labeled value at the next known field label via
     `NEXT_FIELD_LABEL`; reject a "name" over `MAX_NAME_WORDS` words or containing
     digits, so `"Patient: 45 yo male presents..."` is no longer treated as a name) and
     `NOT_NAME_TOKENS` (common words/numbers are never broadcast as name tokens).
  2. No detector recognized this banner (month-name DOB, alphanumeric record id, no
     `(id #..., dob: ...)` signature). Fixed with `DEMOGRAPHIC_BANNER`, removed as a
     **span of text, not a whole line**, before anything else runs
     (`stripDemographicBanners`), so clinical text glued to it survives; its name/DOB/
     record id join `confirmedIdentifiers` and get broadcast like header values.
     `DOB_PATTERN` now accepts month-name dates and `ID_PATTERN` accepts `Record Id` and
     letter-prefixed ids.
  3. `CHART_CONTENT_MARKER` didn't know `"Chief Complaints"` (plural) or psychiatric
     headings, so the chief complaint was always dropped as "header", and when the HPI
     heading wasn't at a line start, the first recognized heading was ASSESSMENT and
     HPI/ROS/meds/MSE went with it. Fixed by adding those headings (`chief complaints?`,
     `psychiatric review of symptoms`, `mental status exam(ination)`, `interval
     history`) **and a size guard**, `shouldDropHeader`: the header is dropped wholesale
     only if it's ≤ `MAX_HEADER_DROP_CHARS` (1000) or ≤ 15% of the note — anything
     bigger is almost certainly unrecognized clinical content, so it's cleaned line by
     line instead. A kept header still contributes its labeled/format-based
     identifiers to the broadcast, but **not** `NAME_PATTERN` matches (same "COPD,
     Exacerbation" reason as below).
  Verified with a scratch fixture script (the same transpile-and-`require` approach as
  "Testing a prompt change" under "Verifying changes") covering this note in four line
  layouts (one line, one line per section, PDF-style hard wraps, HPI heading mid-line),
  an unrecognized-first-heading note, and every older shape in this list (letterhead,
  `(id #, dob)` banner, `COPD, Exacerbation`, `(703) 922-0264`, `Return to Office`,
  `ALEXANDRIA, VA` vs. `US`). The old code failed all five new cases (one came back
  empty, another kept 5%); the new code passes all of them with every older case still
  passing.
- Returns `{ cleaned, identifiersFound, mentionsRedacted, removedPercent }`.
  `SoapInput.tsx` shows a success toast summarizing the first two; an explicit
  **warning** toast ("No identifying details recognized — please check the note
  manually") if nothing at all was found/dropped; and — taking precedence over both —
  a warning if Clean Note removed `OVER_REMOVAL_WARNING_PERCENT` (40%) or more of the
  note, since that almost always means clinical content was dropped by mistake (v4 and
  v5 were both silent over-deletions). The cleaned text is still applied in that case;
  the coder re-pastes/re-imports if something is missing. A note that legitimately
  carries a very large insurance/care-team header can trip this too — that's an
  acceptable false alarm for a "review this" prompt.

**Why NAME_PATTERN only ever touches header lines, never body lines** (a regression
introduced and caught while building v3, fixed before it shipped): re-running the same
name-shape check per-line on the *body* to catch local false positives seemed safe
since matches were no longer broadcast — but the pattern itself still fires on a real
clinical term shaped like "ALLCAPS, Word" (`"COPD, Exacerbation"`), and a per-line-only
match still corrupts that one line. The fix is to never run `NAME_PATTERN` outside the
dropped header at all — it exists solely to identify the confirmed patient name, not as
a general-purpose "look for names anywhere" detector.

**The honest limitation** (say this to anyone who asks, don't undersell it): this is a
pattern-matcher, not identity understanding. It cannot catch a name mentioned without a
recognized shape/label, a nickname, an unusual header wording not covered by the keyword
list, or an administrative-content shape not covered by `SECTION_TITLE_LINE`/
`NPI_LINE`/`FAX_LINE`/`PROVIDER_PHONE_LINE`. **This is not a permanent,
one-time-verify-then-forget safeguard**: the cleaned note should always be shown for the
coder to review before Analyze, every time, not just while the feature is new — three
rounds of a real, representative EHR export finding a new gap each time is exactly why.
If you're ever asked to make Clean automatic/silent or skip the review step "since it's
already reliable," push back — see "PHI / name handling" above for why a past
heuristic-only approach was explicitly abandoned here. If another real example slips
through again, that's expected — add a detector (or a whole-line drop rule) for the
specific shape that failed, the way this section's history shows; don't try to
generalize preemptively for shapes you haven't actually seen fail, and don't reach for
broadcasting a match across the whole document again without re-reading the v2 bug
above first.

**Import** (`SoapInput.tsx`'s "Import" button + hidden file input,
`SUPPORTED_IMPORT_EXTENSIONS` in `lib/api.ts`): `.txt` is read directly in the browser
via `file.text()` — no network call, no server involvement. `.docx`/`.pdf` are uploaded
to `POST /api/import-note` (see the API routes section above) since parsing those
formats needs real libraries (`mammoth`, `pdf-parse`) that only run server-side. This
does still mean the raw, un-cleaned file reaches our own backend for text extraction —
that's fine (it's our own server, not a third-party AI, and it's the same trust boundary
`/api/analyze` already operates in), but the extracted text still must go through Clean
Note before Analyze; importing does not clean automatically.

**A real bundling gotcha, already fixed — don't remove the fix**: `pdf-parse` (via
`pdfjs-dist`) locates its own worker script via a runtime require/import relative to its
package location. Bundling it (Turbopack/webpack) rewrites that path and breaks it with
`Setting up fake worker failed: Cannot find module .../pdf.worker.mjs`. Fixed by adding
`pdf-parse`/`pdfjs-dist` to `serverExternalPackages` in `next.config.ts`, which tells
Next.js to let Node resolve them straight from `node_modules` instead of bundling them.
If PDF import ever breaks with a "fake worker"/module-not-found error again after a
dependency bump, check that entry first before assuming the library itself regressed.

**A second, related gotcha — this one only reproduces on Vercel, not locally.**
PDF import worked fine in local dev and even in a local production build/start, but
failed in the actual Vercel deployment with:
```
Warning: Cannot load "@napi-rs/canvas" package: Cannot find module '@napi-rs/canvas'
Warning: Cannot polyfill `DOMMatrix`/`ImageData`/`Path2D`, rendering may be broken.
Error: Failed to load external module pdf-parse-...: ReferenceError: DOMMatrix is not
defined
```
Root cause: `pdfjs-dist`'s legacy Node build needs `DOMMatrix`/`ImageData`/`Path2D` —
real browser APIs that don't exist in Node — and polyfills them at runtime via
`@napi-rs/canvas`, a **native binary** package pulled in transitively by `pdf-parse`
(not a direct dependency of this app). `@napi-rs/canvas` was missing from
`serverExternalPackages`, so Next.js tried to trace/bundle it like a normal JS
dependency for the Vercel serverless function — which doesn't work for a native addon,
so it silently dropped out of the deployed bundle. It's present in `node_modules`
locally (hence no local repro), but the deployed function's packaged `node_modules`
didn't include it.

Fixed the same way as the worker gotcha above — add it to `serverExternalPackages`
(now `["pdf-parse", "pdfjs-dist", "@napi-rs/canvas"]`) — plus one more piece pdf-parse's
own troubleshooting guide calls out specifically for serverless platforms: `import
"pdf-parse/worker"` **before** `import { PDFParse } from "pdf-parse"` in
`api/import-note/route.ts`, to register the worker before anything needs it. Verified
locally (production build + `next start` + a real multipart PDF upload via `curl`) that
extraction still works correctly after both changes — but since the actual failure mode
only ever reproduced on Vercel's serverless packaging, not in any local environment,
treat a real deploy as the only true confirmation; if PDF import ever breaks again in
production specifically (not locally), a missing/incomplete `serverExternalPackages`
entry for some native dependency is the first thing to check, not the extraction logic
itself.

## Exporting suggested codes to a persistent Excel file

"Export to Excel" (`CodesTable.tsx`'s only export action) appends one row per
suggested code to a single, persistent local `.xlsx` file that accumulates across
exports/sessions, so a coder handling many cases ends up with one running workbook
rather than a new file per export — this was an explicit ask: the coder handles a lot
of these files and needs a durable, growing record, not a one-off snapshot.

**There used to be a separate "Export Summary" button** (copied the raw
`{ summary, codes }` JSON to the clipboard) — it was removed once "Export to Excel"
existed, since it covered the same underlying need (getting the coding work out of the
app) with a more useful, durable output. If you find a reference to `handleExport`/a
clipboard-JSON export anywhere, it's stale and should be removed, not reconnected;
`navigator.clipboard` isn't used anywhere in this app anymore.

**Case ID is required and deliberately not auto-generated, with no silent no-op on a
missing one.** A text input next to the export button (`caseId` state in `page.tsx`,
reset by "Reset" along with the rest of the case). The button isn't HTML-`disabled` for
this case specifically — if it were, clicking it without a Case ID would do nothing
with no feedback — instead it stays clickable, and clicking it with an empty Case ID
shows an inline amber hint (`showCaseIdHint` state in `CodesTable.tsx`, positioned
`absolute` under the input) reading "Enter a Case ID first," which disappears the
moment the coder types something. It's still rendered as disabled-*looking* (muted
gray) whenever the Case ID is empty, to signal at a glance that it's not ready, even
though it remains clickable specifically so that hint can fire. The button *is*
genuinely HTML-`disabled` for the other precondition — no codes at all to export —
since there's nothing meaningful to explain there. This was a direct product
decision: an auto-generated id (timestamp, random string) wouldn't mean
anything to the coder when they're scanning the spreadsheet later, so the field exists
specifically for the coder's own case/encounter number, typed by hand. Every appended
row is tagged with this value plus an ISO export timestamp, so rows from different
notes stay traceable in one sheet (columns: Case ID, Exported At, Code, Description,
Type, Source, Modifier, Units, Dx Ref, Payer Type). "Payer Type" is deliberately the
*last* column, not grouped next to Case ID, and `appendCodesToExcelFile` rewrites an
existing file's header row to the current `HEADER_ROW` when (and only when) its first
cell is our own `"Case ID"` header — so a workbook started before that column existed
gets the new header while every older row stays aligned under its original columns
(they just have a blank last cell). Add any future column the same way: at the end,
never inserted in the middle, or existing coders' running files would misalign.

**Dx Ref IS exported, revising the original "hint only, never in Excel" call** — see
"Diagnosis pointer hint" below for that original reasoning (the concern was a bare
letter like "A" being ambiguous once many different cases' rows sit in one running
sheet). Revisited on request: every row already carries its own Case ID, so a
letter only ever needs to be read in the context of its own row's Case ID, not
globally across the whole file — the ambiguity concern doesn't actually hold up once
you account for the column that's already there. `excelExport.ts` now computes this
with the exact same `computeDiagnosisLetters`/`resolveDxReference` logic
`CodesTable.tsx` uses on screen — both extracted into a shared `lib/dxReference.ts`
specifically so the on-screen letters and the exported ones can never drift apart
(they used to be two separate copies of the same logic before this change; don't
reintroduce that duplication by inlining either side again).

**A blank separator row is inserted between each export's batch of rows** (not
before the very first batch ever written, and not when the file currently has only
a header with zero data rows) — purely a readability aid so a coder scrolling
through a file that's accumulated many cases can see at a glance where one case
ends and the next begins. Implemented as a single `rows.push([])` in
`appendCodesToExcelFile` before the new batch is appended, gated on
`existingRows.length > 1` (header + at least one real data row already present).
Confirmed via a standalone script exercising `XLSX.utils.aoa_to_sheet`/`write`/
`read` directly (the usual approach here — the native file picker can't be driven
by browser automation, see below) that a blank row round-trips correctly through a
close-and-reopen cycle rather than being silently dropped by SheetJS.

**Why this can only work in Chrome/Edge, and what that means in practice**: a web page
cannot silently read/write an arbitrary file on the user's disk — the only browser
mechanism for "pick a file once, then keep writing to that same file" is the File
System Access API (`window.showSaveFilePicker`, `FileSystemFileHandle`), which Firefox
and Safari don't implement at all. `isExcelExportSupported()` in `lib/excelExport.ts`
checks for this and `handleExportExcel` in `page.tsx` shows a plain `toast.error(...)`
explaining the browser requirement rather than failing silently or crashing. Don't try
to work around this with a plain `<a download>` blob-download approach as a
"universal" fallback — that creates a **new file every export** (defeating the one
persistent file requirement) and was explicitly not what was asked for.

**How the persistence actually works** (`lib/excelExport.ts`): the chosen
`FileSystemFileHandle` is stored in IndexedDB (`ensureFileHandle`/`getStoredHandle`/
`storeHandle`) so it survives page reloads — the coder doesn't need to re-pick the
file on every visit, only when there's no stored handle yet or the browser's grant for
it has lapsed (`queryPermission`/`requestPermission`). This is a browser security
requirement, not a bug: browsers deliberately refuse to let a page silently reopen a
previously-chosen file without this re-confirmation step, so an occasional native
permission prompt on this flow is expected, not something to "fix" away. On each
export, the existing file's current rows are read back (`readExistingRows`, via
`XLSX.read`/`sheet_to_json`) — if the file is empty or unreadable (e.g. the coder
pointed it at an unrelated file), it's treated as empty rather than failing the
export — new rows are appended in memory, and the whole workbook is rewritten via
`FileSystemWritableFileStream` (`createWritable`/`write`/`close`). There's no way to
append to an `.xlsx` file as a binary format without parsing and rewriting the whole
thing — this isn't a missed optimization.

`FileSystemFileHandle`'s permission methods and `showSaveFilePicker` aren't in
TypeScript's bundled `dom.d.ts` yet — see `lib/fileSystemAccess.d.ts` for the minimal
ambient declarations this needed; extend that file rather than reaching for a
third-party `@types` package if more of the API gets used later.

**"Change file"**: until this was added, there was no way to pick a different file
once one was remembered — short of a coder manually clearing their browser's site
data, every export went to whatever file was chosen the very first time, forever.
`clearStoredHandle()`/`hasStoredHandle()` in `excelExport.ts` back a small "Change
file" button in `CodesTable.tsx`, shown next to "Export to Excel" **only when a
handle is actually stored** (`hasStoredFile` state, checked via `hasStoredHandle()`
in a mount-time `useEffect`, re-checked after every export attempt since a
successful one may have just established a handle for the first time). Clicking it
only deletes the stored `FileSystemFileHandle` reference from IndexedDB — it does
**not** touch the actual file already on disk — so the next export call falls
through `ensureFileHandle()`'s "no stored handle" branch and prompts again.
`onExportExcel` had to change from `() => void` to `() => Promise<void>` for
`CodesTable.tsx` to `await` it before re-checking stored-handle state;
`handleExportExcel` in `page.tsx` was already `async`, so this was a type-signature
correction, not a behavior change.

**Which native picker that re-prompt uses changed after a real report**: a coder
using "Change file" to re-point at the *same* file they'd already been using hit the
browser's native "Replace?" confirmation — alarming-sounding (though actually
harmless; see below) and confusing since they weren't trying to replace anything.
Root cause: re-prompting always used `showSaveFilePicker()`, and browsers show that
"Replace?" confirmation any time a Save dialog is pointed at a file that already
exists — standard behavior in any desktop app, not specific to this feature, but
unexpected here since the coder's intent was "keep using this file," not "overwrite
it." (It's non-destructive either way — `appendCodesToExcelFile` always reads the
file's existing rows before writing, so confirming "Replace" doesn't lose anything;
the confusion was purely about the prompt's wording, not actual data loss.)

Fixed by tracking one more bit of state, `EVER_HAD_HANDLE_KEY` in `excelExport.ts` —
set the first time a handle is ever stored (`storeHandle`) and, critically, **never**
cleared by `clearStoredHandle()` (unlike `HANDLE_KEY`, which that function does
clear) — so `ensureFileHandle()` can tell "this coder has never done this before"
apart from "they have before, the handle's just gone right now (cleared, or
permission lapsed)":
- **Never before** → `showSaveFilePicker()`, unchanged — needs the ability to
  *create* a brand-new workbook, which only a Save dialog offers.
- **Before, but no current handle** → `showOpenFilePicker()` instead (new
  `OpenFilePickerOptions`/`Window.showOpenFilePicker` ambient types added to
  `lib/fileSystemAccess.d.ts`). An Open dialog only selects *existing* files, so it
  never shows a "Replace?" prompt — appropriate here, since by definition this
  coder already has a file from before and is almost certainly re-pointing at it
  (very likely that exact file) rather than starting fresh. One extra step a Save
  dialog doesn't need: a handle from `showOpenFilePicker()` only carries *read*
  permission by default (unlike `showSaveFilePicker()`, which grants readwrite
  automatically since writing is the whole point of a save dialog) — so
  `ensureFileHandle()` explicitly calls `handle.requestPermission({mode:
  "readwrite"})` on it before use, or the later `createWritable()` would fail.

**Trade-off, accepted deliberately**: a coder can no longer create a brand-new file
through "Change file" once they've used this feature before — only re-attach to an
existing one (an Open dialog has no "type a new filename" capability at all). If
that's ever genuinely needed, the workaround is creating an empty `.xlsx` by hand
first (Finder/Explorer, or any spreadsheet app), then picking it via "Change file."
This was discussed and accepted as the right trade-off for fixing the much more
common "I want to keep using my existing file" case — don't revert to always using
`showSaveFilePicker()` to restore "create new" without re-solving the "Replace?"
confusion some other way first.

**A real gap in the first version of this fix — backfilling `EVER_HAD_HANDLE_KEY`
for a handle that predates it.** The very first implementation only ever set that
flag inside `storeHandle()`, so a coder whose stored handle came from *before* this
fix shipped had a `codesFileHandle` but no `EVER_HAD_HANDLE_KEY` — and clicking
"Change file" for the first time since the fix reproduced the exact "already exists,
replace?" prompt the fix was meant to eliminate, because `hasEverHadHandle()` still
read `false`. Two backfill points were needed, not one, since either of two
different real sequences could hit this gap:
- A normal export running before "Change file" is ever clicked →
  `ensureFileHandle()`'s `if (stored)` branch now calls `markEverHadHandle()`
  unconditionally whenever it finds an existing handle, regardless of whether the
  flag was already set.
- **"Change file" clicked as the very first action**, with no export in between
  (the actual sequence that surfaced this) → `ensureFileHandle()`'s backfill never
  gets a chance to run, since nothing calls it. Fixed by having
  `clearStoredHandle()` *itself* (re-)set `EVER_HAD_HANDLE_KEY` before deleting
  `HANDLE_KEY` — safe to do unconditionally because the UI only ever calls this
  function when "Change file" is visible, which only happens when
  `hasStoredHandle()` is true, so "this function is running at all" already proves
  a handle existed a moment ago, independent of whether the flag had been set yet.

One residual, accepted limitation: a coder who *already* hit this bug before the
backfill landed — i.e., already clicked "Change file" under the broken version,
leaving them with no handle AND no flag — is indistinguishable from "never used
this feature" by the time the fix arrives; there's nothing left to backfill from.
Their very next export still shows the Save picker one last time (and a "Replace?"
prompt if they re-pick the same filename, safe to confirm as always), which
re-establishes the flag — every "Change file" after that one catch-up export works
correctly. Not worth engineering around further; it only affects whoever hit the
original bug in the narrow window before this fix shipped.

**A real testing limitation worth knowing**: `showSaveFilePicker()` opens a native
OS-level file dialog that browser automation cannot drive or dismiss (the same
limitation noted for testing file import — see "SOAP note import & de-identification"
above). Verify the UI (Case ID field, button enabled/disabled state) and the row-
building/XLSX read-write logic in isolation (e.g. a standalone script exercising
`XLSX.utils.aoa_to_sheet`/`XLSX.write`/`XLSX.read` directly) rather than trying to
automate a real click through the native picker.

## Reference-only tool — accept/reject/modify workflow and accuracy tracking removed

Earlier versions of this app had a full review workflow: each Suggested Code row had
Accept/Reject/Modify buttons (`RowActions`, `ModifyForm` in `CodesTable.tsx`), a
`CodeStatus` (`'pending' | 'accepted' | 'rejected' | 'modified'`) on every
`SuggestedCode`, and a sticky bottom `AccuracyBar` computing live Precision/Recall from
those statuses. **All of that was removed** — there is no `CodeStatus` field, no
accept/reject/modify actions, and no `AccuracyBar` component. The app now just displays
what the AI (and optionally Optum) suggests, plus whatever the coder adds manually via
"Add missed code"; the coder acts on the codes outside this tool. This was an explicit
product decision ("this platform is for reference only"), not an oversight — don't
reintroduce status tracking, row actions, or an accuracy/precision-recall score without
being asked again, even though it's a natural-looking feature to add back. The export
button in `CodesTable.tsx`'s header (originally "Export Summary," a JSON-to-clipboard
copy; now "Export to Excel," see "Exporting suggested codes to a persistent Excel
file" below) survived this removal since it's a separate feature from accuracy
tracking.

## Codes are validated, not copied

`lib/openai.ts`'s prompt does NOT treat a code already written in the note as
automatically correct. Providers can mis-code too (wrong specificity, stale copy-paste
from another visit, etc.), so for both `Diagnosis.icd10Hint` and `Procedure.cptHint` the
model is instructed to independently work out the correct code from what's actually
documented, then compare that against any code the note already states:
- If they agree, use the note's code.
- If they disagree, use the code the model determined to be correct, and add a
  `clarificationsNeeded` item flagging the discrepancy in plain language so the coder
  knows to double-check it with the provider — the model doesn't silently overwrite a
  provider's code without a trace.
- If the model can't confidently determine a correct code either way, the field is left
  `null` (never fabricated) and a `clarificationsNeeded` item asks for whatever's
  missing.

This replaced an earlier, briefer rule that said to always carry a note-provided code
through verbatim without checking it — that was discarded specifically because it made
the app a rubber stamp for a doctor's documentation mistakes instead of a coder's
independent check. If you touch this logic again, keep the "verify, don't blindly
trust either party" framing rather than defaulting back to verbatim copy.

## Resolving conflicting details within a single note

A note can contradict itself across its own sections — most commonly a stated
Postoperative Diagnosis vs. the Findings/procedure narrative that follows it, or a
Preoperative vs. Postoperative Diagnosis. `SYSTEM_INSTRUCTION` resolves this with an
explicit priority, highest first: **(1) findings-type statements** describing what was
actually observed/discovered — whether under an explicit "Findings" heading or
described elsewhere in the procedure narrative — **(2) the postoperative diagnosis**,
**(3) the preoperative diagnosis/estimate**. This only kicks in on a genuine
*conflict* (something that contradicts a higher-priority source) — most notes' findings
just add detail that agrees with the diagnosis, and the postoperative diagnosis is still
used normally in that ordinary case; don't let this instruction make the model
second-guess a diagnosis every time findings are merely present.

Two real notes drove this, both still useful as regression cases if this logic ever
needs revisiting:
- A hernia repair note: `3.5 cm` preoperative estimate vs. `12.0 cm` postoperative
  diagnosis/intraoperative finding (multiple defects combined). Preop-vs-postop
  conflict — resolved by using the confirmed `12.0 cm` figure, which flips the CPT size
  bracket from `49593` (3–10cm) to the correct `49595` (>10cm).
- A renal fluoroscopy note: Postoperative Diagnosis still read "Calculus of kidney"
  (apparently carried over unedited from the Preoperative Diagnosis), but the Findings
  explicitly stated no renal stone was identified and that the visible calcifications
  were confirmed to be outside the kidney. Findings outrank the stated postop diagnosis
  here — the model determines its best-effort diagnosis from the negative finding
  instead of defaulting to "Calculus of kidney," and always adds a
  `clarificationsNeeded` item spelling out the contradiction (e.g. "the postoperative
  diagnosis states kidney calculus, but the findings describe no renal stone
  identified — confirm the correct diagnosis") so the coder can verify with the
  provider rather than have it resolved silently.

**A real ceiling worth knowing before chasing more consistency here**: `OPENAI_MODEL`
(currently `gpt-6.2-sol` in `.env.local`, a reasoning-tier model) rejects both
`temperature` and `top_p` outright (confirmed with a direct test call on both
`gpt-5.6-sol` and `gpt-6.2-sol` — both return a `400 Unsupported parameter` error), and the Responses API doesn't expose a `seed`
parameter at all. So there is no supported way to force full determinism via the API.
This conflict-resolution priority narrows how often the model lands on the wrong side
of a genuine contradiction, and reliably ensures the contradiction itself always gets
surfaced in `clarificationsNeeded` — but the exact fallback code it picks when a
conflict like the kidney example above occurs can still vary run to run (there isn't
always a single obvious ICD-10 code for e.g. "suspected but ruled out"). Don't treat
future variance here as evidence this instruction isn't working — check whether the
contradiction is still being *flagged* consistently before assuming it's regressed.

## A targeted fix, not a generic one — "incision" doesn't always mean an open approach

On a real sacral neuromodulation note, the model consistently (reproduced 3/3 runs)
mis-selected CPT `64581` ("Incision for implantation of neurostimulator electrode
array... sacral nerve") instead of the correct `64561` ("**Percutaneous** implantation
of neurostimulator electrode array... sacral nerve"), even generating its own
description calling the approach "incisional." The actual documented technique was
needle → guidewire → fascial dilator — standard percutaneous placement — with a small
2.0cm incision made only to visualize the guidewire/foramen externally, not to
surgically dissect down to the nerve. The model was anchoring on the literal word
"incision" appearing in the note, without registering that an incision made purely for
visualization during an otherwise needle/wire-based approach doesn't make the approach
"open."

Fixed with a narrow instruction scoped specifically to peripheral/sacral nerve
electrode/lead implantation (see the `cptHint` bullet in `SYSTEM_INSTRUCTION`), not a
sitewide rule about inferring surgical approach from keyword presence generally —
deliberately, per this file's own standing principle (see the de-identification
history above for the same lesson learned the hard way): fix the specific shape that
actually failed, don't generalize preemptively for other procedure families you
haven't actually seen fail the same way. If the same "incision ≠ open approach"
mistake turns up on an unrelated procedure later, that's the signal to generalize it
then, not now.

## Implanted device supply codes: the test is "does the procedure code already name this part," not a device allowlist

A real sacral neuromodulation note exposed a gap: the coder team confirmed that
`C1767` (the HCPCS code for the implanted Axonics generator/battery) should be
reported as its own procedure line alongside `64561`/`64590` — the model wasn't
generating it at all, likely because the bundling rule above ("don't list a minor
incidental step separately") was over-applying to it.

This went through three iterations before landing on a rule worth keeping:
1. First attempt: "implanted device/hardware" generically gets its own HCPCS line.
   Too broad — the model started also adding a supply code for the
   **electrode/lead array** (`C1778`), inconsistently (sometimes present, sometimes
   not, across otherwise-identical runs), which the coder team confirmed is wrong —
   confirmed ground truth for this note is exactly `64561`, `64590`, `C1767`,
   nothing else.
2. Second attempt: narrowed to literally "an implantable pulse generator or
   battery" by name, excluding the lead explicitly. This fixed the immediate case
   (confirmed 3/3 runs) but was a hardcoded device-type allowlist — it would have
   silently failed to catch an *unrelated* device family's generator/separately-
   costed hardware the same way, since nothing in the instruction generalized past
   "generator or battery."
3. **Current**: replaced the device-name check with a structural test — does the
   *inserting procedure's own code description* already name this exact component
   as the thing it places? A neurostimulator "electrode array" placement code
   (`64561`) already covers the lead itself, so the lead doesn't get a separate
   supply code. A "pulse generator" *insertion* code (`64590`) describes the act of
   inserting an already-manufactured device, not the device itself, so the
   generator's own cost isn't captured by that procedure code and does need its
   own line. This is the same conclusion as attempt 2 for this specific note, but
   stated as a test that applies to any device/procedure pair (a cardiac device
   generator, an infusion pump, etc.) the model hasn't been told about by name —
   not a list to extend every time a new device family shows up in a note.

Re-tested against the earlier PNS implant note (a different device family, with its
own pre-existing ambiguity — the note names three different manufacturers for the
same device: Nalu, Curonix, and Boston Scientific) to confirm attempt 2 generalized
correctly before moving to attempt 3: the model also recognized that note's
generator needs its own HCPCS line, but — since it can't confidently identify which
manufacturer's device code applies — it left the code blank and added a
`clarificationsNeeded` item asking for the device identity, rather than guessing.
That's the intended behavior from the "never guess a code you're not confident in"
instruction, not a gap. (Re-verified attempt 3 after an earlier mid-session OpenAI
credits outage was resolved: 3/3 clean runs on the sacral note — exactly `64561`,
`64590`, `C1767`, no `C1778` — and the PNS note still correctly left its own generator
code blank with a clarification given its manufacturer ambiguity.)

## ICD-10 specificity comes from the diagnosis statement, not the procedure target

A coder's review of the PNS implant note's `G58.8`/`G57.81` flip-flopping (see the
non-determinism discussion in `lib/openai.ts`'s instructions above) resolved it with a
rule, not a code preference: she would code the more specific `G57.81` ("...of right
lower limb") **if the diagnosis/assessment statement itself named the nerve** — but
this note's Assessment line reads only `"Other specified mononeuropathies - G58.8"`,
with no nerve named there (the nerve — "right infrapatellar saphenous nerve" — is only
named in the Procedure section). Since the diagnosis statement itself doesn't specify
it, the generic `G58.8` is correct, even though the procedure target is specific.

This is a mechanically checkable rule — "does the diagnosis/assessment line itself
name the structure" — not an open-ended specificity judgment, which is exactly why it
fixed the flip-flopping: added to the `icd10Hint` bullet in `SYSTEM_INSTRUCTION`,
instructing the model to derive anatomic specificity only from the diagnosis
statement itself, never imported from the procedure description or elsewhere in the
note just because a structure is named there. Verified 4/4 consistent runs on the PNS
note post-fix (previously alternating roughly evenly between the two codes), with no
effect on the sacral note's diagnoses or either note's procedure codes.

Coding the generic form correctly doesn't mean the gap should go unmentioned, though —
whenever the diagnosis statement is less specific than a structure named elsewhere in
the note (this note's exact case), a `clarificationsNeeded` item is added noting the
mismatch and that a more specific code may be available if the provider
confirms/updates the diagnosis statement, so the coder can decide whether to query it.
Verified 3/3 runs: `G58.8` stayed stable and the mismatch was flagged every time, with
wording varying (e.g. "...while the procedure identifies the right infrapatellar
saphenous nerve...") but the substance consistent.

## Modifiers: the examples list is scoped to what's been seen, not exhaustive — telehealth was a gap

A real behavioral-health/psychotherapy note exposed a gap in the `modifier` bullet of
`SYSTEM_INSTRUCTION`: the note stated outright, in its own header, `"Place of service:
Telehealth"` — about as unambiguous a signal as a note can give — but the model never
attached modifier `95` (synchronous telemedicine service) to the psychotherapy
procedure line. Comparing against a general-purpose ChatGPT run on the same note (which
did pick up `95` from that exact line) surfaced the cause: the `modifier` bullet's
examples (`"25"`, `"59"`, `"50"`, `"RT"/"LT"`) were all drawn from surgical/procedural
scenarios — the same set of real notes that drove every other targeted fix in this
file (see "A targeted fix, not a generic one" and "Implanted device supply codes"
above) — and telehealth-delivered encounters were never part of that set. This wasn't
the model declining to guess on weak evidence (contrast with the CPT-code gap on the
same note, where the only timing cue was a *future* treatment-plan ceiling, not this
encounter's actual duration — correctly left blank); the note's telehealth statement
was as explicit as a modifier source gets, but the instruction never told the model
telehealth was a category to look for at all.

Fixed by adding `"95"` to the `modifier` bullet's example list and a dedicated clause:
when the note states the encounter itself was delivered via telehealth/telemedicine
(e.g. `"Place of service: Telehealth"`, "via video visit"), add modifier `95` — framed
explicitly as reading a statement already in the note, not inferring one, to keep it
consistent with the bullet's existing "don't guess or invent a modifier" rule.
**Since superseded in part by payer type** (see "Payer type — Medicare vs. Commercial"
below): `95` is now only the *Commercial* rule; under Medicare, telehealth is
signalled by place-of-service instead, so the clause now defers to the payer's
`TELEHEALTH_RULES` entry rather than always adding `95`.

**Follow-up — the root cause was the anchoring mechanism itself, not just a missing
`95` example.** Flagged when asked "if any other modifiers are there, shouldn't those
also get picked up?": the bullet's wording was already technically general ("add a
modifier... ONLY when the note's circumstances clearly call for one"), but the model
tracks the concrete examples it's shown far more reliably than it generalizes from the
abstract clause sitting next to them — so any modifier category with no worked example
(assistant surgeon, resident/teaching-physician involvement, professional/technical
component split, etc.) was likely suffering the exact same blind spot `95` did, for the
same reason, even though nothing in the instruction technically forbade it. Rather than
chasing every individual modifier one real-note failure at a time (the usual pattern in
this file), the bullet now says outright that the listed examples illustrate the *kind*
of circumstance that calls for a modifier and are not the complete list, and tells the
model to apply any other standard modifier its own coding knowledge supports under the
same "only when the note clearly and explicitly supports it" standard. This is a
narrow exception to this file's usual "don't generalize preemptively" principle (see "A
targeted fix, not a generic one" above) — justified here because the fix addresses the
*mechanism* that caused the observed `95` failure (example-anchoring), not because
we've confirmed every other modifier category independently; it doesn't assert any
specific new modifier is needed, it just removes the unintended "only these five exist"
reading that caused this one to be missed. Still verify any newly-surfaced modifier
against a real note before trusting it, the same as everything else in this file.

## Per-field Optum code search — real integration, live

When a diagnosis's ICD-10 code or a procedure's CPT/HCPCS code is left blank (per
"Codes are validated, not copied" above — the model wasn't confident enough to assign
one), `SummaryPanel.tsx` shows a "Search Optum" link right under that blank field.
Clicking it queries Optum's real **RealTime eContent** term-search API and renders the
results as a collapsible tree; clicking a leaf code fills the field (and adds/updates
the matching row in the Suggested Codes table, tagged `source: "Optum"`). This is a
**different, unrelated feature from the standalone "Look up a code" tool** in
`CodesTable.tsx`, see "Standalone Optum code lookup" below — don't conflate the two
(a third, the bulk "Get Codes via Optum" button, existed earlier and was removed, see
"What this app is" and "API routes" above).

The widget itself lives in its own file, `src/components/OptumCodeSearch.tsx` (it used
to be defined inline inside `SummaryPanel.tsx` — extracted so both this and the
standalone lookup below could share the recursive tree renderer without duplicating
it). It has an explicit "×" close button in the panel header, and also closes on
Escape or a click/tap outside it (`useEffect` + a `containerRef`, in
`OptumCodeSearch.tsx`) — an earlier version only had the toggle link itself to close
it, which wasn't discoverable once the panel covered it; don't remove all three ways
to close it again.

- **Auth**: `src/lib/optum.ts` exchanges `OPTUM_CLIENT_ID`/`OPTUM_CLIENT_SECRET` for a
  short-lived Bearer token via `client_credentials` grant against
  `https://apigw.optum.com/apip/auth/sntl/v1/token` (form-urlencoded POST). **These env
  vars hold the real OAuth client id/secret, NOT an access token** — an access token
  was mistakenly pasted into `OPTUM_CLIENT_SECRET` once during setup; it's a JWT with
  `iat`/`exp` ~2 hours apart and would silently stop working a couple hours later. If
  you ever see a JWT-looking value in `OPTUM_CLIENT_SECRET`, that's the same mistake —
  it needs the actual client secret instead.
- **Token caching**: the fetched token is cached in a module-level variable
  (`cachedToken` in `lib/optum.ts`) and reused until ~60s before its `expires_in`
  elapses, then refreshed automatically. This is in-memory only — reset on every cold
  start, not shared across instances. Fine at this app's scale; revisit with a shared
  cache (Redis, etc.) only if this is deployed multi-instance. `searchOptumCodes` also
  retries once on a `401` (clears the cache and re-fetches) in case a token was
  revoked/rejected early.
- **Search endpoint**: `GET https://realtimeecontent.com/ws/codetype/{codeType}/termsearchgroups/{term}`
  with `codeType` one of `"cpt" | "hcpcs" | "icd10cm"` (`OptumCodeType` in
  `types.ts` — deliberately lowercase/vendor-shaped, distinct from our own
  `CodeType`/`ProcedureCodeType`), query `data=rank,desc,desc-full&maxresults=50`. The
  response is a recursive tree (`OptumSearchNode`: `code`, `rank`, `desc`, `descFull`,
  `node: OptumSearchNode[]`) — a node with an empty `node` array is a real, selectable
  code; anything else is a grouping/range node (e.g. "K0001-K0195") that exists only to
  organize the tree and isn't itself selectable. `OptumResultNode` in the shared
  `src/components/OptumResultTree.tsx` renders this recursively, expanding/collapsing
  group nodes and treating leaves as clickable buttons — its `onSelect(code, desc)`
  passes back both the code and the leaf's own description, even though this per-field
  widget only uses `code` (it already knows its own field's description); the
  standalone lookup below needs `desc` too, which is why the shared renderer passes
  both.
- **UI wiring**: `DiagnosisEditor` searches `codeTypes={["icd10cm"]}` using
  `diagnosis.condition` as the term; `ProcedureEditor` searches
  `codeTypes={["cpt", "hcpcs"]}` (a small tab toggle lets the coder switch) using
  `procedure.description` as the term. The `OptumCodeSearch` widget only renders when
  the corresponding field is falsy — once a code is filled (by search or by typing),
  the widget disappears; clearing the field brings it back. The results panel is
  `absolute`-positioned as a floating overlay (not laid out inline) specifically
  because the code field's column is only `sm:w-32` — too narrow for a tree with
  descriptions; don't move it back into normal flow without solving that width problem
  again.
- **Populating both places at once**: selecting a leaf calls `onOptumSelect` (passed
  down per diagnosis/procedure from `SummaryPanel`), which does two things: updates
  `summary` (via the existing `onChange`) so the field shows the code, AND calls
  `onOptumCodeSelected` (a new `SummaryPanel` prop, wired to `handleOptumCodeSelected`
  in `page.tsx`) to upsert a row into the `codes` table by id (`ai-${diagnosis.id}` /
  `ai-${procedure.id}` — same id scheme `codesFromSummary` uses, so it's a true upsert,
  not a duplicate, if a row already exists for that id). Keep both halves in sync if
  you touch this path — filling only the summary field without updating the table
  would silently hide the new code from the actual coding deliverable.

## Standalone Optum code lookup — real integration, live

A third, independent way to get a code: `CodesTable.tsx` has a "Look up a code" button
(next to "Add missed code") that isn't tied to any specific diagnosis/procedure. The
coder types any term, picks a code type (**ICD-10 / CPT / HCPCS**, all three — unlike
the per-field search, which is scoped to the field it's attached to), and hits Search.
Selecting a leaf from the results tree **appends a new row straight to the Suggested
Codes table** (`source: "Optum"`) via `onAdd`/`handleAddFromOptum` in `page.tsx` — there
is no existing field to also fill, unlike the per-field version.

- Lives in `src/components/OptumLookup.tsx`, reusing the same shared
  `OptumResultNode` tree renderer as `OptumCodeSearch.tsx` (see
  `OptumResultTree.tsx`). The trigger is still a small button styled like
  `AddCodeRow`'s (dashed-border on mobile, text link on desktop), but the search
  UI itself opens in a **`Modal`** (`src/components/Modal.tsx`) rather than expanding
  inline — an inline panel kept pushing the whole Suggested Codes table down every
  time it opened or the tree grew, and a collapsible tree with descriptions needs
  real width/height to be readable, which a centered modal gives it (unlike the
  per-field search's cramped `sm:w-32` column, which is why that one instead floats
  as an `absolute` overlay — two different problems, two different fixes; don't
  conflate them or "fix" one using the other's approach).
- `Modal.tsx` is a generic, reusable shell (backdrop + centered dialog, portaled to
  `document.body` via `createPortal` so it always stacks above everything regardless
  of where it's rendered from): closes on Escape, on a backdrop click, or its own "×",
  locks background scroll while open, and focuses the dialog on open (`OptumLookup`
  additionally focuses its own search input via a `ref`). Reach for this instead of a
  one-off overlay if another feature needs a modal — don't build a second bespoke one.
- **Deliberately does not auto-close after adding a code** — unlike the per-field
  widget (which closes because it only has one slot to fill), this one stays open so
  the coder can search once and add several related codes in a row (e.g. searching
  "wheelchair" under HCPCS and adding more than one accessory code). It closes only via
  the modal's close mechanisms (its "×", Escape, or clicking the backdrop), which also
  resets the term/type/results back to defaults.
- Each `SuggestedCode` row it creates gets a fresh id off `optumCodeCounter` in
  `page.tsx` (`optum-${n}`) — a module-level counter, not per-render state, so ids
  stay unique across repeated additions.
- Selecting the same code twice appends two separate rows (no dedup) — same as the
  existing manual "Add missed code" behavior, so this isn't a new inconsistency.

## Diagnosis pointer hint — CMS-1500 Box 24E, coder-facing only (SummaryPanel and Suggested Codes)

The CMS-1500 claim form lists diagnoses in Box 21, lettered A-L, and each service
line's Box 24E ("diagnosis pointer") says which specific letter(s) justify *that*
line's medical necessity — not "every diagnosis from the encounter," a specific
subset per procedure. Coders currently do this mapping by hand, and the common
failure mode is "shotgun pointering" — linking every diagnosis to every procedure
"to be safe," which some payers reject or flag for review. This feature surfaces
the AI's own understanding of that linkage as a read-only hint next to each
procedure in `SummaryPanel.tsx`, so the coder has something to check against
rather than reconstructing it from the note unaided.

**Deliberately scoped to AI-generated procedures/diagnoses only.** A manually-added
diagnosis or procedure (`AddCodeRow` in `CodesTable.tsx`) has no note text for the
model to reason over, so there's nothing to link automatically — the coder handles
that mapping themselves, same as they always have. This was an explicit product
decision when scoping the feature, not an oversight: don't try to retrofit
AI-style linking onto manual/Optum-added codes.

**Deliberately a hint, not claim data.** `Procedure.linkedDiagnosisIds` drives a
read-only display in both `SummaryPanel.tsx` and `CodesTable.tsx` (see below) — it
isn't written back onto any editable field a coder might mistake for something
already transcribed onto the real form. It originally stayed out of the Excel export
too; that was later revisited and the resolved letters **are** now exported as a
"Dx Ref" column — see "Exporting suggested codes to a persistent Excel file" above
for why the original ambiguity concern no longer held once every row carries its
own Case ID.

- **Data model**: `Procedure.linkedDiagnosisIds: string[]` (`types.ts`) — a list of
  `Diagnosis.id`s, always present (empty array, never `undefined`/`null`), unlike
  every other optional `Procedure` field. Referencing by id rather than by letter
  position was a deliberate choice: letters are recomputed from `summary.diagnoses`'s
  current order every render (see below), so an id survives a diagnosis being
  edited; a stored letter wouldn't.
- **Prompt**: a new `linkedDiagnosisIds` bullet in `SYSTEM_INSTRUCTION`
  (`lib/openai.ts`), scoped per procedure — "only the diagnosis(es) THIS
  procedure's own documentation ties it to," explicitly not the whole problem
  list. Follows the same "never guess" discipline as `icd10Hint`/`cptHint`/
  `modifier`: when the note doesn't clearly tie a procedure to a specific
  diagnosis (e.g. a general visit addressing several unrelated problems with no
  procedure-specific tie), the model leaves `linkedDiagnosisIds` empty for that
  procedure and adds a `clarificationsNeeded` item instead of linking everything
  "to be safe" — the same failure mode this feature exists to help the coder avoid,
  so the model itself is held to not reproducing it.
- **Two form-limit checks, both surfaced via `clarificationsNeeded`, not silently
  enforced**: (1) CMS-1500 Box 21 only has room for 12 diagnoses (A-L) — if the
  model identifies more, it adds a clarification noting the coder will need to
  prioritize/consolidate. (2) Some payers cap diagnosis pointers at 4 per service
  line — if a single procedure's documentation would need more than 4 linked
  diagnoses to fully capture, that's flagged too, naming the procedure. Neither
  check truncates anything automatically — truncating a genuinely-supported link
  to satisfy a payer limit would be the model silently deciding something it
  isn't positioned to decide; flagging it lets the coder make that call.
- **Rendering in `SummaryPanel.tsx`**: `diagnosisPointers` is computed once per
  render from `summary.diagnoses.slice(0, 12)` (`DiagnosisPointer[]`: id, letter,
  condition) and passed down to every `ProcedureEditor`, which filters it against
  its own `procedure.linkedDiagnosisIds` and renders a small teal badge row — "A
  Type 2 diabetes...", "B Essential hypertension..." — only when at least one
  diagnosis is linked (same "don't render an empty hint" pattern as the Modifier/
  Units columns in `CodesTable.tsx`). Purely a derived display value, computed
  fresh every render — there's no stored "letter" anywhere, so there's nothing to
  keep in sync if diagnoses are edited.

**Also surfaced in the Suggested Codes table** (`CodesTable.tsx`) — this is the
table a coder actually works from/exports, so it's the more direct place to catch
a pointer mistake, and it needed its own lettering pass rather than reusing
`SummaryPanel`'s: `codesFromSummary()` (`page.tsx`) only turns a diagnosis/
procedure into a row once it has an assigned code (`.filter((d) => d.icd10Hint)`),
so the set of diagnoses actually visible in this table is a filtered, and
potentially reordered-relative-to-`SummaryPanel`, subset — reusing
`SummaryPanel`'s letters here would risk a procedure pointing at a letter with no
matching row anywhere on screen, which is far more confusing inside "the
deliverable table" than it would be in the full-detail Summary view. Instead:
- `SuggestedCode.linkedDiagnosisIds?: string[]` (`types.ts`) — `codesFromSummary`
  copies `procedure.linkedDiagnosisIds` onto the corresponding AI procedure row
  (`undefined` when empty, matching the existing `modifier`/`units` optionality
  convention on this type, rather than carrying an always-present empty array the
  way `Procedure.linkedDiagnosisIds` itself does).
- `computeDiagnosisLetters()` (`lib/dxReference.ts`, shared with the Excel export)
  assigns A-L to whichever `"ICD-10"`
  rows are actually present in the live `codes` array, in table order — this
  deliberately includes Manual- and Optum-sourced diagnosis rows too, not just AI
  ones, since all of them would appear on the real claim's Box 21. Recomputed from
  `codes` on every render, so it never drifts from what's on screen.
- `resolveDxReference()` (also `lib/dxReference.ts`) turns that map into what each row actually shows: a
  diagnosis row shows its own letter; a procedure row shows its
  `linkedDiagnosisIds` resolved through the map (prefixing back to the `ai-${id}`
  row-id scheme `codesFromSummary` uses) and joined with commas — silently
  dropping any linked diagnosis that doesn't resolve to a current row (i.e. it
  still has no code yet) rather than showing a dangling reference. That link
  reappears automatically, with no extra wiring, the moment the coder assigns that
  diagnosis a code in the Summary step, since the map is recomputed from scratch
  every render.
- **UI**: a "Dx Ref" column (desktop table) / inline badge (mobile card), shown
  only when at least one `"ICD-10"` row exists (`showDxReference` — same
  conditional-column pattern as Modifier/Units). Color-coded for an at-a-glance
  read: sky (matching the existing ICD-10 `TypeBadge` color) on a diagnosis row
  itself — "this IS diagnosis A" — vs. teal (matching the `SummaryPanel` hint's
  color) on a procedure row — "this points to A, B." A row with nothing to show
  (a Manual/Optum procedure, or an AI procedure with no resolvable link) renders a
  plain "—", not an empty cell, consistent with the Modifier/Units columns.

## Payer type — Medicare vs. Commercial

The same note can need different codes/modifiers depending on who's billed. The two
payer types the coders actually bill — **Medicare** (traditional Part B,
fee-for-service) and **Commercial** (private insurers) — are always set to one or
the other before Analyze (there is no "none" state). Medicare Advantage and Medicaid were deliberately left
out (not asked for yet); add them as new `PayerType` members with their own
`PAYER_CONTEXT` (and, if needed, `TELEHEALTH_RULES`) entry when they are, rather
than folding them into one of these two.

- **Data model**: `PayerType = "Medicare" | "Commercial"` (`types.ts`),
  `payerTypeSchema` (`schemas.ts`). `AnalyzeRequest.payerType` is required —
  there's no server-side default, so a forgotten payer can't silently fall back to
  one payer's rules.
- **Prompt** (`lib/openai.ts`) — "name the payer, let the model apply its own
  knowledge, spell out only what it's been seen to get wrong." `SYSTEM_INSTRUCTION`
  stays payer-neutral; `payerInstruction(payerType)` appends a short block naming
  the payer (`PAYER_CONTEXT`) and telling the model to apply that payer's
  conventions (modifiers, Medicare G-codes vs. CPT, NCCI bundling/units) from its
  own coding knowledge — plus `TELEHEALTH_RULES` (below) and the payer-neutral
  `BILLING_PRINCIPLES` (see "Bundled services, drugs and time" further down):
  - Medicare, audio/video → **no `95`**; Medicare professional claims report
    telehealth via place-of-service (POS 10 = patient at home, POS 02 = elsewhere),
    which this app doesn't output, so it always goes in a `payerNotes` item (or a
    note that the coder must confirm where the patient was). Audio-only → `93`,
    plus a note on Medicare's audio-only conditions (patient at home, couldn't use
    or declined video). Source: CMS's "Telehealth & Remote Monitoring" booklet,
    MLN901705 (December 2025), "Professional Billing": POS 02/10 "as of January 1,
    2024", with `95` listed only for institutional outpatient-therapy claims.
    Recheck that booklet first if Medicare telehealth ever looks wrong.
  - Commercial, audio/video → `95`; audio-only → `93`; both with a `payerNotes`
    reminder that commercial payers differ (some want `GT`; POS 02/10 vs. the
    in-person POS).

  **How this design was arrived at — don't swing back to either extreme without
  re-reading this.** v1 spelled out five payer rules by hand (telehealth,
  `59` vs. `XE`/`XS`/`XP`/`XU`, G-codes, NCCI, units). The user asked whether the
  model could just be told the payer instead; v2 tried exactly that, and on a
  video-visit test note the model added `95` for Medicare on every run — an
  outdated rule (Medicare dropped it for professional claims in 2024), i.e. its
  knowledge cutoff showing, and it made Medicare and Commercial output identical.
  v3 (current) keeps v2's generic instruction but pins telehealth explicitly — the
  one place the model was observed getting a payer convention wrong. Verified on
  three test notes (video visit ×2 per payer, audio-only, in-office): Medicare
  video never got `95` and always got a POS 10 note; Commercial video always got
  `95`; audio-only got `93` for both; the in-office note got no telehealth
  modifier and empty `payerNotes` for both payers. Following this file's usual
  rule, add another explicit payer rule only when a real note shows the model
  getting one wrong — not preemptively. (The `59`-vs-X-modifier, G-code, and
  NCCI rules from v1 were dropped, not because they were wrong, but because
  there's no observed failure yet to justify pinning them. v1's Medicare
  telehealth exception — "still add `95` for a hospital-based practitioner with
  the patient at home" — *was* wrong: it isn't in the current CMS booklet, so v3
  doesn't carry it over.)

  The implanted-device `C`-code rule (see "Implanted device supply codes" above)
  was intentionally **not** made payer-conditional even though `C`-codes are a
  Medicare OPPS convention — its ground truth (`C1767`) was confirmed by the coder
  team on a real note, and there's no real commercial-payer example yet showing
  what to do instead.
- **Bundled services, drugs and time (`BILLING_PRINCIPLES`) — principles, not
  codes.** Added after the coder team (Jenny) reviewed a real in-office Spravato
  note (supervised nasal esketamine, 2-hour observation, practice-supplied drug,
  POS 11). She reported Medicare getting "the G code plus a CPT" and Commercial
  getting a deleted S-code. Expected codes: Medicare `G2082` only; Commercial
  `J0013 ×56-JZ`, `99215`, `99417 ×6`. Before any fix (2 runs per payer):
  Medicare `G2082` + `99213`/`99214-25` + `90833` (the "always add an E/M entry"
  instruction in `SYSTEM_INSTRUCTION` won over the G-code that already includes
  the visit); Commercial `99214-25` + `90833` + `J0013 ×56`, no `JZ`, no `99417`.

  Three versions were tried:
  1. **Named codes** (`G2082`/`G2083`, `J0013`, `99215`, `99417`, `JZ`, "never
     `S0013`"): matched Jenny except `99417` units. Dropped at the user's request
     because named codes go stale when code sets change and only cover drugs
     someone wrote down.
  2. **Principles only, no codes**: all-in-one payer codes replace their parts
     (no E/M, drug, monitoring or E/M-dependent add-on next to them); bill a drug
     only if the practice supplied it, with its current code, units from its
     billing unit and `JZ`/`JW`; prolonged service per 15 min past the top
     level's time; never count the same minutes twice (no psychotherapy add-on
     when the time includes it); E/M by MDM or time, whichever is higher.
     Medicare passed (`G2082` only, 3/3 runs) and Commercial got
     `J0013-JZ ×56`, but the model refused to count the observation and
     psychotherapy minutes toward E/M time (correct under strict AMA time rules),
     so it stayed `99214` + `90833` with no `99417`.
  3. **Current: version 2 plus one named exception** — for Spravato visits coded
     as separate parts, count the whole documented day's time, including the
     post-dose observation, toward the E/M and prolonged service. Still names no
     codes. This is the coder team's convention, which no general principle
     produced. Result (2 runs + a copy without the note's own "J0013" addendum):
     Medicare `G2082` only every run; Commercial `99215`, `99417 ×8`,
     `J0013-JZ ×56`, no `90833`, no S-code. Controls (injection/flu-shot visit,
     video psych visit with `90833`, both payers) unchanged apart from the known
     E/M-level and `59`/`XU` run-to-run variance.

  **Open:** the model counts `99417` from the note's 168-minute total (×8); Jenny's
  ×6 matches 130–144 minutes — the 136-minute monitoring time, or 168 minus the
  29 psychotherapy minutes. Not confirmed yet, so the model only reports which
  total it used in `payerNotes`. The no-psychotherapy-add-on result also comes
  from Jenny's expected codes; revisit if the coders bill it on other Spravato
  notes. Because the rule names no codes, a new or replaced code (e.g. a future
  esketamine G- or J-code) comes from the model's own knowledge, which lags code
  sets — re-run this note when the model or the code year changes.
- **`ClinicalSummary.payerNotes: string[]`** — a separate output field from
  `clarificationsNeeded` on purpose: clarifications are questions for the
  *provider*; payer notes are things the *coder* sets or confirms on the claim for
  this payer (POS code, modifier convention, bundled pair). Its prompt definition
  explicitly excludes general coding observations that would apply to any payer —
  without that, v2's generic prompt started filling it with remarks like "99214
  is supported by MDM rather than time." Rendered in
  `SummaryPanel.tsx` as a teal "`<Payer>` Notes" list (teal, not amber, since they're
  reminders rather than unresolved gaps), and a "`<Payer>` rules" badge in the
  panel header shows which payer the summary was generated under.
- **Default: Commercial, every case, nothing remembered.** `payerType` is plain
  `useState` in `page.tsx`, starting at `DEFAULT_PAYER_TYPE = "Commercial"` (its
  rules match how the app behaved before payer types existed — `95` on
  telehealth), and Reset puts it back there. The coder decides per case. History,
  so this doesn't get re-litigated: v1 started unselected and blocked Analyze with a
  "Select a payer type first" hint — the user asked for a default instead. v2 then
  remembered the coder's last-used choice in localStorage (`lib/payerPreference.ts`,
  via `useSyncExternalStore`) — the user explicitly rejected that too ("don't want
  the preference in browser, let the coder decide each time"), and the file was
  deleted. Don't reintroduce browser/localStorage persistence of the payer type
  without being asked. The stale-results bar (below) and the summary's payer badge
  are what surface a payer the coder forgot to change.
- **UI** (`components/PayerTypeSelector.tsx`, rendered by `SoapInput.tsx` above the
  action buttons): two selectable tiles (radio dot + name), **Commercial first**
  (it's the default), rather than a tiny segmented toggle — it's a
  consequential per-case setting, so it gets a bigger target. The tiles briefly had a
  one-line description each ("Traditional Medicare Part B" / "Private insurers…");
  the user removed them as unnecessary, so don't add them back unasked. Follows the
  WAI-ARIA radio-group pattern: `role="radiogroup"`/`role="radio"`, one tab stop (the
  selected tile, `tabIndex` 0, others -1), arrow keys move the selection and focus in
  `PAYER_OPTIONS` order, and each tile has an explicit `aria-label` (without it, the
  accessibility tree showed the radios as unnamed).
- **`payerType` vs. `analyzedPayerType`** (`page.tsx`): the selector's current value
  and the payer the shown summary/codes were actually generated under are tracked
  separately. Changing the selector after Analyze doesn't re-run anything or
  relabel the codes — `PayerTypeSelector` shows an amber bar ("Current results use
  **X** rules.") with a one-click **"Re-analyze as Y"** button (same request path as
  Analyze), and both the summary badge and the Excel export keep
  using `analyzedPayerType`, so exported rows are always tagged with the payer
  their codes were actually produced for. Don't collapse these into one piece of
  state.
- **Manual/Optum codes aren't payer-checked** — payer rules only reach the model's
  own analysis. A deterministic, code-side payer check over the live codes table
  (so manually-added rows are covered too) was discussed as a follow-up but not
  built.
- **Verified end-to-end in the running app** (logged in, same video-visit note).
  Current version: page load → Commercial selected; pick Medicare + reload → back to
  Commercial (nothing remembered); ArrowRight/ArrowLeft on the focused tile →
  selection and focus move together; analyze as Medicare, pick Commercial → stale
  bar with "Re-analyze as Commercial" → click it → "Commercial rules" badge, bar
  gone, `Mod: 95` row; Reset → note/summary/codes cleared, payer back to
  Commercial. Earlier (pre-default) version, same note: Medicare →
  rules" badge, a "Medicare Notes" item naming POS 10 and "do not append modifier
  95", `99213` with no modifier in Suggested Codes; switching the selector to
  Commercial → the "generated for Medicare — re-analyze" warning, badge unchanged;
  re-analyze → "Commercial rules" badge, warning gone, `99213` with `Mod: 95` and a
  Commercial note about `GT`/POS varying. The Excel "Payer Type" column was verified separately with a
  standalone SheetJS script (old 9-column file → header upgraded, old rows still
  aligned, new row tagged), since the native file picker can't be automated.
- **Known open issues noticed while building this — not payer-related, not fixed:**
  - Ordered-but-not-performed services become billable codes. The `procedures`
    bullet in `SYSTEM_INSTRUCTION` says "performed, administered, or ordered", so a
    note that merely *orders* labs (e.g. A1c, BMP) gets `83036`/`80048` rows, even
    though those are billed by the performing lab, not the ordering clinician. The
    model even contradicted itself once, flagging this in a note while still
    listing the codes. Fixing it means revisiting that bullet's wording.
  - E/M level is unstable when time and MDM point to different levels — the same
    25-minute, moderate-MDM note came back `99213` (time) or `99214` (MDM) on
    different runs, for either payer.
  - On an audio-only note under Commercial, the model left `cptHint` blank (unsure
    between the office E/M family and the audio-only telemedicine codes) but still
    attached modifier `93` to the blank line. Harmless — `codesFromSummary` skips
    rows without a code — but the modifier shows on the blank procedure in
    `SummaryPanel.tsx`.

## Domain model quirks worth knowing

- `Diagnosis.icd10Hint` and `Procedure.cptHint` — see "Codes are validated, not copied"
  above for how they're derived. The fields' internal names still say "Hint" even
  though a validated code is treated as a real assignment, not a guess — a minor
  naming mismatch, not a bug. Shown in `SummaryPanel.tsx` as "ICD-10 Code" / "CPT Code" / "HCPCS Code" /
  "E/M Code" fields (label picked dynamically from `codeType`), **and** these same
  values are what `codesFromSummary()` (`page.tsx`) turns into the initial
  `source: "AI"` rows of the Suggested Codes table right after analysis — the two
  displays share one source of truth, so don't let them drift (e.g. if you ever stop
  requesting these fields from OpenAI, `codesFromSummary` will just produce fewer rows,
  which is fine, but if you rename/restructure them, update `codesFromSummary` too).
- `Procedure.codeType?: "CPT" | "HCPCS" | "E/M"` (absent = "CPT") tells you which code
  family `cptHint` is drawn from. The model is instructed to give the encounter's own
  E/M visit level its own `procedures` entry (`codeType: "E/M"`) alongside — not instead
  of — any other procedures performed, and to classify drugs/supplies/DME/ambulance as
  `"HCPCS"` rather than `"CPT"`. `Procedure.modifier` (e.g. `"25"`, `"59"`, `"RT"`) and
  `Procedure.units` are both optional and only populated when the note's circumstances
  genuinely call for one — the model is told not to default `units` to `1` or invent a
  modifier just to fill the field. `CodeType`/`SuggestedCode` carry the same
  `modifier`/`units` fields for the codes table; `codesFromSummary` passes them through
  unchanged. Manual codes support the same fields via `AddCodeRow` in `CodesTable.tsx`
  (its type select includes all four `CodeType`s; modifier/units inputs only appear for
  non-ICD-10 types, since modifiers/units are a CPT/HCPCS/E-M concept, not a diagnosis
  one). In the table, the Modifier/Units columns themselves only render when at least
  one visible code actually has one (`hasModifierOrUnits` in `CodesTable.tsx`) — this is
  the same "shown in UI if the details are present" pattern as collapsed Negations
  below, so a note with no modifiers/units doesn't grow two dash-filled columns.
  `Procedure.linkedDiagnosisIds` is a related but separate field — see "Diagnosis
  pointer hint" above — which `codesFromSummary` copies onto the AI procedure row as
  `SuggestedCode.linkedDiagnosisIds` (only when non-empty) to drive the codes table's
  "Dx Ref" column and the exported "Dx Ref" Excel column.
- `SuggestedCode.source` is `'AI' | 'Optum' | 'Manual'`. `'AI'` rows come from
  `codesFromSummary`, populated automatically on analyze. `'Optum'` rows come from
  either live Optum feature — the per-field search (`handleOptumCodeSelected`) or the
  standalone lookup (`handleAddFromOptum`) — see those sections above; there used to
  be a third source, the bulk "Get Codes via Optum" button, but it was removed (see
  "API routes" above) since it never got past a `501` stub. `'Manual'` is a
  coder-typed addition (via `AddCodeRow`/`handleAddManual`); there's no default status
  attached to it — see "Reference-only tool" above, there is no `CodeStatus` concept
  anymore. `SuggestedCode.linkedDiagnosisIds` — see "Diagnosis pointer hint" above —
  is the one field on this type only ever set by `codesFromSummary`, never by a
  Manual or Optum addition.
- `ClinicalSummary.briefSummary` — despite the name, this is a **crisp clinical
  impression, not a sentence**: a few words naming the primary diagnosis/complaint
  (e.g. "Lower back pain", "Type 2 diabetes with neuropathy"), the way a coder would
  title the chart at a glance — not a restatement of the note, never a full sentence
  with a verb. Rendered in `SummaryPanel.tsx` as a single-line field labeled
  "Impression" (distinct from the itemized "Diagnoses" list below it).
- `ClinicalSummary.clarificationsNeeded` — follow-up questions for the provider, but
  only when the model genuinely can't reach a conclusion on something coding-relevant
  (not for minor ambiguity); empty when nothing is genuinely unresolved, never a
  reason to leave other fields blank. Since "Codes are validated, not copied" (above)
  can add a full-sentence discrepancy explanation here, these items are often longer
  than the note's other short fields. Rendered in `SummaryPanel.tsx` as a numbered,
  read-only list inside an amber "Needs Clarification (N)" callout — plain wrapped
  `<p>` text, not an `<input>` — specifically because a single-line input truncated/
  scrolled long sentences instead of showing them; don't revert to an editable input
  here without solving that wrapping problem too. It's collapsible (`clarificationsOpen`
  state, defaults to `true`/expanded since these are actionable, unlike Negations
  below) via the same "+"/"×" toggle pattern; the toggle button itself only renders
  when there's at least one item (collapsing an empty "No clarifications needed" line
  has no value).
- `SummaryPanel.tsx`'s "Negations" field group is collapsed by default (a `useState`
  toggle, `negationsOpen`) behind a small "+" button that rotates into an "×" when
  open — this is deliberate, to keep the main summary view uncluttered; negations are
  useful to confirm but rarely the coder's primary focus. `FieldGroup` takes an
  optional `action` node rendered next to its label for this kind of per-section
  control; follow that pattern (rather than a one-off layout) if another section needs
  similar collapse/expand behavior — Needs Clarification (above) reuses it too, just
  with a different default and an amber-tinted toggle button to match its callout.

## UI/styling conventions

- Palette: `bg-slate-50` app background, `teal-600` primary accent, amber = needs
  attention (HCPCS badge, Needs Clarification callout). Cards: white, `rounded-xl`,
  `border-slate-200`, `shadow-sm`.
- Every interactive element needs visible hover/focus/disabled states
  (`focus-visible:ring-2` pattern used throughout).
- Icon-only buttons need `aria-label` (see the negations expand/collapse button in
  `SummaryPanel.tsx`). No icon library is installed — icons are small inline SVGs
  local to the component that uses them; don't add an icon dependency without
  discussing it first.
- Mobile-first: components that render a table on desktop must also render a stacked
  card layout below the `sm` breakpoint (see `CodesTable.tsx`'s `CodeRow`/`CodeCard`
  split) rather than relying on horizontal scroll.
- **API/action errors surface as toasts (`toast.error(...)` from `react-hot-toast`,
  `Toaster` positioned `top-right` in `layout.tsx`), not an inline banner** — there
  used to be a dismissible `ErrorBanner` at the top of the page for this; it was
  removed because a banner pushed the whole layout down and got in the way right when
  the coder was trying to look at the result that just came back. Keep new
  error-reporting on this pattern rather than reintroducing a banner. Success toasts
  (`toast.success(...)`, e.g. after Export) use the same `Toaster` instance.

## Step navigation and clarification visibility

The whole app is a single continuous scroll — `page.tsx` renders the Note, Summary,
and Codes sections all at once, in the same page, not as separate routes/tabs (see
"Directory layout" — `(protected)/page.tsx` is one client component owning all
top-level state). The `StepIndicator` pills in `Header.tsx` ("1 Note → 2 Summary →
3 Codes") used to be purely a progress display with no interaction — they looked like
wizard tabs but didn't behave like any, which was a real point of friction on a long
note/summary, especially on mobile where the scroll distance between sections is
largest.

- **Jump-links, not a routed wizard**: `page.tsx`'s three top-level sections carry
  `id`s (`note-section`, `summary-section`, `codes-section`) plus `scroll-mt-28` so
  the sticky `Header` doesn't cover the top of whatever was jumped to; `StepIndicator`
  renders each reachable step (`step <= currentStep`) as a plain `<a href="#...">`
  around the existing pill, and `html { scroll-behavior: smooth }` (`globals.css`)
  makes the jump glide rather than snap. The section-id ↔ step mapping is an implicit
  contract between `StepIndicator.tsx` and `page.tsx` (a hardcoded `STEPS` array in
  the former, not a prop) — if you ever rename one of those three container ids,
  update the other file too, nothing will type-error to catch the mismatch. A step
  that hasn't been reached yet (its section doesn't exist in the DOM — e.g. "Codes"
  before a note has been analyzed) renders as the same pill with no `<a>` wrapper,
  rather than linking to content that isn't there.
- **Clarifications surfaced at three altitudes, not just buried in the field list**:
  previously the only way to know a note needed review was scrolling past
  Impression/Encounter/Diagnoses/Procedures/Negations to reach the "Needs
  Clarification" section at the bottom of `SummaryPanel.tsx` — easy to miss on a long
  summary, despite being the single most actionable output of an analysis. Now: (1) an
  amber count badge on the Header's "Summary" step pill (`StepIndicator`'s
  `clarificationsCount` prop, threaded from `page.tsx`'s
  `summary.clarificationsNeeded.length`) is visible without even opening the panel;
  (2) `SummaryPanel.tsx` itself gets an amber `border-l-4` accent on the whole card
  when any exist, visible in peripheral vision before reading any content; (3) a
  dismissal-free "`N` items need your review ↓" callout sits at the very top of the
  panel, above Impression, linking (`href="#clarifications-section"`, a new `id` prop
  on `FieldGroup`) straight down to the existing clarification list — which is
  unchanged in place, still the authoritative, detailed version; the callout is a
  second, earlier pointer to it, not a replacement.
- **Keyboard affordances for a repeat-all-day power-user tool**: `SoapInput.tsx`'s
  textarea has `autoFocus` (fires once on mount only, so it doesn't steal focus after
  an analysis has already run) and a `Cmd`/`Ctrl+Enter` handler that triggers Analyze
  directly from the textarea (guarded by the same `isEmpty`/`isAnalyzing` checks as
  the button itself) — a coder pasting a note shouldn't need to reach for the mouse
  just to click Analyze. The Analyze button's `title` attribute states the shortcut
  for discoverability, since there's no other on-screen hint for it.

## Admin's Workspace/Admin nav — pills, not plain text, and no name clash with the app's own branding

Flagged directly: an admin couldn't tell at a glance whether "App"/"Admin" next to
their username were clickable, and "App" was a confusing label sitting right next to
the product's own name ("MediCode AI") in the logo a few inches to the left — easy to
misread as referring to the whole product rather than "go to the main coding
workspace."

- **Renamed "App" → "Workspace"** — unambiguous, and no longer competes with the
  product name for the same word. "Admin" was left as-is (it wasn't the part that was
  confusing, and matches the `/admin` route).
- **Real pill buttons, not hover-only text**: both links now go through a shared
  `NavPill` helper in `Header.tsx` — a bordered pill at rest (`border-slate-200`,
  visible without hovering) that fills solid teal when it's the current page, mirroring
  the active/inactive visual language `StepIndicator` already established elsewhere in
  this header. The previous version (`text-slate-500` with only a `hover:text-teal-700`
  color shift) gave zero affordance that it was clickable at all when not actively
  hovering — exactly what was reported.
- **Active state needs to know which page is current**: `Header.tsx` is a Server
  Component (no `"use client"`), so this couldn't use a client-only hook like
  `usePathname()` without converting it. Instead, `HeaderProps` takes an explicit
  `currentPage?: "app" | "admin"`, passed by each page that renders `Header`
  (`(protected)/page.tsx` passes `"app"`, `(protected)/admin/page.tsx` passes
  `"admin"`) — same pattern as `currentStep` already being an explicit prop rather than
  derived from anything. If a third top-level page is ever added, extend this union
  rather than reaching for a pathname hook.
- **Separated from the account controls, not just from the step indicator.** A
  follow-up question ("is this placement standard, and is it clearly grouped?")
  surfaced that the Workspace/Admin nav and the account cluster (username/Settings/
  Log out) sat in one undifferentiated `gap-3` row — easy to misread "Admin" as an
  account action rather than a navigation destination. The `<nav>` now carries its own
  `sm:border-l sm:pl-4` (the same divider treatment `StepIndicator` already gets),
  independent of the account cluster's own matching divider — so on an admin's screen
  there are three visually distinct groups in a row: step progress, page navigation,
  account controls. For a non-admin, the `<nav>` doesn't render at all, so this is
  purely additive — their header is unchanged (step progress, then one divider, then
  account controls, exactly as before).

## Verifying changes

- `pnpm exec tsc --noEmit` and `pnpm run lint` should both be clean before considering a
  change done.
- For UI changes, actually exercise the flow (Import/paste → Clean Note → pick payer type → Analyze →
  edit summary → add-manual / Search Optum / Look up a code → Export to Excel) in a
  browser, logged in (`.claude/launch.json` defines the `ai-medical-coding-dev` preview
  server) rather than relying on types/lint alone — code
  validation/discrepancy-flagging logic and the conditional Modifier/Units columns are
  easy to break silently without seeing real output.
- **Agents can't log in by themselves.** There's no seeded test account (the only
  admin's password was generated once by `db:setup-auth`), so ask the user to sign
  in inside the preview pane, then drive the session they've started. A first login
  attempt can fail with a `500` and `(ENOTFOUND) tenant/user ... not found` from
  the Supabase pooler — a transient DB connection error, not an app bug; it
  succeeds on retry.
- **Testing a prompt change (`lib/openai.ts`) without the UI**: transpile
  `src/lib/openai.ts`, `schemas.ts` and `types.ts` to CommonJS with the project's
  own `typescript` package (`ts.transpileModule`) into a scratch directory, then
  `require("./openai.js").analyzeWithOpenAI(note, payerType)` from a Node script
  run with `NODE_PATH=<repo>/node_modules`, reading `OPENAI_API_KEY`/
  `OPENAI_MODEL` from `.env.local`. This exercises the exact prompt and schema
  the route uses, against the real model. Each call is a real, billed OpenAI
  request, and the model isn't deterministic (see "A real ceiling" above), so run
  each case more than once (2+ runs per variant), and include a control note
  that *shouldn't* trigger the change (e.g. an in-office visit when testing a
  telehealth rule).
