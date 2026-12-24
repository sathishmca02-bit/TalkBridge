import { Capacitor, registerPlugin } from '@capacitor/core';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  UserProfile,
  PrivateSettings,
  VoiceProfile,
  Contact,
  CallRecord,
  TranscriptSegment,
} from '../types/app.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export interface TalkBridgeAuthDiagnostics {
  packageName: string;
  sha1: string;
  sha256: string;
  playServicesAvailable: boolean;
  playServicesStatusCode: number;
  hasDefaultWebClientId: boolean;
  hasGoogleWebClientId: boolean;
  networkAvailable: boolean;
}

interface NativeGoogleSignInResult {
  idToken: string;
  email?: string;
  displayName?: string;
  profilePictureUri?: string;
  provider?: string;
}

interface TalkBridgeAuthNativePlugin {
  signInWithGoogle(options: { serverClientId?: string }): Promise<NativeGoogleSignInResult>;
  signOut(): Promise<{ cleared: boolean }>;
  getDiagnostics(): Promise<TalkBridgeAuthDiagnostics>;
}

const talkBridgeAuth = registerPlugin<TalkBridgeAuthNativePlugin>('TalkBridgeAuth');

export class TalkBridgeAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'TalkBridgeAuthError';
    this.code = code;
  }
}

export async function getAuthDiagnostics(): Promise<TalkBridgeAuthDiagnostics | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await talkBridgeAuth.getDiagnostics();
  } catch (err) {
    console.warn('[TalkBridgeAuth] Failed reading native diagnostics:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

function extractRawErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: unknown }).code || '').trim();
  }
  return '';
}

function extractRawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message?: unknown }).message || '');
  }
  return String(err || '');
}

export function classifyAuthError(err: unknown): TalkBridgeAuthError {
  if (err instanceof TalkBridgeAuthError) return err;

  const code = extractRawErrorCode(err);
  const message = extractRawErrorMessage(err);
  const lower = `${code} ${message}`.toLowerCase();

  if (
    code === 'USER_CANCELLED' ||
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    lower.includes('cancel')
  ) {
    return new TalkBridgeAuthError('USER_CANCELLED', 'Google Sign-In was cancelled. Tap Continue with Google to try again.');
  }

  if (
    code === 'IN_PROGRESS'
  ) {
    return new TalkBridgeAuthError('IN_PROGRESS', 'Google Sign-In is already open. Please complete or close the active prompt.');
  }

  if (
    code === 'DEVELOPER_ERROR' ||
    lower.includes('12500') ||
    lower.includes('28444') ||
    lower.includes('developer_error') ||
    lower.includes('sha-1') ||
    lower.includes('sha1')
  ) {
    return new TalkBridgeAuthError(
      'DEVELOPER_ERROR',
      message ||
        'Google Sign-In configuration error (DEVELOPER_ERROR / 12500). Ensure Android app ai.talkbridge.mobile and its SHA-1 certificate fingerprint are registered in Firebase / Google Cloud Console.',
    );
  }

  if (
    code === 'INVALID_OAUTH_CLIENT' ||
    code === 'auth/invalid-oauth-client-id' ||
    lower.includes('invalid_client') ||
    lower.includes('invalid audience')
  ) {
    return new TalkBridgeAuthError(
      'INVALID_OAUTH_CLIENT',
      'Invalid Google OAuth client configuration. Verify the Web OAuth Client ID matches your Firebase project.',
    );
  }

  if (
    code === 'PLAY_SERVICES_UNAVAILABLE' ||
    lower.includes('play services')
  ) {
    return new TalkBridgeAuthError(
      'PLAY_SERVICES_UNAVAILABLE',
      message || 'Google Play Services is unavailable or outdated on this device. Please update Google Play Services and retry.',
    );
  }

  if (
    code === 'NETWORK_ERROR' ||
    code === 'auth/network-request-failed' ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('timeout')
  ) {
    return new TalkBridgeAuthError(
      'NETWORK_ERROR',
      'Network unavailable during Google Sign-In. Check your internet connection and try again.',
    );
  }

  if (code === 'NO_CREDENTIAL') {
    return new TalkBridgeAuthError(
      'NO_CREDENTIAL',
      message ||
        'No Google account available for sign-in on this device. Add a Google account in device Settings and verify ai.talkbridge.mobile SHA-1 registration in Firebase.',
    );
  }

  if (code === 'PROVIDER_CONFIG_ERROR' || code === 'UNSUPPORTED') {
    return new TalkBridgeAuthError(
      code,
      message || 'Google Sign-In is not supported or properly configured on this device.',
    );
  }

  if (code === 'INTERRUPTED') {
    return new TalkBridgeAuthError(
      'INTERRUPTED',
      'Google Sign-In was interrupted. Please tap Continue with Google again.',
    );
  }

  if (code === 'auth/invalid-credential') {
    return new TalkBridgeAuthError(
      'auth/invalid-credential',
      'Firebase rejected the Google credential. Confirm Google Sign-In is enabled in Firebase Authentication and the Web OAuth Client ID matches.',
    );
  }

  if (code === 'auth/operation-not-allowed') {
    return new TalkBridgeAuthError(
      'auth/operation-not-allowed',
      'Google Sign-In is disabled in Firebase Authentication. Enable the Google provider in Firebase Console.',
    );
  }

  if (code === 'auth/unauthorized-domain') {
    return new TalkBridgeAuthError(
      'auth/unauthorized-domain',
      'This domain is not authorized for Google Sign-In in Firebase Authentication settings.',
    );
  }

  if (code === 'auth/user-disabled') {
    return new TalkBridgeAuthError(
      'auth/user-disabled',
      'This Google account has been disabled in TalkBridge AI.',
    );
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return new TalkBridgeAuthError(
      'auth/account-exists-with-different-credential',
      'An account already exists with the same email using a different sign-in method.',
    );
  }

  if (code === 'auth/popup-blocked') {
    return new TalkBridgeAuthError(
      'auth/popup-blocked',
      'Sign-in popup was blocked by the browser. Allow popups for this site and try again.',
    );
  }

  return new TalkBridgeAuthError(
    code || 'SIGN_IN_FAILED',
    message || 'Google Sign-In failed. Please try again.',
  );
}

