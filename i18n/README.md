# English / 繁體中文

`i18n.js` puts the EN / 中文 buttons on the page and swaps the text in place. The pages themselves are not changed: the scanner is written in English, the v8 pages in Chinese, and the dictionaries here hold the other language. The reader's choice is kept in the browser (`ts_lang`). The scanner's buttons also switch the v8 pages it shows in frames.

Text without a translation stays as it is written. That is on purpose for news headlines from the feeds and the Monis pages. The catalyst notes are translated sentence by sentence by `runner/zh.js` into `data/auto/zh.json`; the page loads that file after the dictionaries (`late` in `scanner.json`).

## Files

- `scanner.json`: English to Chinese, for the scanner, theme history and "How it works".
- `v8.json`: Chinese to English, for `v8/index.html` and `v8/signal.html`.
- `names.json`: theme, sector and industry names in Chinese. Names of themes the scanner finds by itself come with the data instead (`runner/tidy.js` asks Gemini for `name_zh`), and so do the news lines in "What's new" (`runner/premail.js`).
- `tools/collect.js`: opens every part of a page and lists its text, or with `--missing` the text that has no translation yet.

## Keys

The key is the text on the page with the changing parts taken out:

| In the key | Stands for |
| --- | --- |
| `{0}` `{1}` | numbers, with their sign |
| `{D0}` `{T0}` | dates and times, written the way the other language writes them |
| `{N0}` | a name from `names.json` |
| `{S0}` | a stock ticker or other capitals |
| `{L0}` | a list, such as "NVDA +5%, MU +3% and AMD +2%" |
| `⟨0⟩…⟨/0⟩` `⟨0/⟩` | a tag inside the sentence (bold, link, swatch). All of them must be in the translation too |

`{0:wan}` and `{0:yi}` in an English text turn 萬 and 億 into plain numbers.

Lines that are put together from parts go in `re`: a regular expression and a template. `{1}` is the group as it is, `{1:tr}` is translated, and `{1:list}`, `{1:semi}` and `{1:and}` translate each part of a list.

## When you change text on a page

Change the key here in the same commit. To find what is missing:

    python3 -m http.server 8765
    node i18n/tools/collect.js --missing --quick --desktop scanner v8 signal

The result is in `i18n/tools/out/`. Leave out `--quick` to open every theme, wave and trade (slow).
