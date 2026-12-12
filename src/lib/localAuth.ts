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

// A device-only owner session. It opens the studio when /api cannot be reached.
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
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const bin = atob(base64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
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

async function parseError(res: Response, fallback: string): Promise<Error & {code?: string; status?: number}> {
  let msg = fallback;
  let code: string | undefined;
  try {
    const data = (await res.json()) as {error?: string; message?: string; code?: string};
    msg = data.error || data.message || fallback;
    code = data.code;
  } catch {
    // Keep fallback error text
  }
  return Object.assign(new Error(msg), {code, status: res.status});
}

function ownerAuthHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function formatWebAuthnClientError(err: unknown, fallback: string): Error {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      return new Error(
        'Passkey prompt was cancelled or blocked by this preview frame. Use your passcode below, or open the store directly in Safari to use Face ID / Touch ID.',
      );
    }
    if (err.name === 'SecurityError') {
      return new Error(
        'WebAuthn passkeys must be run on the store’s direct HTTPS origin rather than an embedded frame. Sign in with your passcode or open in a full Safari tab.',
      );
    }
  }
  return err instanceof Error ? err : new Error(fallback);
}

// =========================================================================
// OWNER STUDIO SERVER-SIDE AUTHENTICATION & WEBAUTHN PASSKEYS
// =========================================================================

export async function fetchOwnerSession(
  token?: string | null,
): Promise<StudioSessionPayload | null> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch('/api/studio/session', {
      method: 'GET',
      headers,
      credentials: 'include',
    });
    if (res.status === 401 || res.status === 403) {
      // The server is up and does not know this device. Ask for the name again.
      clearLocalOwnerSession();
      return null;
    }
    if (!res.ok) return loadLocalOwnerSession();
    const data = (await res.json()) as {
      authenticated?: boolean;
      ownerName?: string;
      expiresAt?: number;
      idleExpiresAt?: number;
      idleTimeoutMs?: number;
      rememberMe?: boolean;
    };
    if (!data.authenticated || typeof data.expiresAt !== 'number') {
      return loadLocalOwnerSession();
    }
    return {
      token: token || 'cookie_session',
      role: 'owner_studio',
      ownerName: data.ownerName,
      expiresAt: data.expiresAt,
      idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
      idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
      rememberMe: data.rememberMe ?? true,
    };
  } catch {
    return loadLocalOwnerSession();
  }
}

export async function setupOwnerPasscode(
  password: string,
  rememberMe = true,
  recoveryCode?: string,
): Promise<StudioSessionPayload> {
  const res = await fetch('/api/studio/setup', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({
      password,
      rememberMe,
      ...(recoveryCode?.trim() ? {recoveryCode: recoveryCode.trim()} : {}),
    }),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not configure Owner Studio passcode.');
  }
  const data = (await res.json()) as Partial<StudioSessionPayload>;
  if (!data.token || typeof data.expiresAt !== 'number') {
    throw new Error('Server did not return a valid Owner Studio session.');
  }
  return {
    token: data.token,
    role: 'owner_studio',
    expiresAt: data.expiresAt,
    idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
    idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
    rememberMe: data.rememberMe ?? rememberMe,
    ...(typeof data.generatedRecoveryCode === 'string'
      ? {generatedRecoveryCode: data.generatedRecoveryCode}
      : {}),
  };
}

export async function openOwnerStudioWithName(name: string): Promise<StudioSessionPayload> {
  const ownerName = name.trim();
  try {
    const res = await fetch('/api/studio/name-access', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      credentials: 'include',
      body: JSON.stringify({name: ownerName}),
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(10000)
        : undefined,
    });
    if (res.ok) {
      let data: Partial<StudioSessionPayload> | null = null;
      try {
        data = (await res.json()) as Partial<StudioSessionPayload>;
      } catch {
        data = null;
      }
      if (data && data.token && typeof data.expiresAt === 'number') {
        const session: StudioSessionPayload = {
          token: data.token,
          role: 'owner_studio',
          ownerName: data.ownerName ?? ownerName,
          expiresAt: data.expiresAt,
          idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
          idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
          rememberMe: true,
        };
        saveLocalOwnerName(session.ownerName ?? ownerName, session.expiresAt);
        return session;
      }
    }
  } catch {
    // Server unreachable or timed out. Open the studio on this device instead.
  }
  return createLocalOwnerSession(ownerName);
}

