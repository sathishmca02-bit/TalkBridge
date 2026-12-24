import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Contact as ContactIcon,
  Copy,
  Delete,
  Phone,
  PhoneCall,
  Plus,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  UserPlus,
  Video,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { listCallSegments } from '../lib/firebase.ts';
import {
  buildContactHandle,
  detectRegionFromPhone,
  findMatchingContactsForQuery,
  matchContactByPhone,
  parseVCardContacts,
  pickContactsFromDevice,
  supportsWebContactPicker,
  type ImportedDeviceContact,
} from '../lib/contactDetect.ts';
import { SUPPORTED_LANGUAGES, getLanguageByCode } from '../shared/languages.ts';
import type { CallRecord, Contact, OnlinePeer, TranscriptSegment } from '../types/app.ts';

interface ContactsScreenProps {
  contacts: Contact[];
  onlinePeers: OnlinePeer[];
  myClientId: string | null;
  userNativeLanguage: string;
  defaultTargetLanguage: string;
  onStartWebRtcCall: (peer: OnlinePeer, callType: 'voice' | 'video') => void;
  onStartBridgeCall: (contact: Contact, callType: 'voice' | 'video') => void;
  onStartCompanionCall: (params: {
    phoneNumber?: string;
    peerName: string;
    peerLanguage: string;
    peerAvatar?: string;
  }) => void;
  onShareRoomLink: () => Promise<string>;
  onAddContact: (data: {
    name: string;
    handle: string;
    phoneNumber?: string;
    nativeLanguage: string;
    preferredTargetLanguage: string;
    isFavorite: boolean;
  }) => Promise<void>;
  onImportContacts: (entries: ImportedDeviceContact[]) => Promise<{ added: number; skipped: number }>;
  onDeleteContact: (contactId: string) => Promise<void>;
}

