import { api } from "../api/client";

const NONCE_KEY = "ph.google.nonce";
const ENV_CLIENT_ID = ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? "").trim();

export interface GoogleConfig {
  enabled: boolean;
  client_id: string;
}

/** Merge the server config with the optional build-time fallback client ID. */
function normalize(enabled: boolean, clientId: string): GoogleConfig {
  const id = (clientId || ENV_CLIENT_ID).trim();
  return { enabled: enabled && id.length > 0, client_id: id };
}

let configPromise: Promise<GoogleConfig> | null = null;

/**
 * Runtime Google configuration (cached). If the endpoint is unreachable we fall
 * back to VITE_GOOGLE_CLIENT_ID so a local build can still offer the button.
 */
export function fetchGoogleConfig(): Promise<GoogleConfig> {
  if (configPromise) return configPromise;
  configPromise = api<{ enabled: boolean; client_id: string }>("/api/auth/google/config", { skipAuth: true })
    .then((data) => normalize(!!data?.enabled, data?.client_id ?? ""))
    .catch(() => {
      // Do not cache a failure — a later attempt should be able to recover.
      configPromise = null;
      return normalize(ENV_CLIENT_ID.length > 0, "");
    });
  return configPromise;
}

export async function isGoogleEnabled(): Promise<boolean> {
  const { enabled } = await fetchGoogleConfig();
  return enabled;
}

/** Must exactly match the redirect URI registered for the Google client. */
export function googleRedirectUri(): string {
  return `${window.location.origin}/auth/google`;
}

/**
 * Start the implicit-flow sign-in. Stores a one-time nonce so the callback can
 * hand it back to the API for replay protection.
 */
export async function signInWithGoogleNow(): Promise<void> {
  const { enabled, client_id } = await fetchGoogleConfig();
  if (!enabled || !client_id) throw new Error("Google sign-in is not configured");

  const nonce = crypto.randomUUID();
  window.sessionStorage.setItem(NONCE_KEY, nonce);

  const params = new URLSearchParams({
    client_id,
    redirect_uri: googleRedirectUri(),
    response_type: "id_token",
    scope: "openid email profile",
    nonce,
    prompt: "select_account",
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/** Read and clear the nonce saved before the Google redirect. */
export function consumeGoogleNonce(): string | null {
  const nonce = window.sessionStorage.getItem(NONCE_KEY);
  window.sessionStorage.removeItem(NONCE_KEY);
  return nonce;
}
