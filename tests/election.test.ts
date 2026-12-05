import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { MissingPepperConfigError, scrubCredentialFromText } from '../src/server/crypto.ts';
import { ElectionEngine } from '../src/server/engine.ts';
import { UnconfiguredBiometricProvider } from '../src/server/providers/biometric.ts';

const ORIGINAL_VOTING_CODE_PEPPER = process.env.VOTING_CODE_PEPPER;

afterEach(() => {
  if (ORIGINAL_VOTING_CODE_PEPPER === undefined) {
    delete process.env.VOTING_CODE_PEPPER;
  } else {
    process.env.VOTING_CODE_PEPPER = ORIGINAL_VOTING_CODE_PEPPER;
  }
});

function setupClaimedEngine() {
  process.env.VOTING_CODE_PEPPER = crypto.randomBytes(32).toString('hex');
  const engine = new ElectionEngine();
  engine.claimAdminPasscode('CommitteePass#2026');
  const chair = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');
  const regOfficer = engine.authenticateAdmin('registration@nuesa.edu.ng', 'CommitteePass#2026');
  const techOfficer = engine.authenticateAdmin('technical@nuesa.edu.ng', 'CommitteePass#2026');
  const resultsOfficer = engine.authenticateAdmin('results@nuesa.edu.ng', 'CommitteePass#2026');
  return { engine, chair, regOfficer, techOfficer, resultsOfficer };
}

