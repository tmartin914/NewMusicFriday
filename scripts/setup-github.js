#!/usr/bin/env node
// Copies .env settings + the local Spotify login into the GitHub repo's Actions secrets/variables.
// Usage: npm run setup:github   (requires `gh auth login` and a GitHub remote)
import { config } from '../lib/config.js';
import { getAuth, getState } from '../lib/store.js';
import { isLoggedIn } from '../lib/spotify.js';
import { setSecret, setVariable } from '../lib/github.js';

const auth = getAuth();
const missing = [
  !config.clientId && 'SPOTIFY_CLIENT_ID',
  !config.clientSecret && 'SPOTIFY_CLIENT_SECRET',
  !config.gmailUser && 'GMAIL_USER',
  !config.gmailAppPassword && 'GMAIL_APP_PASSWORD',
].filter(Boolean);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`);
  process.exit(1);
}
if (!isLoggedIn()) {
  console.error('Not connected to Spotify yet. Run `npm start`, open the page, and click Connect Spotify first.');
  process.exit(1);
}

const secrets = {
  SPOTIFY_CLIENT_ID: config.clientId,
  SPOTIFY_CLIENT_SECRET: config.clientSecret,
  SPOTIFY_REFRESH_TOKEN: auth.refreshToken,
  SPOTIFY_AUTHORIZED_AT: auth.authorizedAt,
  GMAIL_USER: config.gmailUser,
  GMAIL_APP_PASSWORD: config.gmailAppPassword,
  EMAIL_TO: config.emailTo,
  ...(config.ticketmasterKey ? { TICKETMASTER_API_KEY: config.ticketmasterKey } : {}),
};
const variables = {
  PLAYLIST_NAME: config.playlistName,
  LOOKBACK_DAYS: String(config.lookbackDays),
  EMAIL_LOOKBACK_DAYS: String(config.emailLookbackDays),
  CONCERT_RADIUS_MILES: String(config.concertRadiusMiles),
  ...(getState().playlistId ? { PLAYLIST_ID: getState().playlistId } : {}),
};

for (const [name, value] of Object.entries(secrets)) {
  await setSecret(name, value);
  console.log(`secret   ${name}`);
}
for (const [name, value] of Object.entries(variables)) {
  await setVariable(name, value);
  console.log(`variable ${name}=${value}`);
}
console.log('\nDone. Trigger a test run with: gh workflow run weekly.yml');
