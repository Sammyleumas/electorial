import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LogOut,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  AuthSessionUser,
  Department,
  StudentRegisterImportCommitResult,
  StudentRegisterImportPreview,
  StudentRegisterImportRowStatus,
} from '../shared/types.ts';

interface Props {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
  onDataChanged: () => void;
}

type RowFilter = 'all' | StudentRegisterImportRowStatus;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function downloadTextCsv(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const STATUS_BADGE: Record<StudentRegisterImportRowStatus, string> = {
  valid: 'bg-[#F0FDF4] border-[#25A937]/40 text-[#1E822C]',
  duplicate_existing: 'bg-[#FFFBEB] border-[#D97706]/40 text-[#92400E]',
  duplicate_in_file: 'bg-[#FFF7ED] border-[#E7742B]/40 text-[#C2410C]',
  invalid: 'bg-[#FEF2F2] border-[#B91C1C]/30 text-[#B91C1C]',
};

const STATUS_TEXT: Record<StudentRegisterImportRowStatus, string> = {
  valid: 'Valid',
  duplicate_existing: 'Exists (Skip)',
  duplicate_in_file: 'Duplicate in File',
  invalid: 'Rejected',
};

export function AdminStudentRegisterImportPage({
  user,
  onLogout,
  onNavigate,
  onDataChanged,
}: Props) {
  const canImport = (user.permissions ?? []).includes('import_students');

  const [departments, setDepartments] = useState<Department[]>([]);
  const [supabaseConfigured, setSupabaseConfigured] = useState(false);
  const [normalizedDbReady, setNormalizedDbReady] = useState(false);

  const [fileName, setFileName] = useState('');
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [preview, setPreview] = useState<StudentRegisterImportPreview | null>(null);
  const [commitResult, setCommitResult] = useState<StudentRegisterImportCommitResult | null>(null);

  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canImport) return;
    apiFetch<{
      departments: Department[];
      supabaseConfigured: boolean;
      normalizedDbReady: boolean;
    }>('/api/admin/student-register/departments')
      .then((res) => {
        setDepartments(res.departments ?? []);
        setSupabaseConfigured(Boolean(res.supabaseConfigured));
        setNormalizedDbReady(Boolean(res.normalizedDbReady));
      })
      .catch(() => undefined);
  }, [canImport]);

  const runPreview = async (name: string, base64: string) => {
    setError(null);
    setCommitResult(null);
    setConfirmChecked(false);
    setLoadingPreview(true);
    try {
      const res = await apiFetch<StudentRegisterImportPreview>(
        '/api/admin/student-register/import/preview',
        {
          method: 'POST',
          body: { fileName: name, fileBase64: base64 },
        }
      );
      setPreview(res);
      setRowFilter('all');
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Unable to preview uploaded file.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx')) {
      setError('Unsupported file format. Please select an Excel (.xlsx) or CSV (.csv) file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('File exceeds the 5 MB upload limit.');
      return;
    }
    try {
      const b64 = await fileToBase64(file);
      setFileName(file.name);
      setFileBase64(b64);
      await runPreview(file.name, b64);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCommit = async (sampleLimit: number | null) => {
    if (!fileName || !fileBase64 || !preview) return;
    if (!confirmChecked) {
      setError('Check the confirmation box after reviewing the preview before importing.');
      return;
    }
    setError(null);
    setCommitting(true);
    try {
      const res = await apiFetch<StudentRegisterImportCommitResult>(
        '/api/admin/student-register/import/commit',
        {
          method: 'POST',
          body: {
            fileName,
            fileBase64,
            confirmImport: true,
            sampleLimit: sampleLimit ?? undefined,
          },
        }
      );
      setCommitResult(res);
      setConfirmChecked(false);
      onDataChanged();
      // Refresh preview so already-imported matrics now show as skipped duplicates
      await runPreview(fileName, fileBase64);
      // Re-attach commit result since runPreview clears it
      setCommitResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed. Please review errors and retry.');
    } finally {
      setCommitting(false);
    }
  };

  const handleDownloadInvalidFromPreview = () => {
    if (!preview) return;
    const esc = (v: string) => {
      const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = ['Row Number,Status,Department,Level,Matriculation Number,Student Name,Reasons'];
    for (const r of preview.rows) {
      if (r.valid) continue;
      lines.push(
        [
          String(r.rowNumber),
          r.status,
          r.rawDepartment,
          r.rawLevel,
          r.matricNumber,
          r.fullName,
          r.errors.join(' | '),
        ]
          .map(esc)
          .join(',')
      );
    }
    downloadTextCsv(`invalid-records-${fileName.replace(/\.[^.]+$/, '') || 'register'}.csv`, lines.join('\r\n'));
  };

  const filteredRows = (preview?.rows ?? []).filter((r) =>
    rowFilter === 'all' ? true : r.status === rowFilter
  );

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#242424]">
      <header className="bg-white border-b border-[#E5E5E2] sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <NuesaLogo size={34} />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#242424] truncate">
                Official Student Register Import
              </p>
              <p className="text-[11px] font-mono text-[#5C5C58] truncate">
                /admin/student-register/import · {user.fullName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => onNavigate({ page: 'portal-admin' })}
              className="px-3 py-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Admin Console
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 text-xs font-semibold border border-[#E5E5E2] rounded-md hover:border-[#242424] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6">
        {!canImport ? (
          <div className="bg-white border border-[#E5E5E2] rounded-xl p-8 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 text-[#B91C1C] mx-auto" />
            <h1 className="text-lg font-bold">Import Permission Required</h1>
            <p className="text-sm text-[#5C5C58] max-w-md mx-auto">
              Only authorized administrators with the <code className="font-mono">import_students</code> permission can import the official Faculty of Engineering student register.
            </p>
          </div>
        ) : (
          <>
            {/* Intro & Existing Department Reference */}
            <div className="bg-white border border-[#E5E5E2] rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-[#242424] flex items-center gap-2">
                    <FileSpreadsheet className="w-5 h-5 text-[#E7742B]" />
                    Import Official Faculty Student Register
                  </h1>
                  <p className="text-sm text-[#5C5C58] max-w-2xl">
                    Upload an Excel (<code className="font-mono">.xlsx</code>) or CSV (<code className="font-mono">.csv</code>) register file. Records are mapped strictly to existing departments, checked for duplicate matriculation numbers, and inserted without overwriting existing student data.
                  </p>
                </div>
                <div className="text-xs px-3 py-2 rounded-lg border border-[#E5E5E2] bg-[#F7F7F5] space-y-0.5">
                  <p className="font-semibold text-[#242424]">
                    Database Target: <code className="font-mono">public.dv_students</code>
                  </p>
                  <p className="text-[#5C5C58]">
                    {supabaseConfigured && normalizedDbReady
                      ? 'Supabase normalized table connected (server-side service role).'
                      : supabaseConfigured
                        ? 'Supabase configured; run migration 012 if dv_students is missing.'
                        : 'Local register active (connect Supabase for live dv_students sync).'}
                  </p>
                </div>
              </div>

              {/* Upload Dropzone */}
              <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-[#D4D4D0] hover:border-[#E7742B] bg-[#FAFAF8] rounded-xl p-8 cursor-pointer transition-colors">
                <Upload className="w-7 h-7 text-[#E7742B]" />
                <span className="text-sm font-semibold text-[#242424]">
                  {loadingPreview
                    ? 'Parsing and validating file…'
                    : fileName
                      ? `Selected: ${fileName} (click to choose another file)`
                      : 'Click to upload Excel (.xlsx) or CSV (.csv) student register'}
                </span>
                <span className="text-xs text-[#5C5C58]">
                  Required columns: Department, Level, Matriculation Number, Student Name · Max 5 MB / 5,000 rows
                </span>
                <input
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>

              {departments.length > 0 && (
                <div className="text-xs text-[#5C5C58] pt-1">
                  <span className="font-semibold text-[#242424]">Existing departments in database: </span>
                  {departments.map((d) => `${d.name} (${d.code})`).join(' · ')}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-xl flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Import Success Summary */}
            {commitResult && (
              <div
                role="status"
                className="bg-[#F0FDF4] border border-[#25A937] rounded-xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-[#1E822C] flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5" />
                      Import Completed{commitResult.sampleLimitApplied ? ` (Sample Batch: ${commitResult.sampleLimitApplied})` : ''}
                    </h2>
                    <p className="text-xs text-[#1E822C]">
                      Recorded in audit log (<code className="font-mono">{commitResult.auditLogId}</code>) by{' '}
                      <strong>{commitResult.importedBy}</strong> at{' '}
                      {new Date(commitResult.importedAt).toLocaleString()}.
                    </p>
                  </div>
                  {(commitResult.skippedDuplicatesCount > 0 || commitResult.rejectedCount > 0) && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextCsv(
                          `invalid-records-${commitResult.fileName.replace(/\.[^.]+$/, '')}.csv`,
                          commitResult.invalidReportCsv
                        )
                      }
                      className="px-3.5 py-2 text-xs font-semibold border border-[#1E822C] text-[#1E822C] bg-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Invalid Records Report (.csv)
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
                  <div className="bg-white border border-[#25A937]/30 rounded-lg p-3">
                    <p className="text-[11px] uppercase text-[#5C5C58]">Successfully Imported</p>
                    <p className="text-2xl font-bold font-mono text-[#1E822C]">
                      {commitResult.importedCount}
                    </p>
                  </div>
                  <div className="bg-white border border-[#D97706]/30 rounded-lg p-3">
                    <p className="text-[11px] uppercase text-[#5C5C58]">Skipped Duplicates</p>
                    <p className="text-2xl font-bold font-mono text-[#92400E]">
                      {commitResult.skippedDuplicatesCount}
                    </p>
                  </div>
                  <div className="bg-white border border-[#B91C1C]/30 rounded-lg p-3">
                    <p className="text-[11px] uppercase text-[#5C5C58]">Rejected Records</p>
                    <p className="text-2xl font-bold font-mono text-[#B91C1C]">
                      {commitResult.rejectedCount}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-[#242424]">{commitResult.supabaseMessage}</p>
              </div>
            )}

            {/* Preview Results */}
            {preview && (
              <div className="space-y-6">
                {/* Missing Required Columns */}
                {preview.missingRequiredColumns.length > 0 && (
                  <div className="p-4 bg-[#FEF2F2] border border-[#B91C1C]/40 rounded-xl text-sm text-[#B91C1C] space-y-1">
                    <p className="font-bold">Missing Required Columns</p>
                    <p>{preview.missingRequiredColumns.join(', ')}</p>
                    <p className="text-xs">
                      Detected headers: {preview.detectedHeaders.join(', ') || '(none)'}
                    </p>
                  </div>
                )}

                {preview.missingRequiredColumns.length === 0 && (
                  <>
                    {/* Counts */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      {[
                        ['Total Rows', preview.totalRows, 'text-[#242424]'],
                        ['Valid (Ready)', preview.validCount, 'text-[#1E822C]'],
                        ['Existing Duplicates', preview.duplicateExistingCount, 'text-[#92400E]'],
                        ['File Duplicates', preview.duplicateInFileCount, 'text-[#C2410C]'],
                        ['Rejected Invalid', preview.rejectedCount, 'text-[#B91C1C]'],
                      ].map(([label, val, tone]) => (
                        <div
                          key={label as string}
                          className="bg-white border border-[#E5E5E2] rounded-lg p-4"
                        >
                          <p className="text-[11px] uppercase tracking-wide text-[#5C5C58]">
                            {label as string}
                          </p>
                          <p className={`text-2xl font-bold font-mono mt-1 ${tone as string}`}>
                            {val as number}
                          </p>
                        </div>
                      ))}
                    </div>

                    {/* Department Mapping Table */}
                    {preview.departmentMappings.length > 0 && (
                      <div className="bg-white border border-[#E5E5E2] rounded-xl overflow-x-auto">
                        <div className="px-4 py-3 border-b border-[#E5E5E2] flex items-center justify-between">
                          <h2 className="text-xs font-bold uppercase tracking-wide text-[#242424]">
                            Department Mapping to Existing Database Records
                          </h2>
                          <span className="text-[11px] text-[#5C5C58]">
                            {preview.supabaseChecked
                              ? 'Checked against live dv_students table'
                              : 'Checked against local register'}
                          </span>
                        </div>
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
                            <tr>
                              <th className="py-2 px-4">Uploaded Department</th>
                              <th className="py-2 px-4 text-right">Rows</th>
                              <th className="py-2 px-4">Mapped Existing Record</th>
                              <th className="py-2 px-4">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E5E2]">
                            {preview.departmentMappings.map((m) => (
                              <tr key={m.uploadedName}>
                                <td className="py-2 px-4 font-medium">{m.uploadedName}</td>
                                <td className="py-2 px-4 text-right font-mono">{m.count}</td>
                                <td className="py-2 px-4">
                                  {m.mapped ? (
                                    <span className="text-[#1E822C] font-medium">
                                      {m.departmentName} (<code className="font-mono">{m.departmentId}</code> /{' '}
                                      <code className="font-mono">{m.departmentCode}</code>)
                                    </span>
                                  ) : (
                                    <span className="text-[#B91C1C] font-semibold">Unmapped</span>
                                  )}
                                </td>
                                <td className="py-2 px-4 text-[#5C5C58]">{m.note || 'Exact match'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Confirmation & Actions */}
                    <div className="bg-white border border-[#E5E5E2] rounded-xl p-5 space-y-4">
                      <label className="flex items-start gap-2.5 text-sm text-[#242424] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmChecked}
                          onChange={(e) => setConfirmChecked(e.target.checked)}
                          className="mt-1 w-4 h-4 accent-[#25A937]"
                        />
                        <span>
                          I have reviewed the preview and department mappings. Import only the{' '}
                          <strong>{preview.validCount}</strong> valid non-duplicate student record(s). Existing records will be preserved and never overwritten.
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={committing || !confirmChecked || preview.validCount === 0}
                          onClick={() => void handleCommit(5)}
                          className="px-4 py-2.5 text-xs font-semibold border border-[#242424] text-[#242424] bg-white hover:bg-[#F7F7F5] disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          {committing ? 'Importing…' : 'Test Import (First 5 Valid Rows)'}
                        </button>
                        <button
                          type="button"
                          disabled={committing || !confirmChecked || preview.validCount === 0}
                          onClick={() => void handleCommit(null)}
                          className="px-5 py-2.5 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          {committing
                            ? 'Importing…'
                            : `Confirm Full Import (${preview.validCount} Valid Students)`}
                        </button>
                        {preview.invalidCount > 0 && (
                          <button
                            type="button"
                            onClick={handleDownloadInvalidFromPreview}
                            className="px-4 py-2.5 text-xs font-semibold border border-[#E5E5E2] text-[#242424] bg-white hover:border-[#242424] rounded-lg inline-flex items-center gap-1.5 cursor-pointer ml-auto"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download Invalid Records ({preview.invalidCount})
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Preview Table */}
                    <div className="bg-white border border-[#E5E5E2] rounded-xl overflow-hidden">
                      <div className="px-4 py-3 border-b border-[#E5E5E2] flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-xs font-bold uppercase tracking-wide text-[#242424]">
                          Student Records Preview ({filteredRows.length})
                        </h2>
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          {(
                            [
                              ['all', `All (${preview.totalRows})`],
                              ['valid', `Valid (${preview.validCount})`],
                              ['duplicate_existing', `Exists (${preview.duplicateExistingCount})`],
                              ['duplicate_in_file', `In-File Dup (${preview.duplicateInFileCount})`],
                              ['invalid', `Rejected (${preview.rejectedCount})`],
                            ] as Array<[RowFilter, string]>
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setRowFilter(id)}
                              className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                rowFilter === id
                                  ? 'bg-[#242424] text-white border-[#242424]'
                                  : 'bg-white text-[#5C5C58] border-[#E5E5E2] hover:border-[#242424]'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                        <table className="w-full text-xs text-left min-w-[760px]">
                          <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58] sticky top-0">
                            <tr>
                              <th className="py-2 px-3">Row</th>
                              <th className="py-2 px-3">Matric Number</th>
                              <th className="py-2 px-3">Student Name</th>
                              <th className="py-2 px-3">Department</th>
                              <th className="py-2 px-3">Level</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3">Validation Details</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E5E2]">
                            {filteredRows.slice(0, 500).map((row) => (
                              <tr key={row.rowNumber} className="hover:bg-[#FAFAF8]">
                                <td className="py-2 px-3 font-mono text-[#5C5C58]">{row.rowNumber}</td>
                                <td className="py-2 px-3 font-mono font-medium">
                                  {row.matricNumber || '—'}
                                </td>
                                <td className="py-2 px-3">{row.fullName || '—'}</td>
                                <td className="py-2 px-3">
                                  {row.departmentName || row.rawDepartment || '—'}
                                  {row.departmentCode ? (
                                    <span className="text-[#5C5C58] font-mono text-[10px]">
                                      {' '}
                                      ({row.departmentCode})
                                    </span>
                                  ) : null}
                                </td>
                                <td className="py-2 px-3 font-mono">
                                  {row.academicLevel ?? (row.rawLevel || '—')}
                                </td>
                                <td className="py-2 px-3">
                                  <span
                                    className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded ${
                                      STATUS_BADGE[row.status]
                                    }`}
                                  >
                                    {STATUS_TEXT[row.status]}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-[11px]">
                                  {row.errors.length > 0 ? (
                                    <span className="text-[#B91C1C]">{row.errors.join(' ')}</span>
                                  ) : row.warnings.length > 0 ? (
                                    <span className="text-[#92400E]">{row.warnings.join(' ')}</span>
                                  ) : (
                                    <span className="text-[#1E822C]">Ready to import</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {filteredRows.length > 500 && (
                          <p className="p-3 text-center text-[11px] text-[#5C5C58] border-t border-[#E5E5E2]">
                            Showing first 500 of {filteredRows.length} rows in preview. All valid rows will be processed on commit.
                          </p>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