let inFlightGoogleSignIn: Promise<UserCredential> | null = null;

export const signInWithGoogle = async (): Promise<UserCredential> => {
  if (inFlightGoogleSignIn) {
    console.info('[TalkBridgeAuth] Reusing active Google Sign-In request.');
    return inFlightGoogleSignIn;
  }

  const run = async (): Promise<UserCredential> => {
    const platform = Capacitor.getPlatform();
    const isNative = Capacitor.isNativePlatform();
    console.info(`[TalkBridgeAuth] Starting Google Sign-In (platform=${platform}, native=${isNative}).`);

    try {
      if (isNative) {
        const nativeResult = await talkBridgeAuth.signInWithGoogle({
          serverClientId: firebaseConfig.oAuthClientId,
        });

        if (!nativeResult?.idToken) {
          throw new TalkBridgeAuthError(
            'SIGN_IN_FAILED',
            'Google Sign-In did not return an ID token. Please try again.',
          );
        }

        // Never log nativeResult.idToken
        console.info(
          `[TalkBridgeAuth] Native Google credential received (provider=${nativeResult.provider || 'credential_manager'}). Exchanging with Firebase...`,
        );

        const credential = GoogleAuthProvider.credential(nativeResult.idToken);
        const userCredential = await signInWithCredential(auth, credential);

        console.info(
          `[TalkBridgeAuth] Firebase sign-in succeeded (uid=${userCredential.user.uid}, emailVerified=${userCredential.user.emailVerified}).`,
        );
        return userCredential;
      }

      const userCredential = await signInWithPopup(auth, googleAuthProvider);
      console.info(
        `[TalkBridgeAuth] Web Firebase sign-in succeeded (uid=${userCredential.user.uid}, emailVerified=${userCredential.user.emailVerified}).`,
      );
      return userCredential;
    } catch (err) {
      const classified = classifyAuthError(err);
      console.error(
        `[TalkBridgeAuth] Google Sign-In failed (platform=${platform}, code=${classified.code}, message=${classified.message})`,
      );
      throw classified;
    }
  };

  inFlightGoogleSignIn = run().finally(() => {
    inFlightGoogleSignIn = null;
  });

  return inFlightGoogleSignIn;
};