describe('DEPT-VOTE Security, Ballot Engine & Integrity Suite', () => {
  it('blocks arbitrary matriculation numbers not present in official register', () => {
    const { engine } = setupClaimedEngine();
    expect(() =>
      engine.authenticateStudentOrCandidate('student', 'ENG/2099/FAKE/999', 'fake@nuesa.edu.ng')
    ).toThrow(/not found in the official/i);
  });

  it('detects and blocks duplicate matriculation numbers during CSV import preview', () => {
    const { engine, chair } = setupClaimedEngine();
    const superAdmin = engine.authenticateAdmin('superadmin@nuesa.edu.ng', 'CommitteePass#2026');
    const csv = [
      'full_name,matric_number,department_code,academic_level,email,phone',
      'Duplicate Existing,ENG/2021/CPE/001,CPE,500,dup1@nuesa.edu.ng,+2348011111111',
      'New Student One,ENG/2025/EEE/101,EEE,100,new1@nuesa.edu.ng,+2348011111112',
      'Duplicate In File,ENG/2025/EEE/101,EEE,100,new2@nuesa.edu.ng,+2348011111113',
    ].join('\n');

    const preview = engine.previewStudentCsv(superAdmin, csv);
    expect(preview.validCount).toBe(1);
    expect(preview.invalidCount).toBe(2);
    expect(chair.role).toBe('election_chairperson');
  });

  it('never lists unapproved candidates publicly and hides private PII', () => {
    const { engine } = setupClaimedEngine();
    const publicList = engine.getPublicCandidates({ electionId: 'elec_2026' });
    expect(publicList.length).toBe(10);
    // app_011 (Grace Oladipo) is pending_review and must NOT appear publicly
    expect(publicList.some((c) => c.displayName === 'Grace Oladipo')).toBe(false);
    // Verify no private fields exist on public candidate profiles
    const sample = publicList[0] as unknown as Record<string, unknown>;
    expect(sample.phone).toBeUndefined();
    expect(sample.email).toBeUndefined();
    expect(sample.matricNumber).toBeUndefined();
  });

  it('blocks student accreditation after the configured server-time deadline', async () => {
    const { engine } = setupClaimedEngine();
    const stu = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng');
    // Fast-forward trusted server clock 30 days into the future
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    engine.setNowProvider(() => future);

    await expect(
      engine.completeStudentAccreditation({
        studentId: stu.id,
        electionId: 'elec_2026',
        ndpaConsentAccepted: true,
        livenessCaptureToken: 'LIVE_OK_TOKEN',
        deviceLabel: 'Chrome Android',
        deviceFingerprint: 'dev-fp-zainab-123456',
      })
    ).rejects.toThrow(/deadline has passed/i);
  });

  it('auto-types ballot: omits 0-candidate positions, renders YES/NO for 1-candidate, contested for 2+', () => {
    const { engine } = setupClaimedEngine();
    const ballot = engine.buildDynamicBallot('elec_2026');
    // pos_welfare has 0 approved candidates -> strictly omitted
    expect(ballot.some((p) => p.positionId === 'pos_welfare')).toBe(false);
    // pos_gensec has 1 approved candidate -> uncontested YES/NO
    expect(ballot.find((p) => p.positionId === 'pos_gensec')?.mode).toBe('uncontested');
    // pos_pres has 2 approved candidates -> contested single-choice
    expect(ballot.find((p) => p.positionId === 'pos_pres')?.mode).toBe('contested');
  });

  it('prevents post-lock candidate changes by non-authorized officers', async () => {
    const { engine, chair } = setupClaimedEngine();
    const candOfficer = engine.authenticateAdmin('candidates@nuesa.edu.ng', 'CommitteePass#2026');
    engine.setCandidateListLocked(chair, 'elec_2026', true);

    await expect(
      engine.reviewCandidateApplication(candOfficer, 'app_011', {
        action: 'approved',
        reason: 'Attempting unauthorized edit after lock',
        overrideLock: true,
      })
    ).rejects.toThrow(/locked/i);
  });

  it('enforces voting code binding, rate limiting, failed biometrics, manual recovery, idempotency, YES/NO tie rule, and strict anonymity', async () => {
    const { engine, chair, techOfficer, resultsOfficer } = setupClaimedEngine();

    // Accredit two fresh students: stu_009 and stu_010
    const s9 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng');
    const s10 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CHE/010', 'emeka.nwankwo@nuesa.edu.ng');

    const acc9 = await engine.completeStudentAccreditation({
      studentId: s9.id,
      electionId: 'elec_2026',
      ndpaConsentAccepted: true,
      livenessCaptureToken: 'LIVE_OK_9',
      deviceLabel: 'Pixel',
      deviceFingerprint: 'fp-student-009-unique',
    });
    const acc10 = await engine.completeStudentAccreditation({
      studentId: s10.id,
      electionId: 'elec_2026',
      ndpaConsentAccepted: true,
      livenessCaptureToken: 'LIVE_OK_10',
      deviceLabel: 'iPhone',
      deviceFingerprint: 'fp-student-010-unique',
    });

    // Duplicate accreditation blocked
    await expect(
      engine.completeStudentAccreditation({
        studentId: s9.id,
        electionId: 'elec_2026',
        ndpaConsentAccepted: true,
        livenessCaptureToken: 'LIVE_OK_9B',
        deviceLabel: 'Pixel',
        deviceFingerprint: 'fp-student-009-unique',
      })
    ).rejects.toThrow(/already accredited/i);

    // Unique voting access codes
    expect(acc9.votingAccessCode).not.toBe(acc10.votingAccessCode);

    // Lock candidates & open voting
    engine.setCandidateListLocked(chair, 'elec_2026', true);
    engine.transitionElectionStatus(chair, 'elec_2026', 'accreditation_closed');
    engine.transitionElectionStatus(chair, 'elec_2026', 'ready_for_voting');
    engine.transitionElectionStatus(chair, 'elec_2026', 'voting_open');

    // Administrators CANNOT view unpublished candidate results while voting is open
    expect(() => engine.getOrComputeAdminResults(chair, 'elec_2026')).toThrow(/strictly sealed/i);

    // Public results remain hidden before publication
    expect(engine.getPublicPublishedResults('elec_2026').isLocked).toBe(true);

    // Code cannot be used by another student
    await expect(
      engine.authenticateForBallot({
        studentId: s9.id,
        electionId: 'elec_2026',
        votingCode: acc10.votingAccessCode,
        livenessCaptureToken: 'LIVE_OK_9',
        deviceFingerprint: 'fp-student-009-unique',
      })
    ).rejects.toThrow(/invalid voting access code/i);

    // Failed facial verification blocks voting access
    await expect(
      engine.authenticateForBallot({
        studentId: s9.id,
        electionId: 'elec_2026',
        votingCode: acc9.votingAccessCode,
        livenessCaptureToken: 'FAIL_LIVENESS',
        deviceFingerprint: 'fp-student-009-unique',
      })
    ).rejects.toThrow(/failed/i);

    // Manual recovery authorized by Technical Officer & audited
    techOfficer && engine.authorizeManualBiometricRecovery(techOfficer, {
      electionId: 'elec_2026',
      studentId: s9.id,
      reason: 'Front camera lens cracked; verified physical student ID card in person.',
    });

    const auth9 = await engine.authenticateForBallot({
      studentId: s9.id,
      electionId: 'elec_2026',
      votingCode: acc9.votingAccessCode,
      livenessCaptureToken: 'MANUAL_OVERRIDE',
      deviceFingerprint: 'fp-student-009-unique',
    });
    expect(auth9.unlocked).toBe(true);

    const auth10 = await engine.authenticateForBallot({
      studentId: s10.id,
      electionId: 'elec_2026',
      votingCode: acc10.votingAccessCode,
      livenessCaptureToken: 'LIVE_OK_10',
      deviceFingerprint: 'fp-student-010-unique',
    });

    // Student 9 votes YES on uncontested pos_gensec; Student 10 votes NO -> exact 1-1 TIE
    const makeSelections = (yesNo: 'yes' | 'no') =>
      auth9.ballot.map((p) => {
        if (p.mode === 'uncontested') {
          return { positionId: p.positionId, candidateId: p.candidates[0].id, choiceType: yesNo };
        }
        return { positionId: p.positionId, candidateId: p.candidates[0].id, choiceType: 'candidate' as const };
      });

    // Network retry with same idempotencyKey does NOT create duplicate ballot
    const r9a = await engine.submitBallot({
      studentId: s9.id,
      electionId: 'elec_2026',
      idempotencyKey: 'idem-key-s9-001',
      selections: makeSelections('yes'),
    });
    const r9b = await engine.submitBallot({
      studentId: s9.id,
      electionId: 'elec_2026',
      idempotencyKey: 'idem-key-s9-001',
      selections: makeSelections('yes'),
    });
    expect(r9b.wasDuplicateRetry).toBe(true);
    expect(r9b.receipt.receiptCode).toBe(r9a.receipt.receiptCode);

    // Second submission with NEW idempotencyKey is rejected
    await expect(
      engine.submitBallot({
        studentId: s9.id,
        electionId: 'elec_2026',
        idempotencyKey: 'idem-key-s9-SECOND',
        selections: makeSelections('yes'),
      })
    ).rejects.toThrow(/already been recorded/i);

    // Simultaneous submissions by s10 cannot create duplicate ballots
    const concurrentResults = await Promise.allSettled([
      engine.submitBallot({
        studentId: s10.id,
        electionId: 'elec_2026',
        idempotencyKey: 'idem-s10-a',
        selections: makeSelections('no'),
      }),
      engine.submitBallot({
        studentId: s10.id,
        electionId: 'elec_2026',
        idempotencyKey: 'idem-s10-b',
        selections: makeSelections('no'),
      }),
    ]);
    const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBe(1);
    expect(auth10.unlocked).toBe(true);

    // Verify voter identities CANNOT be retrieved from anonymous ballot tables
    for (const b of engine.inspectRawAnonymousBallotsForTest()) {
      expect(b.studentId).toBeUndefined();
      expect(b.matricNumber).toBeUndefined();
      expect(b.receiptCode).toBeUndefined();
    }
    for (const s of engine.inspectRawBallotSelectionsForTest()) {
      expect(s.studentId).toBeUndefined();
      expect(s.matricNumber).toBeUndefined();
    }

    // Close election & verify YES/NO tie does NOT elect the candidate
    engine.transitionElectionStatus(chair, 'elec_2026', 'voting_closed');
    const report = engine.getOrComputeAdminResults(resultsOfficer, 'elec_2026');
    expect(report.reconciliationMatched).toBe(true);
    expect(report.totalParticipations).toBe(2);
    expect(report.totalAnonymousBallots).toBe(2);
    const genSec = report.positions.find((p) => p.positionId === 'pos_gensec')!;
    expect(genSec.entries[0].yesCount).toBe(1);
    expect(genSec.entries[0].noCount).toBe(1);
    expect(genSec.entries[0].outcome).toBe('tied');

    // Unauthorized role (results_officer) cannot publish results
    engine.verifyElectionResults(resultsOfficer, 'elec_2026');
    await expect(engine.publishElectionResults(resultsOfficer, 'elec_2026')).rejects.toThrow(/forbidden/i);

    // Election Chairperson can formally publish results
    const pub = await engine.publishElectionResults(chair, 'elec_2026');
    expect(pub.published).toBe(true);
    expect(engine.getPublicPublishedResults('elec_2026').isLocked).toBe(false);
  });

  it('rate-limits brute-force invalid voting codes after max attempts', async () => {
    const { engine, chair } = setupClaimedEngine();
    const s12 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/EEE/012', 'yusuf.danjuma@nuesa.edu.ng');
    await engine.completeStudentAccreditation({
      studentId: s12.id,
      electionId: 'elec_2026',
      ndpaConsentAccepted: true,
      livenessCaptureToken: 'LIVE_OK_12',
      deviceLabel: 'Laptop',
      deviceFingerprint: 'fp-student-012-unique',
    });
    engine.setCandidateListLocked(chair, 'elec_2026', true);
    engine.transitionElectionStatus(chair, 'elec_2026', 'accreditation_closed');
    engine.transitionElectionStatus(chair, 'elec_2026', 'ready_for_voting');
    engine.transitionElectionStatus(chair, 'elec_2026', 'voting_open');

    for (let i = 0; i < 4; i++) {
      await expect(
        engine.authenticateForBallot({
          studentId: s12.id,
          electionId: 'elec_2026',
          votingCode: 'AAAA-BBBB-CCCC',
          livenessCaptureToken: 'LIVE_OK_12',
          deviceFingerprint: 'fp-student-012-unique',
        })
      ).rejects.toThrow(/invalid voting access code/i);
    }

    // 5th invalid attempt locks the credential (HTTP 429)
    await expect(
      engine.authenticateForBallot({
        studentId: s12.id,
        electionId: 'elec_2026',
        votingCode: 'AAAA-BBBB-CCCC',
        livenessCaptureToken: 'LIVE_OK_12',
        deviceFingerprint: 'fp-student-012-unique',
      })
    ).rejects.toThrow(/locked/i);
  });
});