export async function loginOwnerWithPasscode(
  password: string,
  rememberMe = true,
): Promise<StudioSessionPayload> {
  const res = await fetch('/api/studio/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({password, rememberMe}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Owner Studio sign-in failed.');
  }
  const data = (await res.json()) as Partial<StudioSessionPayload>;
  if (!data.token || typeof data.expiresAt !== 'number') {
    throw new Error('Server did not return a valid Owner Studio session.');
  }
  return {
    token: data.token,
    role: 'owner_studio',
    expiresAt: data.expiresAt,
    idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
    idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
    rememberMe: data.rememberMe ?? rememberMe,
  };
}

export async function recoverOwnerPasscode(params: {
  ownerEmail?: string;
  recoveryKey: string;
  newPassword: string;
}): Promise<string> {
  const res = await fetch('/api/studio/recover', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw await parseError(res, 'Owner passcode recovery failed.');
  }
  const data = (await res.json()) as {message?: string};
  return data.message || 'Owner passcode updated.';
}

export async function updateOwnerRecoveryCode(
  recoveryCode: string,
  token?: string | null,
): Promise<string> {
  const res = await fetch('/api/studio/recovery-code', {
    method: 'POST',
    headers: ownerAuthHeaders(token && token !== 'cookie_session' ? token : undefined),
    credentials: 'include',
    body: JSON.stringify({recoveryCode}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not save Owner recovery passphrase.');
  }
  const data = (await res.json()) as {message?: string};
  return data.message || 'Owner recovery passphrase saved.';
}

export async function logoutOwnerSession(token?: string | null): Promise<void> {
  const headers: Record<string, string> = {};
  if (token && token !== 'cookie_session') {
    headers.Authorization = `Bearer ${token}`;
  }
  await fetch('/api/studio/logout', {
    method: 'POST',
    headers,
    credentials: 'include',
  }).catch(() => undefined);
}

export async function revokeAllOwnerSessions(
  token?: string | null,
  keepCurrentSession = false,
): Promise<{loggedOut?: boolean; session?: StudioSessionPayload}> {
  const res = await fetch('/api/studio/revoke-all', {
    method: 'POST',
    headers: ownerAuthHeaders(token && token !== 'cookie_session' ? token : undefined),
    credentials: 'include',
    body: JSON.stringify({keepCurrentSession}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not revoke Owner Studio sessions.');
  }
  const data = (await res.json()) as Partial<StudioSessionPayload> & {loggedOut?: boolean};
  if (keepCurrentSession && data.token && typeof data.expiresAt === 'number') {
    return {
      loggedOut: false,
      session: {
        token: data.token,
        role: 'owner_studio',
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
        rememberMe: data.rememberMe ?? true,
      },
    };
  }
  return {loggedOut: true};
}

export async function loginOwnerWithPasskey(rememberMe = true): Promise<StudioSessionPayload> {
  if (!isWebAuthnSupported()) {
    throw new Error('Face ID / Touch ID WebAuthn passkeys are unavailable in this browser.');
  }
  const chRes = await fetch('/api/studio/webauthn/challenge', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({mode: 'authenticate'}),
  });
  if (!chRes.ok) {
    throw await parseError(chRes, 'Could not start Face ID / Passkey verification.');
  }
  const chData = (await chRes.json()) as {
    challengeId: string;
    challenge: string;
    rpId: string;
    allowCredentialIds: string[];
  };
  if (!Array.isArray(chData.allowCredentialIds) || chData.allowCredentialIds.length === 0) {
    throw new Error(
      'No Owner Studio passkeys are enrolled yet. Sign in with your Owner Passcode first, then register Face ID / Touch ID inside Security settings.',
    );
  }

  let assertion: PublicKeyCredential | null = null;
  try {
    assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToBuffer(chData.challenge),
        rpId: chData.rpId,
        allowCredentials: chData.allowCredentialIds.map((id) => ({
          id: base64UrlToBuffer(id),
          type: 'public-key',
        })),
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw formatWebAuthnClientError(err, 'Face ID / Passkey sign-in failed.');
  }

  if (!assertion) {
    throw new Error('Passkey sign-in was cancelled.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  const verifyRes = await fetch('/api/studio/webauthn/verify', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({
      challengeId: chData.challengeId,
      credentialId: bufferToBase64Url(assertion.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      rememberMe,
    }),
  });
  if (!verifyRes.ok) {
    throw await parseError(verifyRes, 'Passkey signature verification failed.');
  }
  const data = (await verifyRes.json()) as Partial<StudioSessionPayload>;
  if (!data.token || typeof data.expiresAt !== 'number') {
    throw new Error('Server did not return a valid Owner Studio session.');
  }
  return {
    token: data.token,
    role: 'owner_studio',
    expiresAt: data.expiresAt,
    idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
    idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
    rememberMe: data.rememberMe ?? rememberMe,
  };
}
