# New Music Friday

A stripped-down version of SpotifyDemo. Pick artists in a local web page; every Friday at 8:00am (New York time) a GitHub Action rebuilds a Spotify playlist with everything they released in the last 30 days, then emails you what's new since last Friday: one card per artist listing each new album/EP/single, with a link to the playlist.

- **Artists** live in `artists.json` in this repo. The local page commits and pushes it automatically when you add or remove someone.
- **The weekly job** is `.github/workflows/weekly.yml` (free on a private repo). [cron-job.org](https://cron-job.org) starts it at exactly 8:00am New York time via the GitHub API (`workflow_dispatch`), since GitHub's own scheduler often runs hours late. The workflow's own schedule is a backup that only runs if the 8am run didn't succeed.
- **Concerts** (optional, needs `TICKETMASTER_API_KEY`): the email also lists newly announced Ticketmaster shows within `CONCERT_RADIUS_MILES` (default 25) of Philly. `concerts.json` remembers each artist's Ticketmaster match and which shows were already emailed; only the GitHub Action updates and commits it, so the first email lists every upcoming show and later ones only new announcements.
- **Your Spotify login** is stored locally in `~/Library/Application Support/NewMusicFriday/data/` and copied to the repo's Actions secrets.

## One-time setup

1. **Spotify**: in the [dashboard](https://developer.spotify.com/dashboard), open your app, add the Redirect URI `http://127.0.0.1:8888/callback`, and copy the Client ID and Client Secret into `.env`.
2. **Gmail**: turn on 2-Step Verification, create an [App Password](https://myaccount.google.com/apppasswords), and put your address and that password in `.env` as `GMAIL_USER` / `GMAIL_APP_PASSWORD`.
3. `npm install`, `npm start`, open http://127.0.0.1:8888, click **Connect Spotify**.
4. `gh auth login`, create the private repo and push (`gh repo create NewMusicFriday --private --source . --push`).
5. `npm run setup:github` to copy `.env` + your Spotify login into the repo's secrets.
6. Test it: `gh workflow run weekly.yml`, then `gh run watch`.

## Every 6 months

Spotify logins expire 6 months after you connect. The email warns you 3 weeks ahead. To renew: `npm start`, click **reconnect**. The page updates the GitHub secret for you (needs `gh` logged in).

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Local UI for picking artists |
| `npm run generate` | Rebuild the playlist now from your machine |
| `npm run generate:email` | Same, and send the email |
| `npm run setup:github` | Push `.env` settings + Spotify login to GitHub Actions secrets |
