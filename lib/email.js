import nodemailer from 'nodemailer';
import { config } from './config.js';
import { getLoginExpiry } from './spotify.js';

const EXPIRY_WARNING_DAYS = 21;
const DAY_MS = 24 * 60 * 60 * 1000;
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const isEmailConfigured = () => Boolean(config.gmailUser && config.gmailAppPassword && config.emailTo);

async function send({ subject, html, text }) {
  if (!isEmailConfigured()) throw new Error('Email not configured: set GMAIL_USER and GMAIL_APP_PASSWORD');
  const transport = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: config.gmailUser, pass: config.gmailAppPassword },
  });
  await transport.sendMail({ from: `New Music Friday <${config.gmailUser}>`, to: config.emailTo, subject, html, text });
}

function expiryWarning() {
  const expiry = getLoginExpiry();
  if (!expiry) return null;
  const daysLeft = Math.ceil((expiry - Date.now()) / DAY_MS);
  if (daysLeft > EXPIRY_WARNING_DAYS) return null;
  return `Your Spotify login expires in ${Math.max(daysLeft, 0)} day(s) (${expiry.toDateString()}). Run "npm start" and click reconnect to keep these emails coming.`;
}

// YYYY-MM-DD in New York time, to compare against Spotify's day-precision release dates.
const nyDay = (date) => date.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

const formatDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });

// A weekly run on Friday includes Saturday..Friday; last Friday's run already covered last Friday.
export function selectNewReleases(releasesByArtist, days = config.emailLookbackDays, now = new Date()) {
  const since = nyDay(new Date(now.getTime() - days * DAY_MS));
  return releasesByArtist
    .map(({ artist, releases }) => ({
      artist,
      releases: releases
        .filter((r) => r.releaseDate.length === 10 && r.releaseDate > since)
        .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)),
    }))
    .filter((group) => group.releases.length)
    .sort((a, b) => b.releases[0].releaseDate.localeCompare(a.releases[0].releaseDate) || a.artist.name.localeCompare(b.artist.name));
}

function avatar(artist) {
  if (artist.image) {
    return `<img src="${esc(artist.image)}" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border-radius:50%;object-fit:cover">`;
  }
  return `<div style="width:44px;height:44px;border-radius:50%;background:#1db954;color:#000;font:700 18px/44px ${FONT};text-align:center">${esc(artist.name[0])}</div>`;
}

function releaseRow(release, artist) {
  const others = release.artists.filter((n) => n !== artist.name);
  const tracks = release.type === 'Single' && release.totalTracks === 1 ? '' : ` &middot; ${release.totalTracks} tracks`;
  return `
    <tr>
      <td width="64" style="padding:10px 14px 0 0;vertical-align:top">
        <a href="${esc(release.url)}">${release.image
          ? `<img src="${esc(release.image)}" width="64" height="64" alt="" style="display:block;width:64px;height:64px;border-radius:6px">`
          : '<div style="width:64px;height:64px;border-radius:6px;background:#333"></div>'}</a>
      </td>
      <td style="padding:10px 0 0;vertical-align:middle;font-family:${FONT}">
        <a href="${esc(release.url)}" style="color:#fff;font-size:15px;font-weight:700;text-decoration:none">${esc(release.name)}</a>
        ${others.length ? `<div style="color:#b3b3b3;font-size:13px;padding-top:2px">with ${esc(others.join(', '))}</div>` : ''}
        <div style="color:#b3b3b3;font-size:13px;padding-top:2px">
          <span style="color:#1db954;font-weight:600">${esc(release.type)}</span>${tracks} &middot; ${esc(formatDay(release.releaseDate))}
        </div>
      </td>
    </tr>`;
}

function artistCard({ artist, releases }) {
  const name = artist.url
    ? `<a href="${esc(artist.url)}" style="color:#fff;text-decoration:none">${esc(artist.name)}</a>`
    : esc(artist.name);
  return `
    <tr><td style="padding:0 0 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#181818;border-radius:10px">
        <tr><td style="padding:16px 18px 16px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td width="44" style="padding-right:12px;vertical-align:middle">${avatar(artist)}</td>
            <td style="vertical-align:middle;font-family:${FONT};font-size:17px;font-weight:700;color:#fff">${name}</td>
          </tr></table>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${releases.map((r) => releaseRow(r, artist)).join('')}</table>
        </td></tr>
      </table>
    </td></tr>`;
}

const formatTime = (t) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
};

const formatOnsale = (iso) =>
  new Date(iso).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  });

function concertRow(c, now) {
  const d = new Date(`${c.date}T12:00:00Z`);
  const month = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const showName = normalizeTitle(c.name) !== normalizeTitle(c.artist.name) ? c.name : '';
  const onsale = c.onsale && new Date(c.onsale) > now
    ? `<div style="color:#ffd98a;font-size:13px;padding-top:2px">Tickets on sale ${esc(formatOnsale(c.onsale))}</div>`
    : '';
  return `
    <tr><td style="padding:0 0 10px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#181818;border-radius:10px">
        <tr>
          <td width="58" style="padding:14px 0 14px 16px;vertical-align:top">
            <div style="width:52px;border-radius:8px;background:#242424;text-align:center;font-family:${FONT};padding:6px 0">
              <div style="color:#1db954;font-size:11px;font-weight:700;letter-spacing:.5px">${esc(month)}</div>
              <div style="color:#fff;font-size:22px;font-weight:800;line-height:1.1">${d.getUTCDate()}</div>
              <div style="color:#b3b3b3;font-size:11px">${esc(weekday)}</div>
            </div>
          </td>
          <td style="padding:14px 14px;vertical-align:middle;font-family:${FONT}">
            <div style="color:#fff;font-size:16px;font-weight:700">${esc(c.artist.name)}</div>
            ${showName ? `<div style="color:#b3b3b3;font-size:13px;padding-top:2px">${esc(showName)}</div>` : ''}
            <div style="color:#b3b3b3;font-size:13px;padding-top:2px">${esc(c.venue)}${c.city ? ` &middot; ${esc(c.city)}` : ''}${c.time ? ` &middot; ${esc(formatTime(c.time))}` : ''}</div>
            ${onsale}
          </td>
          <td width="84" style="padding:14px 16px 14px 0;vertical-align:middle;text-align:right">
            <a href="${esc(c.url)}" style="display:inline-block;border:1px solid #1db954;color:#1db954;font:700 13px ${FONT};text-decoration:none;padding:7px 14px;border-radius:999px">Tickets</a>
          </td>
        </tr>
      </table>
    </td></tr>`;
}

