# Homesika security audit

Date: 2026-12-19. Branch: `claude/ai-features`. Scope: `backend/` (Django/DRF), `web/` (React), `mobile/` (Expo), `render.yaml`, CI, and the full git history (75 commits).

## How this was checked

| Check | Tool / method | Result |
|---|---|---|
| Route and permission inventory | Script that walks the URL resolver and lists each view's permission and throttle classes (204 routes) | Every `orgs/<org_id>/` route uses `HasOrgCapability`. All `AllowAny` routes reviewed by hand |
| Object-level access (IDOR/BOLA) | Read every `get_object_or_404` / `.get(pk=...)` lookup | No exploitable IDOR found |
| Raw SQL | `grep` for `raw(`, `cursor`, `extra(`, f-strings in SQL | One constant `SELECT 1` health check only |
| Secrets in history | gitleaks 8.21.2 (`gitleaks git .` and `gitleaks dir .`) | 3 hits, all false positives (see Task 8) |
| Python dependencies | pip-audit on `requirements/base.txt` + `prod.txt` + `dev.txt` | Django patched; Pillow needs a major upgrade (awaiting approval) |
| JS dependencies | `npm audit` in `web/`, `mobile/`, `packages/design-tokens/` | Web: 0. Mobile: 0 critical, 3 high (need Expo SDK 58) |
| Regression | Backend pytest (full suite), web typecheck + lint + vitest + build, mobile tsc + jest + Android bundle export, built web loaded in Chromium under the new CSP | All passed (details at the end) |

## Findings by severity

There were no Critical findings: no leaked secrets, no auth bypass, no IDOR and no SQL injection. The highest-severity findings are listed first.

### High

**H1. Global rate limits were defined but never enforced.** Fixed.
- Where: `backend/config/settings/base.py` (REST_FRAMEWORK).
- Proof: `DEFAULT_THROTTLE_RATES` set `anon: 30/min` and `user: 120/min`, but `DEFAULT_THROTTLE_CLASSES` was missing. DRF applies no throttle to a view without `throttle_classes`, so every view without its own throttle had no rate limit at all. That covered most authenticated endpoints plus the public `markets` and bills catalogue endpoints.
- Fix: `base.py:181` adds `DEFAULT_THROTTLE_CLASSES = [AnonRateThrottle, UserRateThrottle]`. Views with their own throttles (auth, OTP, PIN, pay, bills, listings…) keep them.

**H2. Public bill-status endpoint called the provider with no rate limit.** Fixed.
- Where: `backend/apps/bills/views.py`, `PublicStatusView` (`GET /api/v1/bills/<reference>/status/`, no login).
- Proof: `authentication_classes = []`, `AllowAny`, no throttle, and each call runs `_refresh()`, which may query the bills provider. Anyone could make the server call the provider without limit.
- Fix: `views.py:149` adds `PublicStatusThrottle` (the `bills` scope, 30/min per IP). `CatalogueView` (`views.py:44`) gets the anon/user throttles. Test: `test_public_bill_status_is_rate_limited` (the 4th call returns 429).

**H3. Django had 11 known CVEs (5.2.18).** Fixed.
- Where: `backend/requirements/base.txt:2`.
- Proof: pip-audit reported 11 advisories fixed in 5.2.19 or 5.2.20 (admin, `contrib`, middleware and template filters).
- Fix: `Django==5.2.20`, a patch release on the same 5.2 LTS line. `makemigrations --check` shows no changes; the full suite passes.

**H4. Pillow 12.3.0 had 42 known advisories.** Fixed (approved 2026-12-24).
- Where: `backend/requirements/base.txt:29`.
- Proof: pip-audit. The only fixed version is 13.0.0, a major release. Pillow handles uploaded repair, listing and ID photos, so this matters.
- Fix: `pillow==13.0.0`. The code uses only core calls (`open`, `verify`, `ImageOps.exif_transpose`, `convert`, `thumbnail`, `save`).
- Verified:
  - The full backend suite passes with Pillow deprecation warnings turned into errors.
  - A direct smoke test of `clean_photo`: JPEG, RGBA PNG, palette PNG, WebP and an EXIF-rotated phone photo are all resized, rotated upright and stripped of EXIF. GIFs and non-images are still rejected.
  - The AI review image block and reportlab's `ImageReader` both work.
  - A `cp313 manylinux` wheel exists for the Docker image's Python 3.13.
- Still open: one advisory has no fixed release yet (CVE-2026-137940 / GHSA-rr9w-vmjp-9cg9). It is in `ImageMath` integer division, which Homesika never calls, so it isn't reachable. Re-run pip-audit when Pillow 13.0.1 ships.

