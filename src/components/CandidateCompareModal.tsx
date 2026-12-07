import { ArrowRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { ManifestoSections, PublicCandidateProfile } from '../shared/types.ts';
import { CandidatePortrait } from './Brand.tsx';

interface CandidateCompareModalProps {
  candidates: PublicCandidateProfile[];
  onClose: () => void;
  onRemove: (candidateId: string) => void;
  onViewProfile: (candidateId: string) => void;
}

const COMPARE_SECTIONS: Array<{ key: keyof ManifestoSections; label: string }> = [
  { key: 'vision', label: 'Vision' },
  { key: 'mission', label: 'Mission' },
  { key: 'mainObjectives', label: 'Main Objectives' },
  { key: 'proposedInitiatives', label: 'Proposed Initiatives' },
  { key: 'academics', label: 'Academic Development' },
  { key: 'departmentalDevelopment', label: 'Departmental Development' },
  { key: 'implementationStrategy', label: 'Implementation Strategy' },
];

export function CandidateCompareModal({
  candidates,
  onClose,
  onRemove,
  onViewProfile,
}: CandidateCompareModalProps) {
  const [detailedMap, setDetailedMap] = useState<Record<string, PublicCandidateProfile>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const missing = candidates.filter((c) => !detailedMap[c.id]);
    if (missing.length === 0) return;

    setLoading(true);
    Promise.all(
      missing.map((c) =>
        apiFetch<{ candidate: PublicCandidateProfile | null }>(
          `/api/public/candidates/${encodeURIComponent(c.id)}`
        )
          .then((res) => (res.candidate ? ([c.id, res.candidate] as const) : null))
          .catch(() => null)
      )
    )
      .then((entries) => {
        if (!active) return;
        setDetailedMap((prev) => {
          const next = { ...prev };
          for (const entry of entries) {
            if (entry) next[entry[0]] = entry[1];
          }
          return next;
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [candidates, detailedMap]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const resolved = candidates.map((c) => detailedMap[c.id] ?? c);
  const positionTitle = resolved[0]?.positionTitle ?? 'Selected Position';

  const visibleSections = COMPARE_SECTIONS.filter((sec) =>
    resolved.some((c) => Boolean(c.manifestoSections?.[sec.key]?.trim()))
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Compare candidates for ${positionTitle}`}
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-6"
    >
      <div className="bg-white border border-[#E5E5E2] rounded-lg w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-5 py-4 border-b border-[#E5E5E2] flex items-center justify-between gap-4 bg-[#F7F7F5]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#E7742B]">
              Side-by-Side Candidate Comparison
            </p>
            <h2 className="text-lg font-bold text-[#242424]">
              {positionTitle} ({resolved.length} Candidates)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison"
            className="p-2 text-[#5C5C58] hover:text-[#242424] border border-[#E5E5E2] bg-white rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Comparison Table */}
        <div className="flex-1 overflow-auto p-4 sm:p-6">
          {loading && (
            <p className="text-xs text-[#5C5C58] mb-3">Loading full manifesto sections…</p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E5E2] align-top">
                  <th className="w-40 p-3 text-[11px] uppercase tracking-wide font-semibold text-[#5C5C58] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                    Candidate
                  </th>
                  {resolved.map((cand) => (
                    <th key={cand.id} className="p-3 border-r last:border-r-0 border-[#E5E5E2] min-w-[200px]">
                      <div className="space-y-3">
                        <div className="relative max-w-[160px]">
                          <CandidatePortrait
                            name={cand.displayName}
                            departmentCode={cand.departmentCode}
                            photoUrl={cand.photoUrl}
                          />
                          {resolved.length > 2 && (
                            <button
                              type="button"
                              onClick={() => onRemove(cand.id)}
                              aria-label={`Remove ${cand.displayName}`}
                              className="absolute top-1.5 right-1.5 p-1 bg-white/95 border border-[#E5E5E2] rounded text-[#5C5C58] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-[#242424]">{cand.displayName}</p>
                          <p className="text-[11px] text-[#5C5C58] font-normal">
                            {cand.departmentCode}
                            {cand.academicLevel ? ` · ${cand.academicLevel}L` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onViewProfile(cand.id);
                          }}
                          className="text-[11px] font-semibold text-[#E7742B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          Full Profile
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E2]">
                <tr className="align-top">
                  <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                    Department
                  </td>
                  {resolved.map((c) => (
                    <td key={c.id} className="p-3 text-[#242424] border-r last:border-r-0 border-[#E5E5E2]">
                      {c.departmentName}
                    </td>
                  ))}
                </tr>

                {resolved.some((c) => c.campaignStatement?.trim()) && (
                  <tr className="align-top">
                    <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                      Campaign Slogan
                    </td>
                    {resolved.map((c) => (
                      <td
                        key={c.id}
                        className="p-3 italic text-[#242424] border-r last:border-r-0 border-[#E5E5E2]"
                      >
                        {c.campaignStatement?.trim() ? `“${c.campaignStatement}”` : '—'}
                      </td>
                    ))}
                  </tr>
                )}

                <tr className="align-top">
                  <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                    Biography
                  </td>
                  {resolved.map((c) => (
                    <td
                      key={c.id}
                      className="p-3 text-[#5C5C58] leading-relaxed border-r last:border-r-0 border-[#E5E5E2]"
                    >
                      {c.shortBiography || '—'}
                    </td>
                  ))}
                </tr>

                <tr className="align-top">
                  <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                    Manifesto Intro
                  </td>
                  {resolved.map((c) => (
                    <td
                      key={c.id}
                      className="p-3 text-[#242424] leading-relaxed border-r last:border-r-0 border-[#E5E5E2]"
                    >
                      {c.manifestoIntro || '—'}
                    </td>
                  ))}
                </tr>

                {visibleSections.map((sec) => (
                  <tr key={sec.key} className="align-top">
                    <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                      {sec.label}
                    </td>
                    {resolved.map((c) => (
                      <td
                        key={c.id}
                        className="p-3 text-[#242424] leading-relaxed whitespace-pre-line border-r last:border-r-0 border-[#E5E5E2]"
                      >
                        {c.manifestoSections?.[sec.key]?.trim() || '—'}
                      </td>
                    ))}
                  </tr>
                ))}

                {resolved.some((c) => c.leadershipExperience?.trim()) && (
                  <tr className="align-top">
                    <td className="p-3 font-semibold text-[#242424] bg-[#F7F7F5] border-r border-[#E5E5E2]">
                      Leadership Experience
                    </td>
                    {resolved.map((c) => (
                      <td
                        key={c.id}
                        className="p-3 text-[#5C5C58] leading-relaxed whitespace-pre-line border-r last:border-r-0 border-[#E5E5E2]"
                      >
                        {c.leadershipExperience?.trim() || '—'}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#E5E5E2] bg-[#F7F7F5] flex items-center justify-between text-xs text-[#5C5C58]">
          <span>Press Esc or Close to return to the directory.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
          >
            Close Comparison
          </button>
        </div>
      </div>
    </div>
  );
}
