/**
 * Fingerprint or face sign-in for the phone.
 * The password is never stored. The device keeps the username and credential id.
 */

import { ApiError, api } from "@/lib/api";

const STORE_KEY = "flow-phone-biometric";
const LATER_KEY = "flow-phone-biometric-later";

export type StoredBiometric = { username: string; credentialId: string };

export class BiometricCancelled extends Error {
  constructor() {
    super("Biometrics was cancelled. Use your password.");
    this.name = "BiometricCancelled";
  }
}

export function storedBiometric(): StoredBiometric | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBiometric>;
    if (!parsed.username || !parsed.credentialId) return null;
    return { username: parsed.username, credentialId: parsed.credentialId };
  } catch {
    return null;
  }
}

export function rememberBiometric(username: string, credentialId: string) {
  localStorage.setItem(STORE_KEY, JSON.stringify({ username, credentialId }));
  localStorage.removeItem(LATER_KEY);
}

export function forgetBiometric() {
  localStorage.removeItem(STORE_KEY);
}

export function dismissBiometricOffer() {
  localStorage.setItem(LATER_KEY, "1");
}

export function biometricOfferDismissed(): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(LATER_KEY) === "1";
}

export async function platformBiometricAvailable(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!window.isSecureContext || window.location.hostname === "127.0.0.1") return false;
  const check = window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable;
  if (!check) return false;
  try {
    return await check.call(window.PublicKeyCredential);
  } catch {
    return false;
  }
}

export async function biometricSignInReady(): Promise<StoredBiometric | null> {
  const saved = storedBiometric();
  if (!saved) return null;
  return (await platformBiometricAvailable()) ? saved : null;
}

export async function biometricOfferReady(): Promise<boolean> {
  if (storedBiometric() || biometricOfferDismissed()) return false;
  return platformBiometricAvailable();
}

function bytesToBase64url(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < view.length; i++) text += String.fromCharCode(view[i]);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64urlToBytes(value: string): ArrayBuffer {
  const pad = (4 - (value.length % 4)) % 4;
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function listedIds(raw: Record<string, unknown>, key: string): PublicKeyCredentialDescriptor[] {
  const rows = raw[key];
  if (!Array.isArray(rows)) return [];
  return rows.map((item) => {
    const row = item as Record<string, unknown>;
    return {
      ...row,
      id: base64urlToBytes(String(row.id)),
      type: "public-key",
    } as PublicKeyCredentialDescriptor;
  });
}

function creationOptions(raw: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const user = raw.user as Record<string, unknown>;
  return {
    ...raw,
    challenge: base64urlToBytes(String(raw.challenge)),
    user: { ...user, id: base64urlToBytes(String(user.id)) },
    excludeCredentials: listedIds(raw, "excludeCredentials"),
  } as unknown as PublicKeyCredentialCreationOptions;
}

function requestOptions(raw: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  return {
    ...raw,
    challenge: base64urlToBytes(String(raw.challenge)),
    allowCredentials: listedIds(raw, "allowCredentials"),
  } as unknown as PublicKeyCredentialRequestOptions;
}

function credentialToJson(credential: PublicKeyCredential): Record<string, unknown> {
  const response = credential.response;
  const shared = {
    id: credential.id,
    rawId: bytesToBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
  };
  if (response instanceof AuthenticatorAttestationResponse) {
    return {
      ...shared,
      response: {
        clientDataJSON: bytesToBase64url(response.clientDataJSON),
        attestationObject: bytesToBase64url(response.attestationObject),
      },
    };
  }
  const assertion = response as AuthenticatorAssertionResponse;
  return {
    ...shared,
    response: {
      clientDataJSON: bytesToBase64url(assertion.clientDataJSON),
      authenticatorData: bytesToBase64url(assertion.authenticatorData),
      signature: bytesToBase64url(assertion.signature),
      userHandle: assertion.userHandle ? bytesToBase64url(assertion.userHandle) : null,
    },
  };
}

function cancelled(err: unknown): boolean {
  return err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
}

async function askCreate(options: Record<string, unknown>): Promise<PublicKeyCredential> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey: creationOptions(options) });
  } catch (err) {
    if (cancelled(err)) throw new BiometricCancelled();
    throw err;
  }
  if (!(credential instanceof PublicKeyCredential)) {
    throw new Error("Flow could not use biometrics on this phone.");
  }
  return credential;
}

async function askGet(options: Record<string, unknown>): Promise<PublicKeyCredential> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({ publicKey: requestOptions(options) });
  } catch (err) {
    if (cancelled(err)) throw new BiometricCancelled();
    throw err;
  }
  if (!(credential instanceof PublicKeyCredential)) {
    throw new Error("Flow could not use biometrics on this phone.");
  }
  return credential;
}

export async function enrollBiometric(): Promise<StoredBiometric> {
  const options = await api.auth.biometricRegisterOptions(window.location.origin);
  const credential = await askCreate(options);
  const saved = await api.auth.biometricRegisterVerify(credentialToJson(credential));
  rememberBiometric(saved.username, saved.credential_id);
  return { username: saved.username, credentialId: saved.credential_id };
}

export async function signInWithBiometric(): Promise<{ token: string; username: string }> {
  const saved = storedBiometric();
  if (!saved) throw new Error("Sign in with your password first");
  let options: Record<string, unknown>;
  try {
    options = await api.auth.biometricLoginOptions({
      origin: window.location.origin,
      username: saved.username,
    });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || /password first/i.test(err.message))) {
      forgetBiometric();
    }
    throw err;
  }
  const credential = await askGet(options);
  try {
    const signedIn = await api.auth.biometricLoginVerify(credentialToJson(credential));
    return { token: signedIn.token, username: signedIn.username };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) forgetBiometric();
    throw err;
  }
}
