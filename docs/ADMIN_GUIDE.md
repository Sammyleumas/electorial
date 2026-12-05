# DEPT-VOTE — Election Committee Administrator Guide

## 1. Least-Privilege Roles
- **Super Administrator**: System settings, faculty/department governance, admin role management, audit logs.
- **Election Chairperson**: Election creation, scheduling, guarded 11-state transitions, candidate list locking, final results publication.
- **Registration Officer**: Official CSV/Excel student register upload & validation, accreditation review, voting code recovery.
- **Candidate Officer**: Candidate nomination review (approve/reject/disqualify with reasons), electoral position configuration.
- **Technical Officer**: Device recovery approvals, manual biometric identity recovery, security & rate-limit monitoring.
- **Results Officer**: Post-close voter-to-ballot reconciliation, tally verification, PDF/Excel report exports.

## 2. Standard Election Runbook
1. **Prepare Register**: Upload the official student register CSV under *Student Register* and resolve any flagged duplicate matriculation numbers or invalid department codes before committing.
2. **Configure Election & Positions**: Set trusted server-time open/close windows, configure whether abstention is enabled (`allow_abstention`), and create all contested/uncontested positions.
3. **Candidate Nomination & Locking**: Advance election to *Candidate Registration Open*. Review applications with clear written reasons. Once the approval deadline passes, **Lock Candidate List** before voting. Post-lock changes require Chairperson approval and write an audit log entry.
4. **Voter Accreditation**: Advance to *Accreditation Open*. Monitor department/level turnout breakdowns. After closing, no new voting codes can be issued.
5. **Voting Day**: Advance to *Ready for Voting*, then *Voting Open*. Note that candidate standings remain **strictly hidden** from all administrators while voting is active—only aggregate turnout is visible.
6. **Close, Reconcile & Publish**: Advance to *Voting Closed*. The Results Officer reconciles `total_participations` against `total_anonymous_ballots` and computes tallies (note: for uncontested YES/NO races, a candidate is elected only when `YES > NO`; ties do not elect). The Chairperson verifies and clicks **Publish Official Results** to release them to the public website.
