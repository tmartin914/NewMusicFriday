import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Node 20.3 has no --env-file / process.loadEnvFile, so parse .env by hand.
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const env = process.env;

export const config = {
  clientId: env.SPOTIFY_CLIENT_ID,
  clientSecret: env.SPOTIFY_CLIENT_SECRET,
  port: Number(env.PORT || 8888),
  playlistName: env.PLAYLIST_NAME || 'New Music Friday',
  playlistId: env.PLAYLIST_ID || null,
  lookbackDays: Number(env.LOOKBACK_DAYS || 30),
  // The email only lists releases since the previous weekly run; the playlist keeps lookbackDays.
  emailLookbackDays: Number(env.EMAIL_LOOKBACK_DAYS || 7),
  get redirectUri() {
    return `http://127.0.0.1:${this.port}/callback`;
  },
  scopes: ['playlist-read-private', 'playlist-modify-private', 'playlist-modify-public'],
  ticketmasterKey: env.TICKETMASTER_API_KEY || null,
  concertCenter: { name: env.CONCERT_CITY || 'Philly', lat: Number(env.CONCERT_LAT || 39.9526), lon: Number(env.CONCERT_LON || -75.1652) },
  concertRadiusMiles: Number(env.CONCERT_RADIUS_MILES || 25),
  gmailUser: env.GMAIL_USER,
  gmailAppPassword: env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ''),
  emailTo: env.EMAIL_TO || env.GMAIL_USER,
  // Set in GitHub Actions; there the refresh token comes from a secret instead of auth.json.
  refreshTokenFromEnv: env.SPOTIFY_REFRESH_TOKEN || null,
  authorizedAtFromEnv: env.SPOTIFY_AUTHORIZED_AT || null,
};

// Tracked in git so the GitHub Action sees the same artists as the local UI.
export const ARTISTS_FILE = path.join(ROOT, 'artists.json');

// Ticketmaster artist matches + shows already emailed. Only the GitHub Action writes (and commits) it.
export const CONCERTS_FILE = path.join(ROOT, 'concerts.json');
export const IS_GITHUB_ACTIONS = env.GITHUB_ACTIONS === 'true';

// Local-only login + run state, kept out of the repo.
export const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'NewMusicFriday', 'data');
