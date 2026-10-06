#!/usr/bin/env node
// Usage: node generate.js [--email]
import { runGeneration } from './lib/run.js';
import { sendPlaylistEmail, sendFailureEmail } from './lib/email.js';

const withEmail = process.argv.includes('--email');
const log = (msg) => console.log(`[${new Date().toLocaleString()}] ${msg}`);

try {
  const result = await runGeneration(log);
  if (withEmail && result) {
    await sendPlaylistEmail(result);
    log('Email sent.');
  }
} catch (err) {
  log(`ERROR: ${err.message}`);
  if (withEmail) {
    await sendFailureEmail(err).catch((e) => log(`Could not send failure email: ${e.message}`));
  }
  process.exit(1);
}
