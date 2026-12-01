// Carregamento do Web Playback SDK e os tipos da parte dele que usamos.

export interface SdkState {
  paused: boolean;
  /** Em milissegundos. */
  position: number;
  duration: number;
  track_window: {
    current_track: {
      uri: string;
      name: string;
      artists: { name: string }[];
      album: { images: { url: string }[] };
    } | null;
  };
}

export interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, cb: (payload: any) => void): void;
  activateElement(): Promise<void>;
  togglePlay(): Promise<void>;
  pause(): Promise<void>;
  nextTrack(): Promise<void>;
  previousTrack(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
}

declare global {
  interface Window {
    Spotify?: {
      Player: new (options: {
        name: string;
        volume?: number;
        getOAuthToken(cb: (token: string) => void): void;
      }) => SdkPlayer;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

let loading: Promise<void> | null = null;

export function loadSpotifySdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve();
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      window.onSpotifyWebPlaybackSDKReady = () => resolve();
      const script = document.createElement("script");
      script.src = "https://sdk.scdn.co/spotify-player.js";
      script.async = true;
      script.onerror = () => {
        loading = null;
        script.remove();
        reject(new Error("Não deu para carregar o player do Spotify."));
      };
      document.body.appendChild(script);
    });
  }
  return loading;
}
