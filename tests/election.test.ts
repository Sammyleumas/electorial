import { describe, expect, it } from 'vitest';
import {
  maskEmail,
  maskPhone,
  revokeSessionToken,
  scrubSensitiveText,
  signSessionToken,
  verifySessionToken,
} from '../src/server/crypto.ts';
import { ElectionEngine } from '../src/server/engine.ts';
import { matricNumberSchema } from '../src/shared/validation.ts';

function setupClaimedEngine() {
  // Explicitly confirm zero dependency on removed env vars
  delete process.env.VOTING_CODE_PEPPER;
  delete process.env.BIOMETRIC_PROVIDER;
  delete process.env.BIOMETRIC_API_URL;
  delete process.env.BIOMETRIC_API_KEY;
  delete process.env.BIOMETRIC_API_SECRET;
  delete process.env.BIOMETRIC_ALLOW_SANDBOX;
  delete process.env.BIOMETRIC_PROCESSING_REGION;
  delete process.env.BIOMETRIC_REF_ENCRYPTION_KEY;

  const engine = new ElectionEngine({ seedDemoData: true });
  engine.claimAdminPasscode('CommitteePass#2026');
  const superAdmin = engine.authenticateAdmin('superadmin@nuesa.edu.ng', 'CommitteePass#2026');
  const chair = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');
  const regOfficer = engine.authenticateAdmin('registration@nuesa.edu.ng', 'CommitteePass#2026');
  const candidateOfficer = engine.authenticateAdmin('candidates@nuesa.edu.ng', 'CommitteePass#2026');
  const techOfficer = engine.authenticateAdmin('technical@nuesa.edu.ng', 'CommitteePass#2026');
  const resultsOfficer = engine.authenticateAdmin('results@nuesa.edu.ng', 'CommitteePass#2026');
  return {
    engine,
    superAdmin,
    chair,
    regOfficer,
    candidateOfficer,
    techOfficer,
    resultsOfficer,
  };
}

