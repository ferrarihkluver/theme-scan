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

## Setup (once)

1. Settings > Secrets and variables > Actions > New repository secret:
   `ALPACA_KEY_ID` (your Alpaca API Key ID) and `ALPACA_SECRET_KEY` (your Alpaca Secret Key).
   The keys stay in GitHub's secret store; they are never written to this repository.
2. Settings > Pages: Source = Deploy from a branch, Branch = `main`, folder `/ (root)`.
3. Actions > Refresh prices > Run workflow, to load the prices the first time (about 4 minutes).

The site is public: anyone with its address can open it.
