# Online Answer Sheet Valuation — Technical Design & Implementation Plan

> Based on `Online_Answer_Sheet_Valuation_POC_Design.md` (UAS Dharwad, BSc & MSc Agriculture POC)  
> Target platform: **Cloudflare Pages + Cloudflare Pages Functions (Hono) + Cloudflare D1 + Cloudflare R2**

---

## 1. Architecture Overview

The entire application runs as a **single Cloudflare Pages project**:

- **Frontend (`web/`)**: React + TypeScript + Vite + Tailwind CSS compiled to static assets (`web/dist`), served directly by Cloudflare Pages.
- **API (`api/` + `functions/`)**: Hono application authored in `api/` and mounted into Cloudflare Pages Functions at `functions/api/[[route]].ts` via `handle(app)` from `hono/cloudflare-pages`.
  - All API traffic goes to same-origin `/api/*`.
  - Same-origin cookies (`HttpOnly; Secure; SameSite=Lax`) work cleanly without cross-origin CORS complexity.
- **Shared Domain Core (`shared/`)**: Pure TypeScript types, role/state constants, permission checks, state-transition validator, and the marks/choice-rule calculation engine imported by both `api/` and `web/`.
- **Database (`migrations/`)**: Cloudflare D1 SQLite with ordered SQL migrations (`0001_initial.sql`, ...).
- **Object Storage**: Cloudflare R2 private bucket (`R2` binding) storing original booklet PDFs, per-page rendered WebP images, and question paper / answer key PDFs. Zero public bucket URLs; every object is streamed through `/api/*` after authentication, role, and ownership checks.
- **Client-Side PDF / Excel**:
  - `pdfjs-dist` renders scanned booklet PDFs into WebP page images on upload and renders reference PDFs (question paper, answer key) in the valuation/review viewer.
  - Excel import/export and PDF results export run in the browser.

### Environments & Pending DB / R2 Bindings

`wrangler.toml` uses **placeholder D1 (`DB`) and R2 (`R2`) bindings** for `preview` (dev) and `production` environments.
- During local development, `wrangler pages dev` emulates D1 (local SQLite) and R2 (local filesystem) automatically under `.wrangler/state/`.
- Once the live Cloudflare D1 database IDs and R2 bucket names are provided, only `wrangler.toml` and secret configuration (`wrangler pages secret put PIN_SECRET`) need updating before deployment.

---

## 2. Confirmed Rules & Clarifications

1. **Deployment**: Single **Cloudflare Pages** project with **Pages Functions** (`functions/api/[[route]].ts`) — not a separate standalone Worker.
2. **Sub-questions & Choice Rule (`answer_any_n`)**:
   - Marks are entered on **leaf questions/sub-questions** only.
   - A parent question with sub-questions counts as **one choice**; its total equals the sum of its leaf sub-question marks (excluding `Not answered`).
   - Its position in booklet order is the **earliest `start_page`** among its answered sub-questions (with `page_order` as tie-breaker on the same page).
   - Questions marked `Not answered` do **not** require a `start_page` and do **not** consume one of the `N` allowed choices. A question marked `0` (attempted, zero awarded) **does** have a `start_page` and **does** consume a choice.
   - Questions beyond the first `N` answered in a section remain visible and are tagged **`Extra, not counted`**; their marks are excluded from `total_half_marks`.
   - Section maximum marks: derived by taking the sum of the top `N` top-level question max marks in that section (or all questions if `answer_any_n` is null); paper `max_half_marks` is the sum across sections.
3. **Every Answer Page Viewed & Reassignment**:
   - **Submit check ("Every answer page has been viewed")**: All **non-cover pages of the current version** (`booklet_pages` where `current = 1` and `is_cover = 0`) must have a `page_views` row for the assigned valuator.
   - **Moderator reassignment**: Resets `active_seconds = 0`, `last_heartbeat_at = NULL`, clears previous valuator `marks`, `page_views`, and `annotations` (keeps `audit_log` and `mark_history` trail), updates `valuator_id` and `reviewer_id` (from `reviewer_maps`), and sets state to `assigned`.
4. **Scan Team Scope & Student Validation**:
   - `scan_assignments` is scoped per **`(year, programme, semester)`**. Scan team members see only papers and queues matching their assigned `(year, programme, semester)`.
   - Booklet upload requires a `register_no` that already exists in `students` (pre-imported via Excel), blocking unregistered register numbers and duplicate `(paper_id, student_id)` uploads.