**H5. Web dashboard had a critical (Vite) and a high (react-router) advisory.** Fixed.
- Where: `web/package.json`.
- Fix: non-major bumps: `vite 8.3.4 → 8.4.4`, `react-router 7.18.4 → 7.18.8`, `eslint 10.12.0 → 10.17.0`, `typescript-eslint 8.71.2 → 8.76.0`, plus in-range transitive updates (cross-spawn, semver, postcss-selector-parser). `npm audit` now reports 0 vulnerabilities.

### Medium

**M1. No guard against a weak `DJANGO_SECRET_KEY` in deployed settings.** Fixed.
- Where: `backend/config/settings/production.py:36`.
- Proof: `.env.example` ships `DJANGO_SECRET_KEY=change-me`. If that value reached a deployment, anyone could forge signed values: the PIN-setup token (`apps/accounts/otp.py:192`) is a `signing.dumps` token.
- Fix: the production settings now refuse to start when the key contains `change-me`, is shorter than 32 characters, or has fewer than 5 distinct characters. The bar is 32 rather than Django's 50 because Render's `generateValue` may produce a 44-character value (TODO(verify)). Tests: `test_production_refuses_weak_secret_key` (4 cases) and `test_production_accepts_strong_secret_key`.

**M2. Money input crashed on `NaN`/`Infinity` and overflowed on huge values (HTTP 500).** Fixed.
- Where: `backend/apps/core/serializers.py`, `MoneyField.to_internal_value`. This is the shared field behind every amount: rent, charges, payments, bills, levies and pay links.
- Proof (run before the fix):
  - `"NaN"` raised an unhandled `InvalidOperation`.
  - `"Infinity"` raised an unhandled `OverflowError`.
  - `"1e30"` was accepted as `10^32` kobo, beyond Postgres `bigint`, so it would fail at insert.
  - All three return 500 instead of 400.
- Fix:
  - Reject non-finite values (`serializers.py:53`).
  - Cap amounts at ₦1 trillion (`MAX_MAJOR`, `serializers.py:25`).
  - Limit the input text to 32 characters.
  - Negative, zero (where disallowed) and sub-kobo amounts were already rejected and still are.
- Tests: 13 cases in `apps/core/tests/test_security_hardening.py`.

**M3. No Content-Security-Policy on the web dashboard.** Fixed.
- Where: `render.yaml:250` (static site headers).
- Proof: the site already sent HSTS, X-Frame-Options, nosniff, Referrer-Policy and Permissions-Policy, but no CSP. The refresh token is kept in `localStorage` (see L4), so any XSS would mean account takeover. CSP is the main extra defence.
- Fix: `script-src 'self'` (the production build has no inline scripts; checked in `dist/index.html`), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, fonts limited to Google Fonts.
  - `connect-src` allows any `https:`/`wss:` host because the API host comes from `VITE_API_URL` at build time. TODO(verify): narrow it to the real API host once that is fixed.
- Verified by serving `web/dist` with this exact header in Chromium: the app rendered with 0 CSP violations.

**M4. Mobile had 3 high advisories that needed Expo SDK 58.** Fixed (approved 2026-12-24).
- `expo-router` (via `query-string` / `decode-uri-component`): the fix is only in `expo-router@58`. The app is now on **Expo SDK 58** (`expo 58.1.5`, `expo-router 58.1.2`, React Native 0.88.2, React 19.3).
  - Every Expo-managed package is at the version in SDK 58's own `bundledNativeModules.json`, and a check confirms 0 mismatches.
  - That includes react-native-gesture-handler 3 (a major version). The app doesn't import it directly; it comes in only through expo-router and screens.
- Code changes the upgrade needed:
  - Text-input refs use RN 0.88's `TextInputInstance` type (`OtpInput.tsx`, `TextField.tsx`).
  - The tab icon accepts RN's `ColorValue`.
  - `usePayStatus.checkAgain` starts the poll without returning it; nothing used the returned promise.
- Test tooling:
  - `@testing-library/react-native` 13 → 14 (required by expo-router 58). Its `render`/`fireEvent`/`act` are now async.
  - `react-test-renderer` was replaced by `test-renderer`.
  - Jest now uses Reanimated 4.7's own resolver (`react-native-reanimated/jest/resolver`).
  - The official codemod's registry host is blocked in the build sandbox, so an equivalent TypeScript-AST transform added the `await`s (361 edits).
- Remaining:
  - 4 high advisories in `jsdom`/`parse5`, pulled in by `jest-expo`'s optional jsdom test environment (pinned by jest-expo; our Jest preset doesn't load it). This is dev-only and never in the app.
  - 20 moderates in Jest tooling and the Expo CLI tree, also dev-only.
