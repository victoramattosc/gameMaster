export interface ParsedSpotifyLink {
  embedUrl: string;
  key: string;
}

const SPOTIFY_URL_RE =
  /open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?(?:embed\/)?(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/;

/** `https://open.spotify.com/embed/playlist/abc` → `spotify:playlist:abc` (formato do player). */
export function toSpotifyUri(url: string): string | null {
  const match = url.match(SPOTIFY_URL_RE);
  return match ? `spotify:${match[1]}:${match[2]}` : null;
}

export function parseSpotifyUrl(url: string): ParsedSpotifyLink | null {
  const match = url.match(SPOTIFY_URL_RE);
  if (!match) return null;
  const [, type, id] = match;
  return { embedUrl: `https://open.spotify.com/embed/${type}/${id}`, key: id };
}
