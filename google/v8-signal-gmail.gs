/**
 * Strategy v8 daily signal by Gmail, from Google (Apps Script). Optional backup to the GitHub email.
 *
 * It reads the signal that the website's "v8 daily signal" job publishes
 * (https://ferrarihkluver.github.io/theme-scan/data/v8/signal.json) and emails it to you from your own Gmail.
 * Nothing secret is needed: the script runs inside your Google account.
 *
 * Setup (once, about 3 minutes):
 *   1. Open https://script.google.com > New project. Delete the sample code and paste this whole file. Save.
 *   2. In the function menu at the top pick "setup" and press Run. Allow the permissions it asks for
 *      (read web pages, send email as you, run on a timer).
 *   3. Done. It checks at about 6 AM and 9 PM Hong Kong time and emails each new signal once.
 *      Press Run on "sendV8Signal" any time to get the latest one now.
 */
const V8_URL = 'https://ferrarihkluver.github.io/theme-scan/data/v8/signal.json';
const V8_PAGE = 'https://ferrarihkluver.github.io/theme-scan/#v8';

function setup() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'sendV8Signal') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sendV8Signal').timeBased().atHour(6).nearMinute(15).everyDays(1).inTimezone('Asia/Hong_Kong').create();
  ScriptApp.newTrigger('sendV8Signal').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone('Asia/Hong_Kong').create();
  sendV8Signal(true);
}

function sendV8Signal(force) {
  const me = Session.getActiveUser().getEmail();
  const props = PropertiesService.getUserProperties();
  const r = UrlFetchApp.fetch(V8_URL + '?t=' + Date.now(), {muteHttpExceptions: true});
  if (r.getResponseCode() !== 200) {
    if (force === true) GmailApp.sendEmail(me, 'v8 信號：網站暫時取不到', 'HTTP ' + r.getResponseCode() + '\n' + V8_PAGE);
    return;
  }
  const s = JSON.parse(r.getContentText());
  const key = s.asof + '|' + Math.round(s.target * 1000) + '|' + s.alloc;
  const ageDays = (Date.now() - Date.parse(s.generated)) / 864e5;
  if (ageDays > 4 && props.getProperty('staleWarned') !== s.asof) {
    props.setProperty('staleWarned', s.asof);
    GmailApp.sendEmail(me, 'v8 信號：網站超過 4 日沒有更新', '最後一次是 ' + s.asof + ' 收市。請看 GitHub 的 Actions > v8 daily signal 有沒有出錯。\n' + V8_PAGE);
    return;
  }
  if (force !== true && props.getProperty('lastKey') === key) return;   // already emailed this one
  const lines = s.text.split('\n');
  const subject = (props.getProperty('lastAsof') === s.asof && props.getProperty('lastKey') !== key ? '🔁 更正 ' : '') + lines[1] + '｜' + lines[0];
  GmailApp.sendEmail(me, subject, s.text);
  props.setProperty('lastKey', key);
  props.setProperty('lastAsof', s.asof);
}
