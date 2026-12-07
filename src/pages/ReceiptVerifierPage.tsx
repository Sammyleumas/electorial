import { AlertCircle, CheckCircle2, Lock, Search, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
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

  const runLookup = useCallback(
    async (rawCode: string, selectedElectionId: string) => {
      const cleaned = rawCode.trim().toUpperCase().replace(/\s+/g, '');
      setError(null);
      setResult(null);
      if (!cleaned) {
        setError('Please enter your ballot receipt code (for example: DV-RCPT-A1B2C3-D4E5F6).');
        return;
      }
      if (!/^[A-Z0-9-]{6,40}$/.test(cleaned)) {
        setError('Receipt codes contain only letters, numbers, and hyphens (e.g. DV-RCPT-A1B2C3-D4E5F6).');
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
    },
    []
  );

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
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-10">
      <div className="space-y-2 border-b border-[#E5E5E2] pb-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-[#E7742B] inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" />
          Independent Voter Verification
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#242424]">
          Verify Ballot Receipt
        </h1>
        <p className="text-sm sm:text-base text-[#5C5C58] leading-relaxed">
          Confirm that your anonymous ballot participation was recorded in the official immutable ledger without exposing your identity or candidate selections.
        </p>
      </div>

      {/* Verification Form Card */}
      <form
        onSubmit={handleSubmit}
        className="border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] p-6 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className={elections.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
            <label
              htmlFor="receipt-code-input"
              className="block text-xs font-semibold text-[#242424] mb-1.5"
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
              className="w-full px-3.5 py-2.5 text-sm font-mono tracking-wider uppercase bg-white border border-[#E5E5E2] rounded-md focus:outline-none focus:border-[#242424]"
            />
          </div>

          {elections.length > 1 && (
            <div>
              <label
                htmlFor="receipt-election-select"
                className="block text-xs font-semibold text-[#242424] mb-1.5"
              >
                Election (Optional)
              </label>
              <select
                id="receipt-election-select"
                value={electionId}
                onChange={(e) => setElectionId(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-[#E5E5E2] rounded-md focus:outline-none focus:border-[#242424]"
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
          <p className="text-xs text-[#5C5C58] inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 shrink-0 text-[#5C5C58]" />
            Zero personal details or vote choices are ever displayed.
          </p>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#242424] hover:bg-black rounded-md inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Search className="w-4 h-4" />
            {loading ? 'Verifying…' : 'Verify Receipt'}
          </button>
        </div>
      </form>

      {/* Validation or Rate-Limit Error */}
      {error && (
        <div
          role="alert"
          className="p-4 border border-[#B91C1C]/30 bg-[#FEF2F2] rounded-lg flex items-start gap-3 text-sm text-[#B91C1C]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <p>{error}</p>
        </div>
      )}

      {/* Lookup Result */}
      {result && result.verified && (
        <div
          role="status"
          className="border border-[#25A937] bg-[#F0FDF4] rounded-lg p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[#25A937] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#1E822C]">
                Recorded in Official Participation Ledger
              </p>
              <h2 className="text-lg font-bold text-[#242424]">Ballot Receipt Verified</h2>
              <p className="text-xs text-[#1E822C] leading-relaxed">{result.message}</p>
            </div>
          </div>

          <div className="bg-white border border-[#25A937]/30 rounded-md divide-y divide-[#E5E5E2] text-xs">
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#5C5C58]">Receipt Code</span>
              <span className="font-mono font-bold text-[#242424] tracking-wider">
                {result.receiptCode}
              </span>
            </div>
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#5C5C58]">Election</span>
              <span className="font-medium text-[#242424]">
                {result.electionTitle}
                {result.academicSession ? ` (${result.academicSession})` : ''}
              </span>
            </div>
            {result.recordedAt && (
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#5C5C58]">Recorded Timestamp (Server Time)</span>
                <span className="font-mono tabular-nums text-[#242424]">
                  {formatDateTime(result.recordedAt)}
                </span>
              </div>
            )}
            {result.electionStatus && (
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#5C5C58]">Current Election State</span>
                <span className="font-medium text-[#242424]">
                  {ELECTION_STATUS_LABELS[result.electionStatus]}
                </span>
              </div>
            )}
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#5C5C58]">Ballot Selections Stored on Receipt</span>
              <span className="font-mono text-[#1E822C] font-semibold">None (Detached)</span>
            </div>
          </div>

          <p className="text-xs text-[#1E822C] leading-relaxed">{result.secrecyNotice}</p>
        </div>
      )}

      {result && !result.verified && (
        <div
          role="status"
          className="border border-[#E7742B]/50 bg-[#FFF7F2] rounded-lg p-6 space-y-2"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#E7742B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#242424]">Receipt Code Not Found</h2>
              <p className="text-xs text-[#5C5C58] leading-relaxed">{result.message}</p>
              <p className="text-xs font-mono text-[#242424] pt-1">
                Checked code: <strong>{result.receiptCode}</strong>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* How Ballot Secrecy Works */}
      <section className="border-t border-[#E5E5E2] pt-8 space-y-4">
        <h2 className="text-base font-bold text-[#242424]">How DEPT-VOTE Protects Your Secret Ballot</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="border border-[#E5E5E2] rounded-md p-4 space-y-1.5 bg-white">
            <p className="font-mono text-[11px] font-semibold text-[#E7742B]">01 · SEPARATED LEDGERS</p>
            <p className="font-semibold text-[#242424]">Detached Ballot Box</p>
            <p className="text-[#5C5C58] leading-relaxed">
              Participation receipts and cast ballot selections are stored in separate collections with no shared ID or link.
            </p>
          </div>
          <div className="border border-[#E5E5E2] rounded-md p-4 space-y-1.5 bg-white">
            <p className="font-mono text-[11px] font-semibold text-[#E7742B]">02 · ZERO PUBLIC PII</p>
            <p className="font-semibold text-[#242424]">Identity Never Shown</p>
            <p className="text-[#5C5C58] leading-relaxed">
              This verifier never displays your name, matriculation number, email, phone number, or department.
            </p>
          </div>
          <div className="border border-[#E5E5E2] rounded-md p-4 space-y-1.5 bg-white">
            <p className="font-mono text-[11px] font-semibold text-[#E7742B]">03 · ANTI-COERCION</p>
            <p className="font-semibold text-[#242424]">Choices Stay Private</p>
            <p className="text-[#5C5C58] leading-relaxed">
              Because no candidate choice is attached to a receipt code, nobody can compel you to prove who you voted for.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
