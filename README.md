# Theme scanner website

A copy of the Theme scanner, Strategy v8 and the Monis pages that opens in any browser, without claude.ai.

- `index.html` is the scanner. The **Strategy v8** and **Monis** tabs load `v8/` and `monis/`.
- `data/` holds the latest prices, theme stages, radar groups and auto-added themes.
- `.github/workflows/refresh.yml` keeps `data/` current while the US market is open (Monday to Friday, 9:25 AM to
  4:35 PM New York). Each run starts `runner/loop.js`, which updates every 10 minutes until the session ends, so one
  run covers the whole day; the schedule starts a backup run every 30 minutes in case GitHub skips or delays one.
  A run that starts early waits for its window, a run that reaches GitHub's 6-hour limit starts the next one itself,
  and the premarket job starts the refresh job just before the open, so one schedule that GitHub does start each
  morning covers the day. Holidays and early closes come from Alpaca's market calendar.
- Each update runs `runner/run.js` (the scanner in headless Chrome doing the same refresh as the Mac app: Alpaca
  prices, stages, the new theme radar, themes it adds by itself, leaders, failed signals), then `runner/notes.js`
  (catalyst notes, below), then commits the new data. Once a day the radar's list of liquid stocks is refreshed
  from Nasdaq's stock screener, so new listings and stocks that become active later are scanned too.
- `.github/workflows/premarket.yml` runs `runner/premarket.js` about every 10 minutes from 4:10 to 9:50 AM New York
  (Monday to Friday). It compares premarket prices with the previous close, groups the moves by theme and writes
  `data/live/pre.json`; `pre.js` shows it at the top of the Scanner tab.

## Catalyst notes (no Claude needed)

`runner/notes.js` writes the catalyst note (date, what happened, why it moved the stocks, a news link, a lesson) for
every wave, new theme and failed signal the scanner finds after the last build. It collects news headlines on the
theme's stocks from around the low and the signal: a Google News search by company name (names from Nasdaq's stock
list) is the main source, and Alpaca's news is added (its archive only starts in May 2026). Then:

- with the `GEMINI_API_KEY` secret, Gemini writes the note from those headlines and the price data only, and names new
  themes from the company names and industries. The answer is checked before it is used: the link must be the
  headline Gemini picked from the list, and the date must be real. When no headline explains the move, the note says
  so and links a Google News search for that week.
- if Google News does not answer, the notes wait for the next run; after a day without it they use Alpaca's news.
- without the key, or when Gemini fails or hits its limit, the note is built from the best-matching headline, and
  Gemini tries again later (up to 3 times, 3 hours apart). The note says which way it was written.

Claude's researched notes that came with the page are never replaced. It also keeps a permanent record in
`data/auto/notes.json` of every big wave that ends and every failed signal, so Theme history keeps them after they
slide out of the months the scanner re-checks; the heatmaps keep every new month and quarter. New theme names and
notes are in `data/auto/story.json`.

Gemini's free plan allows only a few Flash calls a day (20 in late 2026) but many more Flash-Lite calls: when Flash
runs out, Flash-Lite writes the notes for the next 3 hours; when both run out, headline notes are written and Gemini
tries again an hour later (a limit never uses up one of the 3 tries).

Optional: repository variables `GEMINI_MODEL` and `GEMINI_LITE_MODEL` pick the models (defaults `gemini-flash-latest`
and `gemini-flash-lite-latest`; if Google retires a model, the job switches to the newest Flash model by itself).

## Daily health check

`.github/workflows/health.yml` runs after each US session (about 7:20 AM Hong Kong, with two backups). It checks that
the prices, the premarket scan, the v8 signal and the catalyst notes all updated for the last trading day, starts a
missed price refresh or v8 signal once, and writes `data/health.json`. When something is wrong the run fails, and
GitHub emails the repository owner "Run failed: Daily health check"; the run's summary says what broke and what to try.
Actions > Daily health check > Run workflow with "Fail on purpose once" ticked checks that the email arrives.

If GitHub starts no job at all, nothing above can email. The Google script below (`google/v8-signal-gmail.gs`) also
watches the site: when the website's prices are older than the last US trading day, it emails
"Theme scanner website is behind" (once a day). It needs the current version of the script, copied from the v8 page.

If something breaks: open Actions, click the failed run, and read the red lines. Most problems are an Alpaca key that
expired (make new keys and update the two secrets) or GitHub pausing scheduled jobs after 60 days without a commit
(Actions > the workflow > Enable workflow). Actions > Refresh prices > Run workflow updates the site right away.

## What still needs Claude

Monis Day by Day: new months are researched by reading @mmonis's posts on X in a browser that is signed in to X,
so they cannot run on their own. Everything already published stays on the site.

## Strategy v8 daily signal

`.github/workflows/v8-signal.yml` runs `runner/v8signal.js` at 21:35 UTC Monday to Friday (about 5:35 AM Hong Kong,
after the US close) and again at 12:35 UTC Tuesday to Saturday (8:35 PM Hong Kong, before the US open).

- It adds the newest days to the stored Nasdaq-100 history (`v8/data2/sig.json`): official closes from FRED, open and
  intraday low from QQQ on Alpaca. If FRED does not have the latest close yet, it estimates it from QQQ and says so;
  the evening run re-checks with the official close and only sends again if the answer changed.
- It runs the v8 page's own signal code (SigCore, read out of `v8/index.html`), writes `data/v8/signal.json` and
  `data/v8/history.json`, and the v8 page shows the card "今日信號" from it (`v8/live.js`).
- It sends the message to whichever of these is set up as repository secrets:
  - **ntfy phone push**: `NTFY_TOPIC` (a long private name you make up; subscribe to the same name in the ntfy app).
  - **Gmail**: `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` (a Google app password, not your normal password).
    Optional `MAIL_TO` if it should go to another address.
  - **Telegram** (optional): `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Actions > v8 daily signal > Run workflow sends the latest signal now.

`google/v8-signal-gmail.gs` is a Google Apps Script that works out the same signal inside your Google account and
emails it (no secrets, independent of the GitHub job). The v8 page has a "複製 script" box with the setup steps.

## Setup (once)

1. Settings > Secrets and variables > Actions > New repository secret:
   `ALPACA_KEY_ID` (your Alpaca API Key ID) and `ALPACA_SECRET_KEY` (your Alpaca Secret Key).
   The keys stay in GitHub's secret store; they are never written to this repository.
2. Settings > Pages: Source = Deploy from a branch, Branch = `main`, folder `/ (root)`.
3. Actions > Refresh prices > Run workflow, to load the prices the first time (about 4 minutes).

The site is public: anyone with its address can open it.