- **You must rebuild the development build** (`cd mobile && npm run android`): the SDK 57 build on your emulator won't load an SDK 58 bundle.

**M5. Bills daily spend limit is checked without a lock.** Recommendation.
- Where: `backend/apps/bills/services.py:152` and `:204`.
- Proof: `_spent_today(...) + total > limit` is read, then the order is created, with no lock between the two. Concurrent requests can each pass the check and together exceed `BILLS_DAILY_LIMIT`.
- Impact is limited: every order is still paid for through the gateway first, and there is no stored wallet, so no money is created or lost. Only the anti-fraud cap can be exceeded.
- Recommendation: do the check and create inside `transaction.atomic()` with `select_for_update()` on the user row, or a Postgres advisory lock keyed on the phone number when there is no user.

### Low

**L1. WhatsApp webhook verify token compared with `==`.** Fixed.
- `backend/apps/messaging/views.py` now uses `hmac.compare_digest`, matching the POST signature check. It still requires a non-empty token. Existing tests cover the right and wrong token.

**L2. Unbounded text inputs.** Fixed.
- Auth serializers (`apps/accounts/serializers.py:111, 121, 139, 143, 154, 181`) now cap `challenge_id` (64), `setup_token` (512), `identifier` (254) and `refresh` (2048).
- Staff free text now has limits: listing `description` (5000) and `whatsapp_caption` (1000); tenant, lease and property `notes` (2000).
- The rest were already bounded.

**L3. WebSocket desk authorisation is checked only at connect.** Recommendation.
- `apps/security/consumers.py` authenticates the first message and checks `security.view` once. A guard removed from the estate keeps receiving alerts until they disconnect.
- Recommendation: re-check membership on a timer, or close the member's sockets (via the channel layer group) when their role is removed.

**L4. Web refresh token and device secret are in `localStorage`.** Recommendation.
- This is documented as a deliberate trade-off in `web/src/lib/device.ts:6`. CSP (M3) reduces the risk.
- The stronger option is an HttpOnly, Secure, SameSite=Strict refresh cookie set by the API, with CSRF protection on the refresh endpoint.
- Mobile already uses `expo-secure-store` (`mobile/src/lib/secure.ts`).

**L5. Single database role for migrations and runtime.** Recommendation.
- Render's `DATABASE_URL` is the owner role. Least privilege would use a runtime role with only `SELECT/INSERT/UPDATE/DELETE` on app tables, and run migrations (`SKIP_MIGRATIONS` already exists) with the owner role.

**L6. Django admin login has no rate limit.** Recommendation.
- The admin sits at a non-default URL (`DJANGO_ADMIN_URL`) and needs `is_staff`, but has no throttle.
- Add `django-axes`, or restrict the admin path by IP at the edge.

**L7. Dev Postgres password hardcoded in `docker-compose.yml`.** Accepted.
- It is a local-only value, and the port is bound to `127.0.0.1:5434`. It is never used in Render, where `DATABASE_URL` comes from the managed database.

## Task-by-task summary

1. **API keys.** No secrets in code or history.
   - `backend/.env.example` and `web/.env.example` hold placeholders only.
   - `.gitignore` ignores `.env` and `.env.*` but keeps `.env.example`; checked with `git check-ignore`.
   - Client bundles read only `VITE_API_URL` and `EXPO_PUBLIC_*` URLs and flags.
   - `render.yaml` marks every secret `sync: false`, and `DJANGO_SECRET_KEY` uses `generateValue`.
2. **Admin routes.**
   - Org RBAC is enforced on the server by `HasOrgCapability` (`apps/orgs/permissions.py`): a non-member gets 404 and a member without the capability gets 403.
   - `platform/metrics` requires `IsAdminUser`.
   - API docs are served only when `API_DOCS_ENABLED`.
   - Unauthenticated requests get 401, because the DRF default is `IsAuthenticated`.
3. **Authentication.**
   - Argon2 hashing, and PIN lockout after 5 attempts for 30 minutes.
   - OTPs come from `secrets`, are stored as HMACs, compared in constant time and capped at 5 attempts.
   - JWT access tokens last 10 minutes and refresh tokens 7 days, with rotation and a blacklist.
   - Forgot-PIN doesn't reveal whether an account exists, and login takes the same time either way.
   - Mobile keeps tokens in SecureStore. For web, see L4.
4. **IDOR/BOLA.**
   - Every `me/`, bills order, assistant action, ticket, gate pass, panic alert and report lookup filters by `request.user`.
   - Three lookups by ID alone are safe because the service layer checks residency, staff role, or the artisan's verified and available status.
   - Payment and bill references carry 80 random bits, and receipt tokens are `token_urlsafe(18)`.
