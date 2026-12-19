import ExcelJS from 'exceljs';
import type {
  Department,
  StudentRegisterImportDepartmentMapping,
  StudentRegisterImportPreview,
  StudentRegisterImportPreviewRow,
} from '../shared/types.ts';

export const MAX_REGISTER_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_REGISTER_IMPORT_ROWS = 5000;
const ALLOWED_LEVELS = new Set([100, 200, 300, 400, 500]);
const ALLOWED_STATUSES = new Set(['active', 'deferred', 'graduated', 'withdrawn', 'suspended']);

const NAME_HEADERS = new Set(['studentname', 'fullname', 'name', 'names']);
const MATRIC_HEADERS = new Set([
  'matriculationnumber',
  'matricnumber',
  'matricno',
  'matric',
  'regno',
  'registrationnumber',
]);
const DEPT_HEADERS = new Set([
  'department',
  'departmentname',
  'deptname',
  'departmentcode',
  'deptcode',
  'dept',
]);
const LEVEL_HEADERS = new Set(['level', 'academiclevel', 'lvl', 'yearofstudy']);
const EMAIL_HEADERS = new Set(['verifiedemail', 'email', 'emailaddress', 'studentemail']);
const PHONE_HEADERS = new Set(['verifiedphone', 'phone', 'phonenumber', 'mobile', 'telephone']);
const STATUS_HEADERS = new Set(['studentstatus', 'status', 'standing']);
const ELIGIBLE_HEADERS = new Set(['iseligible', 'eligible']);

