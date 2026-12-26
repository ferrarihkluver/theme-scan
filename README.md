# Theme scanner website

A copy of the Theme scanner, Strategy v8 and the Monis pages that opens in any browser, without claude.ai.

- `index.html` is the scanner. The **Strategy v8** and **Monis** tabs load `v8/` and `monis/`.
- `data/` holds the latest prices, theme stages, radar groups and auto-added themes.
- `.github/workflows/keeper.yml` starts the other jobs on time. GitHub's own timer (the `schedule:` lines in the
  workflows) has started almost none of the scheduled runs in this repository, so a small job, the Keeper
  (`runner/keeper.js`), runs around the clock instead: every 5 minutes it reads the New York time and Alpaca's market
  calendar (holidays, early closes) and starts the premarket scan, the price refresh, the v8 signal and the health
  check when they are due and not already running. Before GitHub's 6-hour job limit it starts the next Keeper run,
  which takes over, and the refresh and premarket jobs start a Keeper if none is running. The schedules stay as
  backups. If the Keeper ever stops: Actions > Keeper > Run workflow (mode "loop").
- `.github/workflows/refresh.yml` keeps `data/` current while the US market is open (Monday to Friday, 9:25 AM to
  4:35 PM New York). Each run starts `runner/loop.js`, which updates every 10 minutes until the session ends, so one
  run covers the whole day; a run that reaches GitHub's 6-hour limit starts the next one itself.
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
tries again an hour later. The same happens when Google's servers are overloaded: Flash-Lite takes over for that run, and
if it doesn't answer either, Gemini rests for an hour. Neither a limit nor an overload uses up one of the 3 tries.

Optional: repository variables `GEMINI_MODEL` and `GEMINI_LITE_MODEL` pick the models (defaults `gemini-flash-latest`
and `gemini-flash-lite-latest`; if Google retires a model, the job switches to the newest Flash model by itself).

## Morning email

After each US close `runner/daily.js` (part of the price refresh) writes a short summary to `data/mail/daily.json`: the
market, new signals, new themes from the radar, themes that moved up or weakened since the trading day before, the top
5 Rising or Established themes with their leaders, and up to 3 Early themes to watch. The Google script below emails it
at about 7 AM Hong Kong time through your own Gmail, once per US trading day (the 9 PM run catches up if the morning
one found nothing). The wording and content can change here without touching the Google script again.

## What's new today

The box "What's new today" at the top of the Scanner tab uses the same rules: `runner/today.js` writes
`data/live/today.json` before the open, every 10 minutes during the session (live, against the close before) and after the
close, and `today.js` draws it. Its market news is read again about every 2 hours, with Gemini's Lite model first.

## Automatic themes

The radar groups stocks by how they move. `runner/tidy.js` then lets Gemini check each new group once: it gives it a plain
name, takes out a stock that does another business, merges it into one of the tracked themes when it is the same business,
or moves it to "Mixed movers" when its stocks have nothing in common. Mixed movers stay off the board, the leaders and the
emails. The decision is kept in `data/auto/list.json`; when the radar adds a stock, the group is checked again.

## Earnings dates and stop levels

The leader table shows two stops per stock: the lowest price of the last 3 trading days (tight) and the 50 EMA (trend).
`runner/earnings.js` reads Nasdaq's public earnings calendar once a day, 60 days ahead, into `data/live/earn.json`.

Above the table the reader can enter an account size and the most to lose per trade. Each stop then shows a share count: the
most to lose divided by the distance to the stop, rounded down, never more than the account can buy. Both numbers stay in the
reader's browser (`ts_size` in localStorage) and are never sent anywhere.

## Big market dates

`data/events.json` holds the Fed rate decisions, inflation (CPI) and jobs reports of 2027, taken by hand from the official
schedules of the Federal Reserve and the Bureau of Labor Statistics. "What's new today" shows those of the next 7 days (or the
next one), and both emails list them through `runner/events.js`. On the day itself the date is also in the subject of the email
before the open. New dates have to be added once a year; the health check warns 3 weeks before the list runs out.

## Live score

After each close `runner/score.js` adds the day's signals to `data/auto/score.json` and never removes one. It then fills in
what happened: the theme's liquid stocks bought at the next open and held to the close of trading day 5, 20 and 60, next
to SPY over the same days. `score.js` shows it at the top of "How it works and test results".

## Signal grades

Every new signal, new theme and theme that turns Rising gets a grade on that day from 4 checks: within 10% of the 1-year
high, a third of the liquid stocks Leading, ahead of SPY over 60 days, and calm (the daily moves of the last 20 days have a
standard deviation under 2%). All 4 is A, 3 is B, fewer is C. The rule is in `grade()` in `runner/daily.js` and `gradeOf()` in
`index.html`: change both together. The calm number is place 16 of a theme's row in the scan. "How it works" has the test on
775 burst signals since 2015; the live score adds up each grade.

## English / 繁體中文

The buttons at the top switch every page except Monis. The scanner is written in English and the v8 pages in Chinese; `i18n.js` swaps the text using the dictionaries in `i18n/`. The catalyst notes come from `data/auto/zh.json`: `runner/zh.js` translates every new sentence with Gemini after the notes are written, and the page puts the sentences together. A sentence without a good translation stays in English. When text on a page changes, change its key in the dictionary too: see [i18n/README.md](i18n/README.md).

## Email before the US open