5. **Database.**
   - ORM only: no string-built SQL, and the one raw query is a constant `SELECT 1` health check.
   - Sensitive columns use `EncryptedTextField`: NIN, date of birth, addresses, next of kin, ID documents, bank account numbers, electricity tokens and alarm locations.
   - Rows are scoped by organization in `OrgScopedMixin`. Least privilege is a recommendation (L5).
6. **Rate limiting.** Fixed H1 and H2.
   - Auth 5/min, OTP 10/min, PIN 10/hour, pay 30/min and bills 30/min were already in place. Every other view now has a default limit.
7. **Input validation.**
   - DRF serializers on every write. Fixed M2 and L2.
   - Phone, PIN and device ID are checked with regexes, and choices against fixed lists.
   - React escapes all output, and there is no `dangerouslySetInnerHTML` or `eval`.
8. **Git history.** gitleaks scanned all 75 commits and the working tree.
   - It found 3 hits, all false positives:
     - `.github/workflows/ci.yml:67`: a base64 CI-only key that decodes to `ci-only-key-not-a-secret-32bytes`.
     - `render.yaml`: `key: S3_SECRET_ACCESS_KEY`, an env var *name*.
     - `web/src/lib/api.test.ts:45`: a test idempotency key.
   - **Nothing needs rotating.** No `.env`, `.pem`, key or credential file was ever committed.
   - `.gitleaks.toml` records these exceptions so future scans are clean; a planted fake `sk_live_` key is still detected.
9. **Dependencies.** See H3, H4, H5 and M4.
10. **This report.**

## Final checklist

| Item | Status | Notes |
|---|---|---|
| CORS | OK | `CORS_ALLOWED_ORIGINS` is an explicit list from env (`base.py:426`). No `CORS_ALLOW_ALL_ORIGINS`. The API uses Bearer tokens, not cookies |
| Security headers (API) | OK | HSTS with preload, SSL redirect, secure + HttpOnly cookies, nosniff, `X-Frame-Options: DENY`, Referrer-Policy (`production.py`) |
| Security headers (web) | OK (fixed) | CSP added (M3), alongside the existing HSTS, XFO, nosniff, Referrer-Policy and Permissions-Policy |
| Error leakage | OK | `DEBUG=False` by default. `homesika_exception_handler` logs unhandled errors and returns a generic `{"error": {...}}` with no stack trace. Sentry has `send_default_pii=False`. The 500s from M2 are now 400s |
| Race conditions on balances | OK, with one recommendation | No stored wallet or balance (design rule). Payment confirmation runs in `transaction.atomic()` with `select_for_update()` on the payment link (`apps/payments/services.py`) and only proceeds on `status == "success"`. Bills use `select_for_update()` (`apps/bills/services.py`). Webhook events, receipts and reminders have `UniqueConstraint`s, so a replayed webhook can't double-credit. Bills daily limit: see M5 |
| Webhooks | OK | Paystack, Flutterwave, WhatsApp and VTU.ng use HMAC with `compare_digest` and refuse requests when their secret is unset |
| Mock providers in production | OK | `production.py` refuses mock gateway, assistant, bills, NIN, push and WhatsApp |
| Secrets rotation | None needed | See Task 8 |

## Awaiting your decision

- Whether to implement M5 (bills limit lock), L3 (WebSocket re-check), L4 (HttpOnly refresh cookie), L5 (separate DB role) and L6 (admin throttle).

(Pillow 13 and Expo SDK 58 were approved and applied on 2026-12-24: see H4 and M4.)

## Tests run for this audit

- Backend: full pytest suite, 347 passed, on Django 5.2.20 and Pillow 13.0.0, including 20 new cases in `apps/core/tests/test_security_hardening.py`. `ruff check` and `ruff format --check` are clean, and `makemigrations --check` shows no changes. A Pillow smoke test was also run (see H4).
- Web: typecheck, lint and build pass; vitest 125/125. It passed in 7 of 8 runs; the single failure was the first run right after the dependency install and did not recur.
- Mobile (SDK 58):
  - `tsc` and lint are clean; jest 138/138 with no console errors or warnings.
  - The Android JS bundle exports.
  - `expo config` resolves every plugin, and `expo prebuild --platform android` generates the native project (New Architecture and Hermes on).
- CSP: the built web app loaded in Chromium with the new header and showed 0 violations.
- Not tested:
  - A real deploy to Render: whether the headers are actually served, and the length of `generateValue`.
  - A Gradle/Xcode native build: there's no Android SDK or Xcode in the build sandbox.
  - Running the SDK 58 app on a device or emulator.
