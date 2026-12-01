// Login do Spotify com PKCE, todo no navegador: não existe client secret e o nosso servidor
// não participa. Os tokens ficam no banco local do usuário (apagado no "Sair").
import { getDb } from "db/database";

export const SPOTIFY_CLIENT_ID = process.env.REACT_APP_SPOTIFY_CLIENT_ID || "";

// `streaming`, e-mail e perfil são exigidos pelo Web Playback SDK (o app não lê nem guarda
// esses dados); `user-modify-playback-state` permite escolher o que tocar.
const SCOPES = "streaming user-read-email user-read-private user-modify-playback-state";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const PENDING_KEY = "gm_spotify_login";
const DOC_ID = "me";

interface PendingLogin {
  state: string;
  verifier: string;
  returnTo: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

class TokenError extends Error {
  constructor(public code: string) {
    super(`Spotify recusou o login (${code}).`);
  }
}

const redirectUri = () => `${window.location.origin}/spotify/callback`;

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...Array.from(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const randomString = (size: number) => base64Url(crypto.getRandomValues(new Uint8Array(size)));

/** Leva o mestre à tela de autorização do Spotify. Volta em `/spotify/callback`. */
export async function startSpotifyLogin(returnTo: string) {
  if (window.location.hostname === "localhost")
    throw new Error("O Spotify não aceita “localhost”. Abra o app por http://127.0.0.1 para conectar.");
  if (!window.crypto?.subtle) throw new Error("Para conectar o Spotify, abra o app por HTTPS.");
  const verifier = randomString(64);
  const state = randomString(16);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const pending: PendingLogin = { state, verifier, returnTo };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID,
    response_type: "code",
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
    code_challenge_method: "S256",
    code_challenge: base64Url(new Uint8Array(digest)),
  });
  window.location.assign(`https://accounts.spotify.com/authorize?${params}`);
}

async function requestToken(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new TokenError(data.error || String(res.status));
  return data as TokenResponse;
}

async function saveTokens(t: TokenResponse, previousRefresh = "") {
  const db = await getDb();
  await db.spotify_auth.upsert({
    id: DOC_ID,
    access_token: t.access_token,
    // O Spotify nem sempre manda um refresh token novo: nesse caso vale o anterior.
    refresh_token: t.refresh_token || previousRefresh,
    expires_at: Date.now() + t.expires_in * 1000,
  });
}

async function readTokens() {
  const db = await getDb();
  return db.spotify_auth.findOne(DOC_ID).exec();
}

export async function hasSpotifyLogin() {
  return Boolean(await readTokens());
}

export async function clearSpotifyLogin() {
  await (await readTokens())?.remove();
}

let completing: { search: string; result: Promise<string> } | null = null;

/** Troca o `code` da volta do Spotify pelos tokens. Devolve a página de onde o login partiu. */
export function completeSpotifyLogin(search: string): Promise<string> {
  // O `code` só vale uma vez: chamadas repetidas (StrictMode) reaproveitam a mesma troca.
  if (completing?.search !== search) completing = { search, result: exchange(search) };
  return completing.result;
}

async function exchange(search: string) {
  const params = new URLSearchParams(search);
  const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null") as PendingLogin | null;
  sessionStorage.removeItem(PENDING_KEY);
  if (!pending || params.get("state") !== pending.state)
    throw new Error("Esse pedido de login expirou. Tente conectar de novo.");
  const code = params.get("code");
  if (!code) throw new Error("A autorização no Spotify foi cancelada.");
  await saveTokens(
    await requestToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      code_verifier: pending.verifier,
    })
  );
  return pending.returnTo;
}

let refreshing: Promise<string | null> | null = null;

/** Token válido para a API/SDK, renovando se preciso. `null` = é preciso conectar de novo. */
export async function getSpotifyToken(): Promise<string | null> {
  const doc = await readTokens();
  if (!doc) return null;
  if (doc.expires_at - Date.now() > 60_000) return doc.access_token;
  if (!refreshing) {
    const refresh = doc.refresh_token;
    refreshing = (async () => {
      try {
        const t = await requestToken({ grant_type: "refresh_token", refresh_token: refresh });
        await saveTokens(t, refresh);
        return t.access_token;
      } catch (e) {
        // Login vencido ou revogado. Falha de rede não apaga nada.
        if (e instanceof TokenError && e.code === "invalid_grant") {
          await clearSpotifyLogin();
          return null;
        }
        throw e;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}