describe('DEPT-VOTE Phase 3 — Candidate Registration, Review & Publication Suite', () => {
  // Minimal valid 1x1 PNG magic bytes payload
  const VALID_PNG_URI =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const sampleApplication = (matricNumber: string, positionId = 'pos_welfare') => ({
    electionId: 'elec_2026',
    positionId,
    matricNumber,
    phone: '+2348035550199',
    email: 'applicant@nuesa.edu.ng',
    photoUrl: VALID_PNG_URI,
    biography: 'Dedicated 400-level engineering undergraduate with workshop and mentorship experience.',
    educationalBackground: 'B.Eng. Computer Engineering (400L)',
    leadershipExperience: 'Team Lead, Faculty Robotics Group',
    previousResponsibilities: 'Assistant Lab Coordinator',
    achievements: ['Winner, Campus Innovation Challenge 2025'],
    campaignStatement: 'Practical engineering tools for every student.',
    manifestoSummary: 'Building open shared lab kits and transparent project support for all levels.',
    manifestoFull:
      'I will coordinate an open hardware lending desk, partner with alumni engineers for mentorship workshops, and publish monthly inventory and activity reports accessible to every student.',
    manifestoSections: {
      vision: 'Accessible prototyping resources for all engineering students.',
      mission: 'Operate a transparent shared tool library across all five departments.',
      accountability: 'Monthly public inventory and activity logs.',
    },
    proposedPlans: ['Launch shared microcontroller and multimeter lending kits.'],
    declarationAccepted: true,
    submitNow: true,
  });

  it('validates official register, blocks absent students, other faculties, wrong matric, missing rules, and non-existent positions', async () => {
    const { engine, chair } = setupClaimedEngine();
    const stu = engine.authenticateStudentOrCandidate('candidate', 'ENG/2022/CPE/024', 'esther.adebisi@nuesa.edu.ng');

    // Absent student blocked
    await expect(
      engine.upsertCandidateApplication('stu_does_not_exist', sampleApplication('ENG/2099/CPE/999'))
    ).rejects.toThrow(/not found in the official register/i);

    // Mismatched matric rejected
    await expect(
      engine.upsertCandidateApplication(stu.id, sampleApplication('ENG/2021/CPE/001'))
    ).rejects.toThrow(/must match your authenticated official register/i);

    // Student from another faculty blocked
    engine.registerStudentForTest({
      id: 'stu_ext_sci',
      facultyId: 'fac_science',
      departmentId: 'dept_phy',
      departmentCode: 'PHY',
      departmentName: 'Physics',
      matricNumber: 'SCI/2022/PHY/001',
      fullName: 'External Science Student',
      academicLevel: 400,
      verifiedEmail: 'ext@science.edu.ng',
      verifiedPhone: '+2348090000001',
      isEligible: true,
    });
    const extCheck = engine.checkCandidateEligibility('stu_ext_sci', {
      electionId: 'elec_2026',
      matricNumber: 'SCI/2022/PHY/001',
    });
    expect(extCheck.eligible).toBe(false);
    await expect(
      engine.upsertCandidateApplication('stu_ext_sci', sampleApplication('SCI/2022/PHY/001'))
    ).rejects.toThrow(/Engineering Faculty/i);

    // Non-existent position rejected
    await expect(
      engine.upsertCandidateApplication(stu.id, sampleApplication(stu.matricNumber!, 'pos_fake_999'))
    ).rejects.toThrow(/does not exist/i);

    // Unconfigured eligibility rules block submission
    engine.updateElection(chair, 'elec_2026', { eligibilityRules: '' });
    const ruleCheck = engine.checkCandidateEligibility(stu.id, { electionId: 'elec_2026' });
    expect(ruleCheck.eligibilityRulesConfigured).toBe(false);
    await expect(
      engine.upsertCandidateApplication(stu.id, sampleApplication(stu.matricNumber!))
    ).rejects.toThrow(/eligibility rules have not been configured/i);
  });

  it('rejects incomplete applications, missing declarations, spoofed photos, duplicates, and post-deadline submissions', async () => {
    const { engine } = setupClaimedEngine();
    const stu = engine.authenticateStudentOrCandidate('candidate', 'ENG/2022/CPE/024', 'esther.adebisi@nuesa.edu.ng');

    // Missing declaration blocked
    await expect(
      engine.upsertCandidateApplication(stu.id, {
        ...sampleApplication(stu.matricNumber!),
        declarationAccepted: false,
      })
    ).rejects.toThrow(/declaration/i);

    // Incomplete biography blocked
    await expect(
      engine.upsertCandidateApplication(stu.id, {
        ...sampleApplication(stu.matricNumber!),
        biography: 'Too short',
      })
    ).rejects.toThrow(/biography/i);

    // Spoofed executable disguised as PNG rejected via magic bytes
    const fakeExeAsPng = `data:image/png;base64,${Buffer.from('MZ<script>alert(1)</script>').toString('base64')}`;
    await expect(
      engine.upsertCandidateApplication(stu.id, {
        ...sampleApplication(stu.matricNumber!),
        photoUrl: fakeExeAsPng,
      })
    ).rejects.toThrow(/do not match the declared image format/i);

    // Valid submission succeeds with authoritative department/level & unique reference
    const created = await engine.upsertCandidateApplication(stu.id, sampleApplication(stu.matricNumber!));
    expect(created.applicationReference).toMatch(/^DV-2026-\d{4}$/);
    expect(created.departmentCode).toBe('CPE');
    expect(created.academicLevel).toBe(400);
    expect(created.status).toBe('submitted');

    // Duplicate active application for same position blocked
    await expect(
      engine.upsertCandidateApplication(stu.id, sampleApplication(stu.matricNumber!))
    ).rejects.toThrow(/duplicate application blocked/i);

    // Submission after registration deadline rejected
    const stu2 = engine.authenticateStudentOrCandidate('candidate', 'ENG/2021/CVE/021', 'babatunde.ajayi@nuesa.edu.ng');
    engine.setNowProvider(() => new Date(Date.now() + 20 * 24 * 60 * 60 * 1000));
    await expect(
      engine.upsertCandidateApplication(stu2.id, sampleApplication(stu2.matricNumber!))
    ).rejects.toThrow(/deadline has passed/i);
  });

  it('sanitizes XSS payloads from biography and manifesto fields and prevents IDOR & internal note leaks', async () => {
    const { engine } = setupClaimedEngine();
    const stu = engine.authenticateStudentOrCandidate('candidate', 'ENG/2022/CPE/024', 'esther.adebisi@nuesa.edu.ng');
    const otherStu = engine.authenticateStudentOrCandidate('candidate', 'ENG/2021/CVE/021', 'babatunde.ajayi@nuesa.edu.ng');
    const candOfficer = engine.authenticateAdmin('candidates@nuesa.edu.ng', 'CommitteePass#2026');

    const submitted = await engine.upsertCandidateApplication(stu.id, {
      ...sampleApplication(stu.matricNumber!),
      biography: 'Engineering scholar <script>alert("xss")</script> focused on power systems and lab mentorship.',
      manifestoFull:
        'Clean manifesto text <iframe src="javascript:alert(1)"></iframe> plus javascript:void(0) over eighty characters of real engineering commitments for all students.',
    });

    expect(submitted.biography).not.toContain('<script>');
    expect(submitted.biography).not.toContain('alert("xss")');
    expect(submitted.manifestoFull).not.toContain('<iframe');
    expect(submitted.manifestoFull.toLowerCase()).not.toContain('javascript:');

    // IDOR: another candidate CANNOT view or withdraw someone else's private application
    expect(() => engine.getCandidateApplicationDetailForStudent(otherStu.id, submitted.id)).toThrow(/forbidden/i);
    expect(() => engine.withdrawCandidateApplication(otherStu.id, submitted.id)).toThrow(/forbidden/i);

    // Internal note added by officer must NEVER appear in candidate-facing response
    engine.addInternalReviewNote(candOfficer, submitted.id, 'CONFIDENTIAL_INTERNAL_SCREENING_NOTE_99');
    const candidateView = engine.getCandidateApplicationDetailForStudent(stu.id, submitted.id);
    const serialized = JSON.stringify(candidateView);
    expect(serialized).not.toContain('CONFIDENTIAL_INTERNAL_SCREENING_NOTE_99');

    // Authorized officer DOES see the internal note
    const adminView = engine.getAdminApplicationDetail(candOfficer, submitted.id);
    expect(JSON.stringify(adminView)).toContain('CONFIDENTIAL_INTERNAL_SCREENING_NOTE_99');
  });

  it('enforces least-privilege RBAC, correction revisions, separate approval vs publication, and immutable lock snapshots', async () => {
    const { engine, chair, regOfficer, techOfficer, resultsOfficer } = setupClaimedEngine();
    const candOfficer = engine.authenticateAdmin('candidates@nuesa.edu.ng', 'CommitteePass#2026');
    const stu = engine.authenticateStudentOrCandidate('candidate', 'ENG/2022/CPE/024', 'esther.adebisi@nuesa.edu.ng');

    const app = await engine.upsertCandidateApplication(stu.id, sampleApplication(stu.matricNumber!));

    // Technical & Results officers cannot view or approve candidate applications
    expect(() => engine.getAdminApplications(techOfficer, 'elec_2026')).toThrow(/forbidden/i);
    expect(() => engine.getAdminApplications(resultsOfficer, 'elec_2026')).toThrow(/forbidden/i);
    await expect(
      engine.reviewCandidateApplication(techOfficer, app.id, { action: 'approved', reason: 'ok', overrideLock: false })
    ).rejects.toThrow(/forbidden/i);

    // Registration Officer (scoped to CPE) can view & flag completeness, but CANNOT approve
    const flagged = engine.flagApplicationCompleteness(regOfficer, app.id, {
      flagged: true,
      note: 'Verify passport photo background contrast.',
    });
    expect(flagged.completenessFlagged).toBe(true);
    await expect(
      engine.reviewCandidateApplication(regOfficer, app.id, { action: 'approved', reason: 'ok', overrideLock: false })
    ).rejects.toThrow(/forbidden/i);

    // Rejection requires written reason
    await expect(
      engine.reviewCandidateApplication(candOfficer, app.id, { action: 'rejected', reason: '', overrideLock: false })
    ).rejects.toThrow(/written reason/i);

    // Request corrections -> controlled revision preserves v1 and creates v2
    await engine.reviewCandidateApplication(candOfficer, app.id, {
      action: 'request_correction',
      reason: 'Expand your departmental development section.',
      overrideLock: false,
    });
    const revised = await engine.upsertCandidateApplication(stu.id, {
      ...sampleApplication(stu.matricNumber!),
      applicationId: app.id,
      revisionSummary: 'Expanded departmental development commitments.',
    });
    expect(revised.revisionCount).toBe(2);
    expect(revised.revisions?.length).toBe(2);

    // Approve candidate -> stays UNPUBLISHED by default (separate operation!)
    const approved = await engine.reviewCandidateApplication(candOfficer, app.id, {
      action: 'approved',
      reason: 'All eligibility and revision checks cleared.',
      overrideLock: false,
    });
    expect(approved.status).toBe('approved');
    expect(approved.isPublished).toBe(false);

    // Approved-but-unpublished candidate does NOT appear on Phase 2 public directory
    expect(engine.getPublicCandidates({ electionId: 'elec_2026' }).some((c) => c.displayName === 'Esther Adebisi')).toBe(
      false
    );

    // Explicit publication immediately adds candidate to Phase 2 public directory
    const published = await engine.publishCandidateApplication(candOfficer, app.id, { published: true });
    expect(published.isPublished).toBe(true);
    expect(engine.getPublicCandidates({ electionId: 'elec_2026' }).some((c) => c.displayName === 'Esther Adebisi')).toBe(
      true
    );

    // Locking records an immutable SHA-256 snapshot and generates audit log
    engine.setCandidateListLocked(chair, 'elec_2026', true, 'Ratified by IEC.');
    const preview = engine.getCandidateLockPreview(chair, 'elec_2026');
    expect(preview.candidateListLocked).toBe(true);
    expect(preview.snapshots.length).toBe(1);
    expect(preview.snapshots[0].snapshotHash.length).toBe(64);
    expect(preview.snapshots[0].totalPublished).toBe(11);

    // Audit & notification records were generated
    const logs = engine.getAdminAuditLogs(chair);
    expect(logs.some((l) => l.action === 'candidate.published')).toBe(true);
    expect(logs.some((l) => l.action === 'candidates.list_locked')).toBe(true);
    const stuNotifs = engine.getNotifications(stu);
    expect(stuNotifs.some((n) => n.eventType === 'candidate_list_published')).toBe(true);
  });
});

