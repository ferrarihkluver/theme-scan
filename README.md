# Theme scanner website

A copy of the Theme scanner, Strategy v8 and the Monis pages that opens in any browser, without claude.ai.

- `index.html` is the scanner. The **Strategy v8** and **Monis** tabs load `v8/` and `monis/`.
- `data/` holds the latest prices, theme stages, radar groups and auto-added themes.
- `.github/workflows/refresh.yml` updates `data/` about every 10 minutes while the US market is open
  (Monday to Friday, 9:30 AM to 4:30 PM New York). GitHub sometimes starts scheduled runs a few minutes late.
- `.github/workflows/premarket.yml` runs `runner/premarket.js` about every 10 minutes from 4:10 to 9:50 AM New York
  (Monday to Friday). It compares premarket prices with the previous close, groups the moves by theme and writes
  `data/live/pre.json`; `pre.js` shows it at the top of the Scanner tab.
- `runner/run.js` does the update: it opens the scanner in headless Chrome and runs the same refresh as the Mac app,
  with prices from Alpaca.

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