const DIAL_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export function ContactsScreen({
  contacts,
  onlinePeers,
  myClientId,
  userNativeLanguage,
  defaultTargetLanguage,
  onStartWebRtcCall,
  onStartBridgeCall,
  onStartCompanionCall,
  onShareRoomLink,
  onAddContact,
  onImportContacts,
  onDeleteContact,
}: ContactsScreenProps) {
  const [filter, setFilter] = useState<'all' | 'online' | 'favorites'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showDialer, setShowDialer] = useState(true);
  const [dialNumber, setDialNumber] = useState('');
  const [dialLang, setDialLang] = useState('auto');
  const [dialLangManual, setDialLangManual] = useState(false);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [newName, setNewName] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newNativeLang, setNewNativeLang] = useState('auto');
  const [newTargetLang, setNewTargetLang] = useState(userNativeLanguage || defaultTargetLanguage || 'ta');
  const [saving, setSaving] = useState(false);

  const remotePeers = onlinePeers.filter((p) => p.clientId !== myClientId);
  const exactMatchedContact = matchContactByPhone(contacts, dialNumber);
  const partialMatches = findMatchingContactsForQuery(contacts, dialNumber);
  const detectedRegion = detectRegionFromPhone(dialNumber);
  const hasWebContactPicker = supportsWebContactPicker();

  useEffect(() => {
    if (dialLangManual) return;
    if (exactMatchedContact) {
      setDialLang(exactMatchedContact.nativeLanguage || 'auto');
    } else if (detectedRegion) {
      setDialLang(detectedRegion.suggestedLanguage || 'auto');
    } else {
      setDialLang('auto');
    }
  }, [exactMatchedContact, detectedRegion, dialLangManual]);

  const filteredContacts = contacts.filter((c) => {
    if (filter === 'favorites' && !c.isFavorite) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.handle.toLowerCase().includes(q) ||
        (c.phoneNumber || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  async function handleCreateContact(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const handleVal = newHandle.trim() || buildContactHandle(newName.trim(), newPhone.trim());
    setSaving(true);
    try {
      await onAddContact({
        name: newName.trim(),
        handle: handleVal,
        phoneNumber: newPhone.trim() || undefined,
        nativeLanguage: newNativeLang,
        preferredTargetLanguage: newTargetLang,
        isFavorite: false,
      });
      setNewName('');
      setNewHandle('');
      setNewPhone('');
      setShowAddForm(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeviceContactPicker() {
    setImporting(true);
    setImportStatus(null);
    try {
      const picked = await pickContactsFromDevice();
      if (picked.length === 0) {
        setImportStatus('No contacts with phone numbers were selected.');
        return;
      }
      const { added, skipped } = await onImportContacts(picked);
      setImportStatus(
        `${added} phone contact${added === 1 ? '' : 's'} imported${skipped > 0 ? ` (${skipped} already saved)` : ''}.`,
      );
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : 'Unable to read phone contacts.');
    } finally {
      setImporting(false);
    }
  }

  async function handleVcfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setImportStatus(null);
    try {
      const text = await file.text();
      const parsed = parseVCardContacts(text);
      if (parsed.length === 0) {
        setImportStatus('No phone numbers were found in that .vcf contacts file.');
        return;
      }
      const { added, skipped } = await onImportContacts(parsed);
      setImportStatus(
        `${added} contact${added === 1 ? '' : 's'} imported from file${skipped > 0 ? ` (${skipped} skipped)` : ''}.`,
      );
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : 'Unable to read contacts file.');
    } finally {
      setImporting(false);
    }
  }

  async function handleShareInvite() {
    const link = await onShareRoomLink();
    setCopiedLink(link);
    window.setTimeout(() => setCopiedLink(null), 5000);
  }

  const sanitizedDial = dialNumber.replace(/[^+\d*#]/g, '');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Phone Dialer & Contacts
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Dial a normal phone number, send an internet call link, or call saved friends in their language.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {hasWebContactPicker ? (
            <button
              type="button"
              disabled={importing}
              onClick={handleDeviceContactPicker}
              className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/80 hover:bg-slate-50 dark:hover:bg-[#0e2247] text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ContactIcon className="w-4 h-4 text-sky-400" />
              <span>{importing ? 'Syncing...' : 'Sync Phone Contacts'}</span>
            </button>
          ) : (
            <label className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/80 hover:bg-slate-50 dark:hover:bg-[#0e2247] text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer">
              <Upload className="w-4 h-4 text-sky-400" />
              <span>{importing ? 'Importing...' : 'Import .vcf Contacts'}</span>
              <input
                type="file"
                accept=".vcf,.vcard,text/vcard"
                onChange={handleVcfUpload}
                className="sr-only"
              />
            </label>
          )}
          <button
            type="button"
            onClick={handleShareInvite}
            className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/80 hover:bg-slate-50 dark:hover:bg-[#0e2247] text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
          >
            {copiedLink ? <Check className="w-4 h-4 text-sky-400" /> : <Share2 className="w-4 h-4 text-sky-400" />}
            <span>{copiedLink ? 'Link Copied!' : 'Send Call Link'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="min-h-[44px] px-5 py-2 rounded-full tb-cobalt-btn text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      {importStatus && (
        <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
          {importStatus}
        </div>
      )}

      {copiedLink && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="truncate flex-1 font-mono">{copiedLink}</span>
          <span className="inline-flex items-center gap-1 font-medium shrink-0">
            <Copy className="w-3.5 h-3.5" />
            Share in WhatsApp or SMS
          </span>
        </div>
      )}

      {/* Normal Phone Call Dialer */}
      <section className="rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 backdrop-blur-md p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Dial a Normal Phone Call
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              1. Enter number · 2. Tap Dial &amp; Translate · 3. Turn on Speakerphone on your call
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDialer((d) => !d)}
            className="min-h-[40px] px-3.5 py-1.5 rounded-full border border-slate-200 dark:border-blue-400/25 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0"
          >
            {showDialer ? 'Hide Keypad' : 'Show Keypad'}
          </button>
        </div>

        <div className="grid sm:grid-cols-12 gap-4 items-start">
          <div className="sm:col-span-7 space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="tel"
                inputMode="tel"
                value={dialNumber}
                onChange={(e) => {
                  setDialNumber(e.target.value);
                  setDialLangManual(false);
                }}
                placeholder="+91 98765 43210"
                aria-label="Phone number to dial"
                className="flex-1 min-w-0 min-h-[48px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-base sm:text-lg tracking-wide text-slate-900 dark:text-white"
              />
              {dialNumber && (
                <button
                  type="button"
                  onClick={() => {
                    setDialNumber((n) => n.slice(0, -1));
                    setDialLangManual(false);
                  }}
                  aria-label="Backspace phone number"
                  className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                >
                  <Delete className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Live Contact & Region Auto-Detection */}
            {exactMatchedContact ? (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar src={exactMatchedContact.avatarUrl} name={exactMatchedContact.name} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-100 truncate">
                      Detected Contact: {exactMatchedContact.name}
                    </p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                      Language auto-selected: {getLanguageByCode(exactMatchedContact.nativeLanguage).name}
                    </p>
                  </div>
                </div>
              </div>
            ) : partialMatches.length > 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                {partialMatches.map((match) => (
                  <button
                    key={match.id}
                    type="button"
                    onClick={() => {
                      if (match.phoneNumber) setDialNumber(match.phoneNumber);
                      setDialLang(match.nativeLanguage || 'auto');
                      setDialLangManual(false);
                    }}
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={match.avatarUrl} name={match.name} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-white truncate">{match.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                          {match.phoneNumber} · {getLanguageByCode(match.nativeLanguage).name}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                      Select
                    </span>
                  </button>
                ))}
              </div>
            ) : sanitizedDial.length >= 4 ? (
              <div className="p-2.5 px-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {detectedRegion
                    ? `Detected region: ${detectedRegion.country} (${detectedRegion.prefix})`
                    : 'Unsaved number — auto-detecting language'}
                </p>
                {sanitizedDial.length >= 6 && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewPhone(sanitizedDial);
                      setNewNativeLang(dialLang);
                      setShowAddForm(true);
                    }}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Save Contact</span>
                  </button>
                )}
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Person You Are Calling Speaks
              </label>
              <select
                value={dialLang}
                onChange={(e) => {
                  setDialLang(e.target.value);
                  setDialLangManual(true);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              >
                <option value="auto">
                  Auto-Detect (Replies in Whatever Language They Speak)
                </option>
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {sanitizedDial ? (
                <a
                  href={`tel:${sanitizedDial}`}
                  onClick={() =>
                    onStartCompanionCall({
                      phoneNumber: sanitizedDial,
                      peerName: exactMatchedContact?.name || sanitizedDial,
                      peerLanguage: dialLang,
                      peerAvatar: exactMatchedContact?.avatarUrl,
                    })
                  }
                  className="flex-1 min-w-[200px] min-h-[48px] px-5 py-2.5 rounded-full tb-cobalt-btn text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-95"
                >
                  <PhoneCall className="w-4 h-4 shrink-0" />
                  <span>
                    {exactMatchedContact ? `Dial ${exactMatchedContact.name}` : 'Dial & Translate'}
                  </span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onStartCompanionCall({
                      peerName: `Phone Call (${getLanguageByCode(dialLang).name})`,
                      peerLanguage: dialLang,
                    })
                  }
                  className="flex-1 min-w-[200px] min-h-[48px] px-5 py-2.5 rounded-full tb-cobalt-btn text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-95"
                >
                  <Phone className="w-4 h-4 shrink-0" />
                  <span>Start Live Speaker Translator</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDialNumber((n) => (n.startsWith('+') ? n : `+${n}`));
                  setDialLangManual(false);
                }}
                className="min-h-[48px] min-w-[48px] px-4 py-2.5 rounded-full border border-slate-200 dark:border-blue-400/25 text-sm font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#0e2247]"
              >
                +
              </button>
            </div>
          </div>

          {showDialer && (
            <div className="sm:col-span-5 grid grid-cols-3 gap-2">
              {DIAL_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setDialNumber((prev) => `${prev}${key}`.slice(0, 24));
                    setDialLangManual(false);
                  }}
                  className="min-h-[48px] rounded-2xl bg-slate-100 dark:bg-[#0c2146]/90 hover:bg-slate-200 dark:hover:bg-[#132d5e] border border-transparent dark:border-blue-400/15 active:scale-[0.98] font-mono text-lg font-semibold text-slate-900 dark:text-white transition-all"
                >
                  {key}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {showAddForm && (
        <form
          onSubmit={handleCreateContact}
          className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Priya Raman"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Handle (Optional)</label>
            <input
              type="text"
              value={newHandle}
              onChange={(e) => setNewHandle(e.target.value)}
              placeholder="Auto-generated if blank"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Phone (Optional)</label>
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Native Language</label>
            <select
              value={newNativeLang}
              onChange={(e) => setNewNativeLang(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              <option value="auto">Auto-Detect (Any Language)</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Target Language</label>
            <select
              value={newTargetLang}
              onChange={(e) => setNewTargetLang(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium"
          >
            {saving ? 'Saving...' : 'Save Contact'}
          </button>
        </form>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 w-full sm:w-fit overflow-x-auto">
          {(['all', 'online', 'favorites'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`flex-1 sm:flex-initial min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab === 'all' ? `All (${contacts.length})` : tab === 'online' ? `Online (${remotePeers.length})` : 'Favorites'}
            </button>
          ))}
        </div>

        <div className="relative sm:max-w-xs w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search contacts or phone..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
          />
        </div>
      </div>

      {/* Online Friends */}
      {(filter === 'all' || filter === 'online') && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Online Friends (Ready for Internet Call)
          </h2>
          {remotePeers.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
              No friends are online right now. Tap “Send Call Link” above to invite someone on their phone.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-blue-400/15 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 overflow-hidden">
              {remotePeers.map((peer) => (
                <div key={peer.clientId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={peer.avatarUrl} name={peer.displayName} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {peer.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Speaks {getLanguageByCode(peer.nativeLanguage).name} · {peer.inCall ? 'In a call' : 'Available'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      disabled={peer.inCall}
                      onClick={() => onStartWebRtcCall(peer, 'voice')}
                      aria-label={`Voice call ${peer.displayName}`}
                      className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Call</span>
                    </button>
                    <button
                      type="button"
                      disabled={peer.inCall}
                      onClick={() => onStartWebRtcCall(peer, 'video')}
                      aria-label={`Video call ${peer.displayName}`}
                      className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Saved Contacts */}
      {filter !== 'online' && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Saved Contacts
          </h2>
          {filteredContacts.length === 0 ? (
            <div className="p-8 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 text-center text-sm text-slate-500 dark:text-slate-300">
              No contacts match your filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-blue-400/15 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 overflow-hidden">
              {filteredContacts.map((contact) => {
                const nat = getLanguageByCode(contact.nativeLanguage);
                const contactTel = contact.phoneNumber?.replace(/[^+\d*#]/g, '');
                return (
                  <div key={contact.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={contact.avatarUrl} name={contact.name} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {contact.name}
                          </p>
                          {contact.isFavorite && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" />}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          @{contact.handle}
                          {contact.phoneNumber ? ` · ${contact.phoneNumber}` : ''}
                          {' · '}Speaks {nat.name}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 justify-end">
                      {contactTel && (
                        <a
                          href={`tel:${contactTel}`}
                          onClick={() =>
                            onStartCompanionCall({
                              phoneNumber: contactTel,
                              peerName: contact.name,
                              peerLanguage: contact.nativeLanguage,
                              peerAvatar: contact.avatarUrl,
                            })
                          }
                          className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          <span>Call Phone</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onStartBridgeCall(contact, 'voice')}
                        className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Translate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartBridgeCall(contact, 'video')}
                        aria-label={`Video bridge with ${contact.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                      >
                        <Video className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteContact(contact.id)}
                        aria-label={`Remove ${contact.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface HistoryScreenProps {
  uid: string;
  calls: CallRecord[];
}

export function HistoryScreen({ uid, calls }: HistoryScreenProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [segmentsMap, setSegmentsMap] = useState<Record<string, TranscriptSegment[]>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const filtered = calls.filter((c) => {
    if (!search.trim()) return true;
    return c.peerName.toLowerCase().includes(search.toLowerCase());
  });

  async function toggleExpand(callId: string) {
    if (expandedId === callId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(callId);
    if (!segmentsMap[callId]) {
      setLoadingId(callId);
      try {
        const segs = await listCallSegments(uid, callId);
        setSegmentsMap((prev) => ({ ...prev, [callId]: segs }));
      } finally {
        setLoadingId(null);
      }
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Past Calls & Subtitles
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Read saved conversations and translations from your earlier calls.
          </p>
        </div>
        <div className="relative sm:max-w-xs w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by participant..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 sm:p-10 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 text-center space-y-2">
          <p className="text-sm font-medium text-slate-900 dark:text-white">No saved call transcripts yet</p>
          <p className="text-xs text-slate-500 dark:text-slate-300">
            Start a live translator, phone companion, or internet call to record your first translated conversation log.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((call) => {
            const expanded = expandedId === call.id;
            const segs = segmentsMap[call.id] || [];
            const mins = Math.floor(call.durationSec / 60);
            const secs = call.durationSec % 60;
            return (
              <div
                key={call.id}
                className="rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(call.id)}
                  className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {call.peerName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                      {getLanguageByCode(call.userLanguage).name} ↔ {getLanguageByCode(call.peerLanguage).name}
                      <span aria-hidden="true"> · </span>
                      <span>{call.callType === 'video' ? 'Video' : 'Voice'} ({call.direction})</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">
                        {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">{call.avgLatencyMs} ms</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs text-slate-500">
                    <span className="font-mono tabular-nums hidden sm:inline">{call.turnCount} turns</span>
                    {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </div>
                </button>

                {expanded && (
                  <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                    {loadingId === call.id ? (
                      <p className="text-xs text-slate-500">Loading transcript segments...</p>
                    ) : segs.length === 0 ? (
                      <p className="text-xs text-slate-500">No spoken transcript turns were saved for this call.</p>
                    ) : (
                      segs.map((s) => (
                        <div key={s.id} className="space-y-1 pb-2.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800/70">
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                              {s.speakerLabel} ({getLanguageByCode(s.sourceLang).name} → {getLanguageByCode(s.targetLang).name})
                            </span>
                            <span className="font-mono tabular-nums shrink-0">{s.latencyMs} ms</span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{s.originalText}</p>
                          <p className="text-sm font-medium text-slate-900 dark:text-white">{s.translatedText}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
