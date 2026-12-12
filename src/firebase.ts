import {getApp, getApps, initializeApp} from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type {User} from 'firebase/auth';
import {doc, getDocFromServer, getFirestore} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Pass firebaseConfig.firestoreDatabaseId explicitly
export const db = getFirestore(app, (firebaseConfig as {firestoreDatabaseId?: string}).firestoreDatabaseId || '(default)');
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({prompt: 'select_account'});
googleProvider.addScope('https://www.googleapis.com/auth/gmail.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/gmail.send');
googleProvider.addScope('https://www.googleapis.com/auth/gmail.addons.current.message.readonly');

if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
}

export const STUDIO_OWNER_CLOUD_EMAIL = 'tyroxmadethis@gmail.com';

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
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or using Password Recovery.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters (8+ recommended).';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please verify your credentials or reset your password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google Sign-In window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in this project’s Firebase Console (Authentication → Sign-in method). Use "Continue with Google" right below, or enable Email/Password in Firebase Console.';
    case 'auth/network-request-failed':
      return 'Network connection interrupted while contacting authentication services.';
    default:
      return error instanceof Error ? error.message : 'Authentication request failed.';
  }
}

export async function signInOwnerWithGoogle() {
  return signInWithPopup(auth, googleProvider);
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
  return signInWithPopup(auth, googleProvider);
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