const normalizeTitle = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

const sectionHeading = (title) =>
  `<tr><td style="padding:22px 4px 10px;font:800 13px ${FONT};color:#b3b3b3;letter-spacing:1px;text-transform:uppercase">${esc(title)}</td></tr>`;

export async function sendPlaylistEmail(result) {
  await send(buildPlaylistEmail(result));
}

export function buildPlaylistEmail({ playlist, tracks, releases, concerts = null }, now = new Date()) {
  const groups = selectNewReleases(releases, config.emailLookbackDays, now);
  const releaseCount = groups.reduce((n, g) => n + g.releases.length, 0);
  const warning = expiryWarning();
  const from = formatDay(nyDay(new Date(now.getTime() - (config.emailLookbackDays - 1) * DAY_MS)), { month: 'short', day: 'numeric' });
  const to = formatDay(nyDay(now), { month: 'short', day: 'numeric' });

  const showCount = concerts?.length || 0;
  const summary = [
    releaseCount
      ? `${releaseCount} new release${releaseCount === 1 ? '' : 's'} from ${groups.length} artist${groups.length === 1 ? '' : 's'}`
      : 'No new releases from your artists this week',
    showCount ? `${showCount} new show${showCount === 1 ? '' : 's'} near ${config.concertCenter.name}` : '',
  ].filter(Boolean).join(' · ');
  const concertsHtml = showCount
    ? `${sectionHeading(`New shows near ${config.concertCenter.name}`)}
      <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${concerts.map((c) => concertRow(c, now)).join('')}</table></td></tr>`
    : '';

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0b0b0b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0b">
  <tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
      <tr><td style="padding:28px 24px;border-radius:12px;background:#1db954;background-image:linear-gradient(135deg,#1db954,#127a37);font-family:${FONT}">
        <div style="color:#000;font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;opacity:.75">${esc(from)} &ndash; ${esc(to)}</div>
        <div style="color:#000;font-size:28px;font-weight:800;padding:4px 0 6px">New Music Friday</div>
        <div style="color:#000;font-size:15px;padding-bottom:18px">${esc(summary)}</div>
        <a href="${esc(playlist.url)}" style="display:inline-block;background:#000;color:#fff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px">&#9654;&nbsp; Open playlist</a>
      </td></tr>
      ${warning ? `<tr><td style="padding:12px 0 0"><div style="background:#3a2a00;border:1px solid #f5c26b;color:#ffd98a;border-radius:8px;padding:12px 14px;font:14px/1.4 ${FONT}">${esc(warning)}</div></td></tr>` : ''}
      ${groups.length ? `${showCount ? sectionHeading('New music') : '<tr><td style="padding:16px 0 0"></td></tr>'}
      <tr><td>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${groups.map(artistCard).join('')}</table>
      </td></tr>` : ''}
      ${concertsHtml}
      <tr><td style="padding:8px 4px;font:12px/1.5 ${FONT};color:#8a8a8a;text-align:center">
        The playlist has all ${tracks.length} tracks from the last ${config.lookbackDays} days.
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;

  const text = [
    `New Music Friday (${from} - ${to}): ${summary}`,
    `Playlist: ${playlist.url}`,
    warning ? `\n${warning}` : '',
    ...groups.flatMap(({ artist, releases: rs }) => [
      '',
      artist.name,
      ...rs.map((r) => `  ${r.type}: ${r.name} (${formatDay(r.releaseDate)}) ${r.url}`),
    ]),
    ...(showCount
      ? ['', `NEW SHOWS NEAR ${config.concertCenter.name.toUpperCase()}`, ...concerts.map((c) =>
        `  ${formatDay(c.date)}  ${c.artist.name} @ ${c.venue}${c.city ? `, ${c.city}` : ''}${c.onsale && new Date(c.onsale) > now ? ` (on sale ${formatOnsale(c.onsale)})` : ''} ${c.url}`)]
      : []),
  ].join('\n');

  const names = groups.map((g) => g.artist.name);
  const subject = releaseCount
    ? `New Music Friday: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3} more` : ''}${showCount ? ` + ${showCount} show${showCount === 1 ? '' : 's'}` : ''}`
    : showCount
      ? `New Music Friday: ${showCount} new show${showCount === 1 ? '' : 's'} near ${config.concertCenter.name}`
      : 'New Music Friday: nothing new this week';

  return { subject, html, text };
}

export async function sendFailureEmail(error) {
  await send({
    subject: 'New Music Friday failed',
    text: `This week's playlist could not be built:\n\n${error.message}\n\nIf this mentions invalid_grant, run "npm start", click reconnect, and try again.`,
    html: `<p>This week's playlist could not be built:</p><pre>${esc(error.message)}</pre><p>If this mentions <code>invalid_grant</code>, run <code>npm start</code>, click reconnect, and try again.</p>`,
  });
}
