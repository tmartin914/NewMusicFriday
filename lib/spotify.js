import crypto from 'node:crypto';
import { config } from './config.js';
import { getAuth, saveAuth, getState, saveState } from './store.js';

const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';

// ---------- Auth (Authorization Code with client secret) ----------
// Not PKCE: PKCE refresh tokens are single-use, which can't work with a token stored as a GitHub secret.
// Spotify refresh tokens expire 6 months after the original login regardless.

export const REFRESH_TOKEN_LIFETIME_DAYS = 182;

export function createLoginRequest() {
  const state = crypto.randomBytes(16).toString('hex');
  const url = new URL(`${ACCOUNTS}/authorize`);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: config.redirectUri,
    scope: config.scopes.join(' '),
    state,
  });
  return { url: url.toString(), state };
}

async function tokenRequest(params) {
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
    body: new URLSearchParams(params),
  });
  const data = await res.json();
  if (!res.ok) {
    const hint = data.error === 'invalid_grant' ? ' - reconnect Spotify in the local UI (npm start)' : '';
    throw new Error(`Spotify token error: ${data.error_description || data.error || res.status}${hint}`);
  }
  const previous = getAuth();
  if (params.grant_type === 'refresh_token' && data.refresh_token && data.refresh_token !== previous?.refreshToken) {
    console.warn('Spotify issued a new refresh token; if this was GitHub Actions, the stored secret may stop working.');
  }
  const auth = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || previous?.refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    authorizedAt: params.grant_type === 'authorization_code' ? new Date().toISOString() : previous?.authorizedAt,
  };
  saveAuth(auth);
  return auth;
}

export function exchangeCode(code) {
  return tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: config.redirectUri });
}

export function getLoginExpiry() {
  const authorizedAt = getAuth()?.authorizedAt;
  if (!authorizedAt) return null;
  return new Date(new Date(authorizedAt).getTime() + REFRESH_TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
}

async function getAccessToken({ forceRefresh = false } = {}) {
  const auth = getAuth();
  if (!auth?.refreshToken) throw new Error('Not logged in. Open the UI and click "Connect Spotify".');
  if (!forceRefresh && auth.accessToken && Date.now() < auth.expiresAt) return auth.accessToken;
  return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refreshToken })).accessToken;
}

// Logins from the earlier PKCE version have no authorizedAt and must reconnect.
export const isLoggedIn = () => Boolean(getAuth()?.refreshToken && getAuth()?.authorizedAt);