export const logOut = async (): Promise<void> => {
  await signOut(auth);
  if (Capacitor.isNativePlatform()) {
    try {
      await talkBridgeAuth.signOut();
    } catch (err) {
      console.warn(
        '[TalkBridgeAuth] Native credential state clear failed:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

// Initial seed contacts for first-time user setup
const DEFAULT_STARTER_CONTACTS = [
  {
    id: 'contact_ananya',
    name: 'Ananya Krishnan',
    handle: 'ananya.chennai',
    nativeLanguage: 'ta',
    preferredTargetLanguage: 'en',
    avatarUrl: '/src/assets/images/avatar_ananya_1797959324875.jpg',
    isFavorite: true,
  },
  {
    id: 'contact_karthik',
    name: 'Karthik Sundaram',
    handle: 'karthik.madurai',
    nativeLanguage: 'ta',
    preferredTargetLanguage: 'en',
    avatarUrl: '/src/assets/images/avatar_karthik_1797959323901.jpg',
    isFavorite: true,
  },
  {
    id: 'contact_elena',
    name: 'Elena Rostova',
    handle: 'elena.zurich',
    nativeLanguage: 'en',
    preferredTargetLanguage: 'ta',
    avatarUrl: '/src/assets/images/avatar_elena_1797959326982.jpg',
    isFavorite: true,
  },
  {
    id: 'contact_kenji',
    name: 'Kenji Takahashi',
    handle: 'kenji.tokyo',
    nativeLanguage: 'ja',
    preferredTargetLanguage: 'en',
    avatarUrl: '/src/assets/images/avatar_kenji_1797959325034.jpg',
    isFavorite: false,
  },
];

export async function ensureUserDocuments(user: User): Promise<{
  profile: UserProfile;
  settings: PrivateSettings;
}> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const privPath = `users/${uid}/private/profile`;

  let profileData: UserProfile | null = null;
  let settingsData: PrivateSettings | null = null;

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) {
      profileData = snap.data() as UserProfile;
    } else {
      const freshProfile = {
        uid,
        displayName: (user.displayName || user.email?.split('@')[0] || 'Speaker').slice(0, 80),
        nativeLanguage: 'ta',
        targetLanguage: 'en',
        voiceMode: 'mirror' as const,
        matchedPresetVoice: 'Zephyr',
        avatarUrl: (user.photoURL || '/src/assets/images/avatar_karthik_1797959323901.jpg').slice(0, 512),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', uid), freshProfile);
      profileData = {
        ...freshProfile,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  try {
    const privSnap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (privSnap.exists()) {
      settingsData = privSnap.data() as PrivateSettings;
      if (!settingsData.email && user.email) {
        const nextEmail = user.email.slice(0, 160);
        await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
          email: nextEmail,
          updatedAt: serverTimestamp(),
        });
        settingsData = { ...settingsData, email: nextEmail };
      }
    } else {
      const freshSettings = {
        uid,
        email: (user.email || '').slice(0, 160),
        planTier: 'starter' as const,
        saveTranscriptsByDefault: true,
        recordCallsByDefault: false,
        noiseSuppression: true,
        echoCancellation: true,
        autoDetectSource: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', uid, 'private', 'profile'), freshSettings);
      settingsData = {
        ...freshSettings,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Seed starter contacts on first registration only
      const batch = writeBatch(db);
      for (const c of DEFAULT_STARTER_CONTACTS) {
        batch.set(doc(db, 'users', uid, 'contacts', c.id), {
          uid,
          name: c.name,
          handle: c.handle,
          nativeLanguage: c.nativeLanguage,
          preferredTargetLanguage: c.preferredTargetLanguage,
          avatarUrl: c.avatarUrl,
          isFavorite: c.isFavorite,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privPath);
  }

  return { profile: profileData!, settings: settingsData! };
}

export async function updateUserProfileFields(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      'displayName' | 'nativeLanguage' | 'targetLanguage' | 'voiceMode' | 'matchedPresetVoice' | 'avatarUrl'
    >
  >,
) {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePrivateSettingsFields(
  uid: string,
  updates: Partial<
    Pick<
      PrivateSettings,
      | 'saveTranscriptsByDefault'
      | 'recordCallsByDefault'
      | 'noiseSuppression'
      | 'echoCancellation'
      | 'autoDetectSource'
      | 'planTier'
    >
  >,
) {
  const path = `users/${uid}/private/profile`;
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listVoiceProfiles(uid: string): Promise<VoiceProfile[]> {
  const path = `users/${uid}/voiceProfiles`;
  try {
    const q = query(
      collection(db, 'users', uid, 'voiceProfiles'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VoiceProfile, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createVoiceProfileDoc(
  uid: string,
  profileId: string,
  payload: Omit<VoiceProfile, 'id' | 'uid' | 'createdAt' | 'updatedAt'>,
) {
  const path = `users/${uid}/voiceProfiles/${profileId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'voiceProfiles', profileId), {
      uid,
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateVoiceProfileDoc(
  uid: string,
  profileId: string,
  updates: Partial<
    Pick<
      VoiceProfile,
      'label' | 'sampleDurationMs' | 'detectedPitchHz' | 'vocalTimbre' | 'matchedVoiceId' | 'matchedVoiceName' | 'status'
    >
  >,
) {
  const path = `users/${uid}/voiceProfiles/${profileId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'voiceProfiles', profileId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteVoiceProfileDoc(uid: string, profileId: string) {
  const path = `users/${uid}/voiceProfiles/${profileId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'voiceProfiles', profileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listContacts(uid: string): Promise<Contact[]> {
  const path = `users/${uid}/contacts`;
  try {
    const q = query(
      collection(db, 'users', uid, 'contacts'),
      where('uid', '==', uid),
      orderBy('name', 'asc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Contact, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveContactDoc(
  uid: string,
  contactId: string,
  data: Omit<Contact, 'id' | 'uid' | 'createdAt' | 'updatedAt'>,
) {
  const path = `users/${uid}/contacts/${contactId}`;
  try {
    const cleanPhone = data.phoneNumber?.trim().slice(0, 32);
    const payload: Record<string, unknown> = {
      uid,
      name: data.name.trim().slice(0, 80),
      handle: data.handle.trim().slice(0, 80),
      nativeLanguage: data.nativeLanguage,
      preferredTargetLanguage: data.preferredTargetLanguage,
      avatarUrl: (data.avatarUrl || '').slice(0, 512),
      isFavorite: Boolean(data.isFavorite),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanPhone) {
      payload.phoneNumber = cleanPhone;
    }
    await setDoc(doc(db, 'users', uid, 'contacts', contactId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteContactDoc(uid: string, contactId: string) {
  const path = `users/${uid}/contacts/${contactId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'contacts', contactId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listCallHistory(uid: string): Promise<CallRecord[]> {
  const path = `users/${uid}/callHistory`;
  try {
    const q = query(
      collection(db, 'users', uid, 'callHistory'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CallRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listCallSegments(uid: string, callId: string): Promise<TranscriptSegment[]> {
  const path = `users/${uid}/callHistory/${callId}/segments`;
  try {
    const q = query(
      collection(db, 'users', uid, 'callHistory', callId, 'segments'),
      where('uid', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TranscriptSegment, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveCompletedCall(
  uid: string,
  callId: string,
  record: Omit<CallRecord, 'id' | 'uid' | 'createdAt'>,
  segments: Array<{
    id: string;
    speakerLabel: string;
    sourceLang: string;
    targetLang: string;
    originalText: string;
    translatedText: string;
    latencyMs: number;
  }>,
) {
  const callPath = `users/${uid}/callHistory/${callId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'callHistory', callId), {
      uid,
      ...record,
      createdAt: serverTimestamp(),
    });
    if (segments.length > 0) {
      const batch = writeBatch(db);
      for (const seg of segments.slice(0, 100)) {
        batch.set(doc(db, 'users', uid, 'callHistory', callId, 'segments', seg.id), {
          uid,
          callId,
          speakerLabel: seg.speakerLabel.slice(0, 64),
          sourceLang: seg.sourceLang,
          targetLang: seg.targetLang,
          originalText: seg.originalText.slice(0, 2000),
          translatedText: seg.translatedText.slice(0, 2000),
          latencyMs: Math.round(seg.latencyMs),
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, callPath);
  }
}

export async function deleteAllUserData(uid: string) {
  try {
    const [profiles, contacts, calls] = await Promise.all([
      listVoiceProfiles(uid),
      listContacts(uid),
      listCallHistory(uid),
    ]);
    for (const p of profiles) {
      await deleteVoiceProfileDoc(uid, p.id);
    }
    for (const c of contacts) {
      await deleteContactDoc(uid, c.id);
    }
    for (const call of calls) {
      const segs = await listCallSegments(uid, call.id);
      for (const s of segs) {
        await deleteDoc(doc(db, 'users', uid, 'callHistory', call.id, 'segments', s.id));
      }
      await deleteDoc(doc(db, 'users', uid, 'callHistory', call.id));
    }
    await deleteDoc(doc(db, 'users', uid, 'private', 'profile')).catch(() => {});
    await deleteDoc(doc(db, 'users', uid)).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}
