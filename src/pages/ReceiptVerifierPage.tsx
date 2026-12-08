import { AlertCircle, CheckCircle2, Lock, Search, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import {
  EASE_OUT_EXPO,
  HeroEntrance,
  StaggerGroup,
  StaggerItem,
  TIMINGS,
} from '../components/MotionPrimitives.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type Election,
  type PublicReceiptVerificationResult,
} from '../shared/types.ts';

interface ReceiptVerifierPageProps {
  elections: Election[];
  initialCode?: string;
}

export function ReceiptVerifierPage({ elections, initialCode }: ReceiptVerifierPageProps) {
  const [code, setCode] = useState(initialCode?.toUpperCase() ?? '');
  const [electionId, setElectionId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicReceiptVerificationResult | null>(null);

  const runLookup = useCallback(async (rawCode: string, selectedElectionId: string) => {
    const cleaned = rawCode.trim().toUpperCase().replace(/\s+/g, '');
    setError(null);
    setResult(null);
    if (!cleaned) {
      setError('Please enter your ballot receipt code (for example: DV-RCPT-A1B2C3-D4E5F6).');
      return;
    }
    if (!/^[A-Z0-9-]{6,40}$/.test(cleaned)) {
      setError(
        'Receipt codes contain only letters, numbers, and hyphens (e.g. DV-RCPT-A1B2C3-D4E5F6).'
      );
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({ code: cleaned });
      if (selectedElectionId) params.set('electionId', selectedElectionId);
      const res = await apiFetch<PublicReceiptVerificationResult>(
        `/api/public/receipts/verify?${params.toString()}`
      );
      setResult(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to verify receipt right now. Please try again shortly.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode && initialCode.trim()) {
      const normalized = initialCode.trim().toUpperCase();
      setCode(normalized);
      void runLookup(normalized, '');
    }
  }, [initialCode, runLookup]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runLookup(code, electionId);
  };

  return (
    <div className="bg-editorial-auth min-h-[calc(100vh-140px)]">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 space-y-10">
        <HeroEntrance delay={0} y={14} className="space-y-3 text-center">
          <p className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-nuesa-orange inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            Independent Voter Verification
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-nuesa-charcoal">
            Verify Ballot Receipt
          </h1>
          <p className="text-sm sm:text-base text-nuesa-muted leading-relaxed max-w-xl mx-auto">
            Confirm that your anonymous ballot participation was recorded in the official immutable
            ledger without exposing your identity or candidate selections.
          </p>
        </HeroEntrance>

        {/* Verification Form Card */}
        <HeroEntrance delay={0.08} y={16}>
          <form
            onSubmit={handleSubmit}
            className="editorial-card rounded-[var(--radius-panel)] p-6 sm:p-8 space-y-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={elections.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
                <label
                  htmlFor="receipt-code-input"
                  className="block text-xs font-semibold text-nuesa-charcoal mb-1.5"
                >
                  Ballot Receipt Code
                </label>
                <input
                  id="receipt-code-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={40}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="DV-RCPT-A1B2C3-D4E5F6"
                  className="w-full px-4 min-h-[48px] text-sm font-mono tracking-wider uppercase bg-nuesa-cream/60 border border-nuesa-border rounded-[var(--radius-control)] focus:bg-white focus:border-nuesa-orange transition-colors"
                />
              </div>

              {elections.length > 1 && (
                <div>
                  <label
                    htmlFor="receipt-election-select"
                    className="block text-xs font-semibold text-nuesa-charcoal mb-1.5"
                  >
                    Election (Optional)
                  </label>
                  <select
                    id="receipt-election-select"
                    value={electionId}
                    onChange={(e) => setElectionId(e.target.value)}
                    className="w-full px-3.5 min-h-[48px] text-sm bg-white border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  >
                    <option value="">All Elections</option>
                    {elections.map((el) => (
                      <option key={el.id} value={el.id}>
                        {el.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <p className="text-xs text-nuesa-muted inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0 text-nuesa-muted" />
                Zero personal details or vote choices are ever displayed.
              </p>
              <button
                type="submit"
                disabled={loading}
                className="px-6 min-h-[46px] text-sm font-semibold text-white bg-nuesa-charcoal hover:bg-black active:scale-[0.98] rounded-[var(--radius-control)] inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-150 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Search className="w-4 h-4" />
                {loading ? 'Verifying…' : 'Verify Receipt'}
              </button>
            </div>
          </form>
        </HeroEntrance>

        {/* Validation / Result Reveal */}
        <AnimatePresence mode="wait">
          {error && (
            <motion.div
              key="receipt-error"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: TIMINGS.base, ease: EASE_OUT_EXPO }}
              role="alert"
              className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] rounded-2xl flex items-start gap-3 text-sm text-[#B91C1C]"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <p>{error}</p>
            </motion.div>
          )}

          {result && result.verified && (
            <motion.div
              key="receipt-verified"
              initial={{ opacity: 0, y: 12, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: TIMINGS.base, ease: EASE_OUT_EXPO }}
              role="status"
              className="border border-nuesa-green bg-nuesa-green-tint rounded-[var(--radius-panel)] p-6 sm:p-7 space-y-5 shadow-[var(--shadow-card)]"
            >
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-nuesa-green shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-mono font-semibold uppercase tracking-wider text-[#1E822C]">
                    Recorded in Official Participation Ledger
                  </p>
                  <h2 className="text-xl font-bold text-nuesa-charcoal">Ballot Receipt Verified</h2>
                  <p className="text-xs text-[#1E822C] leading-relaxed">{result.message}</p>
                </div>
              </div>

              <div className="bg-white border border-nuesa-green/30 rounded-xl divide-y divide-nuesa-border text-xs">
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-nuesa-muted">Receipt Code</span>
                  <span className="font-mono font-bold text-nuesa-charcoal tracking-wider">
                    {result.receiptCode}
                  </span>
                </div>
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-nuesa-muted">Election</span>
                  <span className="font-medium text-nuesa-charcoal">
                    {result.electionTitle}
                    {result.academicSession ? ` (${result.academicSession})` : ''}
                  </span>
                </div>
                {result.recordedAt && (
                  <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-nuesa-muted">Recorded Timestamp (Server Time)</span>
                    <span className="font-mono tabular-nums text-nuesa-charcoal">
                      {formatDateTime(result.recordedAt)}
                    </span>
                  </div>
                )}
                {result.electionStatus && (
                  <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-nuesa-muted">Current Election State</span>
                    <span className="font-medium text-nuesa-charcoal">
                      {ELECTION_STATUS_LABELS[result.electionStatus]}
                    </span>
                  </div>
                )}
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-nuesa-muted">Ballot Selections Stored on Receipt</span>
                  <span className="font-mono text-[#1E822C] font-semibold">None (Detached)</span>
                </div>
              </div>

              <p className="text-xs text-[#1E822C] leading-relaxed">{result.secrecyNotice}</p>
            </motion.div>
          )}

          {result && !result.verified && (
            <motion.div
              key="receipt-not-found"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: TIMINGS.base, ease: EASE_OUT_EXPO }}
              role="status"
              className="border border-nuesa-orange/50 bg-nuesa-orange-tint rounded-[var(--radius-panel)] p-6 space-y-2 shadow-[var(--shadow-card)]"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-nuesa-orange shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-nuesa-charcoal">Receipt Code Not Found</h2>
                  <p className="text-xs text-nuesa-muted leading-relaxed">{result.message}</p>
                  <p className="text-xs font-mono text-nuesa-charcoal pt-1">
                    Checked code: <strong>{result.receiptCode}</strong>
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* How Ballot Secrecy Works */}
        <section className="pt-4 space-y-4">
          <h2 className="text-base font-bold text-nuesa-charcoal text-center sm:text-left">
            How DEPT-VOTE Protects Your Secret Ballot
          </h2>
          <StaggerGroup className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            {[
              {
                tag: '01 · SEPARATED LEDGERS',
                title: 'Detached Ballot Box',
                body: 'Participation receipts and cast ballot selections are stored in separate collections with no shared ID or link.',
              },
              {
                tag: '02 · ZERO PUBLIC PII',
                title: 'Identity Never Shown',
                body: 'This verifier never displays your name, matriculation number, email, phone number, or department.',
              },
              {
                tag: '03 · ANTI-COERCION',
                title: 'Choices Stay Private',
                body: 'Because no candidate choice is attached to a receipt code, nobody can compel you to prove who you voted for.',
              },
            ].map((card) => (
              <StaggerItem key={card.tag}>
                <div className="editorial-card p-5 space-y-1.5 h-full">
                  <p className="font-mono text-[11px] font-semibold text-nuesa-orange">
                    {card.tag}
                  </p>
                  <p className="font-semibold text-sm text-nuesa-charcoal">{card.title}</p>
                  <p className="text-nuesa-muted leading-relaxed">{card.body}</p>
                </div>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </section>
      </div>
    </div>
  );
}