From 8:00 AM New York until the open, `runner/premail.js` (part of the premarket job) writes `data/mail/premarket.json`
every 10 minutes: up to 5 breaking news stories, new trends (new signals, new themes, themes that moved up at the last
close, and quiet themes where most stocks jump this morning), themes and sectors new among the month's leaders, strong
themes moving up, running themes under pressure, and big stock moves with their news. The headlines come from Google News
and Alpaca, read at 8:00 and again after the 8:30 economic reports; Gemini picks and shortens them, and every story links
to its headline. Without Gemini the headlines are picked by source and subject. The Google script emails it once, at about
8:55 AM New York (9:55 PM Hong Kong in winter, 8:55 PM in summer).

## Your own trades

Reply to any of the emails with `buy NVDA 182.5 100` (price, then shares; `stop 171` after it sets your own stop) and the Google
script follows the trade: it emails you when the stock closes below its stop, and lists your trades in the morning email.
`sell`, `stop`, `trades` and `undo` work the same way. Without a stop of your own it uses both of the scanner's: the lowest price
of the last 3 days and the 50 EMA. The trades live only in that private Google project. This repository gives it the same closing
prices for everybody: `runner/closes.js` writes about 2,000 stocks and ETFs to `data/live/px.json` once after each close.

## Daily health check

The Keeper starts `.github/workflows/health.yml` 2 hours 20 minutes after each US close (about 7:20 AM Hong Kong in
winter, 6:20 AM in summer). It checks that the prices, the premarket scan, the v8 signal, the catalyst notes and
both scanner emails all updated for the last trading day, starts a missed price refresh or v8 signal once, and writes `data/health.json`.

Alerts arrive as GitHub issues: when something is wrong, the check opens an issue "Website alert: ..." that mentions
the repository owner, so GitHub emails it; later problems are added to the same issue as comments, and the issue
closes by itself once a check finds everything working. (GitHub's own "Run failed" emails only go to whoever started
a run, and the Keeper's runs belong to GitHub's bot.) The Keeper alerts the same way when the price refresh or the
premarket scan fails 3 times in a row in one day (it then stops restarting it until the next day), when the v8 signal or
the health check fails twice (it tries once more 30 minutes after a failure), or when it cannot start its next run.
Actions > Daily health check > Run workflow with "Fail on purpose once" ticked sends a test alert.

If GitHub starts no job at all, nothing above can email. The Google script below (`google/v8-signal-gmail.gs`) also
watches the site: when the website's prices are older than the last US trading day, it emails
"Theme scanner website is behind" (once a day). It needs the current version of the script, copied from the v8 page.

If something breaks: open Actions, click the failed run, and read the red lines. Most problems are an Alpaca key that
expired (make new keys and update the two secrets). If nothing updates at all, restart the Keeper: Actions > Keeper >
Run workflow (mode "loop"). Actions > Refresh prices > Run workflow updates the site right away.

## What still needs Claude

Monis Day by Day: new months are researched by reading @mmonis's posts on X in a browser that is signed in to X,
so they cannot run on their own. Everything already published stays on the site.

## Strategy v8 daily signal

`.github/workflows/v8-signal.yml` runs `runner/v8signal.js` at 21:35 UTC Monday to Friday (about 5:35 AM Hong Kong,
after the US close) and again at 12:35 UTC Tuesday to Saturday (8:35 PM Hong Kong, before the US open).

- It adds the newest days to the stored Nasdaq-100 history (`v8/data2/sig.json`): official closes from FRED (or, when
  FRED stalls or doesn't have the day yet, the same official close from Nasdaq's index history or Yahoo), open and
  intraday low from QQQ on Alpaca. If no source has the latest close yet, it estimates it from QQQ and says so; the
  next run re-checks with the official close and only sends again if the answer changed.
- It runs the v8 page's own signal code (SigCore, read out of `v8/index.html`), writes `data/v8/signal.json` and
  `data/v8/history.json`, and the v8 page shows the card "今日信號" from it (`v8/live.js`).
- It sends the message to whichever of these is set up as repository secrets:
  - **ntfy phone push**: `NTFY_TOPIC` (a long private name you make up; subscribe to the same name in the ntfy app).
  - **Gmail**: `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` (a Google app password, not your normal password).
    Optional `MAIL_TO` if it should go to another address.
  - **Telegram** (optional): `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Actions > v8 daily signal > Run workflow sends the latest signal now.
- `runner/v8data.js` runs next and adds the day to the backtests ("歷史回測"). `v8/data2/` is the history the page came
  with, up to 2026-10-26; the days since are in `data/v8/bt/` (`ext.json`: closes and prices; `w1.json` to `w20.json`:
  the starts that completed a holding period of 1 to 20 years). The page joins the two. Only official closes are stored,
  so a day whose close was an estimate comes with the next run. The sums are done by the page's own code.

`google/v8-signal-gmail.gs` is a Google Apps Script that emails the signal from your Google account (no secrets). It
sends the website's own signal (`data/v8/signal.json`), so the email and the site agree; if the GitHub job is behind, it
works the signal out by itself, from closing prices only. If you missed a ladder order, reply to a v8 email with only
"miss 3" (tranche 3) and the emails count your own account; "miss 0" clears it. That setting stays in your Google
project. The script also sends the two scanner emails and warns when the website stops updating. The v8 page has a "複製 script" box with the setup steps.

## Setup (once)

1. Settings > Secrets and variables > Actions > New repository secret:
   `ALPACA_KEY_ID` (your Alpaca API Key ID) and `ALPACA_SECRET_KEY` (your Alpaca Secret Key).
   The keys stay in GitHub's secret store; they are never written to this repository.
2. Settings > Pages: Source = Deploy from a branch, Branch = `main`, folder `/ (root)`.
3. Actions > Refresh prices > Run workflow, to load the prices the first time (about 4 minutes).

The site is public: anyone with its address can open it.
