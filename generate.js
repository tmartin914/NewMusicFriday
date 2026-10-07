#!/usr/bin/env node
// Usage: node generate.js [--email]
import { IS_GITHUB_ACTIONS } from './lib/config.js';
import { runGeneration, collectConcerts } from './lib/run.js';
import { sendPlaylistEmail, sendFailureEmail } from './lib/email.js';

const withEmail = process.argv.includes('--email');
const log = (msg) => console.log(`[${new Date().toLocaleString()}] ${msg}`);

try {
  const result = await runGeneration(log);
  if (withEmail && result) {
    const { concerts, markSeen } = await collectConcerts(log);
    await sendPlaylistEmail({ ...result, concerts });
    log('Email sent.');
    // Only the scheduled job records shows as emailed (the workflow commits concerts.json),
    // so local test runs don't hide shows from the real Friday email.
    if (IS_GITHUB_ACTIONS) markSeen();
  }
} catch (err) {
  log(`ERROR: ${err.message}`);
  if (withEmail) {
    await sendFailureEmail(err).catch((e) => log(`Could not send failure email: ${e.message}`));
  }
  process.exit(1);
}
