import fs from 'node:fs';
import path from 'node:path';
import { ARTISTS_FILE, DATA_DIR, config } from './config.js';

function read(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const dataFile = (name) => path.join(DATA_DIR, `${name}.json`);

// artists.json (in the repo): [{ id, name, image, url, addedAt }]
export const getArtists = () => read(ARTISTS_FILE, []);
export const saveArtists = (artists) => write(ARTISTS_FILE, artists);

// auth.json: { accessToken, refreshToken, expiresAt, authorizedAt }
// In GitHub Actions the refresh token comes from env and nothing is written to disk.
let envAuth = config.refreshTokenFromEnv
  ? { refreshToken: config.refreshTokenFromEnv, authorizedAt: config.authorizedAtFromEnv }
  : null;
export const getAuth = () => envAuth || read(dataFile('auth'), null);
export const saveAuth = (auth) => {
  if (envAuth) envAuth = auth;
  else write(dataFile('auth'), auth);
};

// state.json: { playlistId, playlistUrl, lastRun: { at, trackCount, error } }
export const getState = () => read(dataFile('state'), {});
export const saveState = (patch) => write(dataFile('state'), { ...getState(), ...patch });