// ---------- Generic API call with 401 refresh + 429 backoff ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(pathOrUrl, { method = 'GET', body } = {}) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API}${pathOrUrl}`;
  let refreshed = false;
  let forceRefresh = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    const token = await getAccessToken({ forceRefresh });
    forceRefresh = false;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || 2) * 1000;
      await sleep(wait + 250);
      continue;
    }
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      forceRefresh = true;
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      const err = new Error(`Spotify ${method} ${url} failed (${res.status}): ${text}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json().catch(() => null);
  }
  throw new Error(`Spotify ${method} ${url} failed after retries`);
}

// ---------- Artists ----------

export async function searchArtists(query) {
  const q = new URLSearchParams({ q: query, type: 'artist', limit: '10' });
  const data = await api(`/search?${q}`);
  return data.artists.items.map(simplifyArtist);
}

function simplifyArtist(a) {
  return {
    id: a.id,
    name: a.name,
    image: a.images?.at(-1)?.url || a.images?.[0]?.url || null,
    genres: a.genres || [],
    url: a.external_urls?.spotify,
  };
}

// ---------- Recent releases ----------

// release_date can be "2026", "2026-10" or "2026-10-02".
const releaseTime = (d) => new Date(d.length === 4 ? `${d}-01-01` : d.length === 7 ? `${d}-01` : d).getTime();

async function getRecentAlbums(artistId, cutoff) {
  const albums = [];
  // Groups are fetched separately because Spotify returns them grouped, each sorted newest-first.
  for (const group of ['album', 'single']) {
    let url = `/artists/${artistId}/albums?include_groups=${group}&limit=10`;
    for (let page = 0; url && page < 10; page++) {
      const data = await api(url);
      const recent = data.items.filter((a) => releaseTime(a.release_date) >= cutoff);
      albums.push(...recent.filter((a) => a.artists.some((x) => x.id === artistId)));
      if (recent.length === 0) break;
      url = data.next;
    }
  }
  return albums;
}

async function getAlbumTracks(albumId) {
  const tracks = [];
  let url = `/albums/${albumId}/tracks`;
  while (url) {
    const data = await api(url);
    tracks.push(...data.items);
    url = data.next;
  }
  return tracks;
}

// Spotify files EPs under "single"; call it an EP once it has 4+ tracks.
function releaseType(album) {
  if (album.album_type === 'album') return 'Album';
  if (album.album_type === 'compilation') return 'Compilation';
  return album.total_tracks >= 4 ? 'EP' : 'Single';
}

export async function getRecentReleasesForArtist(artistId, lookbackDays = config.lookbackDays) {
  const cutoff = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
  const albums = await getRecentAlbums(artistId, cutoff);
  const releases = albums.map((album) => ({
    id: album.id,
    name: album.name,
    type: releaseType(album),
    totalTracks: album.total_tracks,
    releaseDate: album.release_date,
    url: album.external_urls?.spotify,
    image: album.images?.[1]?.url || album.images?.[0]?.url || null,
    artists: album.artists.map((a) => a.name),
  }));
  const tracks = [];
  for (const album of albums) {
    for (const track of await getAlbumTracks(album.id)) {
      if (!track.artists.some((a) => a.id === artistId)) continue;
      tracks.push({
        uri: track.uri,
        url: track.external_urls?.spotify,
        name: track.name,
        artists: track.artists.map((a) => a.name),
        artistIds: track.artists.map((a) => a.id),
        album: album.name,
        albumImage: album.images?.at(-1)?.url || null,
        releaseDate: album.release_date,
      });
    }
  }
  return { releases, tracks };
}

// A single that later lands on an album gets a new URI, so also dedupe by title + artists.
export function dedupeTracks(tracks) {
  const byKey = new Map();
  for (const t of tracks) {
    const key = `${t.name.toLowerCase().trim()}|${[...t.artistIds].sort().join(',')}`;
    const existing = byKey.get(key);
    if (!existing || releaseTime(t.releaseDate) < releaseTime(existing.releaseDate)) byKey.set(key, t);
  }
  return [...byKey.values()].sort((a, b) => releaseTime(b.releaseDate) - releaseTime(a.releaseDate));
}

// ---------- Playlist ----------

async function findPlaylistByName(name) {
  let url = '/me/playlists?limit=50';
  for (let page = 0; url && page < 20; page++) {
    const data = await api(url);
    const match = data.items.find((p) => p?.name === name);
    if (match) return match;
    url = data.next;
  }
  return null;
}

async function getOrCreatePlaylist() {
  const playlistId = getState().playlistId || config.playlistId;
  if (playlistId) {
    try {
      const p = await api(`/playlists/${playlistId}?fields=id,external_urls`);
      return { id: p.id, url: p.external_urls.spotify };
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  const existing = await findPlaylistByName(config.playlistName);
  if (existing) {
    const playlist = { id: existing.id, url: existing.external_urls.spotify };
    saveState({ playlistId: playlist.id, playlistUrl: playlist.url });
    return playlist;
  }
  const p = await api('/me/playlists', {
    method: 'POST',
    body: {
      name: config.playlistName,
      public: false,
      description: `Releases from the last ${config.lookbackDays} days by artists you follow. Auto-updated Fridays.`,
    },
  });
  const playlist = { id: p.id, url: p.external_urls.spotify };
  saveState({ playlistId: playlist.id, playlistUrl: playlist.url });
  return playlist;
}

async function replacePlaylistItems(playlistId, uris) {
  // PUT replaces everything (max 100); the rest is appended in batches of 100.
  await api(`/playlists/${playlistId}/items`, { method: 'PUT', body: { uris: uris.slice(0, 100) } });
  for (let i = 100; i < uris.length; i += 100) {
    await api(`/playlists/${playlistId}/items`, { method: 'POST', body: { uris: uris.slice(i, i + 100) } });
  }
}

// Returns `releases` grouped per followed artist ([{ artist, releases }]); a collab between two
// followed artists is listed only under the first one.
export async function buildPlaylist(artists, log = console.log) {
  const allTracks = [];
  const byArtist = [];
  const seenReleases = new Set();
  for (const artist of artists) {
    try {
      const { releases, tracks } = await getRecentReleasesForArtist(artist.id);
      log(`${artist.name}: ${releases.length} release(s), ${tracks.length} track(s)`);
      allTracks.push(...tracks);
      const fresh = releases.filter((r) => !seenReleases.has(r.id));
      fresh.forEach((r) => seenReleases.add(r.id));
      if (fresh.length) byArtist.push({ artist, releases: fresh });
    } catch (err) {
      log(`${artist.name}: FAILED - ${err.message}`);
    }
  }
  const tracks = dedupeTracks(allTracks);
  const playlist = await getOrCreatePlaylist();
  await replacePlaylistItems(playlist.id, tracks.map((t) => t.uri));
  return { playlist, tracks, releases: byArtist };
}
