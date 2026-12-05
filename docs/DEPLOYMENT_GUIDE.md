# DEPT-VOTE — Deployment & Supabase Integration Guide

## 1. Prerequisites
- Node.js 20+ (22+ recommended)
- A Supabase project (PostgreSQL 15+, Supabase Auth, Supabase Storage)
- Optional live providers: Resend (email), Termii (SMS), and a specialist biometric liveness provider (e.g., Smile ID or AWS Rekognition Face Liveness)

## 2. Database Setup (Supabase PostgreSQL)
Run the SQL migration scripts in order inside the **Supabase SQL Editor** or via the Supabase CLI:
1. `supabase/migrations/001_initial_schema.sql` — Creates all 26 normalized tables, indexes, and foreign-key separation.
2. `supabase/migrations/002_rls_policies.sql` — Enables Row Level Security on every table and attaches immutability triggers to `anonymous_ballots`, `ballot_selections`, and `audit_logs`.
3. `supabase/migrations/003_ballot_rpc_and_guards.sql` — Installs the atomic `cast_ballot_atomic` PostgreSQL RPC function and provisions the `candidate-portraits` (public) and `election-private-docs` (private) Storage buckets.
4. `supabase/seed.sql` — Populates default RBAC permissions, the Faculty of Engineering, and five engineering departments.

## 3. Environment Variables (Server-Side Only)
Configure all variables listed in `.env.example` using your hosting platform's secret manager (never commit `.env` or expose service-role keys with `VITE_`):
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `VOTING_CODE_PEPPER` — Generate at least 32 random bytes (`openssl rand -hex 32`)
- `ADMIN_BOOTSTRAP_PASSCODE` — Optional passcode for initial Election Committee login
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL` — Email delivery
- `TERMII_API_KEY`, `TERMII_SENDER_ID` — SMS delivery
- `BIOMETRIC_PROVIDER`, `BIOMETRIC_API_URL`, `BIOMETRIC_API_KEY`, `BIOMETRIC_API_SECRET`

## 4. Build, Test & Run
```bash
npm install
npm run lint
npm test
npm run build
npm start
```

## 5. Pre-Election Load Test (500–1,000 Students)
Run the automated Vitest concurrency and security suite (`npm test`) before opening voting, and execute a staging load test simulating 500–1,000 concurrent students against your staging Supabase instance prior to election day.
