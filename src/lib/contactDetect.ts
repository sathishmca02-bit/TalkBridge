import type { Contact } from '../types/app.ts';

export interface DetectedPhoneRegion {
  country: string;
  suggestedLanguage: string;
  prefix: string;
}

export interface ImportedDeviceContact {
  name: string;
  phoneNumber: string;
  handle: string;
  nativeLanguage: string;
}

const DIAL_PREFIX_TABLE: Array<{
  prefix: string;
  country: string;
  suggestedLanguage: string;
}> = [
  { prefix: '91', country: 'India', suggestedLanguage: 'auto' },
  { prefix: '81', country: 'Japan', suggestedLanguage: 'ja' },
  { prefix: '82', country: 'South Korea', suggestedLanguage: 'ko' },
  { prefix: '86', country: 'China', suggestedLanguage: 'zh' },
  { prefix: '33', country: 'France', suggestedLanguage: 'fr' },
  { prefix: '49', country: 'Germany', suggestedLanguage: 'de' },
  { prefix: '34', country: 'Spain', suggestedLanguage: 'es' },
  { prefix: '52', country: 'Mexico', suggestedLanguage: 'es' },
  { prefix: '55', country: 'Brazil', suggestedLanguage: 'pt' },
  { prefix: '351', country: 'Portugal', suggestedLanguage: 'pt' },
  { prefix: '7', country: 'Russia / Kazakhstan', suggestedLanguage: 'ru' },
  { prefix: '971', country: 'UAE', suggestedLanguage: 'ar' },
  { prefix: '966', country: 'Saudi Arabia', suggestedLanguage: 'ar' },
  { prefix: '20', country: 'Egypt', suggestedLanguage: 'ar' },
  { prefix: '65', country: 'Singapore', suggestedLanguage: 'auto' },
  { prefix: '60', country: 'Malaysia', suggestedLanguage: 'auto' },
  { prefix: '94', country: 'Sri Lanka', suggestedLanguage: 'ta' },
  { prefix: '880', country: 'Bangladesh', suggestedLanguage: 'bn' },
  { prefix: '44', country: 'United Kingdom', suggestedLanguage: 'en' },
  { prefix: '61', country: 'Australia', suggestedLanguage: 'en' },
  { prefix: '1', country: 'USA / Canada', suggestedLanguage: 'en' },
];

export function normalizePhoneDigits(phone?: string): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export function phoneComparisonKey(phone?: string): string {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function matchContactByPhone(
  contacts: Contact[],
  phoneInput?: string,
): Contact | undefined {
  const digits = normalizePhoneDigits(phoneInput);
  if (digits.length < 4) return undefined;
  const key = phoneComparisonKey(digits);

  // Exact full or 10-digit tail match first
  const exact = contacts.find((c) => {
    const cDigits = normalizePhoneDigits(c.phoneNumber);
    if (!cDigits) return false;
    return cDigits === digits || (key.length >= 7 && phoneComparisonKey(cDigits) === key);
  });
  if (exact) return exact;

  return undefined;
}

export function findMatchingContactsForQuery(
  contacts: Contact[],
  dialInput: string,
): Contact[] {
  const digits = normalizePhoneDigits(dialInput);
  if (digits.length < 2) return [];
  return contacts
    .filter((c) => {
      const cDigits = normalizePhoneDigits(c.phoneNumber);
      return cDigits.includes(digits) || cDigits.endsWith(digits);
    })
    .slice(0, 4);
}

export function detectRegionFromPhone(phoneInput?: string): DetectedPhoneRegion | null {
  const trimmed = (phoneInput || '').trim();
  if (!trimmed.startsWith('+') && !trimmed.startsWith('00')) return null;
  const digits = normalizePhoneDigits(trimmed.replace(/^00/, '+'));
  if (!digits) return null;

  const sorted = [...DIAL_PREFIX_TABLE].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const row of sorted) {
    if (digits.startsWith(row.prefix)) {
      return {
        prefix: `+${row.prefix}`,
        country: row.country,
        suggestedLanguage: row.suggestedLanguage,
      };
    }
  }
  return null;
}

