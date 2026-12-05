/**
 * Global localization catalogs (countries, timezones, currencies, org types, privacy frameworks).
 * Timestamps are always stored in UTC using trusted server time and formatted into the
 * organization's configured IANA timezone for display.
 */

export interface CountryOption {
  code: string;
  name: string;
  dialCode: string;
  defaultTimezone: string;
  defaultCurrency: string;
  defaultPrivacy: string;
}

export const COUNTRIES: CountryOption[] = [
  { code: 'NG', name: 'Nigeria', dialCode: '+234', defaultTimezone: 'Africa/Lagos', defaultCurrency: 'NGN', defaultPrivacy: 'NDPA (Nigeria)' },
  { code: 'GH', name: 'Ghana', dialCode: '+233', defaultTimezone: 'Africa/Accra', defaultCurrency: 'GHS', defaultPrivacy: 'DPA (Ghana)' },
  { code: 'KE', name: 'Kenya', dialCode: '+254', defaultTimezone: 'Africa/Nairobi', defaultCurrency: 'KES', defaultPrivacy: 'DPA (Kenya)' },
  { code: 'ZA', name: 'South Africa', dialCode: '+27', defaultTimezone: 'Africa/Johannesburg', defaultCurrency: 'ZAR', defaultPrivacy: 'POPIA (South Africa)' },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44', defaultTimezone: 'Europe/London', defaultCurrency: 'GBP', defaultPrivacy: 'UK GDPR' },
  { code: 'US', name: 'United States', dialCode: '+1', defaultTimezone: 'America/New_York', defaultCurrency: 'USD', defaultPrivacy: 'Regional / CCPA' },
  { code: 'CA', name: 'Canada', dialCode: '+1', defaultTimezone: 'America/Toronto', defaultCurrency: 'CAD', defaultPrivacy: 'PIPEDA (Canada)' },
  { code: 'DE', name: 'Germany', dialCode: '+49', defaultTimezone: 'Europe/Berlin', defaultCurrency: 'EUR', defaultPrivacy: 'EU GDPR' },
  { code: 'FR', name: 'France', dialCode: '+33', defaultTimezone: 'Europe/Paris', defaultCurrency: 'EUR', defaultPrivacy: 'EU GDPR' },
  { code: 'IN', name: 'India', dialCode: '+91', defaultTimezone: 'Asia/Kolkata', defaultCurrency: 'INR', defaultPrivacy: 'DPDP (India)' },
  { code: 'AE', name: 'United Arab Emirates', dialCode: '+971', defaultTimezone: 'Asia/Dubai', defaultCurrency: 'AED', defaultPrivacy: 'PDPL (UAE)' },
  { code: 'SG', name: 'Singapore', dialCode: '+65', defaultTimezone: 'Asia/Singapore', defaultCurrency: 'SGD', defaultPrivacy: 'PDPA (Singapore)' },
  { code: 'AU', name: 'Australia', dialCode: '+61', defaultTimezone: 'Australia/Sydney', defaultCurrency: 'AUD', defaultPrivacy: 'Privacy Act (AU)' },
  { code: 'BR', name: 'Brazil', dialCode: '+55', defaultTimezone: 'America/Sao_Paulo', defaultCurrency: 'BRL', defaultPrivacy: 'LGPD (Brazil)' },
];

export const COMMON_TIMEZONES = [
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Nairobi',
  'Africa/Johannesburg',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
];

export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR', 'CAD', 'INR', 'AUD'];

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français (ready)' },
  { code: 'es', label: 'Español (ready)' },
  { code: 'ar', label: 'العربية (ready)' },
];

export const APPROVED_BRAND_COLORS = [
  { hex: '#E7742B', name: 'DEPT-VOTE Orange (Default)' },
  { hex: '#1D4ED8', name: 'Institutional Blue' },
  { hex: '#0F766E', name: 'Academic Teal' },
  { hex: '#25A937', name: 'NUESA Green' },
  { hex: '#7C3AED', name: 'Union Violet' },
  { hex: '#B45309', name: 'Heritage Amber' },
  { hex: '#BE123C', name: 'Senate Crimson' },
  { hex: '#242424', name: 'Executive Charcoal' },
];

export function formatUtcInTimezone(iso: string | null | undefined, timeZone = 'UTC'): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function slugifyOrgName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
