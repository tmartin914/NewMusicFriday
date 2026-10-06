import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from './config.js';

const run = promisify(execFile);

export const sync = { status: 'idle', at: null, error: null };

const git = (...args) => run('git', args, { cwd: ROOT });

// Debounced so adding several artists in a row produces one commit.
let timer;
export function schedulePublishArtists() {
  clearTimeout(timer);
  sync.status = 'pending';
  timer = setTimeout(publishArtists, 3000);
}

async function publishArtists() {
  sync.status = 'syncing';
  try {
    const { stdout } = await git('status', '--porcelain', 'artists.json');
    if (stdout.trim()) {
      await git('add', 'artists.json');
      await git('commit', '-m', 'Update artists', '--', 'artists.json');
    }
    await git('pull', '--rebase', '--autostash');
    await git('push');
    Object.assign(sync, { status: 'synced', at: new Date().toISOString(), error: null });
  } catch (err) {
    Object.assign(sync, { status: 'error', at: new Date().toISOString(), error: (err.stderr || err.message).trim() });
    console.error('Publishing artists failed:', sync.error);
  }
}

// Value goes through stdin so it never shows up in the process list.
export function setSecret(name, value) {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', ['secret', 'set', name], { cwd: ROOT }, (err, _out, stderr) =>
      err ? reject(new Error(stderr.trim() || err.message)) : resolve(),
    );
    child.stdin.end(value);
  });
}

export async function setVariable(name, value) {
  await run('gh', ['variable', 'set', name, '--body', value], { cwd: ROOT });
}
