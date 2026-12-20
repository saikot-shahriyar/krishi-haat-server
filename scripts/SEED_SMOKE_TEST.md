# Seed Smoke Test (Manual, Disposable DB Only)

Purpose: verify BetterAuth demo-account creation works with the installed BetterAuth version, and that rerun/sign-in work for all four demo accounts.

**Safety rules (mandatory):**
- Use ONLY a disposable local/test MongoDB database.
- NEVER use production, shared Atlas, or the project's configured live database.
- NEVER point `TEST_MONGODB_URI` at a non-disposable database.
- The smoke-test path uses `TEST_MONGODB_URI` only when `SEED_SMOKE_TEST_MODE=YES_I_UNDERSTAND` is set.
- The seed aborts if `TEST_MONGODB_URI` is missing or its database name is not exactly `krishi-haat-test`.
- No silent fallback from `TEST_MONGODB_URI` to `MONGODB_URI`.
- Do NOT commit real credentials. Use temporary demo passwords.
- Verify the redacted target printed by the script before any write.

## Preconditions
- Node dependencies installed (`npm install`).
- A disposable local MongoDB available (example): `mongodb://127.0.0.1:27017/krishi-haat-test`.
- `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` set for local testing.
- Seed env vars set to disposable demo values (all four accounts).

Example env (shell/session only, do not commit; do NOT reuse live MONGODB_URI):
```bash
SEED_SMOKE_TEST_MODE="YES_I_UNDERSTAND"
TEST_MONGODB_URI="mongodb://127.0.0.1:27017/krishi-haat-test"
BETTER_AUTH_SECRET="<local-test-secret>"
BETTER_AUTH_URL="http://localhost:5000"
SEED_CONFIRM="YES_I_UNDERSTAND"
SEED_ALLOW_EXISTING_USER_PROMOTION="YES_I_UNDERSTAND"   # only for rerun against this same disposable smoke-test DB
SEED_ADMIN_EMAIL="admin.demo@example.com"
SEED_ADMIN_PASSWORD="DemoPass123!"
SEED_OPERATOR1_EMAIL="operator1.demo@example.com"
SEED_OPERATOR1_PASSWORD="DemoPass123!"
SEED_OPERATOR2_EMAIL="operator2.demo@example.com"
SEED_OPERATOR2_PASSWORD="DemoPass123!"
SEED_BUYER_EMAIL="buyer.demo@example.com"
SEED_BUYER_PASSWORD="DemoPass123!"
```

## 1) Create demo accounts (first run)
1. Point env to the disposable test DB via `TEST_MONGODB_URI` (not `MONGODB_URI`).
2. Run: `npm run seed`
3. Confirm the script prints a redacted target before writes, including `mode=smoke-test`, `appDb=krishi-haat-test`, and the expected local host.
4. Confirm it exits successfully and summary shows the 4 demo users as `created` (or expected actions) and data counts inserted.

## 2) Rerun idempotency (second run)
1. Run `npm run seed` again against the same disposable test DB.
2. Confirm it completes without duplicate-key errors.
3. Confirm demo users/data are not duplicated; users should be `existing` (or `updated` only with explicit promotion permission) and seed data counts should report `existing`.

## 3) Sign-in verification (all four demo accounts)
Use the local API with the same disposable test DB. For each account (admin, operator1, operator2, buyer):
1. Call BetterAuth sign-in endpoint:
   - `POST /api/auth/sign-in/email`
   - JSON body: `{ "email": "<demo email>", "password": "<demo password>" }`
2. Expect HTTP 200 and a valid session/user response.
3. Call `GET /api/auth/get-session` (or the app's authenticated profile endpoint) with the returned session cookie.
4. Confirm:
   - Admin: role `admin` (admin permissions are role-based).
   - Operator1/Operator2: role `operator`, `isVerified: true`.
   - Buyer: role `user`.

## 4) Negative safety checks (no DB writes expected)
- Missing confirmation: unset/blank `SEED_CONFIRM` and run `npm run seed` -> must abort before writes.
- Missing smoke-test DB URI: set `SEED_SMOKE_TEST_MODE=YES_I_UNDERSTAND` but omit `TEST_MONGODB_URI` -> must abort.
- Wrong test DB name: set `TEST_MONGODB_URI` to a URI whose DB name is not `krishi-haat-test` -> must abort.
- Existing demo-email protection: with an existing demo-email account that would require role/isVerified change, run without `SEED_ALLOW_EXISTING_USER_PROMOTION` -> must abort without promotion.

## 5) Cleanup
- Drop the disposable `krishi-haat-test` database after the smoke test.
- Remove temporary env vars/passwords from the shell/session.

## Notes
- The seed script requires `SEED_CONFIRM=YES_I_UNDERSTAND` for every run.
- Existing-user role/isVerified promotion is blocked unless `SEED_ALLOW_EXISTING_USER_PROMOTION=YES_I_UNDERSTAND` is explicitly set.
- This smoke test validates runtime BetterAuth compatibility; unit/syntax tests alone are not sufficient.
