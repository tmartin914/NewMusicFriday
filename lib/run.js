import { getArtists, saveState } from './store.js';
import { buildPlaylist } from './spotify.js';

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
    const { playlist, tracks } = await buildPlaylist(artists, log);
    log(`Done: ${tracks.length} track(s) -> ${playlist.url}`);
    saveState({ lastRun: { at: startedAt, trackCount: tracks.length, error: null } });
    return { playlist, tracks };
  } catch (err) {
    saveState({ lastRun: { at: startedAt, trackCount: 0, error: err.message } });
    throw err;
  }
}
