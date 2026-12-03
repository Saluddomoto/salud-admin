-- ================================================================
-- Google連携の定期同期（カレンダー → 予定、Meet Recordings → 議事録）
-- /api/cron/google-sync を、30分おき・日本時間の7:00〜22:30だけ呼ぶ。
-- ※ <CRON_SECRET> は、ほかのcron（daily-digest など）と同じ値（Vercelの環境変数 CRON_SECRET）。
-- ※ timeout_milliseconds を長めにしている理由: 同期に十数秒〜数十秒かかり、
--    pg_net の標準（5秒）だと、サーバーは動いているのに、応答が「タイムアウト」と記録されるため。
-- ※ 失敗の理由は応答のJSON（net._http_response）に残る:
--    select id, status_code, content from net._http_response order by created desc limit 5;
-- ================================================================
select cron.schedule(
  'google-sync',
  '*/30 22,23,0-13 * * *',
  $cmd$select net.http_get(
    url := 'https://salud-admin-azure.vercel.app/api/cron/google-sync',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    timeout_milliseconds := 60000
  )$cmd$
);