describe('Phase 5 — Facial Verification, Secure Voting Credentials & Election-Day Auth', () => {
  it('blocks non-accredited students, enforces fail-closed unconfigured provider, handles liveness/mismatch failures, cooldowns, and IDOR', async () => {
    const { engine } = setupClaimedEngine();
    const s9 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng');
    const s10 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CHE/010', 'emeka.nwankwo@nuesa.edu.ng');

    // Non-accredited student cannot start facial verification
    await expect(
      engine.createFacialVerificationSession(s9.id, {
        electionId: 'elec_2026',
        purpose: 'enrollment',
        privacyNoticeAcknowledged: true,
      })
    ).rejects.toThrow(/accreditation is required/i);

    // Register-only accreditation opens verification gate WITHOUT issuing a voting credential
    await engine.registerStudentAccreditationOnly(s9.id, 'elec_2026');
    const stateBeforeBio = engine.getStudentPhase5VerificationState(s9.id, 'elec_2026');
    expect(stateBeforeBio.eligibilityGate.allowed).toBe(true);
    expect(stateBeforeBio.credential.hasActive).toBe(false);
    expect(stateBeforeBio.credential.canIssue).toBe(false);

    // Credential issuance blocked before facial verification succeeds
    await expect(
      engine.issueVotingCredential(s9.id, {
        electionId: 'elec_2026',
        idempotencyKey: 'premature-cred-key-1',
      })
    ).rejects.toThrow(/facial identity verification/i);

    // Create enrollment session; verify cross-student IDOR is rejected
    const sess1 = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    expect(sess1.status).toBe('created');
    await expect(
      engine.submitFacialVerificationCapture(s10.id, {
        sessionId: sess1.sessionId,
        captureToken: 'LIVE_IDOR_ATTACK',
      })
    ).rejects.toThrow(/not authorized/i);

    // Liveness failure is rejected and recorded
    const fail1 = await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: sess1.sessionId,
      captureToken: 'FAIL_LIVENESS_PRINT',
    });
    expect(fail1.overallStatus).toBe('failed');
    expect(fail1.failureCategory).toBe('liveness_check_failed');

    // Repeated failures trigger temporary cooldown (maxBiometricRetries defaults to 3)
    const sess2 = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: sess2.sessionId,
      captureToken: 'FAIL_LIVENESS_SCREEN',
    });
    const sess3 = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: sess3.sessionId,
      captureToken: 'FAIL_LIVENESS_REPLAY',
    });

    await expect(
      engine.createFacialVerificationSession(s9.id, {
        electionId: 'elec_2026',
        purpose: 'enrollment',
        privacyNoticeAcknowledged: true,
      })
    ).rejects.toThrow(/cooldown/i);

    // Fail-closed UnconfiguredBiometricProvider returns provider_unavailable (never silent mock pass)
    const strictEngine = new ElectionEngine({ biometricProvider: new UnconfiguredBiometricProvider() });
    const strictStu = strictEngine.authenticateStudentOrCandidate(
      'student',
      'ENG/2023/CVE/009',
      'zainab.lawal@nuesa.edu.ng'
    );
    await strictEngine.registerStudentAccreditationOnly(strictStu.id, 'elec_2026');
    const unavailSess = await strictEngine.createFacialVerificationSession(strictStu.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    expect(unavailSess.status).toBe('provider_unavailable');
  });

  it('issues unbiased CSPRNG hashed credentials once, blocks duplicates, never leaks plaintext or biometric tokens, and supports verified recovery revoking old credentials', async () => {
    const { engine, chair } = setupClaimedEngine();
    const s9 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng');

    await engine.registerStudentAccreditationOnly(s9.id, 'elec_2026');
    const enrollSess = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    const enrollRes = await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: enrollSess.sessionId,
      captureToken: 'LIVE_ENROLL_S9',
    });
    expect(enrollRes.overallStatus).toBe('verified');

    // Biometric reference token is NEVER exposed in student state response
    const stuStateJson = JSON.stringify(engine.getStudentPhase5VerificationState(s9.id, 'elec_2026'));
    expect(stuStateJson).not.toContain('bio_sbx_');
    expect(stuStateJson).not.toContain('providerReferenceToken');

    // Issue unique 16-char (80-bit) CSPRNG voting credential
    const issued = await engine.issueVotingCredential(s9.id, {
      electionId: 'elec_2026',
      idempotencyKey: 'idem-issue-s9-001',
    });
    expect(issued.votingAccessCredential).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){3}$/);
    expect(issued.votingAccessCredential).not.toContain('009');
    expect(issued.votingAccessCredential).not.toContain('CVE');
    expect(issued.credential.status).toBe('active');

    // Duplicate issuance & idempotency replay both blocked
    await expect(
      engine.issueVotingCredential(s9.id, {
        electionId: 'elec_2026',
        idempotencyKey: 'idem-issue-s9-001',
      })
    ).rejects.toThrow(/duplicate/i);
    await expect(
      engine.issueVotingCredential(s9.id, {
        electionId: 'elec_2026',
        idempotencyKey: 'idem-issue-s9-002',
      })
    ).rejects.toThrow(/already exists/i);

    // Plaintext credential NEVER stored in credential snapshot, audit logs, notifications, or admin dashboard
    const snapshot = engine.getCredentialStorageSnapshotForAudit('elec_2026');
    const uniqueHashes = new Set(snapshot.map((x) => x.codeHash));
    expect(uniqueHashes.size).toBe(snapshot.length);
    expect(JSON.stringify(snapshot)).not.toContain(issued.votingAccessCredential);
    expect(JSON.stringify(engine.getAdminAuditLogs(chair))).not.toContain(issued.votingAccessCredential);
    expect(JSON.stringify(engine.getNotifications(s9))).not.toContain(issued.votingAccessCredential);
    expect(JSON.stringify(engine.getAdminVerificationDashboard(chair, 'elec_2026'))).not.toContain(
      issued.votingAccessCredential
    );

    // Credential recovery WITHOUT fresh identity re-verification is rejected
    await expect(
      engine.recoverStudentVotingCredential(s9.id, {
        electionId: 'elec_2026',
        confirmRevokePrevious: true,
        reason: 'Lost my saved credential sheet',
        idempotencyKey: 'idem-rec-unverified',
      })
    ).rejects.toThrow(/re-verification is required/i);

    // Face mismatch during recovery re-verification is rejected
    const recFailSess = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'credential_recovery',
      privacyNoticeAcknowledged: true,
    });
    const mismatchRes = await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: recFailSess.sessionId,
      captureToken: 'FAIL_MISMATCH_RECOVERY',
    });
    expect(mismatchRes.overallStatus).toBe('failed');
    expect(mismatchRes.matchOutcome).toBe('mismatch');

    // Fresh passed 1:1 re-verification enables recovery and permanently revokes old credential
    const recOkSess = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'credential_recovery',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: recOkSess.sessionId,
      captureToken: 'LIVE_RECOVERY_MATCH_S9',
    });

    const recovered = await engine.recoverStudentVotingCredential(s9.id, {
      electionId: 'elec_2026',
      verificationSessionId: recOkSess.sessionId,
      confirmRevokePrevious: true,
      reason: 'Switched smartphone before voting day',
      idempotencyKey: 'idem-rec-ok-001',
    });
    expect(recovered.previousPublicCredentialId).toBe(issued.credential.publicCredentialId);
    expect(recovered.votingAccessCredential).not.toBe(issued.votingAccessCredential);

    // Strictly ONE active credential per student per election
    const stateAfterRec = engine.getStudentPhase5VerificationState(s9.id, 'elec_2026');
    const activeCount = stateAfterRec.credential.history.filter((c) => c.status === 'active').length;
    const revokedCount = stateAfterRec.credential.history.filter((c) => c.status === 'revoked').length;
    expect(activeCount).toBe(1);
    expect(revokedCount).toBe(1);
  });

  it('enforces two-stage election-day voter authentication, rejects closed election / revoked creds / mismatch / suspended accreditation, and rejects expired or replayed sessions', async () => {
    const { engine, chair } = setupClaimedEngine();
    const superAdmin = engine.authenticateAdmin('superadmin@nuesa.edu.ng', 'CommitteePass#2026');
    const s9 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng');

    await engine.registerStudentAccreditationOnly(s9.id, 'elec_2026');
    const sess = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: sess.sessionId,
      captureToken: 'LIVE_S9_ENROLL',
    });
    const cred1 = await engine.issueVotingCredential(s9.id, {
      electionId: 'elec_2026',
      idempotencyKey: 'idem-auth-c1',
    });

    // Rotate once so cred1 is revoked
    const recSess = await engine.createFacialVerificationSession(s9.id, {
      electionId: 'elec_2026',
      purpose: 'credential_recovery',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s9.id, {
      sessionId: recSess.sessionId,
      captureToken: 'LIVE_S9_REC',
    });
    const cred2 = await engine.recoverStudentVotingCredential(s9.id, {
      electionId: 'elec_2026',
      verificationSessionId: recSess.sessionId,
      confirmRevokePrevious: true,
      reason: 'Testing revocation check on voting day',
      idempotencyKey: 'idem-auth-c2',
    });

    // Closed election rejected (currently accreditation_open)
    await expect(
      engine.checkVoteDayCredential({
        electionId: 'elec_2026',
        matricNumber: 'ENG/2023/CVE/009',
        votingCredential: cred2.votingAccessCredential,
      })
    ).rejects.toThrow(/authentication is closed/i);

    // Transition election to voting_open
    engine.transitionElectionStatus(chair, 'elec_2026', 'accreditation_closed');
    engine.setCandidateListLocked(chair, 'elec_2026', true);
    engine.transitionElectionStatus(chair, 'elec_2026', 'ready_for_voting');
    engine.transitionElectionStatus(chair, 'elec_2026', 'voting_open');

    // Wrong matric & wrong credential & revoked credential all rejected with generic message
    await expect(
      engine.checkVoteDayCredential({
        electionId: 'elec_2026',
        matricNumber: 'ENG/2099/FAKE/999',
        votingCredential: cred2.votingAccessCredential,
      })
    ).rejects.toThrow(/could not be verified/i);

    await expect(
      engine.checkVoteDayCredential({
        electionId: 'elec_2026',
        matricNumber: 'ENG/2023/CVE/009',
        votingCredential: cred1.votingAccessCredential, // REVOKED!
      })
    ).rejects.toThrow(/could not be verified/i);

    // Valid credential check passes Stage 1 without redeeming credential
    const ch = await engine.checkVoteDayCredential({
      electionId: 'elec_2026',
      matricNumber: 'ENG/2023/CVE/009',
      votingCredential: cred2.votingAccessCredential,
    });
    expect(ch.requiresFacialVerification).toBe(true);

    // Failed fresh facial verification denies Stage 2
    await expect(
      engine.completeVoteDayAuthentication({
        challengeId: ch.challengeId,
        captureToken: 'FAIL_MISMATCH_DAY',
      })
    ).rejects.toThrow(/facial verification failed/i);

    // Provider unavailable denies Stage 2
    await expect(
      engine.completeVoteDayAuthentication({
        challengeId: ch.challengeId,
        captureToken: 'FAIL_UNAVAILABLE_DAY',
      })
    ).rejects.toThrow(/unavailable/i);

    // Successful fresh facial check creates short-lived voting auth session (no ballot submitted!)
    const { sessionToken, session } = await engine.completeVoteDayAuthentication({
      challengeId: ch.challengeId,
      captureToken: 'LIVE_VOTE_MATCH_OK',
    });
    expect(session.phase6HandoffReady).toBe(true);
    expect(session.ballotSubmissionEnabled).toBe(false);

    // Replaying the already-used one-time challenge is rejected
    await expect(
      engine.completeVoteDayAuthentication({
        challengeId: ch.challengeId,
        captureToken: 'LIVE_REPLAY',
      })
    ).rejects.toThrow(/already been used/i);

    // Session validates while active and credential remains unredeemed ('active')
    const validated = engine.validateVoteAuthSession(sessionToken);
    expect(validated.matricNumber).toBe('ENG/2023/CVE/009');
    expect(
      engine.getStudentPhase5VerificationState(s9.id, 'elec_2026').credential.active?.status
    ).toBe('active');

    // Suspending accreditation immediately invalidates live voting auth session & blocks re-auth
    engine.adminSetAccreditationStatus(
      superAdmin,
      'elec_2026',
      s9.id,
      'suspended',
      'Investigating reported identity discrepancy'
    );
    expect(() => engine.validateVoteAuthSession(sessionToken)).toThrow(/invalidated/i);
    await expect(
      engine.checkVoteDayCredential({
        electionId: 'elec_2026',
        matricNumber: 'ENG/2023/CVE/009',
        votingCredential: cred2.votingAccessCredential,
      })
    ).rejects.toThrow(/could not be verified/i);

    // Reinstate, establish fresh session, fast-forward clock past 15-min TTL -> expired rejected
    engine.adminSetAccreditationStatus(
      superAdmin,
      'elec_2026',
      s9.id,
      'accredited',
      'Cleared after committee identity check'
    );
    const ch2 = await engine.checkVoteDayCredential({
      electionId: 'elec_2026',
      matricNumber: 'ENG/2023/CVE/009',
      votingCredential: cred2.votingAccessCredential,
    });
    const { sessionToken: token2 } = await engine.completeVoteDayAuthentication({
      challengeId: ch2.challengeId,
      captureToken: 'LIVE_VOTE_MATCH_2',
    });
    const later = new Date(Date.now() + 20 * 60 * 1000);
    engine.setNowProvider(() => later);
    expect(() => engine.validateVoteAuthSession(token2)).toThrow(/expired/i);
  });

  it('enforces server-side RBAC on verification dashboard, mandatory audit reasons, and manual review fallback without altering provider outcomes', async () => {
    const { engine, chair, techOfficer, resultsOfficer } = setupClaimedEngine();
    const candOfficer = engine.authenticateAdmin('candidates@nuesa.edu.ng', 'CommitteePass#2026');
    const s10 = engine.authenticateStudentOrCandidate('student', 'ENG/2023/CHE/010', 'emeka.nwankwo@nuesa.edu.ng');

    // Unauthorized officer roles cannot view verification dashboard or manage credentials
    expect(() => engine.getAdminVerificationDashboard(resultsOfficer, 'elec_2026')).toThrow(/lacks permission|not permitted/i);
    expect(() => engine.getAdminVerificationDashboard(candOfficer, 'elec_2026')).toThrow(/lacks permission|not permitted/i);
    await expect(
      engine.adminManageCredential(techOfficer, 'elec_2026', 'stu_001', {
        action: 'revoke',
        reason: 'Unauthorized revocation attempt',
      })
    ).rejects.toThrow(/lacks permission|not permitted/i);

    // Student submits manual verification review fallback after a failed check
    await engine.registerStudentAccreditationOnly(s10.id, 'elec_2026');
    const sess = await engine.createFacialVerificationSession(s10.id, {
      electionId: 'elec_2026',
      purpose: 'enrollment',
      privacyNoticeAcknowledged: true,
    });
    await engine.submitFacialVerificationCapture(s10.id, {
      sessionId: sess.sessionId,
      captureToken: 'FAIL_LIVENESS_LIGHTING',
    });
    const review = await engine.requestManualVerificationReview(s10.id, {
      electionId: 'elec_2026',
      reason: 'Front camera is cracked and cannot capture clear lighting.',
    });

    // Technical officer approves manual review with documented reason
    const resolved = await engine.adminResolveManualVerificationReview(techOfficer, review.id, {
      decision: 'approved',
      reason: 'Verified student ID card and faculty register record in person at IEC desk.',
    });
    expect(resolved.status).toBe('approved');

    // Original immutable provider failure remains intact in student history
    const state = engine.getStudentPhase5VerificationState(s10.id, 'elec_2026');
    expect(state.verification.history[0]?.overallStatus).toBe('failed');
    expect(state.verification.manualReviewApproved).toBe(true);
    expect(state.credential.canIssue).toBe(true);

    // Student can now issue voting credential after manual review approval
    const issued = await engine.issueVotingCredential(s10.id, {
      electionId: 'elec_2026',
      idempotencyKey: 'idem-manual-s10',
    });
    expect(issued.credential.status).toBe('active');

    // Chairperson suspends and reinstates credential with mandatory audit reason
    await expect(
      engine.adminManageCredential(chair, 'elec_2026', s10.id, { action: 'suspend', reason: 'short' })
    ).rejects.toThrow(/reason/i);
    const susp = await engine.adminManageCredential(chair, 'elec_2026', s10.id, {
      action: 'suspend',
      reason: 'Temporary hold pending device verification.',
    });
    expect(susp.credentialStatus).toBe('suspended');
    const reinstated = await engine.adminManageCredential(chair, 'elec_2026', s10.id, {
      action: 'reinstate',
      reason: 'Hold lifted after confirming student identity.',
    });
    expect(reinstated.credentialStatus).toBe('active');

    // Dashboard exposes aggregated dept & level breakdown with zero biometric refs
    const dash = engine.getAdminVerificationDashboard(chair, 'elec_2026');
    expect(dash.byDepartment.length).toBe(5);
    expect(dash.byLevel.length).toBe(5);
    expect(dash.providerEvaluationMatrix.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(dash)).not.toContain('providerReferenceToken');
    expect(JSON.stringify(dash)).not.toContain(issued.votingAccessCredential);
  });
});