function normalizeHeader(raw: string): string {
  return raw.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeMatric(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeText(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function parseAcademicLevel(raw: string): number | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  const match = cleaned.match(/^(100|200|300|400|500|600)(?:\s*(?:L|LVL|LEVEL))?$/);
  if (!match) return null;
  return Number(match[1]);
}

function parseEligibleFlag(raw: string): boolean {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return true;
  if (['false', '0', 'no', 'n', 'ineligible'].includes(cleaned)) return false;
  return true;
}

/**
 * RFC-4180 quote-aware CSV parser (handles BOM, quoted commas like "DANLADI, Rejoice Nuhu",
 * escaped double quotes "", CRLF/LF, and blank trailing lines).
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function excelCellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('');
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return String(value.result);
    }
  }
  return '';
}

export async function parseRegisterFileToMatrix(input: {
  fileName: string;
  fileBase64?: string;
  csvText?: string;
}): Promise<{ fileType: 'csv' | 'xlsx'; matrix: string[][] }> {
  const lowerName = input.fileName.trim().toLowerCase();

  if (lowerName.endsWith('.xlsx')) {
    if (!input.fileBase64) {
      throw new Error('Missing Excel file data. Please re-upload your .xlsx file.');
    }
    const cleanBase64 = input.fileBase64.includes(',')
      ? input.fileBase64.split(',')[1] ?? ''
      : input.fileBase64;
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      throw new Error('Uploaded Excel file is empty.');
    }
    if (buffer.length > MAX_REGISTER_IMPORT_BYTES) {
      throw new Error('File exceeds the 5 MB upload limit.');
    }
    // Verify ZIP/OOXML magic header (PK) to block spoofed binaries
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new Error('Uploaded file is not a valid .xlsx Excel workbook.');
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new Error('The Excel workbook does not contain any worksheets.');
    }
    const matrix: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      const colCount = Math.max(row.cellCount, sheet.columnCount);
      for (let c = 1; c <= colCount; c++) {
        values.push(excelCellToString(row.getCell(c).value));
      }
      if (values.some((v) => v.trim().length > 0)) {
        matrix.push(values);
      }
    });
    return { fileType: 'xlsx', matrix };
  }

  if (lowerName.endsWith('.csv') || (!lowerName && typeof input.csvText === 'string')) {
    let text = input.csvText ?? '';
    if (!text && input.fileBase64) {
      const cleanBase64 = input.fileBase64.includes(',')
        ? input.fileBase64.split(',')[1] ?? ''
        : input.fileBase64;
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length > MAX_REGISTER_IMPORT_BYTES) {
        throw new Error('File exceeds the 5 MB upload limit.');
      }
      text = buf.toString('utf8');
    } else if (Buffer.byteLength(text, 'utf8') > MAX_REGISTER_IMPORT_BYTES) {
      throw new Error('File exceeds the 5 MB upload limit.');
    }
    if (!text.trim()) {
      throw new Error('Uploaded CSV file is empty.');
    }
    return { fileType: 'csv', matrix: parseCsvMatrix(text) };
  }

  throw new Error('Unsupported file format. Please upload an Excel (.xlsx) or CSV (.csv) file.');
}

/**
 * Strictly maps uploaded department text against EXISTING department records only.
 * Never invents department IDs or department codes.
 */
function mapExistingDepartment(
  rawDepartment: string,
  departments: Department[]
): Department | null {
  const cleaned = normalizeText(rawDepartment).toLowerCase();
  if (!cleaned) return null;

  // 1. Exact normalized department name match (e.g. "Agricultural Engineering")
  const byName = departments.find((d) => normalizeText(d.name).toLowerCase() === cleaned);
  if (byName) return byName;

  // 2. Exact existing department code match (e.g. "AGE", "COE", "CHE", "MEE", "CIE", "EEE")
  const byCode = departments.find((d) => d.code.trim().toLowerCase() === cleaned);
  if (byCode) return byCode;

  // 3. Exact existing department ID match (e.g. "dept_age")
  const byId = departments.find((d) => d.id.trim().toLowerCase() === cleaned);
  if (byId) return byId;

  return null;
}

export function buildStudentRegisterImportPreview(params: {
  fileName: string;
  fileType: 'csv' | 'xlsx';
  matrix: string[][];
  departments: Department[];
  existingMatrics: Set<string>;
  scopedDepartmentId?: string | null;
  supabaseChecked: boolean;
}): StudentRegisterImportPreview {
  const {
    fileName,
    fileType,
    matrix,
    departments,
    existingMatrics,
    scopedDepartmentId,
    supabaseChecked,
  } = params;

  if (matrix.length < 2) {
    throw new Error('The uploaded file must include a header row and at least one student row.');
  }

  const dataRowCount = matrix.length - 1;
  if (dataRowCount > MAX_REGISTER_IMPORT_ROWS) {
    throw new Error(
      `The uploaded file has ${dataRowCount} rows, which exceeds the ${MAX_REGISTER_IMPORT_ROWS}-row limit per import.`
    );
  }

  const detectedHeaders = matrix[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  const normalizedHeaders = detectedHeaders.map(normalizeHeader);

  const findIndex = (candidates: Set<string>) =>
    normalizedHeaders.findIndex((h) => candidates.has(h));

  const idxName = findIndex(NAME_HEADERS);
  const idxMatric = findIndex(MATRIC_HEADERS);
  const idxDept = findIndex(DEPT_HEADERS);
  const idxLevel = findIndex(LEVEL_HEADERS);
  const idxEmail = findIndex(EMAIL_HEADERS);
  const idxPhone = findIndex(PHONE_HEADERS);
  const idxStatus = findIndex(STATUS_HEADERS);
  const idxEligible = findIndex(ELIGIBLE_HEADERS);

  const missingRequiredColumns: string[] = [];
  if (idxDept === -1) missingRequiredColumns.push('Department (or department_code / department_name)');
  if (idxLevel === -1) missingRequiredColumns.push('Level (or academic_level)');
  if (idxMatric === -1) missingRequiredColumns.push('Matriculation Number (or matric_number)');
  if (idxName === -1) missingRequiredColumns.push('Student Name (or full_name)');

  if (missingRequiredColumns.length > 0) {
    return {
      fileName,
      fileType,
      detectedHeaders,
      missingRequiredColumns,
      departmentMappings: [],
      totalRows: 0,
      validCount: 0,
      duplicateExistingCount: 0,
      duplicateInFileCount: 0,
      rejectedCount: 0,
      invalidCount: 0,
      rows: [],
      supabaseChecked,
      schemaNote:
        'Required columns were not found. Upload a file containing Department, Level, Matriculation Number, and Student Name.',
    };
  }

  const seenInFile = new Map<string, number>();
  const deptStats = new Map<
    string,
    { uploadedName: string; count: number; dept: Department | null; embeddedCodes: Set<string> }
  >();
  const rows: StudentRegisterImportPreviewRow[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    const rowNumber = i + 1;

    const rawDepartment = normalizeText(cols[idxDept] ?? '');
    const rawLevel = normalizeText(cols[idxLevel] ?? '');
    const matricNumber = normalizeMatric(cols[idxMatric] ?? '');
    const fullName = normalizeText(cols[idxName] ?? '');
    const verifiedEmail = idxEmail >= 0 ? (cols[idxEmail] ?? '').trim().toLowerCase() || null : null;
    const verifiedPhone = idxPhone >= 0 ? (cols[idxPhone] ?? '').trim() || null : null;
    const rawStatus = idxStatus >= 0 ? (cols[idxStatus] ?? '').trim().toLowerCase() : '';
    const studentStatus = (
      ALLOWED_STATUSES.has(rawStatus) ? rawStatus : 'active'
    ) as StudentRegisterImportPreviewRow['studentStatus'];
    const isEligible = idxEligible >= 0 ? parseEligibleFlag(cols[idxEligible] ?? '') : true;

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!fullName || fullName.length < 2) {
      errors.push('Missing student full name.');
    }
    if (!matricNumber) {
      errors.push('Missing matriculation number.');
    } else if (!/^[A-Z0-9/\-_]{5,32}$/.test(matricNumber)) {
      errors.push(`Invalid matriculation number format "${matricNumber}".`);
    }

    const mappedDept = mapExistingDepartment(rawDepartment, departments);
    if (!rawDepartment) {
      errors.push('Missing department.');
    } else if (!mappedDept) {
      errors.push(
        `Department "${rawDepartment}" could not be mapped to an existing department record.`
      );
    } else {
      if (scopedDepartmentId && mappedDept.id !== scopedDepartmentId) {
        errors.push(`Department "${mappedDept.name}" is outside your assigned officer scope.`);
      }
      const matricCodeMatch = matricNumber.match(/^ENG\/([A-Z]{2,5})\//);
      if (matricCodeMatch && matricCodeMatch[1] !== mappedDept.code.toUpperCase()) {
        warnings.push(
          `Matric code "${matricCodeMatch[1]}" differs from stored department code "${mappedDept.code}". Mapped by exact department name.`
        );
      }
    }

    const deptKey = rawDepartment || '(blank)';
    const stat = deptStats.get(deptKey) ?? {
      uploadedName: rawDepartment || '(blank)',
      count: 0,
      dept: mappedDept,
      embeddedCodes: new Set<string>(),
    };
    stat.count++;
    const embedded = matricNumber.match(/^ENG\/([A-Z]{2,5})\//)?.[1];
    if (embedded) stat.embeddedCodes.add(embedded);
    deptStats.set(deptKey, stat);

    const parsedLevel = parseAcademicLevel(rawLevel);
    let academicLevel: number | null = null;
    if (parsedLevel === null) {
      errors.push(`Invalid academic level "${rawLevel}". Expected 100–500.`);
    } else if (!ALLOWED_LEVELS.has(parsedLevel)) {
      errors.push(
        `Academic level ${parsedLevel} is not allowed by dv_students schema constraint (100, 200, 300, 400, 500 only).`
      );
    } else {
      academicLevel = parsedLevel;
    }

    if (verifiedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
      errors.push(`Invalid email address "${verifiedEmail}".`);
    }

    if (idxStatus >= 0 && rawStatus && !ALLOWED_STATUSES.has(rawStatus)) {
      errors.push(`Invalid student status "${rawStatus}".`);
    }

    // Check duplicate status
    let isDupExisting = false;
    let isDupInFile = false;
    if (matricNumber) {
      if (existingMatrics.has(matricNumber)) {
        isDupExisting = true;
        errors.push('Duplicate matriculation number — already exists in official register (will be skipped).');
      } else if (seenInFile.has(matricNumber)) {
        isDupInFile = true;
        errors.push(
          `Duplicate matriculation number inside uploaded file (first seen on row ${seenInFile.get(matricNumber)}).`
        );
      } else {
        seenInFile.set(matricNumber, rowNumber);
      }
    }

    const status: StudentRegisterImportPreviewRow['status'] =
      errors.length === 0
        ? 'valid'
        : isDupExisting
          ? 'duplicate_existing'
          : isDupInFile
            ? 'duplicate_in_file'
            : 'invalid';

    rows.push({
      rowNumber,
      rawDepartment,
      rawLevel,
      matricNumber,
      fullName,
      departmentId: mappedDept?.id ?? null,
      departmentCode: mappedDept?.code ?? null,
      departmentName: mappedDept?.name ?? null,
      academicLevel,
      verifiedEmail,
      verifiedPhone,
      studentStatus,
      isEligible,
      status,
      valid: status === 'valid',
      errors,
      warnings,
    });
  }

  const departmentMappings: StudentRegisterImportDepartmentMapping[] = Array.from(
    deptStats.values()
  ).map((entry) => {
    const codeMismatch =
      entry.dept &&
      Array.from(entry.embeddedCodes).some((c) => c !== entry.dept!.code.toUpperCase());
    return {
      uploadedName: entry.uploadedName,
      count: entry.count,
      mapped: Boolean(entry.dept),
      departmentId: entry.dept?.id ?? null,
      departmentCode: entry.dept?.code ?? null,
      departmentName: entry.dept?.name ?? null,
      note: !entry.dept
        ? 'Unmapped — correct department name or add department first.'
        : codeMismatch
          ? `Matric uses ${Array.from(entry.embeddedCodes).join('/')}; mapped to existing code ${entry.dept.code} by exact name.`
          : null,
    };
  });

  const validCount = rows.filter((r) => r.status === 'valid').length;
  const duplicateExistingCount = rows.filter((r) => r.status === 'duplicate_existing').length;
  const duplicateInFileCount = rows.filter((r) => r.status === 'duplicate_in_file').length;
  const rejectedCount = rows.filter((r) => r.status === 'invalid').length;

  return {
    fileName,
    fileType,
    detectedHeaders,
    missingRequiredColumns: [],
    departmentMappings,
    totalRows: rows.length,
    validCount,
    duplicateExistingCount,
    duplicateInFileCount,
    rejectedCount,
    invalidCount: duplicateExistingCount + duplicateInFileCount + rejectedCount,
    rows,
    supabaseChecked,
    schemaNote: null,
  };
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildInvalidRowsCsv(rows: StudentRegisterImportPreviewRow[]): string {
  const header = [
    'Row Number',
    'Status',
    'Department',
    'Level',
    'Matriculation Number',
    'Student Name',
    'Reasons',
  ];
  const lines = [header.join(',')];
  for (const r of rows) {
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
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
