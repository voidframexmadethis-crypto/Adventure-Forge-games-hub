import {getApp, getApps, initializeApp} from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type {User, UserCredential} from 'firebase/auth';
import {doc, getDocFromServer, getFirestore} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Pass firebaseConfig.firestoreDatabaseId explicitly
export const db = getFirestore(app, (firebaseConfig as {firestoreDatabaseId?: string}).firestoreDatabaseId || '(default)');
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({prompt: 'select_account'});

if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
}

export const AUTHORIZED_STUDIO_OWNER_EMAILS = [
  'glennbucky@gmail.com',
  'tyroxmadethis@gmail.com',
];

export const STUDIO_OWNER_CLOUD_EMAIL = 'glennbucky@gmail.com';
export const ACTIVE_FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export function isOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return AUTHORIZED_STUDIO_OWNER_EMAILS.includes(normalized);
}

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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch {
    // Suppress offline connection warnings silently to keep console clean
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as {code?: unknown}).code || '')
      : '';
  const hostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this domain';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `Google Sign-In was blocked for "${hostname}" on Firebase project "${firebaseConfig.projectId || 'unknown'}". Hard-refresh this page to clear any cached bundle, or verify "${hostname}" is listed in Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled yet in Firebase Console (Authentication → Sign-in method). Enable Google Sign-In in Firebase Console.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Sign in with that method first.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled in Firebase Authentication.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters (8+ recommended).';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid credentials. Please verify your email or use Continue with Google.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google Sign-In window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups for this site (or Safari Settings → Block Pop-ups off) and try again.';
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return 'Your browser environment does not allow third-party storage/popups here. Open in a standard browser tab and ensure cookies are enabled.';
    case 'auth/network-request-failed':
      return 'Network connection interrupted while contacting Google authentication services.';
    default:
      return error instanceof Error ? error.message : 'Authentication request failed.';
  }
}

async function signInWithGoogleWithFallback(): Promise<UserCredential> {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as {code?: unknown}).code || '')
        : '';
    const isTopLevelWindow =
      typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self === window.top;
        } catch {
          return false;
        }
      })();

    // On standalone iOS Safari / Mobile Safari where popups are blocked or unsupported,
    // fall back to full-page redirect when not embedded in an iframe.
    if (
      isTopLevelWindow &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, googleProvider);
      throw Object.assign(new Error('Redirecting to Google Sign-In...'), {
        code: 'auth/redirect-initiated',
      });
    }
    throw err;
  }
}

export async function completeGoogleRedirectIfPending(): Promise<{
  credential: UserCredential | null;
  error: unknown;
}> {
  try {
    const credential = await getRedirectResult(auth);
    return {credential, error: null};
  } catch (error) {
    return {credential: null, error};
  }
}

export async function signInOwnerWithGoogle() {
  return signInWithGoogleWithFallback();
}

export async function signOutOwnerCloud() {
  return signOut(auth);
}

export async function registerCustomerWithEmail(
  displayName: string,
  email: string,
  password: string,
): Promise<{user: User; verificationSent: boolean}> {
  const trimmedEmail = email.trim();
  const trimmedName = displayName.trim();
  const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
  if (trimmedName) {
    await updateProfile(cred.user, {displayName: trimmedName.slice(0, 120)});
  }
  let verificationSent = false;
  try {
    await sendEmailVerification(cred.user);
    verificationSent = true;
  } catch {
    verificationSent = false;
  }
  return {user: cred.user, verificationSent};
}

export async function signInCustomerWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function signInCustomerWithGoogle() {
  return signInWithGoogleWithFallback();
}

export async function resendCustomerVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Sign in first to send a verification email.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCustomerSession(): Promise<{
  user: User | null;
  token: string | null;
}> {
  if (!auth.currentUser) {
    return {user: null, token: null};
  }
  await auth.currentUser.reload();
  const refreshedToken = await auth.currentUser.getIdToken(true);
  return {user: auth.currentUser, token: refreshedToken};
}

export async function sendCustomerPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutCustomer(): Promise<void> {
  await signOut(auth);
}
