/**
 * クライアントが記入するスプレッドシートの更新を、LINEの通知専用グループに知らせる。
 *
 * 設定(各スプレッドシートごとに1回):
 *  1. スプレッドシートを開く → 拡張機能 → Apps Script に、このコードを貼る。
 *  2. プロジェクトの設定 → スクリプト プロパティ に次の3つを追加する。
 *       NOTIFY_URL     https://salud-admin-azure.vercel.app/api/notify/sheet
 *       NOTIFY_SECRET  (Vercelの SHEET_NOTIFY_SECRET と同じ値)
 *       CLIENT_NAME    お客様名(例: ○○建設)
 *  3. 関数 setup を1回実行して、権限を許可する(編集時のトリガーが作られる)。
 *
 * 仕組み: 編集のたびに通知すると連発するため、編集を記録しておき、
 *         最後の編集から約5分後に、1通にまとめて送る。
 */
const QUIET_MINUTES = 5;

function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  ScriptApp.newTrigger('flushNotify').timeBased().everyMinutes(5).create();
}

// 編集を記録する(通知はまとめて後で送る)
function onSheetEdit(e) {
  if (!e || !e.range) return;
  const p = PropertiesService.getScriptProperties();
  const pending = JSON.parse(p.getProperty('PENDING') || '{"count":0,"cells":[],"sheet":""}');
  pending.count += 1;
  pending.sheet = e.range.getSheet().getName();
  const a1 = e.range.getA1Notation();
  if (pending.cells.length < 8 && pending.cells.indexOf(a1) < 0) pending.cells.push(a1);
  pending.last = Date.now();
  p.setProperty('PENDING', JSON.stringify(pending));
}

// 最後の編集から QUIET_MINUTES 経っていれば、1通にまとめて送る
function flushNotify() {
  const p = PropertiesService.getScriptProperties();
  const raw = p.getProperty('PENDING');
  if (!raw) return;
  const pending = JSON.parse(raw);
  if (Date.now() - pending.last < QUIET_MINUTES * 60 * 1000) return;

  const res = UrlFetchApp.fetch(p.getProperty('NOTIFY_URL'), {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + p.getProperty('NOTIFY_SECRET') },
    payload: JSON.stringify({
      client: p.getProperty('CLIENT_NAME') || '',
      sheet: pending.sheet,
      url: SpreadsheetApp.getActive().getUrl(),
      count: pending.count,
      cells: pending.cells,
    }),
    muteHttpExceptions: true,
  });
  // 送れたときだけ記録を消す(失敗したら次回また試す)
  if (res.getResponseCode() === 200) p.deleteProperty('PENDING');
}