5. **Rescan Page Replacement & Paper Release**:
   - On rescan, the scan team can replace **only the flagged/selected pages** (creating new `booklet_pages` rows with `version = prev + 1`, `current = 1`, setting prior version rows for those `page_no`s to `current = 0`) **or** replace the entire booklet (e.g. `wrong_booklet`).
   - Replaced pages receive new `page_id`s, so previous `page_views` and `annotations` on replaced pages are automatically excluded/hidden from the new version and replaced pages must be viewed again. Unchanged pages keep their current `page_id`, `page_views`, and `annotations`.
   - **Release**: Allowed once **all uploaded booklets** for the paper are in `approved` state (at least 1 booklet). If `approved_count < expected_booklet_count`, the UI displays a clear warning requiring confirmation (e.g., absentees) while still allowing release.

---

## 3. Repository Layout

```text
/
├── package.json                 # npm workspaces: shared, api, web
├── tsconfig.base.json
├── wrangler.toml                # Cloudflare Pages config + placeholder D1/R2 bindings (preview & production)
├── .dev.vars.example            # Local PIN_SECRET template (real .dev.vars gitignored)
├── DESIGN.md
├── migrations/
│   └── 0001_initial.sql         # Full D1 relational schema + indexes
├── functions/
│   └── api/
│       └── [[route]].ts         # Cloudflare Pages Functions entrypoint wrapping Hono app
├── shared/
│   ├── package.json
│   └── src/
│       ├── index.ts
│       ├── types.ts             # Domain DTOs, roles, booklet states, audit types
│       ├── permissions.ts       # Role capability & screen access matrix
│       ├── workflow.ts          # Booklet state transition table & validator
│       └── marks.ts             # Half-mark validation, choice rule engine, submit-check engine
├── api/
│   ├── package.json
│   └── src/
│       ├── app.ts               # Hono app setup, error handling, route mounting
│       ├── env.ts               # Bindings (DB, R2, PIN_SECRET, ENVIRONMENT)
│       ├── lib/
│       │   ├── crypto.ts        # PBKDF2-SHA256 (100k + salt + PIN_SECRET), CSPRNG PINs, SHA-256 token hash
│       │   ├── cookies.ts       # HttpOnly, SameSite=Lax, Secure cookie helpers
│       │   └── audit.ts         # Structured audit_log writer
│       ├── middleware/
│       │   ├── auth.ts          # Session verification, active/locked checks, must_change_pin guard
│       │   └── rbac.ts          # Explicit role enforcement middleware
│       └── routes/
│           ├── auth.ts          # login, logout, change-pin, me
│           ├── admin.ts         # users, Excel import preview/commit, unlock, reset-pin, papers, etc.
│           ├── scan.ts          # paper files, booklets upload, ready, rescan queue/upload, decode, publish
│           ├── valuation.ts     # my booklets, detail, page stream, mark save, view, heartbeat, annotations, comments, rescan, submit
│           ├── review.ts        # queue, edit mark, approve, return
│           ├── notifications.ts # list, unread count, mark read
│           └── reports.ts       # dashboard stats, results export payload
├── web/
│   ├── package.json
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
│       ├── main.tsx
│       ├── App.tsx              # Role-isolated router & forced PIN change gate
│       ├── lib/api.ts           # Typed fetch wrapper
│       ├── components/          # Layout shell, notification bell, guarded routes
│       └── pages/               # Login, ChangePin, Moderator/*, Scan/*, Valuator/*, Reviewer/*
├── scripts/
│   └── seed-moderator.mjs       # Create or reset first moderator account via Wrangler D1
└── tests/
    ├── shared/
    │   ├── marks.test.ts        # Choice rules, sub-questions, half-marks, submit checks
    │   └── permissions.test.ts  # Role permissions & booklet state machine transitions
    └── api/
        └── auth-users.test.ts   # Login, lockout, PIN reset, session revocation, RBAC, atomic Excel import
```

---

## 4. Database Schema (`migrations/0001_initial.sql`)