export function buildContactHandle(name: string, phone: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 24);
  const digits = normalizePhoneDigits(phone).slice(-6);
  if (slug && digits) return `${slug}.${digits}`;
  if (slug) return slug;
  return `contact.${digits || Date.now().toString().slice(-6)}`;
}

interface CapacitorPhonePlugin {
  getDeviceContacts?: () => Promise<{
    contacts?: Array<{ name?: string; phoneNumber?: string }>;
  }>;
}

function getCapacitorPhonePlugin(): CapacitorPhonePlugin | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window as unknown as {
      Capacitor?: { Plugins?: { TalkBridgePhone?: CapacitorPhonePlugin } };
    }
  ).Capacitor?.Plugins?.TalkBridgePhone;
}

export function supportsWebContactPicker(): boolean {
  if (getCapacitorPhonePlugin()?.getDeviceContacts) return true;
  return (
    typeof navigator !== 'undefined' &&
    'contacts' in navigator &&
    typeof (navigator as unknown as { contacts?: { select?: unknown } }).contacts?.select === 'function'
  );
}

interface NavigatorContactEntry {
  name?: string[];
  tel?: string[];
}

export async function pickContactsFromDevice(): Promise<ImportedDeviceContact[]> {
  const capPhone = getCapacitorPhonePlugin();
  if (capPhone?.getDeviceContacts) {
    const res = await capPhone.getDeviceContacts();
    const list = res.contacts || [];
    const mapped: ImportedDeviceContact[] = [];
    for (const row of list) {
      const rawTel = (row.phoneNumber || '').trim();
      if (!normalizePhoneDigits(rawTel)) continue;
      const displayName = (row.name || '').trim() || rawTel;
      const region = detectRegionFromPhone(rawTel);
      mapped.push({
        name: displayName.slice(0, 80),
        phoneNumber: rawTel.slice(0, 32),
        handle: buildContactHandle(displayName, rawTel),
        nativeLanguage: region?.suggestedLanguage || 'auto',
      });
    }
    return mapped;
  }

  if (
    typeof navigator === 'undefined' ||
    !('contacts' in navigator) ||
    typeof (navigator as unknown as { contacts?: { select?: unknown } }).contacts?.select !== 'function'
  ) {
    throw new Error('Direct browser contact picker is not supported on this device.');
  }
  const contactsApi = (
    navigator as unknown as {
      contacts: {
        select: (props: string[], opts: { multiple: boolean }) => Promise<NavigatorContactEntry[]>;
      };
    }
  ).contacts;

  const picked = await contactsApi.select(['name', 'tel'], { multiple: true });
  const results: ImportedDeviceContact[] = [];

  for (const item of picked) {
    const rawName = (item.name?.[0] || '').trim();
    const rawTel = (item.tel?.[0] || '').trim();
    const digits = normalizePhoneDigits(rawTel);
    if (!digits) continue;
    const displayName = rawName || rawTel;
    const region = detectRegionFromPhone(rawTel);
    results.push({
      name: displayName.slice(0, 80),
      phoneNumber: rawTel.slice(0, 32),
      handle: buildContactHandle(displayName, rawTel),
      nativeLanguage: region?.suggestedLanguage || 'auto',
    });
  }

  return results;
}

export function parseVCardContacts(vcfText: string): ImportedDeviceContact[] {
  const cards = vcfText.split(/BEGIN:VCARD/i).slice(1);
  const results: ImportedDeviceContact[] = [];

  for (const card of cards) {
    const lines = card.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
    let fn = '';
    let tel = '';

    for (const line of lines) {
      const upper = line.toUpperCase();
      if (upper.startsWith('FN')) {
        const idx = line.indexOf(':');
        if (idx !== -1) fn = line.slice(idx + 1).trim();
      } else if (upper.startsWith('TEL') && !tel) {
        const idx = line.indexOf(':');
        if (idx !== -1) tel = line.slice(idx + 1).trim();
      }
    }

    const digits = normalizePhoneDigits(tel);
    if (!digits) continue;
    const displayName = fn || tel;
    const region = detectRegionFromPhone(tel);
    results.push({
      name: displayName.slice(0, 80),
      phoneNumber: tel.slice(0, 32),
      handle: buildContactHandle(displayName, tel),
      nativeLanguage: region?.suggestedLanguage || 'auto',
    });
  }

  return results;
}
