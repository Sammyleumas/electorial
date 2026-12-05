# DEPT-VOTE — Security, Ballot Secrecy & NDPA Privacy Documentation

## 1. Ballot-Secrecy Separation Model
DEPT-VOTE separates election records into two distinct relational domains:
- **Identity & Governance Domain**: `users`, `students`, `accreditations`, `biometric_references`, `device_credentials`, `voting_credentials`, `voting_entitlements`, `voter_participation`.
- **Anonymous Ballot Domain**: `anonymous_ballots`, `ballot_selections`.

No foreign key, matriculation number, student ID, device hash, biometric reference, or receipt code exists in `anonymous_ballots` or `ballot_selections`. Submission timestamps are rounded to 15-minute buckets to reduce timing-correlation risk.

### Honest Disclosure of Limitations
Table separation and bucketed timestamps prevent ordinary database queries, administrators, and backups from linking a student to their vote. Because the API server momentarily handles both the authenticated session and ballot payload during the atomic transaction, DEPT-VOTE does **not** claim "tamper-proof" or mathematically proven anonymity against a compromised server host. Achieving end-to-end cryptographic unlinkability requires an independently audited protocol (e.g., blind signatures / homomorphic mix-nets such as ElectionGuard).

## 2. Nigerian Data Protection Act (NDPA) Compliance Controls
- **Explicit Consent**: Students must accept a clear biometric privacy notice before facial enrollment (`ndpa_consent_accepted`, `ndpa_consent_at`).
- **Data Minimization**: Only opaque provider reference tokens are stored (`biometric_references`), isolated from ballot selections.
- **Public Directory Hygiene**: Public candidate endpoints return only committee-approved, published profiles and never expose phone numbers, emails, biometric records, or student register data.
- **Retention & Deletion**: Each election configures `biometric_retention_days` (default 30 days post-close). Administrators can purge expired biometric references and every deletion is recorded in `audit_logs`.

## 3. Voting Access Code Hardening
- Codes are generated exclusively on the server using `crypto.randomBytes`.
- Only salted cryptographic hashes (`scrypt` + server-side `VOTING_CODE_PEPPER`) are stored; plaintext codes are never persisted.
- Comparison uses constant-time `crypto.timingSafeEqual`.
- Failed attempts are rate-limited and temporarily locked per voter and election.
- Re-issuing a code revokes the previous code immediately and creates an immutable audit log entry.

## 4. Manual Identity & Device Recovery Procedure
For camera failure, accessibility requirements, lighting issues, or lost/replaced phones:
1. The student contacts the Accreditation / Technical Officer desk with their physical university ID card.
2. The officer verifies identity against the official register and approves a **Manual Biometric Recovery** or **Device Reset** with a mandatory written reason.
3. Both the previous credential and the override are recorded permanently in `audit_logs`.