describe('VOTING_CODE_PEPPER Fail-Closed Security', () => {
  it('allows unrelated modules to run without VOTING_CODE_PEPPER and seeds zero voting credentials', async () => {
    delete process.env.VOTING_CODE_PEPPER;

    const engine = new ElectionEngine();
    expect(engine.getIntegrationStatus().votingCodePepperConfigured).toBe(false);

    // Public pages & candidates directory remain fully operational
    const publicOverview = engine.getPublicOverview();
    expect(publicOverview.elections.some((e) => e.id === 'elec_2026')).toBe(true);
    expect(engine.getPublicCandidates({ electionId: 'elec_2026' }).length).toBe(10);

    // Admin bootstrap claim, login, and student register management work without pepper
    engine.claimAdminPasscode('CommitteePass#2026');
    const superAdmin = engine.authenticateAdmin('superadmin@nuesa.edu.ng', 'CommitteePass#2026');
    const chair = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');

    const csv = [
      'full_name,matric_number,department_code,academic_level,email,phone',
      'No Pepper Student,ENG/2025/EEE/202,EEE,100,nopepper@nuesa.edu.ng,+2348099999901',
    ].join('\n');
    const preview = engine.previewStudentCsv(superAdmin, csv);
    expect(preview.validCount).toBe(1);

    // Zero voting credentials were generated during startup seeding
    const dash = engine.getAdminVerificationDashboard(chair, 'elec_2026');
    expect(dash.votingCodePepperConfigured).toBe(false);
    expect(dash.metrics.activeCredentials).toBe(0);

    // Candidate registration lookup / student register-only accreditation continue working
    const student = engine.authenticateStudentOrCandidate(
      'student',
      'ENG/2023/CHE/010',
      'emeka.nwankwo@nuesa.edu.ng'
    );
    const regOnly = await engine.registerStudentAccreditationOnly(student.id, 'elec_2026');
    expect(regOnly.accreditationStatus).toBe('accredited');

    const state = engine.getStudentPhase5VerificationState(student.id, 'elec_2026');
    expect(state.credential.serviceConfigured).toBe(false);
    expect(state.credential.canIssue).toBe(false);
    expect(state.credential.hasActive).toBe(false);
  });

  it('rejects short or placeholder VOTING_CODE_PEPPER values and fails closed with HTTP 503 on all credential operations', async () => {
    for (const invalidPepper of [undefined, '', 'short-pepper', 'CHANGE_ME_CHANGE_ME_CHANGE_ME_1234', 'MY_VOTING_CODE_PEPPER_PLACEHOLDER_99']) {
      if (invalidPepper === undefined) {
        delete process.env.VOTING_CODE_PEPPER;
      } else {
        process.env.VOTING_CODE_PEPPER = invalidPepper;
      }

      const engine = new ElectionEngine();
      engine.claimAdminPasscode('CommitteePass#2026');
      const chair = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');
      const regOfficer = engine.authenticateAdmin('registration@nuesa.edu.ng', 'CommitteePass#2026');
      const student = engine.authenticateStudentOrCandidate(
        'student',
        'ENG/2023/CHE/010',
        'emeka.nwankwo@nuesa.edu.ng'
      );

      expect(engine.getIntegrationStatus().votingCodePepperConfigured).toBe(false);

      await expect(
        engine.issueVotingCredential(student.id, {
          electionId: 'elec_2026',
          idempotencyKey: 'fail-closed-issue',
        })
      ).rejects.toMatchObject({
        name: 'MissingPepperConfigError',
        statusCode: 503,
        code: 'VOTING_CODE_PEPPER_UNCONFIGURED',
      });

      await expect(
        engine.completeStudentAccreditation({
          studentId: student.id,
          electionId: 'elec_2026',
          ndpaConsentAccepted: true,
          livenessCaptureToken: 'LIVE_OK',
          deviceLabel: 'Test Device',
          deviceFingerprint: 'fp-test-1',
        })
      ).rejects.toBeInstanceOf(MissingPepperConfigError);

      await expect(
        engine.recoverStudentVotingCredential(student.id, {
          electionId: 'elec_2026',
          confirmRevokePrevious: true,
          reason: 'Lost credential on previous browser session.',
          idempotencyKey: 'fail-closed-recover',
        })
      ).rejects.toBeInstanceOf(MissingPepperConfigError);

      await expect(
        engine.recoverVotingCode(regOfficer, {
          electionId: 'elec_2026',
          studentId: 'stu_001',
          reason: 'Student requested credential reset.',
        })
      ).rejects.toBeInstanceOf(MissingPepperConfigError);

      await expect(
        engine.checkVoteDayCredential({
          electionId: 'elec_2026',
          matricNumber: 'ENG/2021/CPE/001',
          votingCredential: 'DV-TEST-TEST-TEST-TEST',
        })
      ).rejects.toBeInstanceOf(MissingPepperConfigError);

      expect(engine.getAdminVerificationDashboard(chair, 'elec_2026').metrics.activeCredentials).toBe(0);
    }
  });

  it('never exposes VOTING_CODE_PEPPER in API payloads and redacts accidental occurrences from logs', () => {
    const runtimePepper = crypto.randomBytes(32).toString('hex');
    process.env.VOTING_CODE_PEPPER = runtimePepper;

    const engine = new ElectionEngine();
    engine.claimAdminPasscode('CommitteePass#2026');
    const chair = engine.authenticateAdmin('chairperson@nuesa.edu.ng', 'CommitteePass#2026');

    const integration = engine.getIntegrationStatus();
    expect(integration.votingCodePepperConfigured).toBe(true);
    expect(JSON.stringify(integration)).not.toContain(runtimePepper);

    const state = engine.getStudentPhase5VerificationState('stu_001', 'elec_2026');
    expect(state.credential.serviceConfigured).toBe(true);
    expect(JSON.stringify(state)).not.toContain(runtimePepper);

    const dash = engine.getAdminVerificationDashboard(chair, 'elec_2026');
    expect(dash.votingCodePepperConfigured).toBe(true);
    expect(JSON.stringify(dash)).not.toContain(runtimePepper);

    const scrubbed = scrubCredentialFromText(`Debug dump leaked ${runtimePepper} in text`);
    expect(scrubbed).not.toContain(runtimePepper);
  });

  it('allows students and candidates to sign up with any valid email domain and blocks duplicates', () => {
    delete process.env.VOTING_CODE_PEPPER;
    const engine = new ElectionEngine();

    const gmailUser = engine.registerStudentOrCandidate('student', {
      fullName: 'Adaeze Okonkwo',
      matricNumber: 'ENG/2025/CPE/501',
      email: 'adaeze.okonkwo@gmail.com',
      departmentId: 'dept_cpe',
      academicLevel: 200,
      phone: '+2348012345678',
    });
    expect(gmailUser.email).toBe('adaeze.okonkwo@gmail.com');
    expect(gmailUser.matricNumber).toBe('ENG/2025/CPE/501');

    // Subsequent sign-in with the same Gmail address succeeds
    const signedIn = engine.authenticateStudentOrCandidate(
      'student',
      'ENG/2025/CPE/501',
      'adaeze.okonkwo@gmail.com'
    );
    expect(signedIn.id).toBe(gmailUser.id);

    // Custom / Yahoo / Outlook domains also work for candidate sign-up
    const customUser = engine.registerStudentOrCandidate('candidate', {
      fullName: 'Musa Ibrahim',
      matricNumber: 'ENG/2024/EEE/502',
      email: 'musa@custom-domain.org',
      departmentId: 'EEE',
      academicLevel: 400,
    });
    expect(customUser.email).toBe('musa@custom-domain.org');

    // Duplicate email or matriculation number is rejected with 409
    expect(() =>
      engine.registerStudentOrCandidate('student', {
        fullName: 'Duplicate Email',
        matricNumber: 'ENG/2025/CPE/503',
        email: 'ADAEZE.OKONKWO@GMAIL.COM',
        departmentId: 'dept_cpe',
        academicLevel: 200,
      })
    ).toThrow(/already exists/i);

    expect(() =>
      engine.registerStudentOrCandidate('student', {
        fullName: 'Duplicate Matric',
        matricNumber: 'ENG/2025/CPE/501',
        email: 'another@yahoo.com',
        departmentId: 'dept_cpe',
        academicLevel: 200,
      })
    ).toThrow(/already exists/i);
  });
});