| Table | Key Columns & Constraints | Purpose |
| --- | --- | --- |
| `users` | `id PK`, `name`, `mobile UNIQUE`, `role`, `pin_hash`, `failed_attempts`, `locked`, `must_change_pin`, `active` | All system accounts |
| `sessions` | `id PK`, `user_id FK`, `token_hash UNIQUE`, `expires_at`, `ip_address` | 8h server-side revocable sessions |
| `login_rate_limits` | `key PK`, `window_start`, `attempts` | IP-level login rate limiting |
| `papers` | `id PK`, `year`, `programme`, `specialisation`, `semester`, `subject_code`, `subject_name`, `max_half_marks`, `expected_booklet_count`, `min_seconds`, `annotate_on`, `comment_on`, `status` | Subject paper definitions & settings |
| `paper_sections` | `id PK`, `paper_id FK`, `name`, `answer_any_n`, `sort_order` | Sections & choice rules |
| `questions` | `id PK`, `paper_id FK`, `section_id FK`, `parent_id FK`, `number`, `max_half_marks`, `text`, `short_answer`, `paper_page`, `key_page`, `sort_order` | Questions, sub-questions, search text, QP/Key page anchors |
| `paper_files` | `id PK`, `paper_id FK`, `kind`, `r2_key`, `filename`, `uploaded_by FK` | QP & Answer Key PDFs |
| `scan_assignments` | `id PK`, `year`, `programme`, `semester`, `user_id FK`, `UNIQUE(year, programme, semester, user_id)` | Semester-scoped scan team mapping |
| `reviewer_maps` | `id PK`, `paper_id FK`, `valuator_id FK`, `reviewer_id FK`, `UNIQUE(paper_id, valuator_id)` | Per-paper valuator-to-reviewer mapping |
| `students` | `id PK`, `register_no UNIQUE`, `name`, `programme`, `semester` | Pre-imported student master |
| `booklets` | `id PK`, `paper_id FK`, `student_id FK`, `dummy_code UNIQUE`, `state`, `valuator_id FK`, `reviewer_id FK`, `original_pdf_r2_key`, `page_count`, `active_seconds`, `last_heartbeat_at`, `last_session_id`, `total_half_marks`, `row_version` | Booklet lifecycle & concurrency (`UNIQUE(paper_id, student_id)`) |
| `booklet_pdf_versions` | `id PK`, `booklet_id FK`, `version`, `r2_key`, `uploaded_by FK` | Preserved historical original PDFs |
| `booklet_pages` | `id PK`, `booklet_id FK`, `page_no`, `version`, `r2_key`, `is_cover`, `current` | Versioned page WebP keys (`UNIQUE(booklet_id, page_no, version)`) |
| `page_views` | `id PK`, `booklet_id FK`, `page_id FK`, `user_id FK`, `UNIQUE(page_id, user_id)` | Tracks viewed current non-cover pages |
| `marks` | `id PK`, `booklet_id FK`, `question_id FK`, `half_marks`, `not_answered`, `start_page`, `page_order`, `updated_by FK`, `UNIQUE(booklet_id, question_id)` | Leaf question marks |
| `mark_history` | `id PK`, `mark_id FK`, `booklet_id FK`, `question_id FK`, `old_half_marks`, `old_not_answered`, `new_half_marks`, `new_not_answered`, `user_id FK` | Immutable audit history of mark edits |
| `annotations` | `id PK`, `booklet_id FK`, `page_id FK`, `user_id FK`, `data` (JSON), `UNIQUE(page_id, user_id)` | Vector annotation overlay per page |
| `comments` | `id PK`, `booklet_id FK`, `page_id FK`, `user_id FK`, `kind`, `text` | Page comments & review return comments |
| `rescan_requests` | `id PK`, `booklet_id FK`, `pages_json`, `reason`, `detail`, `status`, `raised_by FK`, `resolved_by FK` | Valuator rescan requests & resolution |
| `notifications` | `id PK`, `user_id FK`, `type`, `booklet_id FK`, `message`, `read_at` | In-app notifications (60s poll + load) |
| `audit_log` | `id PK`, `user_id FK`, `action`, `entity`, `entity_id`, `detail` (JSON), `ip_address` | Security & workflow audit log |

Key Indexes:
- `idx_booklets_paper_state` on `booklets(paper_id, state)`
- `idx_booklets_valuator` on `booklets(valuator_id)`
- `idx_booklets_reviewer` on `booklets(reviewer_id)`
- `idx_booklet_pages_current` on `booklet_pages(booklet_id, current, page_no)`
- `idx_notifications_user_unread` on `notifications(user_id, read_at, created_at)`
- `idx_audit_entity` on `audit_log(entity, entity_id, created_at)`

---

## 5. R2 Key Layout & Access Policy

All files live in a **private R2 bucket** (`R2`):

```text
papers/{paper_id}/question-paper/v{ts}.pdf
papers/{paper_id}/answer-key/v{ts}.pdf
booklets/{paper_id}/{booklet_id}/v{version}/original.pdf
booklets/{paper_id}/{booklet_id}/v{version}/pages/{page_no}.webp
```

