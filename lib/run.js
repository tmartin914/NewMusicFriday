import { getArtists, saveState } from './store.js';
import { buildPlaylist } from './spotify.js';
import { isConcertsConfigured, findNewConcerts } from './concerts.js';

const noop = () => {};

// Concert lookups are best-effort: a Ticketmaster problem shouldn't block the music email.
export async function collectConcerts(log = console.log) {
  if (!isConcertsConfigured()) return { concerts: null, markSeen: noop };
  try {
    return await findNewConcerts(getArtists(), log);
  } catch (err) {
    log(`Concerts: FAILED - ${err.message}`);
    return { concerts: null, markSeen: noop };
  }
}

export async function runGeneration(log = console.log) {
  const artists = getArtists();
  const startedAt = new Date().toISOString();
  if (artists.length === 0) {
    log('No artists selected - nothing to do.');
    saveState({ lastRun: { at: startedAt, trackCount: 0, error: 'No artists selected' } });
    return null;
  }

  log(`Building playlist from ${artists.length} artist(s)...`);
  try {
    const result = await buildPlaylist(artists, log);
    log(`Done: ${result.tracks.length} track(s) -> ${result.playlist.url}`);
    saveState({ lastRun: { at: startedAt, trackCount: result.tracks.length, error: null } });
    return result;
  } catch (err) {
    saveState({ lastRun: { at: startedAt, trackCount: 0, error: err.message } });
    throw err;
  }
}