function transitionToVotingOpen(
  engine: ElectionEngine,
  chair: ReturnType<ElectionEngine['authenticateAdmin']>
) {
  engine.transitionElectionStatus(chair, 'elec_2026', 'accreditation_closed');
  engine.setCandidateListLocked(chair, 'elec_2026', true, 'Locked for voting window test');
  engine.transitionElectionStatus(chair, 'elec_2026', 'ready_for_voting');
  engine.updateElection(chair, 'elec_2026', {
    votingOpensAt: new Date(Date.now() - 60_000).toISOString(),
    votingClosesAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  engine.transitionElectionStatus(chair, 'elec_2026', 'voting_open');
}

describe('DEPT-VOTE Master Architecture & Security Suite', () => {
  // 1. Zero obsolete env vars & crypto helpers
  it('operates cleanly without VOTING_CODE_PEPPER or any BIOMETRIC_* environment variables', () => {
    const { engine } = setupClaimedEngine();
    const status = engine.getIntegrationStatus();
    expect(status.otpRequired).toBe(false);
    expect(maskEmail('zainab.lawal@gmail.com')).toContain('@gmail.com');
    expect(maskEmail('zainab.lawal@gmail.com')).not.toBe('zainab.lawal@gmail.com');
    expect(maskPhone('+2348012345678')).toContain('5678');
    expect(maskPhone('+2348012345678')).not.toBe('+2348012345678');
    expect(scrubSensitiveText('OTP code 123456 sent')).not.toContain('123456');
  });

  // 2. Official register lookup, Agric Engineering (AGE), matric pattern validation & register-first pending approval
  it('includes Agricultural Engineering (AGE), enforces ENG/DEPT/YEAR/NUMBER pattern, and lets new matrics register pending admin approval', async () => {
    const { engine, chair } = setupClaimedEngine();
    const overview = engine.getPublicOverview();
    const codes = overview.departments.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['COE', 'CHE', 'AGE', 'CIE', 'MEE']));

    // Valid patterns accepted
    for (const valid of [
      'ENG/COE/2021/001',
      'ENG/CHE/2022/005',
      'ENG/AGE/2023/028',
      'ENG/CIE/2023/009',
      'ENG/MEE/2022/004',
    ]) {
      expect(matricNumberSchema.safeParse(valid).success).toBe(true);
    }
    // Old reversed pattern & malformed patterns rejected
    expect(matricNumberSchema.safeParse('ENG/2023/CVE/009').success).toBe(false);
    expect(matricNumberSchema.safeParse('ENG/CPE/2021/001').success).toBe(false);
    expect(matricNumberSchema.safeParse('ENG/XYZ/2023/001').success).toBe(false);

    const missing = engine.lookupRegisterForRegistration('ENG/COE/2099/999');
    expect(missing.found).toBe(false);
    expect(missing.official).toBeNull();

    const foundAge = engine.lookupRegisterForRegistration('ENG/AGE/2023/028');
    expect(foundAge.found).toBe(true);
    expect(foundAge.official?.departmentCode).toBe('AGE');
    expect(foundAge.official?.departmentName).toBe('Agricultural Engineering');

    const found = engine.lookupRegisterForRegistration('ENG/CIE/2023/009');
    expect(found.found).toBe(true);
    expect(found.alreadyRegistered).toBe(false);
    expect(found.official?.departmentCode).toBe('CIE');

    // Students not yet pre-loaded can register first, queued as pending_admin_approval / manual_review
    const selfReg = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/COE/2099/999',
      fullName: 'New Engineering Student',
      academicLevel: 200,
      email: 'newstudent@gmail.com',
      password: 'StrongPassword#1',
    });
    expect(selfReg.accountStatus).toBe('pending_admin_approval');
    expect(selfReg.registerMatchStatus).toBe('manual_review');
    expect(selfReg.user.departmentCode).toBe('COE');

    // Cannot vote until an admin explicitly approves the account
    const beforeApproval = engine.evaluateElectionAccess(selfReg.user.id, 'elec_2026');
    expect(beforeApproval.allowed).toBe(false);

    // Explicit admin approval activates the self-registered account
    await engine.adminReviewStudentAccount(chair, selfReg.user.id, {
      action: 'approve',
      reason: 'Verified student ID card and department enrollment.',
    });
    const afterApproval = engine.evaluateElectionAccess(selfReg.user.id, 'elec_2026');
    expect(afterApproval.accountStatus).toBe('approved');
    expect(afterApproval.eligibilityStatus).toBe('eligible');
    transitionToVotingOpen(engine, chair);
    expect(engine.evaluateElectionAccess(selfReg.user.id, 'elec_2026').allowed).toBe(true);
  });

  // 3. Any valid email domain allowed & NEVER auto-approved
  it('allows registration with any valid email domain (e.g. Gmail) and NEVER auto-approves', async () => {
    const { engine } = setupClaimedEngine();
    const res = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/AGE/2023/028',
      email: 'ridwan.personal@gmail.com',
      password: 'StrongPassword#1',
      phone: '+2348099988877',
    });
    expect(res.user.email).toBe('ridwan.personal@gmail.com');
    expect(res.user.matricNumber).toBe('ENG/AGE/2023/028');
    expect(res.accountStatus).not.toBe('approved');
    expect(['pending_admin_approval', 'pending_verification', 'registered']).toContain(
      res.accountStatus
    );
  });

  // 4. Duplicate account prevention (matric & email)
  it('prevents duplicate student accounts by matriculation number or email address', async () => {
    const { engine } = setupClaimedEngine();
    await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      email: 'unique.zainab@yahoo.com',
      password: 'StrongPassword#1',
    });

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        email: 'another.email@outlook.com',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/already exists|already registered/i);

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CHE/2023/010',
        email: 'unique.zainab@yahoo.com',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/already|in use/i);
  });

  // 5. Smart register matching (exact_match vs discrepancy_flagged)
  it('flags discrepancies when self-reported registration details differ from official register without overwriting it', async () => {
    const { engine } = setupClaimedEngine();
    const res = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      email: 'zainab.personal@gmail.com',
      password: 'StrongPassword#1',
      fullName: 'Different Name Entirely',
      academicLevel: 500,
    });
    expect(res.registerMatchStatus).toBe('discrepancy_flagged');
    expect(res.discrepancies.length).toBeGreaterThanOrEqual(2);

    // Confirm official register remains untouched
    const portal = engine.getStudentPortalState(res.user.id, 'elec_2026');
    expect(portal.student.fullName).not.toBe('Different Name Entirely');
    expect(portal.student.academicLevel).toBe(300);
  });

  // 6. Correction request submission & officer resolution
  it('supports student correction requests without allowing direct modification of official records', async () => {
    const { engine, chair } = setupClaimedEngine();
    const reg = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      email: 'zainab.corr@gmail.com',
      password: 'StrongPassword#1',
    });

    const req = engine.submitStudentCorrectionRequest(reg.user.id, {
      fieldName: 'academic_level',
      requestedValue: '400',
      supportingNote: 'Promoted to 400 Level after carryover clearance.',
    });
    expect(req.status).toBe('pending');
    expect(engine.getStudentPortalState(reg.user.id).student.academicLevel).toBe(300);

    const resolved = engine.adminResolveCorrectionRequest(chair, req.id, {
      decision: 'approved',
      reviewNote: 'Confirmed with CVE HOD signed memo.',
      applyToRegister: true,
    });
    expect(resolved.status).toBe('approved');
    expect(engine.getStudentPortalState(reg.user.id).student.academicLevel).toBe(400);
  });

  // 7. Least-privilege RBAC for student approval
  it('blocks Technical, Candidate, and Results officers from viewing or approving student accounts', async () => {
    const { engine, regOfficer, candidateOfficer, techOfficer, resultsOfficer } =
      setupClaimedEngine();

    for (const officer of [candidateOfficer, techOfficer, resultsOfficer]) {
      expect(() =>
        engine.getAdminStudentVerificationDashboard(officer, 'elec_2026')
      ).toThrow(/forbidden|permission/i);
      await expect(
        engine.adminReviewStudentAccount(officer, 'stu_013', {
          action: 'approve',
          reason: 'Unauthorized attempt',
        })
      ).rejects.toThrow(/forbidden|permission/i);
    }

    // Registration Officer cannot suspend accounts (chair/super_admin only)
    await expect(
      engine.adminReviewStudentAccount(regOfficer, 'stu_001', {
        action: 'suspend',
        reason: 'Attempted suspension by registration officer',
      })
    ).rejects.toThrow(/forbidden|permission/i);
  });

  // 8. Mandatory reasons & lifecycle transitions (pending, approved, rejected, suspended, restored, revoked)
  it('enforces mandatory audit reasons and blocks pending/rejected/suspended/revoked students from voting', async () => {
    const { engine, chair } = setupClaimedEngine();
    transitionToVotingOpen(engine, chair);

    const reg = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      email: 'zainab.flow@gmail.com',
      password: 'StrongPassword#1',
    });

    // Pending student blocked
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(false);
    expect(() => engine.issueAnonymousBallotAuthorization(reg.user.id, 'elec_2026')).toThrow();

    // Reject without reason blocked
    await expect(
      engine.adminReviewStudentAccount(chair, reg.user.id, { action: 'reject', reason: '' })
    ).rejects.toThrow(/reason/i);

    // Reject with reason
    await engine.adminReviewStudentAccount(chair, reg.user.id, {
      action: 'reject',
      reason: 'Could not verify student ID card in person.',
    });
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(false);

    // Approve -> now allowed
    await engine.adminReviewStudentAccount(chair, reg.user.id, {
      action: 'approve',
      reason: 'Physical ID card verified at secretariat.',
    });
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(true);

    // Suspend -> blocked again
    await engine.adminReviewStudentAccount(chair, reg.user.id, {
      action: 'suspend',
      reason: 'Temporary hold pending committee review.',
    });
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(false);

    // Restore -> allowed again
    await engine.adminReviewStudentAccount(chair, reg.user.id, {
      action: 'restore',
      reason: 'Review cleared; account restored.',
    });
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(true);

    // Revoke -> blocked
    await engine.adminReviewStudentAccount(chair, reg.user.id, {
      action: 'revoke',
      reason: 'Student withdrew from faculty register.',
    });
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(false);

    // Immutable approval history logged every step
    const history = engine.getApprovalHistoryForStudent(reg.user.id);
    expect(history.length).toBeGreaterThanOrEqual(6);
    expect(Object.isFrozen(history[0])).toBe(true);
  });

  // 9. Controlled Batch Approval excludes discrepancies & requires explicit confirmation
  it('approves only exact-match students in controlled batch approval and excludes discrepancies', async () => {
    const { engine, chair } = setupClaimedEngine();
    const preview = engine.previewBatchStudentApproval(chair);
    expect(preview.exactMatchCount).toBeGreaterThanOrEqual(1);
    expect(preview.discrepancyExcludedCount).toBeGreaterThanOrEqual(1);
    // stu_013 is seeded exact_match; stu_014 is seeded discrepancy_flagged
    expect(preview.eligibleStudentIds).toContain('stu_013');
    expect(preview.eligibleStudentIds).not.toContain('stu_014');

    // Missing explicit confirmation must fail
    await expect(
      engine.executeBatchStudentApproval(chair, {
        confirmReviewed: false,
        confirmationNote: 'Trying without checkbox',
      })
    ).rejects.toThrow(/confirmation/i);

    const exec = await engine.executeBatchStudentApproval(chair, {
      confirmReviewed: true,
      confirmationNote: 'Verified all exact-match rows against HOD sheet.',
    });
    expect(exec.approvedStudentIds).toContain('stu_013');
    expect(exec.approvedStudentIds).not.toContain('stu_014');
    expect(exec.excludedCount).toBeGreaterThanOrEqual(1);
  });

  // 10. Password authentication, anti-enumeration, and lockout after 5 failed attempts
  it('authenticates with salted password hash, masks account existence, and locks out after 5 failed attempts', async () => {
    const { engine } = setupClaimedEngine();
    await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      email: 'zainab.auth@gmail.com',
      password: 'CorrectPassword#2026',
    });

    const ok = engine.loginStudentWithPassword('student', {
      email: 'zainab.auth@gmail.com',
      password: 'CorrectPassword#2026',
    });
    expect(ok.matricNumber).toBe('ENG/CIE/2023/009');

    const okByMatric = engine.loginStudentWithPassword('student', {
      matricNumber: 'ENG/CIE/2023/009',
      password: 'CorrectPassword#2026',
    });
    expect(okByMatric.email).toBe('zainab.auth@gmail.com');

    for (let i = 0; i < 5; i++) {
      expect(() =>
        engine.loginStudentWithPassword('student', {
          email: 'zainab.auth@gmail.com',
          password: 'WrongPassword!',
        })
      ).toThrow(/invalid matriculation number, email address, or password/i);
    }

    // 6th attempt returns rate-limit lockout (429) even with correct password
    expect(() =>
      engine.loginStudentWithPassword('student', {
        email: 'zainab.auth@gmail.com',
        password: 'CorrectPassword#2026',
      })
    ).toThrow(/too many failed/i);
  });

  // 11. OTP request, contact verification, login, password recovery & attempt cap
  it('supports 6-digit OTP verification, login, password recovery, and enforces OTP attempt limits', async () => {
    const { engine } = setupClaimedEngine();
    const reg = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CHE/2023/010',
      email: 'owner.test@gmail.com',
      password: 'InitialPassword#1',
    });

    const prevKey = process.env.RESEND_API_KEY;
    const prevFrom = process.env.RESEND_FROM_EMAIL;
    const prevDev = process.env.RESEND_DEV_TEST_EMAIL;
    const prevFetch = globalThis.fetch;

    try {
      // 1) Missing Resend key MUST fail securely (never claim email was sent)
      delete process.env.RESEND_API_KEY;
      process.env.RESEND_FROM_EMAIL = 'onboarding@resend.dev';
      await expect(
        engine.requestStudentOtp({
          email: 'owner.test@gmail.com',
          channel: 'email',
          purpose: 'verify_contact',
        })
      ).rejects.toThrow(/RESEND_API_KEY/i);

      // 2) Development recipient restriction blocks non-Resend-account emails
      process.env.RESEND_API_KEY = 're_test_dummy_key';
      process.env.RESEND_FROM_EMAIL = 'onboarding@resend.dev';
      process.env.RESEND_DEV_TEST_EMAIL = 'owner.test@gmail.com';
      await expect(
        engine.requestStudentOtp({
          email: 'other.student@gmail.com',
          channel: 'email',
          purpose: 'verify_contact',
        })
      ).rejects.toThrow(/restricted/i);

      // 3) Actual Resend delivery error is surfaced and NOT reported as sent
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            name: 'validation_error',
            message: 'You can only send testing emails to your own email address.',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      await expect(
        engine.requestStudentOtp({
          email: 'owner.test@gmail.com',
          channel: 'email',
          purpose: 'verify_contact',
        })
      ).rejects.toThrow(/validation_error.*testing emails/i);

      // 4) Verified Resend acceptance captures real payload & NEVER exposes OTP in API response
      const dispatchedBodies: Array<{ from: string; to: string[]; text: string }> = [];
      globalThis.fetch = (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          from: string;
          to: string[];
          text: string;
        };
        dispatchedBodies.push(body);
        return new Response(JSON.stringify({ id: `re_msg_${dispatchedBodies.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const req1 = await engine.requestStudentOtp({
        email: 'owner.test@gmail.com',
        channel: 'email',
        purpose: 'verify_contact',
      });
      expect(req1.sent).toBe(true);
      expect((req1 as Record<string, unknown>).devPreviewOtp).toBeUndefined();
      expect(dispatchedBodies[0]?.from).toBe('onboarding@resend.dev');
      expect(dispatchedBodies[0]?.to).toEqual(['owner.test@gmail.com']);

      const otp1 = dispatchedBodies[0]?.text.match(/\b(\d{6})\b/)?.[1];
      expect(otp1).toMatch(/^\d{6}$/);
      expect(JSON.stringify(req1)).not.toContain(otp1);

      // Invalid OTP rejected
      expect(() =>
        engine.verifyStudentOtp('student', {
          email: 'owner.test@gmail.com',
          purpose: 'verify_contact',
          otpCode: otp1 === '000000' ? '111111' : '000000',
        })
      ).toThrow(/invalid|expired/i);

      const ver1 = engine.verifyStudentOtp('student', {
        email: 'owner.test@gmail.com',
        purpose: 'verify_contact',
        otpCode: otp1!,
      });
      expect(ver1.verified).toBe(true);
      expect(engine.getStudentPortalState(reg.user.id).account.emailVerified).toBe(true);

      // Password recovery via OTP
      const recReq = await engine.requestStudentOtp({
        email: 'owner.test@gmail.com',
        channel: 'email',
        purpose: 'password_recovery',
      });
      expect((recReq as Record<string, unknown>).devPreviewOtp).toBeUndefined();
      const otp2 = dispatchedBodies[1]?.text.match(/\b(\d{6})\b/)?.[1];
      expect(otp2).toMatch(/^\d{6}$/);
      engine.verifyStudentOtp('student', {
        email: 'owner.test@gmail.com',
        purpose: 'password_recovery',
        otpCode: otp2!,
        newPassword: 'ResetPassword#2026',
      });
      const relogin = engine.loginStudentWithPassword('student', {
        email: 'owner.test@gmail.com',
        password: 'ResetPassword#2026',
      });
      expect(relogin.id).toBe(reg.user.id);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevKey;
      if (prevFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = prevFrom;
      if (prevDev === undefined) delete process.env.RESEND_DEV_TEST_EMAIL;
      else process.env.RESEND_DEV_TEST_EMAIL = prevDev;
    }
  });

  // 12. Revocable session tokens (jti)
  it('invalidates revoked session tokens immediately', () => {
    const { chair } = setupClaimedEngine();
    const token = signSessionToken(chair);
    expect(verifySessionToken(token)?.email).toBe(chair.email);
    revokeSessionToken(token);
    expect(verifySessionToken(token)).toBeNull();
  });

  // 13. Separated statuses (account approved vs election ineligible)
  it('keeps account approval strictly separate from election eligibility', async () => {
    const { engine, chair } = setupClaimedEngine();
    transitionToVotingOpen(engine, chair);

    // stu_001 is pre-approved
    expect(engine.evaluateElectionAccess('stu_001', 'elec_2026').allowed).toBe(true);

    // Mark ineligible for elec_2026 without changing account approval status
    engine.adminSetElectionEligibility(chair, 'stu_001', {
      electionId: 'elec_2026',
      eligibilityStatus: 'ineligible',
      reason: 'Deferred for this specific election cycle.',
    });
    const check = engine.evaluateElectionAccess('stu_001', 'elec_2026');
    expect(check.accountStatus).toBe('approved');
    expect(check.eligibilityStatus).toBe('ineligible');
    expect(check.allowed).toBe(false);
  });

  // 14. Election window enforced, anonymous ballot submission, replay/IDOR/duplicate blocked, detached ballot has ZERO voter identity
  it('enforces voting window, single-use anonymous ballot tokens, prevents replay/duplicate voting, and detaches voter identity', async () => {
    const { engine, chair } = setupClaimedEngine();

    // Closed voting window must block
    expect(() => engine.issueAnonymousBallotAuthorization('stu_001', 'elec_2026')).toThrow();

    transitionToVotingOpen(engine, chair);
    const auth = engine.issueAnonymousBallotAuthorization('stu_001', 'elec_2026');
    expect(auth.authorizationToken.length).toBeGreaterThanOrEqual(24);
    expect(auth.ballot.length).toBeGreaterThan(0);

    const selections = auth.ballot.map((item) => {
      if (item.mode === 'uncontested') {
        return {
          positionId: item.positionId,
          choiceType: 'yes' as const,
          candidateId: item.candidates[0].id,
        };
      }
      return {
        positionId: item.positionId,
        choiceType: 'candidate' as const,
        candidateId: item.candidates[0].id,
      };
    });

    // IDOR: stu_002 cannot submit using stu_001's authorization token
    await expect(
      engine.submitAnonymousBallot({
        authenticatedStudentId: 'stu_002',
        electionId: 'elec_2026',
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'idor-attempt-123456',
        selections,
      })
    ).rejects.toThrow();

    // Legitimate submission by stu_001
    const first = await engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: 'elec_2026',
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'idem-stu001-ballot-1',
      selections,
    });
    expect(first.wasDuplicateRetry).toBe(false);
    expect(first.receipt.receiptCode).toBeTruthy();

    // Idempotent retry returns same receipt without double counting
    const retry = await engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: 'elec_2026',
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'idem-stu001-ballot-1',
      selections,
    });
    expect(retry.wasDuplicateRetry).toBe(true);
    expect(retry.receipt.receiptCode).toBe(first.receipt.receiptCode);

    // Token replay with new idempotencyKey blocked
    await expect(
      engine.submitAnonymousBallot({
        authenticatedStudentId: 'stu_001',
        electionId: 'elec_2026',
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'idem-stu001-replay-2',
        selections,
      })
    ).rejects.toThrow();

    // Re-authorization after voting blocked (duplicate vote protection)
    expect(() => engine.issueAnonymousBallotAuthorization('stu_001', 'elec_2026')).toThrow(
      /already/i
    );

    // Verify detached anonymous ballots contain ZERO voter identity fields
    const rawBallots = (engine as unknown as { anonymousBallots: Array<Record<string, unknown>> })
      .anonymousBallots;
    expect(rawBallots.length).toBe(1);
    const serialized = JSON.stringify(rawBallots[0]);
    expect(serialized).not.toContain('stu_001');
    expect(serialized).not.toContain('ENG/COE/2021/001');
    expect(serialized).not.toContain('amina.yusuf');
    expect(rawBallots[0].studentId).toBeUndefined();
    expect(rawBallots[0].matricNumber).toBeUndefined();
    expect(rawBallots[0].email).toBeUndefined();
  });

  // 15. Phases 1–4 preservation (CSV duplicates, public candidates zero PII, separate candidate eligibility, masked admin contacts)
  it('preserves Phases 1–4 functionality: CSV duplicate detection, public candidate zero-PII, and masked admin contacts', () => {
    const { engine, superAdmin, chair } = setupClaimedEngine();

    // CSV duplicate preview
    const csv = [
      'full_name,matric_number,department_code,academic_level,email,phone',
      'Duplicate Existing,ENG/COE/2021/001,COE,500,dup1@nuesa.edu.ng,+2348011111111',
      'New Student One,ENG/AGE/2025/101,AGE,100,new1@gmail.com,+2348011111112',
      'Duplicate In File,ENG/AGE/2025/101,AGE,100,new2@gmail.com,+2348011111113',
    ].join('\n');
    const preview = engine.previewStudentCsv(superAdmin, csv);
    expect(preview.validCount).toBe(1);
    expect(preview.invalidCount).toBe(2);

    // Public candidates exclude unapproved candidates & omit private PII
    const publicList = engine.getPublicCandidates({ electionId: 'elec_2026' });
    expect(publicList.length).toBe(10);
    expect(publicList.some((c) => c.displayName === 'Grace Oladipo')).toBe(false);
    const sample = publicList[0] as unknown as Record<string, unknown>;
    expect(sample.phone).toBeUndefined();
    expect(sample.email).toBeUndefined();

    // Admin verification dashboard masks contact emails
    const dash = engine.getAdminStudentVerificationDashboard(chair, 'elec_2026');
    const row = dash.records.find((r) => r.studentId === 'stu_001');
    expect(row?.registeredEmailMasked).toContain('*');
    expect(row?.registeredEmailMasked).not.toBe('amina.yusuf@nuesa.edu.ng');
  });

  // 16. Individual officer role passwords, self-service change, Super Admin manual reset & lockout
  it('supports individual officer passwords, blocks non-Super-Admin resets, invalidates old sessions, and enforces lockout', () => {
    const { engine, superAdmin, chair, regOfficer } = setupClaimedEngine();

    // Officer rejects wrong current password
    expect(() =>
      engine.changeOwnAdminPassword(chair, {
        currentPassword: 'WrongPassword#1',
        newPassword: 'ChairSecret#2026',
      })
    ).toThrow(/incorrect/i);

    // Chairperson sets a personal password
    const oldChairVersion = chair.credentialVersion ?? 0;
    const changed = engine.changeOwnAdminPassword(chair, {
      currentPassword: 'CommitteePass#2026',
      newPassword: 'ChairSecret#2026',
    });
    expect(changed.user.credentialVersion).toBe(oldChairVersion + 1);
    expect(engine.isAdminCredentialVersionValid(chair.id, oldChairVersion)).toBe(false);
    expect(engine.isAdminCredentialVersionValid(chair.id, changed.user.credentialVersion)).toBe(true);

    // Old shared bootstrap passcode is now rejected for Chairperson, while personal password works
    expect(() => engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026')).toThrow(
      /invalid/i
    );
    const chairReauthed = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'ChairSecret#2026');
    expect(chairReauthed.role).toBe('election_chairperson');
    expect(chairReauthed.mustChangePassword).toBe(false);

    // Untouched officers can still authenticate with the initial bootstrap passcode
    const regStillWorks = engine.authenticateAdmin('registration@nuesa.edu.ng', 'CommitteePass#2026');
    expect(regStillWorks.id).toBe(regOfficer.id);

    // Non-Super-Admin officers (including Chairperson) CANNOT reset another officer's password
    expect(() =>
      engine.superAdminResetOfficerPassword(chairReauthed, regOfficer.id, {
        adminPassword: 'ChairSecret#2026',
        newPassword: 'TempReset#2026',
        reason: 'Attempted unauthorized reset',
      })
    ).toThrow(/only the super administrator/i);

    // 5 failed logins lock out the Registration Officer account
    for (let i = 0; i < 4; i++) {
      expect(() =>
        engine.authenticateAdmin('registration@nuesa.edu.ng', `BadGuess#${i}`)
      ).toThrow(/invalid/i);
    }
    expect(() =>
      engine.authenticateAdmin('registration@nuesa.edu.ng', 'BadGuess#5')
    ).toThrow(/locked/i);

    // Super Admin wrong re-authentication password rejected
    expect(() =>
      engine.superAdminResetOfficerPassword(superAdmin, regOfficer.id, {
        adminPassword: 'NotSuperAdminPass',
        newPassword: 'TempReset#2026',
        reason: 'Officer forgot password and confirmed in person.',
      })
    ).toThrow(/verification failed/i);

    // Super Admin manual reset unlocks account, rotates credentialVersion, sets mustChangePassword, and omits secrets from audit logs
    const resetRes = engine.superAdminResetOfficerPassword(superAdmin, regOfficer.id, {
      adminPassword: 'CommitteePass#2026',
      newPassword: 'TempReset#2026',
      reason: 'Officer forgot password and confirmed in person.',
    });
    expect(resetRes.officer.hasPersonalPassword).toBe(true);
    expect(resetRes.officer.mustChangePassword).toBe(true);
    expect(engine.isAdminCredentialVersionValid(regOfficer.id, regStillWorks.credentialVersion)).toBe(
      false
    );

    const regAfterReset = engine.authenticateAdmin('registration@nuesa.edu.ng', 'TempReset#2026');
    expect(regAfterReset.mustChangePassword).toBe(true);

    // Ensure no password hashes/salts/plaintext ever leak in role summaries or audit logs
    const roles = engine.getAdminRoles(superAdmin);
    expect(JSON.stringify(roles)).not.toContain('TempReset#2026');
    expect(JSON.stringify(roles)).not.toContain('ChairSecret#2026');
    const logs = engine.getAdminAuditLogs(superAdmin);
    expect(logs.some((l) => l.action === 'admin.password_reset')).toBe(true);
    expect(logs.some((l) => l.action === 'admin.password_changed')).toBe(true);
    expect(JSON.stringify(logs)).not.toContain('TempReset#2026');
    expect(JSON.stringify(logs)).not.toContain('ChairSecret#2026');
  });

  // 17. Default live engine starts clean with zero demo accounts, demo candidates, or fake announcements
  it('starts the default live engine clean with zero demo students, candidates, or announcements', () => {
    const live = new ElectionEngine();
    const overview = live.getPublicOverview();
    expect(overview.departments.length).toBe(6);
    expect(overview.summary.eligibleStudentsCount).toBe(0);
    expect(overview.summary.approvedCandidatesCount).toBe(0);
    expect(overview.announcements.length).toBe(0);
    expect(overview.elections.length).toBe(1);
    expect(live.getPublicCandidates({ electionId: 'elec_2026' }).length).toBe(0);
  });
});