**Strict Streaming Rules (API-enforced):**
- **Original PDF (`original.pdf`)**: Accessible only to assigned `scan_team` for that paper's `(year, programme, semester)` (and optionally `moderator` without exposing register number before publishing). **Never** served to `valuator` or `reviewer`.
- **Cover page (`is_cover = 1`)**: Accessible only to `scan_team` (during upload confirmation / rescan). **Never** served to `valuator` or `reviewer` (returns `403 Forbidden`).
- **Answer pages (`is_cover = 0, current = 1`)**:
  - `valuator`: only if `booklet.valuator_id === user.id` and state is `assigned | in_progress | revaluation`.
  - `reviewer`: only if `booklet.reviewer_id === user.id` and state is `submitted | under_review | approved | revaluation`.
  - `moderator`: read access by `dummy_code` / `booklet_id` for oversight.
  - `scan_team`: only if paper's `(year, programme, semester)` is in their `scan_assignments` (and marks remain hidden until `papers.status IN ('released', 'published')`).
- **Reference PDFs (QP / Answer Key)**: Accessible to `moderator`, assigned `scan_team`, `valuator` (with at least one assigned booklet on the paper), and `reviewer` (mapped on the paper).

---

## 6. Security & Authentication Design

- **PIN Hashing**: PBKDF2 (`SHA-256`, `100,000` iterations, 16-byte CSPRNG per-user salt) combined with server secret `env.PIN_SECRET` (HMAC-keyed or salt-bound `SHA-256(salt || ":" || PIN_SECRET)` fed as PBKDF2 salt) via Web Crypto `crypto.subtle.deriveBits`. Stored as `pbkdf2_sha256$100000$<salt_b64>$<derived_b64>`.
- **PIN Policy**:
  - 6 numeric digits (`/^\d{6}$/`).
  - Initial & reset PINs generated with rejection-sampled `crypto.getRandomValues` (`000000`–`999999`), returned **once** to the Moderator, stored hashed only, with `must_change_pin = 1`.
  - Users with `must_change_pin = 1` are restricted by auth middleware to `/api/auth/me`, `/api/auth/change-pin`, and `/api/auth/logout` until PIN is changed.
- **Lockout & Rate Limiting**:
  - Per-user: 5 consecutive failed logins set `locked = 1` (`423 Locked`). Only a Moderator can unlock and/or reset PIN.
  - Per-IP: `login_rate_limits` tracks attempts per IP over a sliding/fixed 15-minute window (e.g. max 20 failed attempts / 15 min -> `429 Too Many Requests`).
- **Sessions**:
  - Random 32-byte token in `HttpOnly; SameSite=Lax; Path=/` cookie (`Secure` enabled whenever `ENVIRONMENT !== 'development'` or `https:` request).
  - Only `SHA-256(token)` is persisted in `sessions`, with 8-hour `expires_at`.
  - Moderator PIN reset or deactivation immediately deletes **all** rows in `sessions` for that user.
- **First Moderator Seed/Reset Script**:
  - `scripts/seed-moderator.mjs` creates or resets the initial moderator account (`--mobile`, `--name`, `--pin` or auto-generated PIN, `--env local|preview|production`) via `wrangler d1 execute`.

---

## 7. Shared Domain Rules (`shared/`)

### Booklet State Machine
Allowed transitions (all others return `409 Conflict` and are never written):
- `uploaded` -> `ready` (Scan team marks ready after cover confirm & preview check)
- `ready` -> `assigned` (Moderator assigns valuator)
- `assigned` -> `in_progress` (Assigned valuator opens booklet)
- `in_progress` -> `rescan_requested` (Assigned valuator raises rescan)
- `rescan_requested` -> `assigned` (Scan team uploads rescan; keeps same `valuator_id`)
- `in_progress` -> `submitted` (Assigned valuator submits after passing all server submit checks)
- `submitted` -> `under_review` (Mapped reviewer opens booklet)
- `under_review` -> `approved` (Mapped reviewer approves)
- `under_review` -> `revaluation` (Mapped reviewer returns with required comment)
- `revaluation` -> `in_progress` (Assigned valuator reopens booklet)
- `approved` -> `published` (Scan team publishes after Moderator sets paper status to `released`)

Every transition appends a row to `audit_log`.

### Marks & Choice Rule Engine (`shared/src/marks.ts`)
- Validates `half_marks` is an integer in `[0, question.max_half_marks]` when `not_answered = false`, and `start_page` is a valid non-cover page number (`1..page_count`).
- Groups leaf questions under their top-level parent question within each section:
  - A top-level question is **pending** if any leaf question has neither a mark nor `not_answered = true`.
  - A top-level question is **attempted** if at least one leaf has `not_answered = false` and `half_marks !== null`.
  - An attempted top-level question's sort key is `(min(start_page of answered leaves), min(page_order of answered leaves at that start_page), question.sort_order)`.
  - Within each section, sort attempted top-level questions by that key. If `answer_any_n` is set, the first `answer_any_n` count toward `total_half_marks`; remaining attempted questions are flagged `extraNotCounted = true`.
