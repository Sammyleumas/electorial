import { describe, expect, it } from 'vitest';
import {
  maskEmail,
  maskPhone,
  revokeSessionToken,
  scrubSensitiveText,
  signRegistrationToken,
  signSessionToken,
  verifyRegistrationToken,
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

    // Non-existent matric numbers are strictly rejected with the generic anti-enumeration message
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/COE/2099/999',
        verificationName: 'Zainab',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/COE/2099/999',
        fullName: 'New Engineering Student',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow('This matriculation number could not be verified against the official student register.');

    // Valid matric with extra spaces & lowercase verifies using one matching name from the DB record and returns official fullName
    const verified = engine.verifyStudentForRegistration({
      matricNumber: '  eng/cie/2023/009 ',
      verificationName: 'lawal',
    });
    expect(verified.verified).toBe(true);
    expect(verified.alreadyRegistered).toBe(false);
    expect(verified.student.departmentCode).toBe('CIE');
    expect(verified.student.fullName).toBe('Zainab Lawal');

    const reg = await engine.registerStudentAccount('student', {
      matricNumber: 'eng/cie/2023/009',
      fullName: 'ZAINAB   LAWAL',
      password: 'StrongPassword#1',
    });
    expect(reg.accountStatus).toBe('approved');
    expect(reg.registerMatchStatus).toBe('exact_match');
    expect(reg.user.departmentCode).toBe('CIE');

    const afterAutoReg = engine.evaluateElectionAccess(reg.user.id, 'elec_2026');
    expect(afterAutoReg.accountStatus).toBe('approved');
    expect(afterAutoReg.eligibilityStatus).toBe('eligible');
    transitionToVotingOpen(engine, chair);
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(true);
  });

  // 3. Optional recovery email with any domain & automatic activation (no routine admin approval)
  it('activates matching official register student automatically with optional email or any domain', async () => {
    const { engine } = setupClaimedEngine();
    const res = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/AGE/2023/028',
      fullName: 'Ridwan Akinola',
      email: 'ridwan.personal@gmail.com',
      password: 'StrongPassword#1',
      phone: '+2348099988877',
    });
    expect(res.user.email).toBe('ridwan.personal@gmail.com');
    expect(res.user.matricNumber).toBe('ENG/AGE/2023/028');
    expect(res.accountStatus).toBe('approved');

    // Password shorter than 10 characters must be rejected
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/COE/2025/020',
        fullName: 'David Ogunbiyi',
        password: 'Short#1',
      })
    ).rejects.toThrow(/10 characters/i);

    // Registration without email also succeeds automatically without colliding
    const noEmail = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/COE/2025/020',
      fullName: 'David Ogunbiyi',
      password: 'ValidTenCharPassword!',
    });
    expect(noEmail.accountStatus).toBe('approved');
    expect(noEmail.user.email).toBe('david.ogunbiyi@nuesa.edu.ng');
  });

  // 4. Duplicate account prevention (matric, email, phone, and concurrent requests)
  it('prevents duplicate student accounts by matriculation number, email address, phone number, or concurrent requests', async () => {
    const { engine } = setupClaimedEngine();
    const [r1, r2] = await Promise.allSettled([
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zainab Lawal',
        email: 'unique.zainab@yahoo.com',
        phone: '+234 803 555 0199',
        password: 'StrongPassword#1',
      }),
      engine.registerStudentAccount('student', {
        matricNumber: 'eng/cie/2023/009',
        fullName: 'Zainab Lawal',
        email: 'second.zainab@yahoo.com',
        password: 'StrongPassword#1',
      }),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zainab Lawal',
        email: 'another.email@outlook.com',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/already exists|already registered/i);

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CHE/2023/010',
        fullName: 'Emeka Nwankwo',
        email: 'unique.zainab@yahoo.com',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/already|in use/i);

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CHE/2023/010',
        fullName: 'Emeka Nwankwo',
        email: 'emeka.unique@outlook.com',
        phone: '2348035550199',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/phone number already exists/i);
  });

  // 5. Official database full name is always used and shown; department strictly locked
  it('always uses the official database full name, locks department, and never overwrites official register records', async () => {
    const { engine } = setupClaimedEngine();
    // Attempt to self-assign another department is strictly rejected
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zainab A. Lawal',
        departmentId: 'dept_mee',
        password: 'StrongPassword#1',
      })
    ).rejects.toThrow(/department does not match/i);

    // Even if client submits a different spelling/name, official database fullName is preserved and shown
    const res = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      fullName: 'zainab  a. lawal',
      password: 'StrongPassword#1',
      academicLevel: 500,
    });
    expect(res.user.fullName).toBe('Zainab Lawal');
    const portal = engine.getStudentPortalState(res.user.id, 'elec_2026');
    expect(portal.account.profileName).toBe('Zainab Lawal');
    // Official register record stays strictly untouched
    expect(portal.student.fullName).toBe('Zainab Lawal');
    expect(portal.student.academicLevel).toBe(300);
    expect(portal.student.departmentCode).toBe('CIE');
  });

  // 6. Correction request submission & officer resolution
  it('supports student correction requests without allowing direct modification of official records', async () => {
    const { engine, chair } = setupClaimedEngine();
    const reg = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/CIE/2023/009',
      fullName: 'Zainab Lawal',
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
      fullName: 'Zainab Lawal',
      email: 'zainab.flow@gmail.com',
      password: 'StrongPassword#1',
    });

    // Auto-activated student can vote immediately when voting is open
    expect(engine.evaluateElectionAccess(reg.user.id, 'elec_2026').allowed).toBe(true);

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
      fullName: 'Zainab Lawal',
      email: 'zainab.auth@gmail.com',
      password: 'CorrectPassword#2026',
    });

    const ok = engine.loginStudentWithPassword('student', {
      email: 'zainab.auth@gmail.com',
      password: 'CorrectPassword#2026',
    });
    expect(ok.matricNumber).toBe('ENG/CIE/2023/009');

    const okByMatric = engine.loginStudentWithPassword('student', {
      matricNumber: '  eng/cie/2023/009 ',
      password: 'CorrectPassword#2026',
    });
    expect(okByMatric.email).toBe('zainab.auth@gmail.com');

    for (let i = 0; i < 4; i++) {
      expect(() =>
        engine.loginStudentWithPassword('student', {
          matricNumber: 'ENG/CIE/2023/009',
          password: 'WrongPassword!',
        })
      ).toThrow('Invalid matriculation number or password.');
    }

    // 5th failed attempt immediately triggers 5-minute rate-limit lockout (429) with retryAfterSeconds
    expect(() =>
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/CIE/2023/009',
        password: 'WrongPassword!',
      })
    ).toThrow(/too many failed/i);

    // Subsequent attempt while locked still returns 429 even with correct password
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
      fullName: 'Emeka Nwankwo',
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

  // 18. Admin can set registration & voting countdown timers with range validation and RBAC enforcement
  it('updates registration and voting timers, rejects invalid ranges, and enforces manage_elections permission', () => {
    const { engine, chair } = setupClaimedEngine();
    const now = Date.now();
    const regStart = new Date(now).toISOString();
    const regEnd = new Date(now + 10 * 24 * 60 * 60 * 1000).toISOString();
    const voteStart = new Date(now + 11 * 24 * 60 * 60 * 1000).toISOString();
    const voteEnd = new Date(now + 12 * 24 * 60 * 60 * 1000).toISOString();

    const updated = engine.updateElection(chair, 'elec_2026', {
      accreditationOpensAt: regStart,
      accreditationClosesAt: regEnd,
      candidateRegOpensAt: regStart,
      candidateRegClosesAt: regEnd,
      votingOpensAt: voteStart,
      votingClosesAt: voteEnd,
    });
    expect(updated.accreditationOpensAt).toBe(regStart);
    expect(updated.accreditationClosesAt).toBe(regEnd);
    expect(updated.votingOpensAt).toBe(voteStart);
    expect(updated.votingClosesAt).toBe(voteEnd);

    // Reject votingClosesAt <= votingOpensAt
    expect(() =>
      engine.updateElection(chair, 'elec_2026', {
        votingOpensAt: voteEnd,
        votingClosesAt: voteStart,
      })
    ).toThrow(/later than its opening time/i);

    // Reject accreditationClosesAt <= accreditationOpensAt
    expect(() =>
      engine.updateElection(chair, 'elec_2026', {
        accreditationOpensAt: regEnd,
        accreditationClosesAt: regStart,
      })
    ).toThrow(/later than its opening time/i);

    // Reject invalid ISO timestamp
    expect(() =>
      engine.updateElection(chair, 'elec_2026', {
        votingClosesAt: 'not-a-valid-date',
      })
    ).toThrow(/invalid date/i);

    // Results officer lacks manage_elections permission
    const resultsOfficer = engine.authenticateAdmin(
      'results@nuesa.edu.ng',
      'CommitteePass#2026'
    );
    expect(() =>
      engine.updateElection(resultsOfficer, 'elec_2026', {
        votingClosesAt: new Date(now + 13 * 24 * 60 * 60 * 1000).toISOString(),
      })
    ).toThrow();
  });

  // 19. Durable atomic file snapshot persistence survives engine restart
  it('persists students, timers, officer passwords, anonymous ballots, and receipts across restarts', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dept-vote-persist-'));
    const stateFile = path.join(tmpDir, 'state.json');

    try {
      const engineA = new ElectionEngine({
        seedDemoData: true,
        persistenceFilePath: stateFile,
      });
      engineA.claimAdminPasscode('CommitteePass#2026');
      const chair = engineA.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');

      // Set personal officer password, open voting, and customize voting timer
      engineA.changeOwnAdminPassword(chair, {
        currentPassword: 'CommitteePass#2026',
        newPassword: 'PersistedChair#2026',
      });
      transitionToVotingOpen(engineA, chair);
      const customVoteEnd = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      engineA.updateElection(chair, 'elec_2026', {
        votingClosesAt: customVoteEnd,
      });
      const auth = engineA.issueAnonymousBallotAuthorization('stu_001', 'elec_2026');
      const selections = auth.ballot.map((item) => ({
        positionId: item.positionId,
        choiceType: item.mode === 'uncontested' ? ('yes' as const) : ('candidate' as const),
        candidateId: item.candidates[0].id,
      }));
      const ballotRes = await engineA.submitAnonymousBallot({
        authenticatedStudentId: 'stu_001',
        electionId: 'elec_2026',
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'persist-ballot-key-001',
        selections,
      });
      engineA.flushPersistenceSync();
      expect(fs.existsSync(stateFile)).toBe(true);

      // Fresh engine instance simulating full server restart
      const engineB = new ElectionEngine({ persistenceFilePath: stateFile });
      const reAuthedChair = engineB.authenticateAdmin(
        'chairperson@nuesa.edu.ng',
        'PersistedChair#2026'
      );
      expect(reAuthedChair.email).toBe('chairperson@nuesa.edu.ng');

      const overviewB = engineB.getPublicOverview();
      expect(overviewB.activeElection?.votingClosesAt).toBe(customVoteEnd);

      // Duplicate vote still blocked after restart & receipt remains verifiable
      expect(() =>
        engineB.issueAnonymousBallotAuthorization('stu_001', 'elec_2026')
      ).toThrow();
      const verified = engineB.verifyBallotReceipt(ballotRes.receipt.receiptCode);
      expect(verified.verified).toBe(true);
      expect(verified.receiptCode).toBe(ballotRes.receipt.receiptCode);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 20. Public anonymous ballot receipt verifier confirms inclusion with ZERO PII or ballot choices
  it('verifies valid ballot receipts with zero PII or selections and rejects malformed codes', async () => {
    const { engine, chair } = setupClaimedEngine();
    transitionToVotingOpen(engine, chair);

    const auth = engine.issueAnonymousBallotAuthorization('stu_001', 'elec_2026');
    const selections = auth.ballot.map((item) => ({
      positionId: item.positionId,
      choiceType: item.mode === 'uncontested' ? ('yes' as const) : ('candidate' as const),
      candidateId: item.candidates[0].id,
    }));
    const submitted = await engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: 'elec_2026',
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'verify-receipt-key-001',
      selections,
    });

    // Standardized 64-bit format matches normalized PostgreSQL RPC
    expect(submitted.receipt.receiptCode).toMatch(/^DV-[0-9A-F]{16}$/);

    // Lowercase + surrounding/internal whitespace normalizes properly
    const spaced = `  ${submitted.receipt.receiptCode.slice(0, 7).toLowerCase()} ${submitted.receipt.receiptCode.slice(7).toLowerCase()}  `;
    const valid = engine.verifyBallotReceipt(spaced);
    expect(valid.verified).toBe(true);
    expect(valid.electionId).toBe('elec_2026');
    const votedMs = new Date(submitted.receipt.votedAt).getTime();
    const expectedBucketIso = new Date(Math.floor(votedMs / (15 * 60 * 1000)) * (15 * 60 * 1000)).toISOString();
    expect(valid.recordedAt).toBe(expectedBucketIso);

    // Async verifier also normalizes internal whitespace
    const validAsync = await engine.verifyBallotReceiptAsync(spaced);
    expect(validAsync.verified).toBe(true);
    expect(validAsync.recordedAt).toBe(expectedBucketIso);

    // Strictly ZERO PII or candidate selections in serialized payload
    const serialized = JSON.stringify(valid);
    expect(serialized).not.toContain('stu_001');
    expect(serialized).not.toContain('ENG/');
    expect(serialized).not.toContain(selections[0].candidateId);

    // Unknown receipts (both current DV-<16HEX> and legacy DV-RCPT- format) return verified: false
    const missing = engine.verifyBallotReceipt('DV-00000000FFFFFFFF');
    expect(missing.verified).toBe(false);
    expect(missing.recordedAt).toBeNull();
    const missingLegacy = engine.verifyBallotReceipt('DV-RCPT-000000-FFFFFF');
    expect(missingLegacy.verified).toBe(false);
    expect(missingLegacy.recordedAt).toBeNull();

    // Malformed receipt rejects with 400
    expect(() => engine.verifyBallotReceipt('!bad!')).toThrow(/valid receipt code/i);
  });

  // 21. Public live turnout dashboard aggregates participation across 6 departments with zero vote tallies or PII
  it('returns accurate department and level turnout counts with zero tallies or PII and preserves session signing key in snapshots', async () => {
    const { engine, chair } = setupClaimedEngine();
    transitionToVotingOpen(engine, chair);

    const before = engine.getPublicTurnout('elec_2026');
    expect(before.byDepartment.length).toBe(6);
    expect(before.byLevel.length).toBe(5);
    expect(before.totals.votedCount).toBe(0);

    const auth = engine.issueAnonymousBallotAuthorization('stu_001', 'elec_2026');
    const selections = auth.ballot.map((item) => ({
      positionId: item.positionId,
      choiceType: item.mode === 'uncontested' ? ('yes' as const) : ('candidate' as const),
      candidateId: item.candidates[0].id,
    }));
    await engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: 'elec_2026',
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'turnout-test-key-001',
      selections,
    });

    const after = engine.getPublicTurnout('elec_2026');
    expect(after.totals.votedCount).toBe(1);
    expect(after.totals.turnoutPct).toBeGreaterThan(0);
    expect(after.byDepartment.reduce((sum, d) => sum + d.votedCount, 0)).toBe(1);
    expect(after.byLevel.reduce((sum, l) => sum + l.votedCount, 0)).toBe(1);

    // Strictly ZERO PII or candidate vote selections leaked
    const serialized = JSON.stringify(after);
    expect(serialized).not.toContain('stu_001');
    expect(serialized).not.toContain('ENG/');
    expect(serialized).not.toContain(selections[0].candidateId);

    // Snapshot includes fallbackSessionSecretHex so signed session cookies stay valid across restarts
    const snap = engine.exportSnapshot();
    expect(typeof snap.state.fallbackSessionSecretHex).toBe('string');
    expect((snap.state.fallbackSessionSecretHex as string).length).toBe(64);
    const tok = signSessionToken(chair);
    engine.importSnapshot(snap);
    expect(verifySessionToken(tok)?.email).toBe(chair.email);
  });

  // 22. Automated status emails escape untrusted HTML safely and record delivery details without faking success
  it('renders safe HTML status emails and tracks delivery outcomes on approval and correction resolution', async () => {
    const { buildDeptVoteEmailHtml } = await import('../src/server/providers/notifications.ts');
    const html = buildDeptVoteEmailHtml({
      title: 'Account <script>alert(1)</script> Approved',
      body: 'Reason: <b>Verified</b> & cleared.',
      eventType: 'student_account_approved',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Verified&lt;/b&gt; &amp; cleared.');
    expect(html).toContain('#25A937');

    const { engine, chair } = setupClaimedEngine();
    const req = engine.submitStudentCorrectionRequest('stu_001', {
      fieldName: 'phone',
      requestedValue: '+2348099988877',
      supportingNote: 'Updated phone line.',
    });
    engine.adminResolveCorrectionRequest(chair, req.id, {
      decision: 'approved',
      reviewNote: 'Confirmed at department office.',
      applyToRegister: true,
    });
    await new Promise((r) => setTimeout(r, 20));
    const notes = engine.getNotifications(chair);
    const corrInApp = notes.find((n) => n.eventType === 'student_correction_approved');
    expect(corrInApp).toBeTruthy();
  });

  // 23. Optional Termii SMS: app works fully without Termii, never silently claims SMS was sent, and never weakens OTP
  it('operates cleanly without Termii SMS credentials and never reports unconfigured SMS as sent', async () => {
    const prevKey = process.env.TERMII_API_KEY;
    const prevSender = process.env.TERMII_SENDER_ID;
    delete process.env.TERMII_API_KEY;
    delete process.env.TERMII_SENDER_ID;

    try {
      const { isTermiiConfigured, sendSmsNotification, getSmsProviderStatus } = await import(
        '../src/server/providers/notifications.ts'
      );
      expect(isTermiiConfigured()).toBe(false);
      expect(getSmsProviderStatus().configured).toBe(false);

      const directSms = await sendSmsNotification({
        to: '+2348012345678',
        message: 'Test message',
      });
      expect(directSms.status).toBe('failed');
      expect(directSms.errorCode).toBe('not_configured');
      expect(directSms.providerMessageId).toBeNull();

      const { engine, chair } = setupClaimedEngine();
      // SMS OTP rejects cleanly with 503 instead of bypassing OTP or claiming sent
      await expect(
        engine.requestStudentOtp({
          email: 'adaeze.okonkwo@student.nuesa.edu.ng',
          channel: 'sms',
          purpose: 'login',
        })
      ).rejects.toMatchObject({ statusCode: 503 });

      // Core registration and login succeed automatically without Termii SMS
      const reg = await engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2021/021',
        fullName: 'Babatunde Ajayi',
        email: 'nosms.student@gmail.com',
        password: 'StrongPassword#2026',
        phone: '+2348055544433',
      });
      expect(reg.accountStatus).toBe('approved');
      await new Promise((r) => setTimeout(r, 20));

      const notes = engine.getNotifications(chair);
      const anySentSms = notes.filter((n) => n.channel === 'sms' && n.deliveryStatus === 'sent');
      expect(anySentSms.length).toBe(0);

      const session = engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/CIE/2021/021',
        password: 'StrongPassword#2026',
      });
      expect(session.accountStatus).toBe('approved');
    } finally {
      if (prevKey !== undefined) process.env.TERMII_API_KEY = prevKey;
      if (prevSender !== undefined) process.env.TERMII_SENDER_ID = prevSender;
    }
  });

  // 24. Vercel disables local file snapshots by default and supports rollback toggle
  it('disables local state file on Vercel and honors DEPT_VOTE_NORMALIZED_DB rollback flag', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const { resolveDefaultStateFilePath } = await import('../src/server/providers/stateStore.ts');
    const { isNormalizedDbEnabled } = await import('../src/server/providers/votingStore.ts');

    const vercelRaw = fsMod.readFileSync(pathMod.resolve(process.cwd(), 'vercel.json'), 'utf8');
    const vercelCfg = JSON.parse(vercelRaw) as { env?: Record<string, string> };
    expect(vercelCfg.env?.DEPT_VOTE_STATE_FILE).toBe('disabled');

    const prevVercel = process.env.VERCEL;
    const prevFile = process.env.DEPT_VOTE_STATE_FILE;
    const prevNorm = process.env.DEPT_VOTE_NORMALIZED_DB;
    try {
      delete process.env.DEPT_VOTE_STATE_FILE;
      process.env.VERCEL = '1';
      expect(resolveDefaultStateFilePath()).toBeNull();

      delete process.env.VERCEL;
      process.env.DEPT_VOTE_STATE_FILE = 'disabled';
      expect(resolveDefaultStateFilePath()).toBeNull();

      delete process.env.DEPT_VOTE_NORMALIZED_DB;
      expect(isNormalizedDbEnabled()).toBe(true);
      process.env.DEPT_VOTE_NORMALIZED_DB = 'false';
      expect(isNormalizedDbEnabled()).toBe(false);
    } finally {
      if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
      else delete process.env.VERCEL;
      if (prevFile !== undefined) process.env.DEPT_VOTE_STATE_FILE = prevFile;
      else delete process.env.DEPT_VOTE_STATE_FILE;
      if (prevNorm !== undefined) process.env.DEPT_VOTE_NORMALIZED_DB = prevNorm;
      else delete process.env.DEPT_VOTE_NORMALIZED_DB;
    }
  });

  // 25. Simultaneous concurrent submissions across two independent serverless instances -> exactly 1 ballot
  it('prevents race conditions under simultaneous ballot submissions across two instances', async () => {
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const sharedDb = new InMemoryTransactionalVotingStore();
    sharedDb.simulatedIoDelayMs = 25;

    // Two separate ElectionEngine instances simulating 2 parallel Vercel lambdas
    const lambdaA = setupClaimedEngine();
    const election = lambdaA.engine.getPublicOverview().activeElection!;
    transitionToVotingOpen(lambdaA.engine, lambdaA.chair);
    const snapshot = lambdaA.engine.exportSnapshot();

    const lambdaB = new ElectionEngine({ seedDemoData: false });
    lambdaB.importSnapshot(snapshot);

    lambdaA.engine.setNormalizedVotingBackend(sharedDb);
    lambdaB.setNormalizedVotingBackend(sharedDb);
    await lambdaA.engine.backfillNormalizedVotingStore();

    const ballot = lambdaA.engine.buildDynamicBallot(election.id);
    const selections = ballot.map((pos) =>
      pos.mode === 'uncontested'
        ? { positionId: pos.positionId, choiceType: 'yes' as const, candidateId: pos.candidates[0].id }
        : { positionId: pos.positionId, choiceType: 'candidate' as const, candidateId: pos.candidates[0].id }
    );

    const auth = await lambdaA.engine.issueAnonymousBallotAuthorizationAsync('stu_001', election.id);

    // Fire simultaneous submissions from lambdaA and lambdaB with DIFFERENT idempotency keys
    const outcomes = await Promise.allSettled([
      lambdaA.engine.submitAnonymousBallot({
        authenticatedStudentId: 'stu_001',
        electionId: election.id,
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'concurrent-key-alpha-1111',
        selections,
      }),
      lambdaB.submitAnonymousBallot({
        authenticatedStudentId: 'stu_001',
        electionId: election.id,
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'concurrent-key-beta-2222',
        selections,
      }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0].reason as { statusCode?: number }).statusCode).toBe(409);

    // Database consistency: strictly 1 participation row and 1 anonymous ballot
    expect(sharedDb.participations.filter((p) => p.student_id === 'stu_001').length).toBe(1);
    expect(sharedDb.anonymousBallots.length).toBe(1);
    expect(sharedDb.ballotSelections.length).toBe(selections.length);
  });

  // 26. Idempotent network retry across a DIFFERENT instance returns original receipt without duplicating ballot
  it('handles cross-instance idempotent retry safely and blocks sequential duplicate with new key', async () => {
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const sharedDb = new InMemoryTransactionalVotingStore();

    const lambdaA = setupClaimedEngine();
    const election = lambdaA.engine.getPublicOverview().activeElection!;
    transitionToVotingOpen(lambdaA.engine, lambdaA.chair);
    const snapshot = lambdaA.engine.exportSnapshot();

    const lambdaB = new ElectionEngine({ seedDemoData: false });
    lambdaB.importSnapshot(snapshot);

    lambdaA.engine.setNormalizedVotingBackend(sharedDb);
    lambdaB.setNormalizedVotingBackend(sharedDb);
    await lambdaA.engine.backfillNormalizedVotingStore();

    const ballot = lambdaA.engine.buildDynamicBallot(election.id);
    const selections = ballot.map((pos) =>
      pos.mode === 'uncontested'
        ? { positionId: pos.positionId, choiceType: 'yes' as const, candidateId: pos.candidates[0].id }
        : { positionId: pos.positionId, choiceType: 'candidate' as const, candidateId: pos.candidates[0].id }
    );

    const auth = await lambdaA.engine.issueAnonymousBallotAuthorizationAsync('stu_001', election.id);
    const first = await lambdaA.engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: election.id,
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'retry-stable-key-9999',
      selections,
    });
    expect(first.wasDuplicateRetry).toBe(false);

    // Retry same idempotencyKey against a completely separate serverless instance (lambdaB)
    const retry = await lambdaB.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: election.id,
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'retry-stable-key-9999',
      selections,
    });
    expect(retry.wasDuplicateRetry).toBe(true);
    expect(retry.receipt.receiptCode).toBe(first.receipt.receiptCode);
    expect(sharedDb.anonymousBallots.length).toBe(1);

    // Second submission with a NEW idempotency key must be rejected with 409
    await expect(
      lambdaB.submitBallot({
        studentId: 'stu_001',
        electionId: election.id,
        idempotencyKey: 'second-vote-attempt-8888',
        selections,
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(sharedDb.anonymousBallots.length).toBe(1);
    expect(sharedDb.participations.length).toBe(1);
  });

  // 27. Mid-transaction failure performs full atomic rollback with zero orphan rows
  it('rolls back participation, anonymous ballot, selections, and auth token on transaction failure', async () => {
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const sharedDb = new InMemoryTransactionalVotingStore();

    const { engine, chair } = setupClaimedEngine();
    const election = engine.getPublicOverview().activeElection!;
    transitionToVotingOpen(engine, chair);
    engine.setNormalizedVotingBackend(sharedDb);
    await engine.backfillNormalizedVotingStore();

    const ballot = engine.buildDynamicBallot(election.id);
    const selections = ballot.map((pos) =>
      pos.mode === 'uncontested'
        ? { positionId: pos.positionId, choiceType: 'yes' as const, candidateId: pos.candidates[0].id }
        : { positionId: pos.positionId, choiceType: 'candidate' as const, candidateId: pos.candidates[0].id }
    );

    const auth = await engine.issueAnonymousBallotAuthorizationAsync('stu_001', election.id);

    // Inject a failure right after dv_anonymous_ballots INSERT before selections commit
    sharedDb.injectFailureAfterBallotInsert = () => new Error('Simulated DB crash mid-transaction');

    await expect(
      engine.submitAnonymousBallot({
        authenticatedStudentId: 'stu_001',
        electionId: election.id,
        authorizationToken: auth.authorizationToken,
        idempotencyKey: 'rollback-test-key-1234',
        selections,
      })
    ).rejects.toThrow(/Simulated DB crash/);

    // Verify ZERO partial rows remain in DB or engine memory
    expect(sharedDb.participations.length).toBe(0);
    expect(sharedDb.anonymousBallots.length).toBe(0);
    expect(sharedDb.ballotSelections.length).toBe(0);
    expect(await sharedDb.hasStudentVoted(election.id, 'stu_001')).toBe(false);

    // Clear fault — the exact same auth token and student can now succeed cleanly
    sharedDb.injectFailureAfterBallotInsert = null;
    const recovered = await engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: election.id,
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'rollback-test-key-1234',
      selections,
    });
    expect(recovered.wasDuplicateRetry).toBe(false);
    expect(sharedDb.participations.length).toBe(1);
    expect(sharedDb.anonymousBallots.length).toBe(1);
    expect(sharedDb.ballotSelections.length).toBe(selections.length);
  });

  // 28. Ballot secrecy, immutability, zero-PII cross-instance verification, aggregate-only tally, and backfill idempotency
  it('preserves strict ballot secrecy, immutability, cross-instance receipt/turnout reads, and idempotent backfill', async () => {
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const sharedDb = new InMemoryTransactionalVotingStore();

    const lambdaA = setupClaimedEngine();
    const election = lambdaA.engine.getPublicOverview().activeElection!;
    transitionToVotingOpen(lambdaA.engine, lambdaA.chair);
    const snapshot = lambdaA.engine.exportSnapshot();

    const lambdaB = new ElectionEngine({ seedDemoData: false });
    lambdaB.importSnapshot(snapshot);

    lambdaA.engine.setNormalizedVotingBackend(sharedDb);
    lambdaB.setNormalizedVotingBackend(sharedDb);
    await lambdaA.engine.backfillNormalizedVotingStore();

    const ballot = lambdaA.engine.buildDynamicBallot(election.id);
    const selections = ballot.map((pos) =>
      pos.mode === 'uncontested'
        ? { positionId: pos.positionId, choiceType: 'yes' as const, candidateId: pos.candidates[0].id }
        : { positionId: pos.positionId, choiceType: 'candidate' as const, candidateId: pos.candidates[0].id }
    );

    const auth = await lambdaA.engine.issueAnonymousBallotAuthorizationAsync('stu_001', election.id);
    const cast = await lambdaA.engine.submitAnonymousBallot({
      authenticatedStudentId: 'stu_001',
      electionId: election.id,
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'secrecy-test-key-5555',
      selections,
    });

    // 1. Ballot secrecy: NO student ID, receipt code, matric, email, or auth token in anonymous tables
    const anonJson = JSON.stringify({
      ballots: sharedDb.anonymousBallots,
      selections: sharedDb.ballotSelections,
    });
    expect(anonJson).not.toContain('stu_001');
    expect(anonJson).not.toContain(cast.receipt.receiptCode);
    expect(anonJson).not.toContain(auth.authorizationToken);
    expect(anonJson).not.toContain('okonkwo');

    // Participation row contains NO ballot_id or candidate selections
    const partRow = sharedDb.participations[0] as unknown as Record<string, unknown>;
    expect(partRow.ballot_id).toBeUndefined();
    expect(partRow.candidate_id).toBeUndefined();
    expect(partRow.selections).toBeUndefined();

    // 2. Immutability guards reject update/delete
    expect(() => sharedDb.attemptMutateAcceptedBallot()).toThrow(/immutable/i);
    expect(() => sharedDb.attemptDeleteParticipation()).toThrow(/immutable/i);

    // 3. Cross-instance receipt verification & turnout (lambdaB never saw the local memory write!)
    const verified = await lambdaB.verifyBallotReceiptAsync(cast.receipt.receiptCode, election.id);
    expect(verified.verified).toBe(true);
    expect(verified.receiptCode).toBe(cast.receipt.receiptCode);
    expect(JSON.stringify(verified)).not.toContain('stu_001');

    const turnout = await lambdaB.getPublicTurnoutAsync(election.id);
    expect(turnout.totals.votedCount).toBe(1);

    // 4. Aggregate-only tally RPC returns grouped counts without ballot_id or student_id
    const tally = await lambdaB.getAuthoritativeAggregateTally(election.id);
    expect(tally).toBeTruthy();
    expect(tally!.length).toBe(selections.length);
    expect(tally![0].totalBallots).toBe(1);
    expect(JSON.stringify(tally)).not.toContain('stu_001');
    expect(JSON.stringify(tally)).not.toContain(sharedDb.anonymousBallots[0].id);

    // 5. Idempotent backfill does not duplicate existing participation rows
    await lambdaA.engine.backfillNormalizedVotingStore();
    expect(sharedDb.participations.length).toBe(1);
  });

  // 29. ADMIN_SUPER_EMAIL and ADMIN_BOOTSTRAP_PASSCODE survive snapshot hydration & quoted values
  it('honors ADMIN_SUPER_EMAIL and ADMIN_BOOTSTRAP_PASSCODE after snapshot hydration while preserving non-super-admin password precedence', () => {
    const prevEmail = process.env.ADMIN_SUPER_EMAIL;
    const prevPass = process.env.ADMIN_BOOTSTRAP_PASSCODE;
    try {
      delete process.env.ADMIN_SUPER_EMAIL;
      delete process.env.ADMIN_BOOTSTRAP_PASSCODE;

      // Simulate an older snapshot created before env vars were set
      const oldEngine = new ElectionEngine();
      oldEngine.claimAdminPasscode('OldClaimedPass#1');
      const oldChair = oldEngine.authenticateAdmin('chairperson@nuesa.edu.ng', 'OldClaimedPass#1');
      oldEngine.changeOwnAdminPassword(oldChair, {
        currentPassword: 'OldClaimedPass#1',
        newPassword: 'ChairPersonal#99',
      });
      const oldSuper = oldEngine.authenticateAdmin('superadmin@nuesa.edu.ng', 'OldClaimedPass#1');
      oldEngine.changeOwnAdminPassword(oldSuper, {
        currentPassword: 'OldClaimedPass#1',
        newPassword: 'OldSuperPersonal#99',
      });
      const legacySnapshot = oldEngine.exportSnapshot();

      // Now configure env vars (including accidental surrounding quotes & spaces) and restore snapshot
      process.env.ADMIN_SUPER_EMAIL = ' "Chief.Admin@fuwukari.edu.ng" ';
      process.env.ADMIN_BOOTSTRAP_PASSCODE = ' "VercelBootstrap#2026" ';

      const restored = new ElectionEngine();
      restored.importSnapshot(legacySnapshot);

      expect(restored.getIntegrationStatus().adminPasscodeConfigured).toBe(true);
      expect(() => restored.claimAdminPasscode('AnotherPass#123')).toThrow(/already configured/i);

      // Configured ADMIN_SUPER_EMAIL + ADMIN_BOOTSTRAP_PASSCODE work even over a legacy snapshot
      const authedSuper = restored.authenticateAdmin(
        'chief.admin@fuwukari.edu.ng',
        'VercelBootstrap#2026'
      );
      expect(authedSuper.role).toBe('super_admin');
      expect(authedSuper.email).toBe('chief.admin@fuwukari.edu.ng');

      // Stale superadmin@nuesa.edu.ng from the old snapshot is replaced
      expect(() =>
        restored.authenticateAdmin('superadmin@nuesa.edu.ng', 'VercelBootstrap#2026')
      ).toThrow(/invalid/i);

      // Even if super_admin sets a personal password later, server-configured ADMIN_BOOTSTRAP_PASSCODE stays valid for recovery
      restored.changeOwnAdminPassword(authedSuper, {
        currentPassword: 'VercelBootstrap#2026',
        newPassword: 'NewSuperPersonal#2026',
      });
      expect(
        restored.authenticateAdmin('chief.admin@fuwukari.edu.ng', 'NewSuperPersonal#2026').role
      ).toBe('super_admin');
      expect(
        restored.authenticateAdmin('chief.admin@fuwukari.edu.ng', 'VercelBootstrap#2026').role
      ).toBe('super_admin');

      // Non-super-admin officer with a personal password MUST still reject the shared bootstrap passcode
      expect(() =>
        restored.authenticateAdmin('chairperson@nuesa.edu.ng', 'VercelBootstrap#2026')
      ).toThrow(/invalid/i);
      expect(
        restored.authenticateAdmin('chairperson@nuesa.edu.ng', 'ChairPersonal#99').role
      ).toBe('election_chairperson');
    } finally {
      if (prevEmail === undefined) delete process.env.ADMIN_SUPER_EMAIL;
      else process.env.ADMIN_SUPER_EMAIL = prevEmail;
      if (prevPass === undefined) delete process.env.ADMIN_BOOTSTRAP_PASSCODE;
      else process.env.ADMIN_BOOTSTRAP_PASSCODE = prevPass;
    }
  });

  // 30. Candidate passport photo limit is 10 MB (upgraded from legacy 2 MB snapshots) with strict magic-byte validation
  it('enforces 10 MB candidate photo limit, upgrades legacy 2 MB snapshots, and rejects spoofed binaries', async () => {
    const { MAX_CANDIDATE_PHOTO_BYTES, validatePhotoBuffer } = await import('../src/shared/sanitize.ts');
    expect(MAX_CANDIDATE_PHOTO_BYTES).toBe(10 * 1024 * 1024);

    // Valid JPEG magic header near 10 MB is accepted
    const largeJpeg = Buffer.alloc(9 * 1024 * 1024, 0);
    largeJpeg[0] = 0xff;
    largeJpeg[1] = 0xd8;
    largeJpeg[2] = 0xff;
    const ok = validatePhotoBuffer(largeJpeg, 'image/jpeg');
    expect(ok.extension).toBe('jpg');
    expect(ok.sizeBytes).toBe(9 * 1024 * 1024);

    // > 10 MB is rejected clearly
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0);
    oversized[0] = 0xff;
    oversized[1] = 0xd8;
    oversized[2] = 0xff;
    expect(() => validatePhotoBuffer(oversized, 'image/jpeg')).toThrow(/10\.0 MB/i);

    // Spoofed executable/text masquerading as JPEG is rejected
    expect(() => validatePhotoBuffer(Buffer.from('MZ<script>alert(1)</script>'), 'image/jpeg')).toThrow(
      /genuine JPG, PNG, or WebP/i
    );

    // Legacy 2048 KB snapshot upgrades cleanly to 10240 KB (10 MB) on importSnapshot
    const { engine } = setupClaimedEngine();
    const snap = engine.exportSnapshot();
    const elections = snap.state.elections as Array<{ settings: { maxCandidatePhotoKb?: number } }>;
    elections[0].settings.maxCandidatePhotoKb = 2048;

    const restored = new ElectionEngine();
    restored.importSnapshot(snap);
    expect(restored.getPublicOverview().activeElection?.settings.maxCandidatePhotoKb).toBe(10240);
  });

  // 31. Admin approving a candidate immediately publishes their profile to the public Candidates page
  it('immediately publishes approved candidate profiles to the public Candidates directory', async () => {
    const { engine, chair } = setupClaimedEngine();
    const stu = await engine.registerStudentAccount('student', {
      matricNumber: 'ENG/MEE/2021/022',
      fullName: 'Chidinma Umeh',
      email: 'chidinma.umeh.test@gmail.com',
      password: 'CandidatePass#2026',
    });

    const positions = engine.getPublicOverview().positions;
    const targetPos = positions[0];
    expect(targetPos).toBeDefined();

    const app = await engine.upsertCandidateApplication(stu.user.id, {
      electionId: 'elec_2026',
      positionId: targetPos.id,
      matricNumber: 'ENG/MEE/2021/022',
      phone: '+2348031000022',
      email: 'chidinma.umeh.test@gmail.com',
      biography: 'Mechanical Engineering final-year student focused on lab access, mentorship, and transparent representation.',
      manifestoSummary: 'Expand workshop hours, modernize student feedback loops, and publish transparent budgets.',
      manifestoFull: 'I will advocate for improved engineering workshop resources, timely exam feedback, transparent departmental budgets, and cross-level academic mentorship across all participating departments.',
      proposedPlans: ['Improve workshop access', 'Transparent student budget', 'Academic mentorship'],
      leadershipExperience: 'Class representative (300L & 400L) and faculty laboratory committee member.',
      declarationAccepted: true,
      submitNow: true,
    });

    // Not visible publicly before approval
    expect(engine.getPublicCandidates({ electionId: 'elec_2026' }).some((c) => c.displayName === 'Chidinma Umeh')).toBe(false);

    // Approve candidate -> immediately visible on public Candidates directory
    await engine.reviewCandidateApplication(chair, app.id, {
      action: 'approved',
      reason: 'Cleared by electoral committee.',
      overrideLock: false,
    });

    const pubAfter = engine.getPublicCandidates({ electionId: 'elec_2026' });
    const published = pubAfter.find((c) => c.displayName === 'Chidinma Umeh');
    expect(published).toBeDefined();
    expect(published?.positionId).toBe(targetPos.id);
  });

  // 32. Registration failure statistics & duplicate matriculation CSV reports
  it('records registration failure statistics (masked) and duplicate matriculation CSV reports without exposing PII', () => {
    const { engine, chair, regOfficer } = setupClaimedEngine();

    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/COE/2099/888',
        verificationName: 'Zainab',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');

    // Valid matric + matching single profile name succeeds without leaking PII
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'Zainab',
      })
    ).not.toThrow();

    const csv = [
      'full_name,matric_number,department_code,academic_level',
      'Zainab Lawal,ENG/CIE/2023/009,CIE,300',
      'Dup A,ENG/COE/2025/777,COE,200',
      'Dup B,ENG/COE/2025/777,COE,200',
    ].join('\n');
    const preview = engine.previewStudentCsv(regOfficer, csv);
    expect(preview.invalidCount).toBeGreaterThanOrEqual(2);

    const dash = engine.getAdminStudentVerificationDashboard(chair, 'elec_2026');
    expect(dash.registrationFailureStats.totalFailures).toBeGreaterThanOrEqual(1);
    expect(dash.registrationFailureStats.byReason.not_found).toBeGreaterThanOrEqual(1);
    expect(dash.duplicateMatricReports.length).toBeGreaterThanOrEqual(2);
    // Ensure raw matric is masked in failure log
    expect(
      dash.registrationFailureStats.recent.every((r) => r.maskedMatric.includes('*'))
    ).toBe(true);
    // Ensure dashboard never exposes password hashes
    expect(JSON.stringify(dash)).not.toContain('passwordHash');
  });

  // 33. Official student register import against the real attached 275-row CSV
  it('validates all 275 rows of the attached Engineering CSV, maps existing departments, supports sample-batch import, and skips duplicates without overwriting', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const {
      buildInvalidRowsCsv,
      buildStudentRegisterImportPreview,
      parseRegisterFileToMatrix,
    } = await import('../src/server/studentRegisterImport.ts');
    const { InMemoryTransactionalVotingStore } = await import(
      '../src/server/providers/votingStore.ts'
    );

    const { engine, superAdmin, regOfficer, candidateOfficer, techOfficer, resultsOfficer } =
      setupClaimedEngine();
    const db = new InMemoryTransactionalVotingStore();
    engine.setNormalizedVotingBackend(db);

    // RBAC: unauthorized officers cannot access register departments or commit imports
    for (const officer of [candidateOfficer, techOfficer, resultsOfficer]) {
      expect(() => engine.getRegisterDepartments(officer)).toThrow(/forbidden/i);
    }

    const csvPath = pathMod.resolve(
      process.cwd(),
      'public/assets/aistudio/faculty_of_engineering_students__1__fee9f374.csv'
    );
    const csvText = fsMod.readFileSync(csvPath, 'utf8');
    const { fileType, matrix } = await parseRegisterFileToMatrix({
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      csvText,
    });
    expect(fileType).toBe('csv');
    expect(matrix.length).toBe(276); // header + 275 rows

    const departments = engine.getRegisterDepartments(superAdmin);
    const preview = buildStudentRegisterImportPreview({
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      fileType,
      matrix,
      departments,
      existingMatrics: engine.getExistingStudentMatricsNormalized(),
      supabaseChecked: true,
    });

    expect(preview.missingRequiredColumns).toEqual([]);
    expect(preview.totalRows).toBe(275);
    expect(preview.validCount).toBe(275);
    expect(preview.rejectedCount).toBe(0);

    // Every uploaded department maps strictly to an existing DEPT-VOTE department ID
    expect(preview.departmentMappings.length).toBe(5);
    expect(preview.departmentMappings.every((m) => m.mapped && m.departmentId !== null)).toBe(true);
    const mechMap = preview.departmentMappings.find((m) => m.uploadedName === 'Mechanical Engineering');
    const civilMap = preview.departmentMappings.find((m) => m.uploadedName === 'Civil Engineering');
    expect(mechMap?.departmentId).toBe('dept_mee');
    expect(mechMap?.departmentCode).toBe('MEE');
    expect(mechMap?.note).toContain('MCE');
    expect(civilMap?.departmentId).toBe('dept_cve');
    expect(civilMap?.departmentCode).toBe('CIE');
    expect(civilMap?.note).toContain('CVE');

    // Department-scoped officer (dept_cpe) cannot import non-CPE rows (e.g. Agricultural Engineering)
    const ageOnlyRow = preview.rows.find((r) => r.departmentId === 'dept_age')!;
    const scopedAttempt = await engine.commitOfficialRegisterImport(regOfficer, {
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      rows: [ageOnlyRow],
    });
    expect(scopedAttempt.importedCount).toBe(0);
    expect(scopedAttempt.rejectedCount).toBe(1);

    // Step 1: Test sample import (first 5 valid rows) as faculty-wide Super Admin
    const sampleRes = await engine.commitOfficialRegisterImport(superAdmin, {
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      rows: preview.rows,
      sampleLimit: 5,
    });
    expect(sampleRes.importedCount).toBe(5);
    expect(sampleRes.supabaseSynced).toBe(true);
    expect(sampleRes.auditLogId).toBeTruthy();

    // Verify re-preview detects the 5 imported rows as existing duplicates (no silent overwrite)
    const existingAfterSample = engine.getExistingStudentMatricsNormalized();
    for (const m of await db.listExistingStudentMatrics()) existingAfterSample.add(m);
    const rePreview = buildStudentRegisterImportPreview({
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      fileType,
      matrix,
      departments,
      existingMatrics: existingAfterSample,
      supabaseChecked: true,
    });
    expect(rePreview.duplicateExistingCount).toBe(5);
    expect(rePreview.validCount).toBe(270);

    // Step 2: Confirm full import of remaining 270 rows
    const fullRes = await engine.commitOfficialRegisterImport(superAdmin, {
      fileName: 'faculty_of_engineering_students__1__fee9f374.csv',
      rows: rePreview.rows,
      sampleLimit: null,
    });
    expect(fullRes.importedCount).toBe(270);
    expect(fullRes.skippedDuplicatesCount).toBe(5);
    expect(fullRes.rejectedCount).toBe(0);
    expect(buildInvalidRowsCsv(rePreview.rows)).toContain('ENG/AGE/25/001');
  });

  // 34. Excel (.xlsx) parsing, invalid row rejection, unmapped dept, level 600 check, and CSV formula protection
  it('parses .xlsx files, flags unmapped departments/duplicates/level 600/missing fields, and neutralizes CSV formula injection', async () => {
    const ExcelJS = (await import('exceljs')).default;
    const {
      buildInvalidRowsCsv,
      buildStudentRegisterImportPreview,
      parseRegisterFileToMatrix,
    } = await import('../src/server/studentRegisterImport.ts');

    const { engine, regOfficer } = setupClaimedEngine();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Students');
    sheet.addRow(['Department', 'Level', 'S/N', 'Matriculation Number', 'Student Name']);
    sheet.addRow(['Computer Engineering', '200 Level', 1, 'ENG/COE/24/901', 'VALID, Student One']);
    sheet.addRow(['Computer Engineering', '200 Level', 2, 'ENG/COE/24/901', 'DUPLICATE, Student One']);
    sheet.addRow(['Unknown Engineering', '300 Level', 3, 'ENG/UNK/23/902', 'UNMAPPED, Student Two']);
    sheet.addRow(['Civil Engineering', '600 Level', 4, 'ENG/CVE/22/903', 'BADLEVEL, Student Three']);
    sheet.addRow(['Chemical Engineering', '100 Level', 5, '', '=CMD("calc")']);

    const xlsxBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseRegisterFileToMatrix({
      fileName: 'sample.xlsx',
      fileBase64: xlsxBuffer.toString('base64'),
    });
    expect(parsed.fileType).toBe('xlsx');

    const preview = buildStudentRegisterImportPreview({
      fileName: 'sample.xlsx',
      fileType: 'xlsx',
      matrix: parsed.matrix,
      departments: engine.getRegisterDepartments(regOfficer),
      existingMatrics: engine.getExistingStudentMatricsNormalized(),
      supabaseChecked: false,
    });
    expect(preview.totalRows).toBe(5);
    expect(preview.validCount).toBe(1);
    expect(preview.duplicateInFileCount).toBe(1);
    expect(preview.rejectedCount).toBe(3);

    const invalidCsv = buildInvalidRowsCsv(preview.rows);
    expect(invalidCsv).toContain("'=CMD");
    expect(invalidCsv).toContain('could not be mapped');
    expect(invalidCsv).toContain('dv_students schema constraint');
    expect(invalidCsv).toContain('Missing matriculation number');

    // Spoofed .xlsx binary rejected
    await expect(
      parseRegisterFileToMatrix({
        fileName: 'evil.xlsx',
        fileBase64: Buffer.from('not a real zip').toString('base64'),
      })
    ).rejects.toThrow(/valid \.xlsx/i);
  });

  // 35. Replaced minimalist voting workflow: all 16 security & lifecycle scenarios
  it('enforces open/close voting controls, RBAC, YES/NO uncontested rejection, unavailable positions, receipt verification, and ballot secrecy', async () => {
    const { engine, chair, regOfficer, candidateOfficer, techOfficer, resultsOfficer } =
      setupClaimedEngine();

    // Scenario 1: Unauthorized administrators cannot open or close voting
    for (const officer of [regOfficer, candidateOfficer, techOfficer, resultsOfficer]) {
      expect(() => engine.openVotingWindow(officer, 'elec_2026')).toThrow(/forbidden/i);
      expect(() => engine.closeVotingWindow(officer, 'elec_2026')).toThrow(/forbidden/i);
    }

    // Close registration, then open voting window cleanly via new server control
    engine.transitionElectionStatus(chair, 'elec_2026', 'accreditation_closed');
    const opened = engine.openVotingWindow(chair, 'elec_2026');
    expect(opened.status).toBe('voting_open');
    expect(opened.votingOpenedAt).toBeTruthy();
    expect(opened.votingOpenedByName).toBe(chair.fullName);

    // Audit log records opening action
    const openLog = engine.getAdminAuditLogs(chair).find((l) => l.action === 'election.voting_opened');
    expect(openLog).toBeTruthy();

    // Repeated opening is blocked safely
    expect(() => engine.openVotingWindow(chair, 'elec_2026')).toThrow(/already open/i);

    // Scenario 3: Public overview reflects voting_open immediately
    const publicOverview = engine.getPublicOverview();
    expect(publicOverview.activeElection?.status).toBe('voting_open');

    // Public results remain sealed while voting is open
    const sealed = engine.getPublicPublishedResults('elec_2026');
    expect(sealed.isLocked).toBe(true);
    expect(sealed.report).toBeNull();

    // Scenario 4: Ineligible / unapproved student cannot enter ballot
    const unapprovedStu = engine.getAdminStudents(regOfficer, {}).find((s) => !s.isEligible);
    if (unapprovedStu) {
      expect(() => engine.issueAnonymousBallotAuthorization(unapprovedStu.id, 'elec_2026')).toThrow();
    }

    // Create a zero-candidate position check (if any exists or add one before ballot)
    const unavailableBefore = engine.getUnavailableBallotPositions('elec_2026');
    expect(Array.isArray(unavailableBefore)).toBe(true);

    // Scenario 5, 6, 7: Eligible approved student opens ballot with contested & uncontested YES/NO
    const allStudents = engine.getAdminStudents(chair, {});
    const voterA = allStudents.find((s) => s.id === 'stu_001')!;
    const voterB = allStudents.find((s) => s.id === 'stu_002')!;
    const voterC = allStudents.find((s) => s.id === 'stu_003')!;

    const authA = await engine.issueAnonymousBallotAuthorizationAsync(voterA.id, 'elec_2026');
    expect(authA.ballot.length).toBeGreaterThan(0);
    expect(Array.isArray(authA.unavailablePositions)).toBe(true);

    // Ensure every uncontested position is answered with NO so we verify NO-rejection rule
    const uncontestedPos = authA.ballot.find((b) => b.mode === 'uncontested');
    const buildSelections = (
      ballot: typeof authA.ballot,
      uncontestedChoice: 'yes' | 'no'
    ) =>
      ballot.map((pos) =>
        pos.mode === 'uncontested'
          ? {
              positionId: pos.positionId,
              choiceType: uncontestedChoice,
              candidateId: pos.candidates[0].id,
            }
          : {
              positionId: pos.positionId,
              choiceType: 'candidate' as const,
              candidateId: pos.candidates[0].id,
            }
      );

    // Scenario 9: Voter A submits single final ballot (voting NO on uncontested race)
    const keyA = 'idem-new-vote-voter-a-001';
    const castA = await engine.submitAnonymousBallot({
      authenticatedStudentId: voterA.id,
      electionId: 'elec_2026',
      authorizationToken: authA.authorizationToken,
      idempotencyKey: keyA,
      selections: buildSelections(authA.ballot, 'no'),
    });
    expect(castA.wasDuplicateRetry).toBe(false);
    expect(castA.receipt.receiptCode).toMatch(/^DV-/);

    // Scenario 10: Idempotent retry returns same receipt without creating a second ballot
    const retryA = await engine.submitAnonymousBallot({
      authenticatedStudentId: voterA.id,
      electionId: 'elec_2026',
      authorizationToken: authA.authorizationToken,
      idempotencyKey: keyA,
      selections: buildSelections(authA.ballot, 'no'),
    });
    expect(retryA.wasDuplicateRetry).toBe(true);
    expect(retryA.receipt.receiptCode).toBe(castA.receipt.receiptCode);

    // Scenario 10 & 11: Second submission with different key is rejected; cannot modify ballot
    await expect(
      engine.submitAnonymousBallot({
        authenticatedStudentId: voterA.id,
        electionId: 'elec_2026',
        authorizationToken: authA.authorizationToken,
        idempotencyKey: 'idem-new-vote-voter-a-002',
        selections: buildSelections(authA.ballot, 'yes'),
      })
    ).rejects.toThrow(/already been used|already been recorded|duplicate/i);

    // Voter B also votes NO on uncontested race
    const authB = await engine.issueAnonymousBallotAuthorizationAsync(voterB.id, 'elec_2026');
    await engine.submitAnonymousBallot({
      authenticatedStudentId: voterB.id,
      electionId: 'elec_2026',
      authorizationToken: authB.authorizationToken,
      idempotencyKey: 'idem-new-vote-voter-b-001',
      selections: buildSelections(authB.ballot, 'no'),
    });

    // Unauthorized officer still cannot close voting while open
    expect(() => engine.closeVotingWindow(regOfficer, 'elec_2026')).toThrow(/forbidden/i);

    // Scenario 12: Authorized admin closes voting window
    const closed = engine.closeVotingWindow(chair, 'elec_2026');
    expect(closed.status).toBe('voting_closed');
    expect(closed.votingClosedAt).toBeTruthy();
    expect(closed.votingClosedByName).toBe(chair.fullName);
    const closeLog = engine.getAdminAuditLogs(chair).find((l) => l.action === 'election.voting_closed');
    expect(closeLog).toBeTruthy();

    // Repeated closing is blocked while already closed
    expect(() => engine.closeVotingWindow(chair, 'elec_2026')).toThrow(/already closed/i);

    // Scenario 13: Subsequent ballot submission after closure is rejected
    expect(() => engine.issueAnonymousBallotAuthorization(voterC.id, 'elec_2026')).toThrow(
      /not currently open/i
    );

    // Reopening voting after closure is allowed and preserves all prior ballots & prevents second votes
    const reopened = engine.openVotingWindow(chair, 'elec_2026');
    expect(reopened.status).toBe('voting_open');
    expect(() => engine.issueAnonymousBallotAuthorization(voterA.id, 'elec_2026')).toThrow(
      /already submitted/i
    );
    // Close again before final official verification assertions below
    engine.closeVotingWindow(chair, 'elec_2026');

    // Scenario 14: Receipt remains verifiable with zero PII or candidate choices
    const verified = await engine.verifyBallotReceiptAsync(castA.receipt.receiptCode, 'elec_2026');
    expect(verified.verified).toBe(true);
    expect(JSON.stringify(verified)).not.toContain(voterA.fullName);
    expect(JSON.stringify(verified)).not.toContain(voterA.matricNumber);

    // Scenario 15 & 16: Results match submitted ballots; uncontested NO win declares not_elected; zero voter identity exposed
    const report = engine.getOrComputeAdminResults(resultsOfficer, 'elec_2026');
    expect(report.totalParticipations).toBe(2);
    expect(report.totalAnonymousBallots).toBe(2);
    expect(report.reconciliationMatched).toBe(true);
    expect(JSON.stringify(report)).not.toContain(voterA.matricNumber);
    expect(JSON.stringify(report)).not.toContain(voterB.matricNumber);
    if (uncontestedPos) {
      const uncResult = report.positions.find((p) => p.positionId === uncontestedPos.positionId);
      expect(uncResult?.entries[0]?.noCount).toBe(2);
      expect(uncResult?.entries[0]?.yesCount).toBe(0);
      expect(uncResult?.entries[0]?.outcome).toBe('not_elected');
    }
  });

  // 36. Simplified matric-only student registration & login (all 10 scenarios)
  it('supports matric-only verification, custom profile name, locked department, signed token integrity, and login', async () => {
    const { engine } = setupClaimedEngine();

    // Seed inactive and ineligible official register records for testing
    engine.registerStudentForTest({
      id: 'stu_test_inactive',
      matricNumber: 'ENG/MEE/2023/901',
      fullName: 'Inactive Register Student',
      facultyId: 'fac_eng',
      departmentId: 'dept_mee',
      departmentCode: 'MEE',
      departmentName: 'Mechanical Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'deferred',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });
    engine.registerStudentForTest({
      id: 'stu_test_ineligible',
      matricNumber: 'ENG/CHE/2023/902',
      fullName: 'Ineligible Register Student',
      facultyId: 'fac_eng',
      departmentId: 'dept_che',
      departmentCode: 'CHE',
      departmentName: 'Chemical Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: false,
    });

    // 1. Valid matriculation number (with spaces & lowercase) + one name token succeeds (first OR surname)
    const verified = engine.verifyStudentForRegistration({
      matricNumber: '  eng / cie / 2023 / 009 ',
      verificationName: '  zainab ',
    });
    expect(verified.verified).toBe(true);
    expect(verified.student.matricNumber).toBe('ENG/CIE/2023/009');
    expect(verified.student.departmentId).toBe('dept_cve');
    expect(verified.student.fullName).toBe('Zainab Lawal');

    // Surname also matches case-insensitively
    expect(
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'LAWAL',
      }).verified
    ).toBe(true);

    // Partial substring and wrong name are rejected with identical generic message (anti-enumeration)
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'Zai',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'Wrongname',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');

    // Multi-word input is rejected when single-name verification is required
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'Zainab Lawal',
      })
    ).toThrow(/only one name/i);

    // 2. Invalid matriculation number returns exact same generic error message
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/COE/2099/404',
        verificationName: 'Zainab',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');

    // Wildcard characters cannot bypass verification
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: '%',
        verificationName: '%',
      })
    ).toThrow('Your matriculation number and name could not be verified against the official student register.');

    // 5. Inactive student is blocked with clear message AFTER name matches
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/MEE/2023/901',
        verificationName: 'Inactive',
      })
    ).toThrow(/inactive/i);

    // 6. Ineligible student is blocked with clear message AFTER name matches
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CHE/2023/902',
        verificationName: 'Ineligible',
      })
    ).toThrow(/not currently eligible/i);

    // 7. Incorrect department is rejected on registration
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zaynab Lawal-Bello',
        departmentId: 'dept_coe',
        password: 'StrongPassword#1',
        confirmPassword: 'StrongPassword#1',
        verifiedStudentId: verified.student.id,
      })
    ).rejects.toThrow(/department does not match/i);

    // 8. Password mismatch and weak password are rejected
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zaynab Lawal-Bello',
        departmentId: verified.student.departmentId,
        password: 'StrongPassword#1',
        confirmPassword: 'DifferentPassword#2',
        verifiedStudentId: verified.student.id,
      })
    ).rejects.toThrow(/do not match/i);

    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Zaynab Lawal-Bello',
        departmentId: verified.student.departmentId,
        password: 'alllowercasepassword',
        confirmPassword: 'alllowercasepassword',
        verifiedStudentId: verified.student.id,
      })
    ).rejects.toThrow(/uppercase.*lowercase.*number or symbol/i);

    // Signed registration token binds studentId, matricNumber & departmentId and rejects tampering
    const regToken = signRegistrationToken({
      studentId: verified.student.id,
      matricNumber: verified.student.matricNumber,
      departmentId: verified.student.departmentId,
    });
    const decoded = verifyRegistrationToken(regToken);
    expect(decoded?.studentId).toBe(verified.student.id);
    expect(verifyRegistrationToken(`${regToken}tamper`)).toBeNull();

    // Token mismatch with another student's matriculation number is blocked
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/AGE/2023/028',
        fullName: 'Hijack Attempt',
        departmentId: verified.student.departmentId,
        password: 'StrongPassword#1',
        confirmPassword: 'StrongPassword#1',
        verifiedStudentId: verified.student.id,
      })
    ).rejects.toThrow(/does not match/i);

    // 3. Name with different spelling/capitalization succeeds and does NOT overwrite official register
    const created = await engine.registerStudentAccount('student', {
      matricNumber: '  eng/cie/2023/009  ',
      fullName: 'ZAYNAB  LAWAL-BELLO',
      departmentId: verified.student.departmentId,
      password: 'StrongPassword#1',
      confirmPassword: 'StrongPassword#1',
      verifiedStudentId: verified.student.id,
    });
    expect(created.accountStatus).toBe('approved');
    expect(created.user.fullName).toBe('Zainab Lawal');
    expect(created.user.departmentCode).toBe('CIE');

    const officialAfter = engine.getStudentPortalState(created.user.id, 'elec_2026');
    expect(officialAfter.student.fullName).toBe('Zainab Lawal');
    expect(officialAfter.account.profileName).toBe('Zainab Lawal');

    // 4. Duplicate registration is blocked and directs student to Sign In
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/CIE/2023/009',
        verificationName: 'Zainab',
      })
    ).toThrow(/already exists.*one account/i);
    await expect(
      engine.registerStudentAccount('student', {
        matricNumber: 'ENG/CIE/2023/009',
        fullName: 'Second Account',
        departmentId: verified.student.departmentId,
        password: 'AnotherStrong#1',
        confirmPassword: 'AnotherStrong#1',
      })
    ).rejects.toThrow(/already exists.*one account/i);

    // 9. Successful login after registration (normalizes matric casing/spaces) returns official database fullName
    const loggedIn = engine.loginStudentWithPassword('student', {
      matricNumber: ' eng/cie/2023/009 ',
      password: 'StrongPassword#1',
    });
    expect(loggedIn.fullName).toBe('Zainab Lawal');
    expect(loggedIn.matricNumber).toBe('ENG/CIE/2023/009');
    expect(loggedIn.departmentCode).toBe('CIE');

    // 10. Existing student login remains intact (with matric normalization & wrong-password rejection)
    const secondVerified = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/AGE/2023/028',
      verificationName: 'Akinola',
    });
    const existingAccount = await engine.registerStudentAccount('student', {
      matricNumber: secondVerified.student.matricNumber,
      fullName: 'Ridwan Akinola',
      departmentId: secondVerified.student.departmentId,
      password: 'ExistingPass#2026',
      confirmPassword: 'ExistingPass#2026',
      verifiedStudentId: secondVerified.student.id,
    });
    expect(existingAccount.accountStatus).toBe('approved');
    expect(
      engine.loginStudentWithPassword('student', {
        matricNumber: '  eng/age/2023/028 ',
        password: 'ExistingPass#2026',
      }).matricNumber
    ).toBe('ENG/AGE/2023/028');
    expect(() =>
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/AGE/2023/028',
        password: 'WrongPassword#2026',
      })
    ).toThrow(/Invalid matriculation number or password/i);
  });

  // 37. Complete manual registration/voting window controls + live results (student & admin)
  it('supports independent manual registration & voting controls, reopening with preserved ballots, and authoritative live results', async () => {
    const { engine, chair, regOfficer, resultsOfficer } = setupClaimedEngine();

    // Seed three isolated active & eligible official student register records
    engine.registerStudentForTest({
      id: 'stu_live_v1',
      matricNumber: 'ENG/MEE/2023/951',
      fullName: 'Official Live Voter One',
      facultyId: 'fac_eng',
      departmentId: 'dept_mee',
      departmentCode: 'MEE',
      departmentName: 'Mechanical Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });
    engine.registerStudentForTest({
      id: 'stu_live_v2',
      matricNumber: 'ENG/CIE/2023/952',
      fullName: 'Official Live Voter Two',
      facultyId: 'fac_eng',
      departmentId: 'dept_cve',
      departmentCode: 'CIE',
      departmentName: 'Civil Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });
    engine.registerStudentForTest({
      id: 'stu_live_v3',
      matricNumber: 'ENG/AGE/2023/953',
      fullName: 'Official Live Voter Three',
      facultyId: 'fac_eng',
      departmentId: 'dept_age',
      departmentCode: 'AGE',
      departmentName: 'Agricultural Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });

    // Register Voter 1 & Voter 2 while registration is open
    const v1Check = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/MEE/2023/951',
      verificationName: 'Voter',
    });
    const v1Acc = await engine.registerStudentAccount('student', {
      matricNumber: v1Check.student.matricNumber,
      fullName: 'Voter One',
      departmentId: v1Check.student.departmentId,
      password: 'VoterOnePass#2026',
      confirmPassword: 'VoterOnePass#2026',
      verifiedStudentId: v1Check.student.id,
    });
    const v2Check = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/CIE/2023/952',
      verificationName: 'Two',
    });
    await engine.registerStudentAccount('student', {
      matricNumber: v2Check.student.matricNumber,
      fullName: 'Voter Two',
      departmentId: v2Check.student.departmentId,
      password: 'VoterTwoPass#2026',
      confirmPassword: 'VoterTwoPass#2026',
      verifiedStudentId: v2Check.student.id,
    });

    // Unauthorized officer cannot close/open registration
    expect(() => engine.closeRegistrationWindow(regOfficer, 'elec_2026')).toThrow(/forbidden/i);

    // Close registration manually (independent of voting)
    const regClosed = engine.closeRegistrationWindow(chair, 'elec_2026');
    expect(regClosed.registrationStatus).toBe('closed');
    expect(regClosed.registrationClosedAt).toBeTruthy();

    // New registration rejected when registration is closed
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/AGE/2023/953',
        verificationName: 'Three',
      })
    ).toThrow(/registration is currently closed/i);

    // Existing account can still sign in while registration is closed
    const existingLogin = engine.loginStudentWithPassword('student', {
      matricNumber: 'ENG/MEE/2023/951',
      password: 'VoterOnePass#2026',
    });
    expect(existingLogin.matricNumber).toBe('ENG/MEE/2023/951');

    // Open voting while registration stays closed (independent controls)
    const votingOpened = engine.openVotingWindow(chair, 'elec_2026');
    expect(votingOpened.status).toBe('voting_open');
    expect(votingOpened.registrationStatus).toBe('closed');
    expect(engine.getPublicOverview().registrationStatus).toBe('closed');

    // Reopen registration while voting is open — voting stays open, existing accounts intact, duplicates blocked
    const regReopened = engine.openRegistrationWindow(chair, 'elec_2026');
    expect(regReopened.registrationStatus).toBe('open');
    expect(engine.getPublicOverview().activeElection?.status).toBe('voting_open');
    expect(() =>
      engine.verifyStudentForRegistration({
        matricNumber: 'ENG/MEE/2023/951',
        verificationName: 'One',
      })
    ).toThrow(/already exists/i);
    // Unregistered eligible student can register after reopening
    const v3Check = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/AGE/2023/953',
      verificationName: 'Three',
    });
    expect(v3Check.verified).toBe(true);
    await engine.registerStudentAccount('student', {
      matricNumber: v3Check.student.matricNumber,
      fullName: 'Voter Three',
      departmentId: v3Check.student.departmentId,
      password: 'VoterThreePass#2026',
      confirmPassword: 'VoterThreePass#2026',
      verifiedStudentId: v3Check.student.id,
    });

    // Voter 1 submits a ballot
    const auth1 = await engine.issueAnonymousBallotAuthorizationAsync(v1Check.student.id, 'elec_2026');
    const uncontestedPos = auth1.ballot.find((p) => p.mode === 'uncontested');
    const contestedPos = auth1.ballot.find((p) => p.mode === 'contested');
    const buildSel = (ballot: typeof auth1.ballot, uncontestedChoice: 'yes' | 'no', idx = 0) =>
      ballot.map((p) =>
        p.mode === 'uncontested'
          ? { positionId: p.positionId, choiceType: uncontestedChoice, candidateId: p.candidates[0].id }
          : {
              positionId: p.positionId,
              choiceType: 'candidate' as const,
              candidateId: p.candidates[Math.min(idx, p.candidates.length - 1)].id,
            }
      );

    const cast1 = await engine.submitAnonymousBallot({
      authenticatedStudentId: v1Check.student.id,
      electionId: 'elec_2026',
      authorizationToken: auth1.authorizationToken,
      idempotencyKey: 'idem-live-v1',
      selections: buildSel(auth1.ballot, 'yes', 0),
    });

    // STRICT ADMIN-ONLY: students can NEVER access live results while voting is open
    expect(() => engine.getStudentLiveResults(v1Acc.user, 'elec_2026')).toThrow(/forbidden/i);
    await expect(engine.getStudentLiveResultsAsync(v1Acc.user, 'elec_2026')).rejects.toThrow(/forbidden/i);

    const adminLive1 = await engine.getAdminLiveResultsAsync(resultsOfficer, 'elec_2026');
    expect(adminLive1.totalSubmittedBallots).toBe(1);
    expect(adminLive1.reconciliationMatched).toBe(true);
    expect(adminLive1.totalRegistered).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(adminLive1)).not.toContain('ENG/MEE/2023/951');

    // Unauthorized admin (registration officer) cannot access admin live results analytics
    expect(() => engine.getAdminLiveResults(regOfficer, 'elec_2026')).toThrow(/forbidden/i);

    // Close voting -> reject new ballots -> preserve submitted votes
    engine.closeVotingWindow(chair, 'elec_2026');
    expect(() => engine.issueAnonymousBallotAuthorization(v2Check.student.id, 'elec_2026')).toThrow(
      /not currently open/i
    );
    // Student live results remain strictly forbidden when closed
    expect(() => engine.getStudentLiveResults(v1Acc.user, 'elec_2026')).toThrow(/forbidden/i);

    // Reopen voting -> prior ballots preserved, Voter 1 blocked from voting twice, Voter 2 can vote
    const reopened = engine.openVotingWindow(chair, 'elec_2026');
    expect(reopened.status).toBe('voting_open');
    expect(() => engine.issueAnonymousBallotAuthorization(v1Check.student.id, 'elec_2026')).toThrow(
      /already submitted/i
    );
    const adminAfterReopen = await engine.getAdminLiveResultsAsync(chair, 'elec_2026');
    expect(adminAfterReopen.totalSubmittedBallots).toBe(1);

    const auth2 = await engine.issueAnonymousBallotAuthorizationAsync(v2Check.student.id, 'elec_2026');
    await engine.submitAnonymousBallot({
      authenticatedStudentId: v2Check.student.id,
      electionId: 'elec_2026',
      authorizationToken: auth2.authorizationToken,
      idempotencyKey: 'idem-live-v2',
      selections: buildSel(auth2.ballot, 'no', 0),
    });

    // Admin live results reflect updated counts & percentages accurately (1 YES / 1 NO = 50% / 50%)
    const adminLive2 = await engine.getAdminLiveResultsAsync(chair, 'elec_2026');
    expect(adminLive2.totalSubmittedBallots).toBe(2);
    expect(adminLive2.reconciliationMatched).toBe(true);
    if (uncontestedPos) {
      const unc = adminLive2.positions.find((p) => p.positionId === uncontestedPos.positionId);
      expect(unc?.candidates[0].yesCount).toBe(1);
      expect(unc?.candidates[0].noCount).toBe(1);
      expect(unc?.candidates[0].yesPercentage).toBe(50);
      expect(unc?.candidates[0].noPercentage).toBe(50);
    }
    if (contestedPos) {
      const con = adminLive2.positions.find((p) => p.positionId === contestedPos.positionId);
      expect(con?.totalValidSelections).toBe(2);
      expect(con?.candidates[0].voteCount).toBe(2);
      expect(con?.candidates[0].percentage).toBe(100);
    }

    // Verify receipt remains valid without exposing PII or choices
    const receiptCheck = await engine.verifyBallotReceiptAsync(cast1.receipt.receiptCode, 'elec_2026');
    expect(receiptCheck.verified).toBe(true);
    expect(JSON.stringify(receiptCheck)).not.toContain('ENG/MEE/2023/951');

    // Verify audit trail records actorId, action, previousStatus, newStatus, timestamp
    const auditLogs = engine.getAdminAuditLogs(chair);
    const regCloseAudit = auditLogs.find((l) => l.action === 'election.registration_closed');
    const voteReopenAudit = auditLogs.find((l) => l.action === 'election.voting_reopened');
    expect(regCloseAudit?.actorId).toBe(chair.id);
    expect(regCloseAudit?.createdAt).toBeTruthy();
    expect(voteReopenAudit?.actorId).toBe(chair.id);
    expect(voteReopenAudit?.details).toContain('voting_closed');
    expect(voteReopenAudit?.details).toContain('voting_open');
  });

  it('38. election reports (CSV/PDF audit, tie flag, review), notifications centre, announcements CRUD, and push fallback', async () => {
    const { engine, chair, regOfficer } = setupClaimedEngine();

    // Seed an eligible student account while registration is open
    engine.registerStudentForTest({
      id: 'stu_notif_981',
      matricNumber: 'ENG/MEE/2023/981',
      fullName: 'Official Notif Student',
      facultyId: 'fac_eng',
      departmentId: 'dept_mee',
      departmentCode: 'MEE',
      departmentName: 'Mechanical Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });
    const stuCheck = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/MEE/2023/981',
      verificationName: 'Notif',
    });
    const stuAcc = await engine.registerStudentAccount('student', {
      matricNumber: stuCheck.student.matricNumber,
      fullName: 'Notif Student',
      departmentId: stuCheck.student.departmentId,
      password: 'StrongPassword981!',
      confirmPassword: 'StrongPassword981!',
      verifiedStudentId: stuCheck.student.id,
    });

    // Trigger registration close/reopen & voting open/close lifecycle events
    engine.closeRegistrationWindow(chair, 'elec_2026');
    engine.openRegistrationWindow(chair, 'elec_2026');
    engine.openVotingWindow(chair, 'elec_2026');
    engine.closeVotingWindow(chair, 'elec_2026');

    const studentFeed = engine.getUserNotifications(stuAcc.user);
    const adminFeed = engine.getUserNotifications(chair);

    // Automatic voting commencement notice exists for students
    expect(studentFeed.notifications.some((n) => n.title.includes('VOTING HAS COMMENCED'))).toBe(true);
    expect(studentFeed.notifications.some((n) => n.title.includes('REGISTRATION WINDOW CLOSED'))).toBe(true);
    expect(studentFeed.notifications.some((n) => n.title.includes('REGISTRATION WINDOW REOPENED'))).toBe(true);
    expect(studentFeed.notifications.some((n) => n.title.includes('VOTING WINDOW CLOSED'))).toBe(true);

    // Admin-only "Election Results Ready for Review" MUST be hidden from students!
    expect(adminFeed.notifications.some((n) => n.eventType === 'results_ready_for_review')).toBe(true);
    expect(studentFeed.notifications.some((n) => n.eventType === 'results_ready_for_review')).toBe(false);

    // Unread counts, mark single read, mark all read preserve announcements history
    const initialUnread = studentFeed.unreadCount;
    expect(initialUnread).toBeGreaterThanOrEqual(4);
    const firstId = studentFeed.notifications[0].id;
    const afterOne = engine.markNotificationRead(stuAcc.user, firstId);
    expect(afterOne.unreadCount).toBe(initialUnread - 1);
    const afterAll = engine.markAllNotificationsRead(stuAcc.user);
    expect(afterAll.unreadCount).toBe(0);

    // Announcements remain accessible even after notifications are marked read
    const publicAnns = engine.listAnnouncementsForPublic();
    expect(publicAnns.some((a) => a.title.includes('VOTING HAS COMMENCED'))).toBe(true);
    expect(publicAnns.every((a) => a.audience !== 'admins')).toBe(true);

    // Admin announcement CRUD: create, edit, pin, withdraw with audit log
    const manual = engine.createAnnouncement(chair, {
      electionId: 'elec_2026',
      title: 'Important Accreditation Reminder',
      category: 'important',
      audience: 'all_students',
      body: 'Please verify your department records ahead of the next announcement.',
      isPinned: true,
      publishNow: true,
      actionRoute: '/student',
    });
    expect(engine.listAnnouncementsForPublic()[0].id).toBe(manual.id);
    const updated = engine.updateAnnouncement(chair, manual.id, {
      title: 'Updated Accreditation Reminder',
      isPinned: false,
    });
    expect(updated.title).toBe('Updated Accreditation Reminder');
    engine.withdrawAnnouncement(chair, manual.id, 'Superseded by final schedule notice.');
    expect(engine.listAnnouncementsForPublic().some((a) => a.id === manual.id)).toBe(false);

    // Scheduled announcement stays hidden until published
    const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const scheduled = engine.createAnnouncement(chair, {
      electionId: 'elec_2026',
      title: 'Scheduled Notice Tomorrow',
      category: 'general',
      audience: 'public',
      body: 'This scheduled official notice will be published tomorrow.',
      publishNow: false,
      scheduledFor: futureIso,
    });
    expect(scheduled.status).toBe('scheduled');
    expect(engine.listAnnouncementsForPublic().some((a) => a.id === scheduled.id)).toBe(false);

    // Authoritative report & CSV/PDF audit logs & administrative review (zero PII)
    await expect(engine.getElectionReportAsync(regOfficer, 'elec_2026')).rejects.toThrow(/forbidden/i);
    const report = await engine.getElectionReportAsync(chair, 'elec_2026');
    expect(report.electionStatus).toBe('voting_closed');
    expect(report.published).toBe(false);
    expect(JSON.stringify(report)).not.toContain('ENG/MEE/2023/981');

    const review = engine.saveResultReview(chair, 'elec_2026', {
      reviewStatus: 'under_review',
      remarks: 'Reviewing tallies prior to committee declaration.',
    });
    expect(review.reviewStatus).toBe('under_review');

    const csv = await engine.exportResultsCsvAsync(chair, 'elec_2026');
    expect(csv).toContain('Election Name');
    expect(csv).toContain('Voter Turnout Percentage (%)');
    expect(csv).not.toContain('ENG/MEE/2023/981');

    engine.recordPdfReportAudit(chair, 'elec_2026');
    const logs = engine.getAdminAuditLogs(chair);
    expect(logs.some((l) => l.action === 'report.csv_exported')).toBe(true);
    expect(logs.some((l) => l.action === 'report.pdf_generated')).toBe(true);
    expect(logs.some((l) => l.action === 'results.review_recorded')).toBe(true);
    expect(logs.some((l) => l.action === 'announcement.withdrawn')).toBe(true);

    // Web Push subscription saves & unsubscribes cleanly, falling back safely without VAPID keys
    const pushInitial = engine.getPushStatus(stuAcc.user);
    expect(pushInitial.subscribed).toBe(false);
    const pushSaved = engine.savePushSubscription(stuAcc.user, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-test-endpoint-001',
      keys: {
        p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      userAgent: 'Android Chrome Test',
    });
    expect(pushSaved.subscribed).toBe(true);
    expect(pushSaved.activeDevices).toBe(1);
    const pushRemoved = engine.removePushSubscription(
      stuAcc.user,
      'https://fcm.googleapis.com/fcm/send/example-test-endpoint-001'
    );
    expect(pushRemoved.subscribed).toBe(false);
    // In-app history preserved even after disabling push!
    expect(engine.getUserNotifications(stuAcc.user).notifications.length).toBeGreaterThanOrEqual(4);
  });

  it('39. forgotten password recovery via hashed recovery word (reset, anti-enumeration, lockout, portal update)', async () => {
    const { engine, chair } = setupClaimedEngine();

    engine.registerStudentForTest({
      id: 'stu_rec_991',
      matricNumber: 'ENG/COE/2023/991',
      fullName: 'Adaeze Okonkwo',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });

    const verified = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/COE/2023/991',
      verificationName: 'Adaeze',
    });

    const created = await engine.registerStudentAccount('student', {
      matricNumber: verified.student.matricNumber,
      fullName: 'Adaeze Okonkwo',
      departmentId: verified.student.departmentId,
      password: 'OldPassword#2026',
      confirmPassword: 'OldPassword#2026',
      verifiedStudentId: verified.student.id,
      recoveryWord: 'Sunflower2026',
    });

    // Portal state indicates recovery word is set without exposing any hash or plaintext word
    const portalState = engine.getStudentPortalState(created.user.id, 'elec_2026');
    expect(portalState.account.hasRecoveryWord).toBe(true);
    expect(JSON.stringify(portalState)).not.toContain('Sunflower2026');
    expect(JSON.stringify(portalState)).not.toContain('sunflower2026');

    // Wrong recovery word and unknown matric return identical generic anti-enumeration error
    await expect(
      engine.recoverStudentPasswordByWord({
        matricNumber: 'ENG/COE/2023/991',
        recoveryWord: 'WrongWord',
        newPassword: 'NewPassword#2026',
        confirmPassword: 'NewPassword#2026',
      })
    ).rejects.toThrow('Invalid matriculation number or recovery word.');
    await expect(
      engine.recoverStudentPasswordByWord({
        matricNumber: 'ENG/COE/2099/000',
        recoveryWord: 'Sunflower2026',
        newPassword: 'NewPassword#2026',
        confirmPassword: 'NewPassword#2026',
      })
    ).rejects.toThrow('Invalid matriculation number or recovery word.');

    // 5-character password is rejected; 6-character password is accepted
    await expect(
      engine.recoverStudentPasswordByWord({
        matricNumber: 'ENG/COE/2023/991',
        recoveryWord: 'Sunflower2026',
        newPassword: 'abc12',
        confirmPassword: 'abc12',
      })
    ).rejects.toThrow(/at least 6 characters/i);

    const shortReset = await engine.recoverStudentPasswordByWord({
      matricNumber: 'ENG/COE/2023/991',
      recoveryWord: 'Sunflower2026',
      newPassword: 'abc123',
      confirmPassword: 'abc123',
    });
    expect(shortReset.recovered).toBe(true);
    expect(
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/COE/2023/991',
        password: 'abc123',
      }).matricNumber
    ).toBe('ENG/COE/2023/991');

    // Correct recovery word (case-insensitive) resets password and invalidates old password
    const reset = await engine.recoverStudentPasswordByWord({
      matricNumber: ' eng/coe/2023/991 ',
      recoveryWord: '  SUNFLOWER2026 ',
      newPassword: 'NewPassword#2026',
      confirmPassword: 'NewPassword#2026',
    });
    expect(reset.recovered).toBe(true);

    expect(() =>
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/COE/2023/991',
        password: 'OldPassword#2026',
      })
    ).toThrow();
    const loginNew = engine.loginStudentWithPassword('student', {
      matricNumber: 'ENG/COE/2023/991',
      password: 'NewPassword#2026',
    });
    expect(loginNew.matricNumber).toBe('ENG/COE/2023/991');

    // Audit log never contains plaintext recovery word or passwords
    const logs = engine.getAdminAuditLogs(chair);
    expect(logs.some((l) => l.action === 'student.password_recovered_by_word')).toBe(true);
    expect(JSON.stringify(logs).toLowerCase()).not.toContain('sunflower2026');
    expect(JSON.stringify(logs)).not.toContain('NewPassword#2026');

    // Authenticated update requires correct current password
    expect(() =>
      engine.setStudentRecoveryWord(created.user.id, {
        currentPassword: 'WrongCurrentPassword',
        recoveryWord: 'NewSecretWord',
      })
    ).toThrow(/incorrect/i);

    const updatedWord = engine.setStudentRecoveryWord(created.user.id, {
      currentPassword: 'NewPassword#2026',
      recoveryWord: 'EagleRidge',
    });
    expect(updatedWord.saved).toBe(true);

    // Old recovery word no longer works; 5 consecutive failures lock out recovery
    for (let i = 0; i < 4; i++) {
      await expect(
        engine.recoverStudentPasswordByWord({
          matricNumber: 'ENG/COE/2023/991',
          recoveryWord: 'Sunflower2026',
          newPassword: 'AnotherPass#2026',
          confirmPassword: 'AnotherPass#2026',
        })
      ).rejects.toThrow('Invalid matriculation number or recovery word.');
    }
    await expect(
      engine.recoverStudentPasswordByWord({
        matricNumber: 'ENG/COE/2023/991',
        recoveryWord: 'Sunflower2026',
        newPassword: 'AnotherPass#2026',
        confirmPassword: 'AnotherPass#2026',
      })
    ).rejects.toMatchObject({
      statusCode: 429,
      retryAfterSeconds: 300,
      message: expect.stringMatching(/too many failed recovery attempts/i),
    });
  });

  it('40. admin can delete a student login account so they can re-register while preserving official register and prior votes', async () => {
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const votingStore = new InMemoryTransactionalVotingStore();

    const { engine, chair } = setupClaimedEngine();
    const election = engine.getPublicOverview().activeElection!;
    transitionToVotingOpen(engine, chair);
    engine.setNormalizedVotingBackend(votingStore);
    await engine.backfillNormalizedVotingStore();

    const resultsOfficer = {
      kind: 'admin' as const,
      id: 'adm_res_test',
      fullName: 'Results Officer',
      email: 'results-test@nuesa.edu.ng',
      role: 'results_officer' as const,
    };

    engine.registerStudentForTest({
      id: 'stu_del_700',
      matricNumber: 'ENG/COE/2023/700',
      fullName: 'Chinedu Okafor',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 300,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });

    const v1 = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/COE/2023/700',
      verificationName: 'Chinedu',
    });
    const reg1 = await engine.registerStudentAccount('student', {
      matricNumber: v1.student.matricNumber,
      fullName: 'Chinedu Okafor',
      departmentId: v1.student.departmentId,
      password: 'FirstPassword#2026',
      confirmPassword: 'FirstPassword#2026',
      verifiedStudentId: v1.student.id,
      recoveryWord: 'MangoTree26',
    });

    expect(engine.isStudentAccountPresent(reg1.user.id, reg1.user.accountId)).toBe(true);

    // Unauthorized role blocked
    await expect(
      engine.adminDeleteStudentAccount(resultsOfficer, reg1.user.id, {
        reason: 'Trying without permission',
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Audit reason required (min 6 chars)
    await expect(
      engine.adminDeleteStudentAccount(chair, reg1.user.id, {
        reason: 'abc',
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Approve account and cast a ballot so we can prove deletion never allows double voting
    await engine.adminReviewStudentAccount(chair, reg1.user.id, {
      action: 'approve',
      reason: 'Verified against official register',
    });
    await engine.backfillNormalizedVotingStore();
    const ballot = engine.buildDynamicBallot(election.id);
    const selections = ballot.map((pos) =>
      pos.mode === 'uncontested'
        ? { positionId: pos.positionId, choiceType: 'yes' as const, candidateId: pos.candidates[0].id }
        : { positionId: pos.positionId, choiceType: 'candidate' as const, candidateId: pos.candidates[0].id }
    );
    const auth = await engine.issueAnonymousBallotAuthorizationAsync(reg1.user.id, election.id);
    await engine.submitAnonymousBallot({
      authenticatedStudentId: reg1.user.id,
      electionId: election.id,
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'idem-delete-reregister-700',
      selections,
    });

    // Authorized admin deletes the login account
    const delRes = await engine.adminDeleteStudentAccount(chair, reg1.user.id, {
      reason: 'Student requested fresh login credentials',
    });
    expect(delRes.deleted).toBe(true);
    expect(delRes.hadVoted).toBe(true);
    expect(delRes.row.accountStatus).toBe('unregistered');
    expect(engine.isStudentAccountPresent(reg1.user.id, reg1.user.accountId)).toBe(false);
    expect(votingStore.accounts.has(reg1.user.id)).toBe(false);

    // Audit log captures deletion without secrets
    const auditLogs = engine.getAdminAuditLogs(chair);
    expect(auditLogs.some((l) => l.action === 'student_account.deleted')).toBe(true);
    expect(JSON.stringify(auditLogs)).not.toContain('FirstPassword#2026');
    expect(JSON.stringify(auditLogs).toLowerCase()).not.toContain('mangotree26');

    // Old login fails immediately
    expect(() =>
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/COE/2023/700',
        password: 'FirstPassword#2026',
      })
    ).toThrow();

    // Official register record is intact so student can immediately re-verify & re-register
    const v2 = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/COE/2023/700',
      verificationName: 'Okafor',
    });
    expect(v2.verified).toBe(true);
    expect(v2.alreadyRegistered).toBeFalsy();

    const reg2 = await engine.registerStudentAccount('student', {
      matricNumber: v2.student.matricNumber,
      fullName: 'Chinedu Okafor',
      departmentId: v2.student.departmentId,
      password: 'BrandNewPass#2026',
      confirmPassword: 'BrandNewPass#2026',
      verifiedStudentId: v2.student.id,
      recoveryWord: 'BlueRiver26',
    });
    expect(engine.isStudentAccountPresent(reg2.user.id, reg2.user.accountId)).toBe(true);

    // Even after admin re-approves the new account, student CANNOT vote a second time!
    await engine.adminReviewStudentAccount(chair, reg2.user.id, {
      action: 'approve',
      reason: 'Re-approved after re-registration',
    });
    const postReRegState = engine.getStudentPortalState(reg2.user.id, election.id);
    expect(postReRegState.accessCheck.hasVoted).toBe(true);
    expect(postReRegState.accessCheck.participationStatus).toBe('vote_submitted');
    await expect(
      engine.issueAnonymousBallotAuthorizationAsync(reg2.user.id, election.id)
    ).rejects.toMatchObject({ statusCode: 409 });

    // Verify 5-minute login lockout returns retryAfterSeconds = 300
    for (let i = 0; i < 4; i++) {
      expect(() =>
        engine.loginStudentWithPassword('student', {
          matricNumber: 'ENG/COE/2023/700',
          password: 'WrongPassword1!',
        })
      ).toThrow();
    }
    try {
      engine.loginStudentWithPassword('student', {
        matricNumber: 'ENG/COE/2023/700',
        password: 'WrongPassword1!',
      });
      throw new Error('Expected lockout error');
    } catch (err) {
      expect(err).toMatchObject({
        statusCode: 429,
        retryAfterSeconds: 300,
      });
    }

    // Verify orphaned database-only account (missing from local memory, e.g. ENG/COE/21/029)
    // is surfaced in both Student Register and Verification Dashboard, and can be deleted so they can re-register.
    engine.registerStudentForTest({
      id: 'stu_orphan_029',
      matricNumber: 'ENG/COE/21/029',
      fullName: 'JONAH, Audu Ishaku',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 500,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });
    await votingStore.upsertStudentAccounts([
      {
        id: 'acc_orphan_remote_029',
        student_id: 'stu_orphan_029',
        email: null,
        phone: null,
        password_hash: 'hash',
        password_salt: 'salt',
        account_status: 'pending_admin_approval',
        email_verified: false,
        phone_verified: false,
        approved_by_id: null,
        approved_at: null,
      },
    ]);

    // Blocks re-registration before cleanup
    await expect(
      engine.verifyStudentForRegistrationAsync({
        matricNumber: 'ENG/COE/21/029',
        verificationName: 'Audu',
      })
    ).rejects.toThrow(/already exists/i);

    const remoteMap = await engine.getRemoteStudentAccountsMap();
    const stuList = engine.getAdminStudents(chair, { q: 'ENG/COE/21/029' }, remoteMap);
    expect(stuList[0]?.hasAccount).toBe(true);
    expect(stuList[0]?.accountStatus).toBe('pending_admin_approval');

    const verDash = engine.getAdminStudentVerificationDashboard(
      chair,
      election.id,
      { q: 'ENG/COE/21/029' },
      remoteMap
    );
    expect(verDash.records[0]?.accountId).toBe('acc_orphan_remote_029');
    expect(verDash.records[0]?.accountStatus).toBe('pending_admin_approval');

    const orphanDel = await engine.adminDeleteStudentAccount(chair, 'stu_orphan_029', {
      reason: 'Forgot password and recovery word',
    });
    expect(orphanDel.deleted).toBe(true);
    expect(votingStore.accounts.has('stu_orphan_029')).toBe(false);

    // Student can now immediately re-verify and register again
    const reVerify = await engine.verifyStudentForRegistrationAsync({
      matricNumber: 'ENG/COE/21/029',
      verificationName: 'Audu',
    });
    expect(reVerify.verified).toBe(true);
  });

  it('41. enforces post-lock override rules when rejecting an approved candidate and removes them from public directory', async () => {
    const { engine, chair } = setupClaimedEngine();
    const apps = engine.getAdminApplications(chair, 'elec_2026');
    const target = apps.find((a) => a.status === 'approved')!;
    expect(target).toBeTruthy();

    // Lock candidate list
    const locked = engine.setCandidateListLocked(chair, 'elec_2026', true, 'Final locked list');
    expect(locked.candidateListLocked).toBe(true);

    // Reject without overrideLock -> 403
    await expect(
      engine.reviewCandidateApplication(chair, target.id, {
        action: 'rejected',
        reason: 'Just a demo candidate',
        overrideLock: false,
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Reject with overrideLock but reason < 10 chars -> 400
    await expect(
      engine.reviewCandidateApplication(chair, target.id, {
        action: 'rejected',
        reason: 'Demo',
        overrideLock: true,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Reject with overrideLock + valid reason -> succeeds and removes from public directory
    const rejected = await engine.reviewCandidateApplication(chair, target.id, {
      action: 'rejected',
      reason: 'Just a demo candidate',
      overrideLock: true,
    });
    expect(rejected.status).toBe('rejected');
    expect(rejected.isPublished).toBe(false);
    expect(
      engine.getPublicCandidates({ electionId: 'elec_2026' }).some((c) => c.id === target.publishedCandidateId)
    ).toBe(false);
  });

  it('42. allows authorized admin to delete candidate applications with a mandatory reason, enforces lock override & vote protection, and logs audit entry', async () => {
    const { engine, chair, regOfficer } = setupClaimedEngine();
    const apps = engine.getAdminApplications(chair, 'elec_2026');
    const target = apps.find((a) => a.status === 'approved')!;
    expect(target).toBeTruthy();

    // Unauthorized role cannot delete
    await expect(
      engine.deleteCandidateApplication(regOfficer, target.id, {
        reason: 'Unauthorized removal attempt',
        overrideLock: false,
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Short reason rejected
    await expect(
      engine.deleteCandidateApplication(chair, target.id, {
        reason: 'bad',
        overrideLock: false,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Locked list blocks delete without overrideLock (403) and with short reason (400)
    engine.setCandidateListLocked(chair, 'elec_2026', true, 'Locked for test');
    await expect(
      engine.deleteCandidateApplication(chair, target.id, {
        reason: 'Duplicate demo nomination entry',
        overrideLock: false,
      })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      engine.deleteCandidateApplication(chair, target.id, {
        reason: 'Too short',
        overrideLock: true,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Valid post-lock delete succeeds and removes from admin queue & public directory
    const result = await engine.deleteCandidateApplication(chair, target.id, {
      reason: 'Demo test candidate removed before voting',
      overrideLock: true,
    });
    expect(result.deleted).toBe(true);
    expect(result.applicationId).toBe(target.id);
    expect(engine.getAdminApplications(chair, 'elec_2026').some((a) => a.id === target.id)).toBe(false);
    expect(
      engine.getPublicCandidates({ electionId: 'elec_2026' }).some((c) => c.id === target.publishedCandidateId)
    ).toBe(false);

    // Audit log preserves the written reason and candidate details
    const auditLogs = engine.getAdminAuditLogs(chair);
    const delAudit = auditLogs.find((l) => l.action === 'candidate.post_lock_application_deleted');
    expect(delAudit).toBeTruthy();
    expect(delAudit?.details).toContain('Demo test candidate removed before voting');
    expect(delAudit?.details).toContain(target.applicationReference);
  });

  it('43. verifies candidate/student account presence remotely while rejecting stale deleted session accountIds', async () => {
    const { engine } = setupClaimedEngine();
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const votingStore = new InMemoryTransactionalVotingStore();
    engine.setNormalizedVotingBackend(votingStore);

    engine.registerStudentForTest({
      id: 'stu_cand_sync_1',
      matricNumber: 'ENG/COE/22/888',
      fullName: 'Remote Sync Candidate',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 400,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });

    await votingStore.upsertStudentAccounts([
      {
        id: 'acc_remote_live_1',
        student_id: 'stu_cand_sync_1',
        email: null,
        phone: null,
        password_hash: 'hash',
        password_salt: 'salt',
        account_status: 'approved',
        email_verified: false,
        phone_verified: false,
        approved_by_id: null,
        approved_at: null,
      },
    ]);

    // Missing from local memory, but present remotely with matching accountId -> true
    expect(engine.isStudentAccountPresent('stu_cand_sync_1', 'acc_remote_live_1')).toBe(false);
    expect(await engine.isStudentAccountPresentAsync('stu_cand_sync_1', 'acc_remote_live_1')).toBe(true);

    // Stale token from a deleted/older accountId -> false
    expect(await engine.isStudentAccountPresentAsync('stu_cand_sync_1', 'acc_old_deleted')).toBe(false);

    // Missing both locally and remotely -> false
    expect(await engine.isStudentAccountPresentAsync('stu_missing_999', 'acc_missing_999')).toBe(false);
  });

  it('44. accepts 2-digit year matric numbers for candidate applications and syncs student login & password recovery via remote store', async () => {
    const { matricNumberSchema, candidateApplicationSchema } = await import('../src/shared/validation.ts');
    expect(matricNumberSchema.parse('eng/coe/22/008')).toBe('ENG/COE/22/008');
    expect(matricNumberSchema.parse('  ENG/COE/21/029  ')).toBe('ENG/COE/21/029');
    expect(matricNumberSchema.parse('ENG/COE/2023/001')).toBe('ENG/COE/2023/001');
    expect(matricNumberSchema.parse('ENG/EEE/22/010')).toBe('ENG/EEE/22/010');

    const candValid = candidateApplicationSchema.safeParse({
      electionId: 'elec_2026',
      positionId: 'pos_pres',
      matricNumber: 'ENG/COE/22/008',
      phone: '09078076906',
      email: 'candidate@example.com',
      biography: 'Dedicated Computer Engineering student ready to serve the faculty.',
      manifestoSummary: 'Building better labs, welfare, and transparency for all students.',
      manifestoFull:
        'My manifesto focuses on upgrading lab resources, strengthening academic mentorship, transparent student budgets, and responsive representation for every department.',
      declarationAccepted: true,
      submitNow: true,
    });
    expect(candValid.success).toBe(true);

    // Remote-backed login succeeds even when account exists only in dv_student_accounts
    const { engine } = setupClaimedEngine();
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const { hashPasswordWithSalt } = await import('../src/server/crypto.ts');
    const votingStore = new InMemoryTransactionalVotingStore();
    engine.setNormalizedVotingBackend(votingStore);

    engine.registerStudentForTest({
      id: 'stu_login_22008',
      matricNumber: 'ENG/COE/22/008',
      fullName: 'ABIODUN, Samuel Feranmi',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 400,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: '',
      verifiedPhone: null,
      isEligible: true,
    });

    const initialCred = hashPasswordWithSalt('InitialPass#1');
    await votingStore.upsertStudentAccounts([
      {
        id: 'acc_login_22008',
        student_id: 'stu_login_22008',
        email: null,
        phone: null,
        password_hash: initialCred.hash,
        password_salt: initialCred.salt,
        account_status: 'approved',
        email_verified: false,
        phone_verified: false,
        approved_by_id: null,
        approved_at: null,
      },
    ]);

    const loggedIn = await engine.loginStudentWithPasswordAsync('candidate', {
      matricNumber: ' eng/coe/22/008 ',
      password: 'InitialPass#1',
    });
    expect(loggedIn.matricNumber).toBe('ENG/COE/22/008');
    expect(loggedIn.fullName).toBe('ABIODUN, Samuel Feranmi');

    // Simulate password updated remotely in dv_student_accounts (stale local hash)
    const updatedCred = hashPasswordWithSalt('NewPass1');
    await votingStore.upsertStudentAccounts([
      {
        id: 'acc_login_22008',
        student_id: 'stu_login_22008',
        email: null,
        phone: null,
        password_hash: updatedCred.hash,
        password_salt: updatedCred.salt,
        account_status: 'approved',
        email_verified: false,
        phone_verified: false,
        approved_by_id: null,
        approved_at: null,
      },
    ]);

    const reloggedIn = await engine.loginStudentWithPasswordAsync('student', {
      matricNumber: 'ENG/COE/22/008',
      password: 'NewPass1',
    });
    expect(reloggedIn.matricNumber).toBe('ENG/COE/22/008');
  });

  it('45. candidate applications open during registration/voting, delete voting records, create new election, and delete previous election', async () => {
    const { engine, chair } = setupClaimedEngine();
    const { InMemoryTransactionalVotingStore } = await import('../src/server/providers/votingStore.ts');
    const votingStore = new InMemoryTransactionalVotingStore();
    engine.setNormalizedVotingBackend(votingStore);

    // Seed two students
    engine.registerStudentForTest({
      id: 'stu_reuse_1',
      matricNumber: 'ENG/COE/22/501',
      fullName: 'Adaeze Reuse',
      facultyId: 'fac_eng',
      departmentId: 'dept_cpe',
      departmentCode: 'COE',
      departmentName: 'Computer Engineering',
      academicLevel: 400,
      academicSession: '2025/2026',
      studentStatus: 'active',
      verifiedEmail: 'adaeze.reuse@example.com',
      verifiedPhone: null,
      isEligible: true,
    });
    const v1 = engine.verifyStudentForRegistration({
      matricNumber: 'ENG/COE/22/501',
      verificationName: 'Adaeze',
    });
    const reg1 = await engine.registerStudentAccount('candidate', {
      matricNumber: v1.student.matricNumber,
      fullName: 'Adaeze Reuse',
      departmentId: v1.student.departmentId,
      email: 'adaeze.reuse@example.com',
      password: 'ReusePass#1',
      confirmPassword: 'ReusePass#1',
      verifiedStudentId: v1.student.id,
    });

    // Simulate list locked and expired reg date, while registrationStatus is still OPEN
    engine.setCandidateListLocked(chair, 'elec_2026', true);
    engine.updateElection(chair, 'elec_2026', {
      candidateRegOpensAt: '2019-12-01T00:00:00.000Z',
      candidateRegClosesAt: '2020-01-01T00:00:00.000Z',
    });

    // Candidate can still apply while registrationStatus is open
    const eligOpenReg = engine.checkCandidateEligibility(v1.student.id, {
      electionId: 'elec_2026',
      matricNumber: 'ENG/COE/22/501',
    });
    expect(eligOpenReg.eligible).toBe(true);

    // Close registration, open voting -> candidate can STILL apply while voting_open!
    engine.closeRegistrationWindow(chair, 'elec_2026');
    const eligClosedReg = engine.checkCandidateEligibility(v1.student.id, {
      electionId: 'elec_2026',
      matricNumber: 'ENG/COE/22/501',
    });
    expect(eligClosedReg.eligible).toBe(false);

    engine.openVotingWindow(chair, 'elec_2026');
    const eligDuringVoting = engine.checkCandidateEligibility(v1.student.id, {
      electionId: 'elec_2026',
      matricNumber: 'ENG/COE/22/501',
    });
    expect(eligDuringVoting.eligible).toBe(true);

    const submittedDuringVoting = await engine.upsertCandidateApplication(v1.student.id, {
      electionId: 'elec_2026',
      positionId: 'pos_pres',
      matricNumber: 'ENG/COE/22/501',
      phone: '08012345678',
      email: 'adaeze.reuse@example.com',
      biography: 'Committed student leader applying during the active window.',
      manifestoSummary: 'Practical reforms for laboratories and student representation.',
      manifestoFull:
        'Full manifesto focused on improving engineering labs, academic mentoring, transparent budgets, and responsive student leadership across all departments.',
      proposedPlans: ['Upgrade computer engineering laboratory workstations'],
      leadershipExperience: 'Class representative for two academic sessions.',
      declarationAccepted: true,
      submitNow: true,
    });
    expect(submittedDuringVoting.status).toBe('submitted');

    // Approve & publish candidate, cast a ballot, then reset voting records
    await engine.reviewCandidateApplication(chair, submittedDuringVoting.id, {
      action: 'approved',
      reason: 'Approved by committee after verification.',
      overrideLock: true,
    });
    const auth = await engine.issueAnonymousBallotAuthorizationAsync(v1.student.id, 'elec_2026');
    const selections = auth.ballot.map((pos) => ({
      positionId: pos.positionId,
      candidateId: pos.candidates[0]?.id ?? null,
      choiceType: (pos.mode === 'uncontested' ? 'yes' : 'candidate') as 'yes' | 'candidate',
    }));
    await engine.submitAnonymousBallot({
      authenticatedStudentId: v1.student.id,
      electionId: 'elec_2026',
      authorizationToken: auth.authorizationToken,
      idempotencyKey: 'idem-reuse-1',
      selections,
    });

    // Confirm student has voted before reset
    expect(() => engine.issueAnonymousBallotAuthorization(v1.student.id, 'elec_2026')).toThrow(/already submitted/i);

    // Reset voting records with mandatory reason
    const resetRes = await engine.resetElectionVotingRecords(chair, 'elec_2026', {
      reason: 'Clearing test election votes before reuse',
    });
    expect(resetRes.clearedParticipations).toBe(1);
    expect(resetRes.clearedBallots).toBe(1);
    expect(resetRes.election.registrationStatus).toBe('open');
    expect(resetRes.election.candidateListLocked).toBe(false);
    // Remote mock store records immutable ballot count accurately
    expect(resetRes.remoteImmutableBallotsCount).toBe(1);

    // Audit log records reason
    expect(
      engine.getAdminAuditLogs(chair).some((l) => l.action === 'election.voting_records_reset' && l.details.includes('Clearing test election votes'))
    ).toBe(true);

    // Create a brand new election reusing positions
    const created = engine.createNewElection(chair, {
      title: '2026/2027 NUESA General Election',
      academicSession: '2026/2027',
      copyPositionsFromElectionId: 'elec_2026',
    });
    expect(created.election.registrationStatus).toBe('open');
    expect(created.positions.length).toBeGreaterThanOrEqual(7);
    expect(created.positions.every((p) => p.electionId === created.election.id)).toBe(true);

    // Delete the previous election while keeping student register & account intact
    const delPrev = await engine.deletePreviousElection(chair, 'elec_2026', {
      reason: 'Previous election completed and archived',
    });
    expect(delPrev.deleted).toBe(true);
    expect(delPrev.nextActiveElectionId).toBe(created.election.id);
    expect(delPrev.autoCreatedNewElection).toBe(false);
    expect(engine.getPublicOverview().activeElection?.id).toBe(created.election.id);

    // Student account still logs in cleanly!
    const stillLogsIn = await engine.loginStudentWithPasswordAsync('student', {
      matricNumber: 'ENG/COE/22/501',
      password: 'ReusePass#1',
    });
    expect(stillLogsIn.matricNumber).toBe('ENG/COE/22/501');

    // Delete any remaining seeded election(s) so we truly verify auto-create when 0 remain
    const remainingIds = engine.getPublicOverview().elections.map((e) => e.id);
    let delLast = await engine.deletePreviousElection(chair, remainingIds[0], {
      reason: 'Starting completely fresh session cycle',
    });
    for (let i = 1; i < remainingIds.length; i++) {
      delLast = await engine.deletePreviousElection(chair, remainingIds[i], {
        reason: 'Removing previous archived election for reuse',
      });
    }
    expect(delLast.autoCreatedNewElection).toBe(true);
    expect(delLast.nextActiveElectionId).not.toBe(created.election.id);
    expect(engine.getPublicOverview().activeElection?.id).toBe(delLast.nextActiveElectionId);
    expect(engine.getPublicOverview().registrationStatus).toBe('open');
  });
});

