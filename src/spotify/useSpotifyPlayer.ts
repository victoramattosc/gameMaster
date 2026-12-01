import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearSpotifyLogin,
  getSpotifyToken,
  hasSpotifyLogin,
  SPOTIFY_CLIENT_ID,
  startSpotifyLogin,
} from "./auth";
import { loadSpotifySdk, SdkPlayer, SdkState } from "./sdk";

/** `off` = app sem Client ID configurado. */
export type SpotifyStatus = "off" | "disconnected" | "connecting" | "ready" | "error";

export interface NowPlaying {
  paused: boolean;
  name: string;
  artists: string;
  cover?: string;
  url: string;
  /** Posição (ms) no instante `at`; o SDK só avisa quando algo muda. */
  position: number;
  duration: number;
  at: number;
}

const VOLUME_KEY = "gm_spotify_volume";
const CONNECT_TIMEOUT = 15_000;

function savedVolume() {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY) ?? 0.6);
    return v >= 0 && v <= 1 ? v : 0.6;
  } catch {
    return 0.6;
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function api(path: string, body?: unknown) {
  const token = await getSpotifyToken();
  if (!token) throw new Error("O login do Spotify venceu. Conecte de novo.");
  return fetch(`https://api.spotify.com/v1/me/player/${path}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function useSpotifyPlayer() {
  const [status, setStatus] = useState<SpotifyStatus>(SPOTIFY_CLIENT_ID ? "disconnected" : "off");
  const [error, setError] = useState("");
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [volume, setVolumeState] = useState(savedVolume);
  const [attempt, setAttempt] = useState(0);
  const player = useRef<SdkPlayer | null>(null);
  const device = useRef("");
  /** URI (faixa, álbum, playlist…) que este player foi mandado tocar. */
  const loaded = useRef("");

  useEffect(() => {
    if (!SPOTIFY_CLIENT_ID) return;
    let alive = true;
    let timeout = 0;

    function fail(text: string) {
      if (!alive) return;
      window.clearTimeout(timeout);
      player.current?.disconnect();
      player.current = null;
      setNow(null);
      setError(text);
      setStatus("error");
    }

    (async () => {
      if (!(await hasSpotifyLogin()) || !alive) return;
      setStatus("connecting");
      // Em alguns navegadores de celular o SDK falha sem avisar.
      timeout = window.setTimeout(() => fail("O player do Spotify não respondeu neste navegador."), CONNECT_TIMEOUT);
      await loadSpotifySdk();
      if (!alive || !window.Spotify) return;

      const p = new window.Spotify.Player({
        name: "Game Master",
        volume: savedVolume(),
        getOAuthToken: (cb) => {
          getSpotifyToken()
            .then((token) => (token ? cb(token) : fail("O login do Spotify venceu. Conecte de novo.")))
            .catch((e) => fail(message(e)));
        },
      });
      p.addListener("ready", ({ device_id }) => {
        if (!alive) return;
        window.clearTimeout(timeout);
        device.current = device_id;
        setError("");
        setStatus("ready");
      });
      p.addListener("not_ready", () => alive && setStatus("connecting"));
      p.addListener("player_state_changed", (s: SdkState | null) => {
        if (!alive) return;
        const track = s?.track_window.current_track;
        // Sem estado: a música foi levada para outro aparelho.
        if (!s || !track) {
          loaded.current = "";
          setNow(null);
          return;
        }
        setNow({
          paused: s.paused,
          name: track.name,
          artists: track.artists.map((a) => a.name).join(", "),
          cover: track.album.images[0]?.url,
          url: `https://open.spotify.com/${track.uri.split(":").slice(1).join("/")}`,
          position: s.position,
          duration: s.duration,
          at: Date.now(),
        });
      });
      p.addListener("initialization_error", () => fail("Este navegador não suporta o player do Spotify."));
      p.addListener("authentication_error", () => fail("O Spotify não aceitou o login. Conecte de novo."));
      p.addListener("account_error", () => fail("O player do Spotify só funciona com conta Premium."));
      p.addListener("playback_error", ({ message: text }) => alive && setError(`Spotify: ${text}`));
      p.addListener("autoplay_failed", () => alive && setError("O navegador bloqueou o som. Toque em ▶."));
      player.current = p;
      if (!(await p.connect())) fail("Não deu para conectar ao Spotify.");
    })().catch((e) => fail(message(e)));

    return () => {
      alive = false;
      window.clearTimeout(timeout);
      player.current?.disconnect();
      player.current = null;
      device.current = "";
      loaded.current = "";
    };
  }, [attempt]);

  /** Precisa ser chamado direto de um clique, por causa do bloqueio de autoplay. */
  const play = useCallback(async (uri: string) => {
    const p = player.current;
    if (!p || !device.current) return;
    void p.activateElement();
    setError("");
    const single = /^spotify:(track|episode):/.test(uri);
    try {
      const query = `device_id=${encodeURIComponent(device.current)}`;
      const start = () => api(`play?${query}`, single ? { uris: [uri] } : { context_uri: uri });
      let res = await start();
      if (res.status === 404) {
        // Logo após conectar, a API pode demorar um instante para enxergar o player.
        await new Promise((r) => window.setTimeout(r, 1000));
        res = await start();
      }
      if (res.status === 403)
        throw new Error("O Spotify recusou. Confira se a conta é Premium e está liberada no app.");
      if (!res.ok) throw new Error(`O Spotify não conseguiu tocar esse link (erro ${res.status}).`);
      loaded.current = uri;
      // Música de ambiente fica em loop. Se falhar, só não repete.
      await api(`repeat?state=${single ? "track" : "context"}&${query}`).catch(() => undefined);
    } catch (e) {
      setError(message(e));
    }
  }, []);

  const toggle = useCallback(
    (uri: string) => {
      if (loaded.current !== uri) {
        void play(uri);
        return;
      }
      void player.current?.activateElement();
      void player.current?.togglePlay();
    },
    [play]
  );

  const pause = useCallback(() => void player.current?.pause(), []);
  const next = useCallback(() => void player.current?.nextTrack(), []);
  const previous = useCallback(() => void player.current?.previousTrack(), []);

  const seek = useCallback((position: number) => {
    // Move a barra na hora, sem esperar a confirmação do SDK.
    setNow((n) => (n ? { ...n, position, at: Date.now() } : n));
    void player.current?.seek(position);
  }, []);

  const setVolume = useCallback((v: number) => {
    setVolumeState(v);
    void player.current?.setVolume(v);
    try {
      localStorage.setItem(VOLUME_KEY, String(v));
    } catch {
      /* sem armazenamento: o volume vale só nesta visita */
    }
  }, []);

  const connect = useCallback(async (returnTo: string) => {
    setError("");
    try {
      await startSpotifyLogin(returnTo);
    } catch (e) {
      setError(message(e));
    }
  }, []);

  /** Tenta ligar o player de novo com o login que já existe. */
  const retry = useCallback(() => {
    setError("");
    setNow(null);
    setStatus("disconnected");
    setAttempt((n) => n + 1);
  }, []);

  const disconnect = useCallback(async () => {
    await clearSpotifyLogin();
    retry();
  }, [retry]);

  return { status, error, now, volume, play, toggle, pause, next, previous, seek, setVolume, connect, retry, disconnect };
}

export type SpotifyControls = ReturnType<typeof useSpotifyPlayer>;

/** Posição atual da música (ms), andando sozinha entre os avisos do SDK. */
export function usePlaybackPosition(now: NowPlaying | null, intervalMs = 500): number {
  const [clock, setClock] = useState(Date.now());
  const playing = !!now && !now.paused;

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setClock(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [playing, intervalMs]);

  if (!now) return 0;
  const elapsed = now.position + (now.paused ? 0 : Math.max(0, clock - now.at));
  return Math.min(elapsed, now.duration);
}