- **Submit Checks**:
  1. Every leaf question in the paper is marked or `Not answered` (zero pending).
  2. Every current non-cover page (`is_cover = 0, current = 1`) has been viewed by the valuator.
  3. `booklet.active_seconds >= paper.min_seconds`.
- **Heartbeat**: Server enforces `delta = min(15, elapsed_since_last_heartbeat_sec)` and rejects/ignores stale or parallel session heartbeats.

---

## 8. API Surface (`/api/*`)

| Group | Prefix | Role(s) | Endpoints |
| --- | --- | --- | --- |
| Auth | `/api/auth` | Public / Authenticated | `POST /login`, `POST /logout`, `POST /change-pin`, `GET /me` |
| Admin | `/api/admin` | `moderator` | `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/unlock`, `POST /users/:id/reset-pin`, `POST /users/import/preview`, `POST /users/import/commit`, `GET/POST/PATCH /papers`, `GET/PUT /papers/:id/structure`, `POST /papers/:id/questions/import/preview`, `POST /papers/:id/questions/import/commit`, `POST /students/import/preview`, `POST /students/import/commit`, `GET/PUT /scan-assignments`, `GET/PUT /papers/:id/reviewer-maps`, `POST /papers/:id/assign`, `POST /booklets/:id/reassign`, `POST /papers/:id/release`, `GET /booklets/:id` |
| Scan | `/api/scan` | `scan_team` | `GET /papers`, `POST /papers/:id/files`, `GET /papers/:id/booklets`, `POST /papers/:id/booklets`, `POST /booklets/:id/ready`, `GET /rescan-queue`, `POST /booklets/:id/rescan`, `GET /booklets/:id/decode`, `POST /papers/:id/publish`, `GET /booklets/:id/pages/:pageId`, `GET /booklets/:id/pdf` |
| Valuation | `/api/valuation` | `valuator` | `GET /booklets`, `GET /booklets/:id`, `GET /booklets/:id/pages/:pageId`, `GET /papers/:id/files/:kind`, `PUT /booklets/:id/marks`, `POST /booklets/:id/pages/:pageId/view`, `POST /booklets/:id/heartbeat`, `PUT /booklets/:id/pages/:pageId/annotations`, `POST /booklets/:id/comments`, `POST /booklets/:id/rescan`, `POST /booklets/:id/submit` |
| Review | `/api/review` | `reviewer` | `GET /queue`, `GET /booklets/:id`, `GET /booklets/:id/pages/:pageId`, `GET /papers/:id/files/:kind`, `PUT /booklets/:id/marks`, `PUT /booklets/:id/pages/:pageId/annotations`, `POST /booklets/:id/comments`, `POST /booklets/:id/approve`, `POST /booklets/:id/return` |
| Notifications | `/api/notifications` | Authenticated | `GET /`, `POST /:id/read`, `POST /read-all` |
| Reports | `/api/reports` | `moderator`, `scan_team` (post-release only for marks) | `GET /dashboard`, `GET /papers/:id/export` |

---

## 9. Phased Implementation Plan

1. **Phase 1 (Current)**: Monorepo & Cloudflare Pages + Pages Functions setup, `0001_initial.sql`, `shared/` types + permission matrix + state machine + marks engine + **unit tests first**, Auth (PBKDF2 + lockout + IP rate limit + sessions + forced PIN change), `seed-moderator.mjs`, Moderator user CRUD + Excel import preview/commit (valuators, reviewers, scan team), role-isolated UI screens.
2. **Phase 2**: Papers CRUD, sections/questions/sub-questions & choice rules, question Excel import, question search, `scan_assignments`, `reviewer_maps`, paper lock on first assignment.
3. **Phase 3**: PDF upload & browser WebP rendering (`pdf.js`), R2 storage, cover page confirmation, duplicate register number check, random dummy codes, manual & equal-split assignment, secure API image streaming.
4. **Phase 4**: Valuation split-pane & mobile bottom-sheet UI, `pdf.js` QP/Key reference viewer with quick links & search, marks entry + autosave (`row_version`), heartbeat timer, viewed-page checks, server submit validation, notifications.
5. **Phase 5**: Rescan workflow (page replacement / new version), reviewer queue, mark overrides + `mark_history`, return with comment, vector annotations & page comments.
6. **Phase 6**: Paper release, scan team decode & publish, Moderator analytics dashboard, browser Excel & PDF result exports, end-to-end tests.
