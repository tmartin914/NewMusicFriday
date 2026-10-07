import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './lib/config.js';
import { getArtists, saveArtists, getState, getAuth } from './lib/store.js';
import { createLoginRequest, exchangeCode, isLoggedIn, searchArtists, getLoginExpiry } from './lib/spotify.js';
import { runGeneration, collectConcerts } from './lib/run.js';
import { isEmailConfigured, sendPlaylistEmail } from './lib/email.js';
import { sync, schedulePublishArtists, setSecret } from './lib/github.js';

const pendingLogins = new Set(); // OAuth state values
let generating = false;
let secretSync = { ok: null, error: null };

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string';
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json' : 'text/html; charset=utf-8',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

// Keeps the GitHub Action's copy of the Spotify login current after every reconnect.
async function pushLoginToGithub() {
  const auth = getAuth();
  try {
    await setSecret('SPOTIFY_REFRESH_TOKEN', auth.refreshToken);
    await setSecret('SPOTIFY_AUTHORIZED_AT', auth.authorizedAt);
    secretSync = { ok: true, error: null };
  } catch (err) {
    secretSync = { ok: false, error: err.message };
    console.error('Could not update GitHub secret:', err.message);
  }
}

const routes = {
  'GET /': (req, res) => send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')),

  'GET /login': (req, res) => {
    const { url, state } = createLoginRequest();
    pendingLogins.add(state);
    send(res, 302, '', { Location: url });
  },

  'GET /callback': async (req, res, url) => {
    const { code, state, error } = Object.fromEntries(url.searchParams);
    const validState = pendingLogins.delete(state);
    if (error || !code || !validState) {
      return send(res, 400, `<p>Login failed: ${error || 'invalid state'}. <a href="/">Back</a></p>`);
    }
    await exchangeCode(code);
    await pushLoginToGithub();
    send(res, 302, '', { Location: '/' });
  },

  'GET /api/status': (req, res) =>
    send(res, 200, {
      clientIdSet: Boolean(config.clientId && config.clientSecret),
      loggedIn: isLoggedIn(),
      loginExpiresAt: getLoginExpiry()?.toISOString() ?? null,
      emailConfigured: isEmailConfigured(),
      emailTo: config.emailTo || null,
      playlistName: config.playlistName,
      lookbackDays: config.lookbackDays,
      generating,
      sync,
      secretSync,
      ...getState(),
    }),

  'GET /api/search': async (req, res, url) => {
    const q = url.searchParams.get('q')?.trim();
    if (!q) return send(res, 200, []);
    send(res, 200, await searchArtists(q));
  },

  'GET /api/artists': (req, res) => send(res, 200, getArtists()),

  'POST /api/artists': async (req, res) => {
    const { id, name, image, url } = await readJson(req);
    if (!id || !name) return send(res, 400, { error: 'id and name are required' });
    const artists = getArtists();
    if (!artists.some((a) => a.id === id)) {
      artists.push({ id, name, image: image || null, url: url || null, addedAt: new Date().toISOString() });
      artists.sort((a, b) => a.name.localeCompare(b.name));
      saveArtists(artists);
      schedulePublishArtists();
    }
    send(res, 200, artists);
  },

  'DELETE /api/artists': (req, res, url) => {
    const id = url.searchParams.get('id');
    const before = getArtists();
    const artists = before.filter((a) => a.id !== id);
    if (artists.length !== before.length) {
      saveArtists(artists);
      schedulePublishArtists();
    }
    send(res, 200, artists);
  },

  'POST /api/generate': async (req, res) => {
    if (generating) return send(res, 409, { error: 'Already generating' });
    const { email } = await readJson(req);
    generating = true;
    const lines = [];
    try {
      const result = await runGeneration((m) => lines.push(m));
      if (email && result) {
        const { concerts } = await collectConcerts((m) => lines.push(m));
        await sendPlaylistEmail({ ...result, concerts });
        lines.push(`Email sent to ${config.emailTo}.`);
      }
      send(res, 200, { log: lines, trackCount: result?.tracks.length ?? 0, playlistUrl: result?.playlist.url });
    } finally {
      generating = false;
    }
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const handler = routes[`${req.method} ${url.pathname}`];
  if (!handler) return send(res, 404, { error: 'Not found' });
  try {
    await handler(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: err.message });
  }
});

server.listen(config.port, '127.0.0.1', () => {
  console.log(`New Music Friday running at http://127.0.0.1:${config.port}`);
  if (!config.clientId || !config.clientSecret) console.log('WARNING: SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET missing from .env');
});
