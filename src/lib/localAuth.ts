import type {
  CustomerAccountRecord,
  CustomerPurchaseMatch,
  PublicGameListing,
} from '../../shared/types.ts';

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
}

export interface CustomerSessionState {
  authenticated: boolean;
  token?: string;
  role?: 'customer';
  customer: CustomerAccountRecord;
  passkeys: PasskeyMeta[];
  expiresAt: number;
  rememberMe?: boolean;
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

function customerAuthHeaders(token?: string | null): Record<string, string> {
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
  const res = await fetch('/api/studio/session', {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    authenticated?: boolean;
    ownerName?: string;
    expiresAt?: number;
    idleExpiresAt?: number;
    idleTimeoutMs?: number;
    rememberMe?: boolean;
  };
  if (!data.authenticated || typeof data.expiresAt !== 'number') return null;
  return {
    token: token || 'cookie_session',
    role: 'owner_studio',
    ownerName: data.ownerName,
    expiresAt: data.expiresAt,
    idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
    idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
    rememberMe: data.rememberMe ?? true,
  };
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
  const res = await fetch('/api/studio/name-access', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({name}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not open Owner Studio.');
  }
  const data = (await res.json()) as Partial<StudioSessionPayload>;
  if (!data.token || typeof data.expiresAt !== 'number') {
    throw new Error('Server did not return a valid Owner Studio session.');
  }
  return {
    token: data.token,
    role: 'owner_studio',
    ownerName: data.ownerName,
    expiresAt: data.expiresAt,
    idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
    idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
    rememberMe: true,
  };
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

// =========================================================================
// CUSTOMER SERVER-SIDE AUTHENTICATION, WEBAUTHN PASSKEYS & PURCHASES
// =========================================================================

export async function fetchCustomerSession(
  token?: string | null,
): Promise<CustomerSessionState | null> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch('/api/customer/session', {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as Partial<CustomerSessionState>;
  if (!data.authenticated || !data.customer || typeof data.expiresAt !== 'number') {
    return null;
  }
  return {
    authenticated: true,
    token: token || undefined,
    role: 'customer',
    customer: data.customer,
    passkeys: Array.isArray(data.passkeys) ? data.passkeys : [],
    expiresAt: data.expiresAt,
    rememberMe: data.rememberMe ?? true,
  };
}

export async function registerCustomerWithPasscode(params: {
  displayName: string;
  email: string;
  passcode: string;
  rememberMe?: boolean;
}): Promise<CustomerSessionState> {
  const res = await fetch('/api/customer/register', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({
      displayName: params.displayName,
      email: params.email,
      passcode: params.passcode,
      rememberMe: params.rememberMe ?? true,
    }),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not create customer account.');
  }
  const data = (await res.json()) as CustomerSessionState;
  return data;
}

export async function loginCustomerWithPasscode(params: {
  email: string;
  passcode: string;
  rememberMe?: boolean;
}): Promise<CustomerSessionState> {
  const res = await fetch('/api/customer/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({
      email: params.email,
      passcode: params.passcode,
      rememberMe: params.rememberMe ?? true,
    }),
  });
  if (!res.ok) {
    throw await parseError(res, 'Invalid email address or passcode.');
  }
  return (await res.json()) as CustomerSessionState;
}

export async function logoutCustomerSession(token?: string | null): Promise<void> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  await fetch('/api/customer/logout', {
    method: 'POST',
    headers,
    credentials: 'include',
  }).catch(() => undefined);
}

export async function revokeAllCustomerSessions(
  token?: string | null,
  keepCurrentSession = false,
): Promise<{revokedAll: boolean; token?: string; expiresAt?: number; loggedOut?: boolean}> {
  const res = await fetch('/api/customer/revoke-all', {
    method: 'POST',
    headers: customerAuthHeaders(token),
    credentials: 'include',
    body: JSON.stringify({keepCurrentSession}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not revoke customer sessions.');
  }
  return (await res.json()) as {
    revokedAll: boolean;
    token?: string;
    expiresAt?: number;
    loggedOut?: boolean;
  };
}

export async function changeCustomerPasscode(
  params: {currentPasscode: string; newPasscode: string},
  token?: string | null,
): Promise<CustomerSessionState> {
  const res = await fetch('/api/customer/change-passcode', {
    method: 'POST',
    headers: customerAuthHeaders(token),
    credentials: 'include',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not update passcode.');
  }
  return (await res.json()) as CustomerSessionState;
}

export async function enrollCustomerPasskey(
  customer: CustomerAccountRecord,
  label: string,
  token?: string | null,
): Promise<{customer: CustomerAccountRecord; passkeys: PasskeyMeta[]}> {
  if (!isWebAuthnSupported()) {
    throw new Error('Face ID / Touch ID WebAuthn passkeys are unavailable in this browser.');
  }
  const chRes = await fetch('/api/customer/webauthn/challenge', {
    method: 'POST',
    headers: customerAuthHeaders(token),
    credentials: 'include',
    body: JSON.stringify({mode: 'register'}),
  });
  if (!chRes.ok) {
    throw await parseError(chRes, 'Could not start passkey enrollment.');
  }
  const chData = (await chRes.json()) as {
    challengeId: string;
    challenge: string;
    rpId: string;
    rpName: string;
  };

  const userIdBytes = new TextEncoder().encode(customer.uid.slice(0, 64));
  let cred: PublicKeyCredential | null = null;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToBuffer(chData.challenge),
        rp: {id: chData.rpId, name: chData.rpName},
        user: {
          id: userIdBytes,
          name: customer.email,
          displayName: customer.displayName || customer.email,
        },
        pubKeyCredParams: [
          {alg: -7, type: 'public-key'},
          {alg: -257, type: 'public-key'},
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'required',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw formatWebAuthnClientError(err, 'Passkey enrollment failed.');
  }

  if (!cred) {
    throw new Error('Passkey enrollment cancelled.');
  }
  const response = cred.response as AuthenticatorAttestationResponse;
  const publicKeyBuf = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  if (!publicKeyBuf) {
    throw new Error(
      'This browser did not expose an SPKI public key during passkey creation. Use modern Safari (iOS 15+ / macOS) or Chrome/Edge.',
    );
  }
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : ['internal'];

  const regRes = await fetch('/api/customer/webauthn/register', {
    method: 'POST',
    headers: customerAuthHeaders(token),
    credentials: 'include',
    body: JSON.stringify({
      challengeId: chData.challengeId,
      credentialId: bufferToBase64Url(cred.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      publicKeySpki: bufferToBase64Url(publicKeyBuf),
      label: label.trim() || 'iPhone Face ID Passkey',
      transports,
    }),
  });
  if (!regRes.ok) {
    throw await parseError(regRes, 'Could not register passkey.');
  }
  return (await regRes.json()) as {customer: CustomerAccountRecord; passkeys: PasskeyMeta[]};
}

export async function deleteCustomerPasskey(
  credentialId: string,
  token?: string | null,
): Promise<PasskeyMeta[]> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/customer/webauthn/${encodeURIComponent(credentialId)}`, {
    method: 'DELETE',
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not remove passkey.');
  }
  const data = (await res.json()) as {passkeys: PasskeyMeta[]};
  return Array.isArray(data.passkeys) ? data.passkeys : [];
}

export async function loginCustomerWithPasskey(
  emailFilter?: string,
  rememberMe = true,
): Promise<CustomerSessionState> {
  if (!isWebAuthnSupported()) {
    throw new Error('Face ID / Touch ID WebAuthn passkeys are unavailable in this browser.');
  }
  const chRes = await fetch('/api/customer/webauthn/challenge', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    credentials: 'include',
    body: JSON.stringify({
      mode: 'authenticate',
      email: emailFilter?.trim() || undefined,
    }),
  });
  if (!chRes.ok) {
    throw await parseError(chRes, 'Could not start Face ID / Passkey sign-in.');
  }
  const chData = (await chRes.json()) as {
    challengeId: string;
    challenge: string;
    rpId: string;
    allowCredentialIds: string[];
  };
  if (!Array.isArray(chData.allowCredentialIds) || chData.allowCredentialIds.length === 0) {
    throw new Error(
      emailFilter?.trim()
        ? `No passkey is registered for ${emailFilter.trim()}. Sign in with your passcode first and enroll Face ID / Touch ID in Account Settings.`
        : 'No customer passkeys are registered yet. Sign in with your email & passcode first, then enroll a passkey in Account Settings.',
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
  const verifyRes = await fetch('/api/customer/webauthn/verify', {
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
    throw await parseError(verifyRes, 'Customer passkey verification failed.');
  }
  return (await verifyRes.json()) as CustomerSessionState;
}

export async function verifyCustomerPurchaseTxn(
  payhipTransactionId: string,
  token?: string | null,
): Promise<{verified: boolean; purchaseId: string; gameId: string; gameTitle: string}> {
  const res = await fetch('/api/customer/verify-purchase', {
    method: 'POST',
    headers: customerAuthHeaders(token),
    credentials: 'include',
    body: JSON.stringify({payhipTransactionId: payhipTransactionId.trim()}),
  });
  if (!res.ok) {
    throw await parseError(res, 'Could not verify Payhip Transaction ID.');
  }
  return (await res.json()) as {
    verified: boolean;
    purchaseId: string;
    gameId: string;
    gameTitle: string;
  };
}

export async function fetchCustomerPurchasesFromServer(token?: string | null): Promise<{
  authenticated: boolean;
  emailVerified: boolean;
  customer: CustomerAccountRecord | null;
  purchases: CustomerPurchaseMatch[];
  unlockedGames: PublicGameListing[];
}> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch('/api/library/purchases', {
    method: 'GET',
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    return {
      authenticated: false,
      emailVerified: false,
      customer: null,
      purchases: [],
      unlockedGames: [],
    };
  }
  return (await res.json()) as {
    authenticated: boolean;
    emailVerified: boolean;
    customer: CustomerAccountRecord | null;
    purchases: CustomerPurchaseMatch[];
    unlockedGames: PublicGameListing[];
  };
}
