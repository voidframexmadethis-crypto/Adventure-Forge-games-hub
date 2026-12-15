// Owner Studio opens on this device with a display name only.
// There is no account sign-in and no backend session service.

export interface PasskeyMeta {
  credentialId: string;
  label: string;
  createdAt: string;
  transports: string[];
}

export interface StudioSessionPayload {
  token: string;
  role?: 'owner_studio';
  ownerName?: string;
  expiresAt: number;
  idleExpiresAt: number;
  idleTimeoutMs: number;
  rememberMe?: boolean;
  generatedRecoveryCode?: string;
  // True when the studio was opened on this device because the server did not answer.
  offline?: boolean;
}

export const LOCAL_OWNER_TOKEN = 'local_owner_session';
const LOCAL_OWNER_STORAGE_KEY = 'adventure-forge-owner-name-session-v1';
const LOCAL_OWNER_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export function isLocalOwnerSession(token?: string | null): boolean {
  return token === LOCAL_OWNER_TOKEN;
}

function saveLocalOwnerName(name: string, expiresAt: number) {
  try {
    localStorage.setItem(
      LOCAL_OWNER_STORAGE_KEY,
      JSON.stringify({ownerName: name, expiresAt}),
    );
  } catch {
    // Private browsing can block storage; the studio still opens for this visit.
  }
}

export function loadLocalOwnerSession(): StudioSessionPayload | null {
  try {
    const raw = localStorage.getItem(LOCAL_OWNER_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as {ownerName?: unknown; expiresAt?: unknown};
    if (typeof data?.expiresAt !== 'number' || data.expiresAt <= Date.now()) {
      localStorage.removeItem(LOCAL_OWNER_STORAGE_KEY);
      return null;
    }
    return {
      token: LOCAL_OWNER_TOKEN,
      role: 'owner_studio',
      ownerName: typeof data.ownerName === 'string' ? data.ownerName : undefined,
      expiresAt: data.expiresAt,
      idleExpiresAt: data.expiresAt,
      idleTimeoutMs: LOCAL_OWNER_TTL_MS,
      rememberMe: true,
      offline: true,
    };
  } catch {
    return null;
  }
}

export function clearLocalOwnerSession() {
  try {
    localStorage.removeItem(LOCAL_OWNER_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

function createLocalOwnerSession(name: string): StudioSessionPayload {
  const expiresAt = Date.now() + LOCAL_OWNER_TTL_MS;
  saveLocalOwnerName(name, expiresAt);
  return {
    token: LOCAL_OWNER_TOKEN,
    role: 'owner_studio',
    ownerName: name,
    expiresAt,
    idleExpiresAt: expiresAt,
    idleTimeoutMs: LOCAL_OWNER_TTL_MS,
    rememberMe: true,
    offline: true,
  };
}

export function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const bin = atob(base64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    Boolean(navigator.credentials)
  );
}

export async function fetchOwnerSession(
  _token?: string | null,
): Promise<StudioSessionPayload | null> {
  return loadLocalOwnerSession();
}

export async function setupOwnerPasscode(
  _password: string,
  _rememberMe = true,
  _recoveryCode?: string,
): Promise<StudioSessionPayload> {
  return createLocalOwnerSession('Owner');
}

export async function openOwnerStudioWithName(name: string): Promise<StudioSessionPayload> {
  return createLocalOwnerSession(name.trim() || 'Owner');
}

export async function loginOwnerWithPasscode(
  _password: string,
  _rememberMe = true,
): Promise<StudioSessionPayload> {
  return createLocalOwnerSession('Owner');
}

export async function recoverOwnerPasscode(_params: {
  ownerEmail?: string;
  recoveryKey: string;
  newPassword: string;
}): Promise<string> {
  throw new Error('Owner passcode recovery is not used in local mode. Open Owner Studio with your name.');
}

export async function updateOwnerRecoveryCode(
  _recoveryCode: string,
  _token?: string | null,
): Promise<string> {
  return 'Local mode does not use a recovery passphrase. Keep this browser profile private.';
}

export async function logoutOwnerSession(_token?: string | null): Promise<void> {
  // No server session to end.
}

export async function revokeAllOwnerSessions(
  _token?: string | null,
  _keepCurrentSession = false,
): Promise<{loggedOut?: boolean; session?: StudioSessionPayload}> {
  return {loggedOut: true};
}

export async function loginOwnerWithPasskey(_rememberMe = true): Promise<StudioSessionPayload> {
  throw new Error('Passkeys need a backend. This Owner Studio runs on this device only.');
}
