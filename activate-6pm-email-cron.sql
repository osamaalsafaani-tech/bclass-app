-- شغّل هذا الكود مرة واحدة في Supabase -> SQL Editor
-- بعد تفعيل الإضافتين pg_cron و pg_net من (Database -> Extensions)
-- التوقيت: الساعة 6:00 مساءً بتوقيت السعودية (15:00 UTC) كل يوم من السبت إلى الخميس (ما عدا الجمعة)

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('bclass-daily-6pm-email-report')
where exists (select 1 from cron.job where jobname = 'bclass-daily-6pm-email-report');

select cron.schedule(
  'bclass-daily-6pm-email-report',
  '0 15 * * 0,1,2,3,4,6',
  $$
  select net.http_post(
    url := 'https://pjqhgwkvetfjpahxfxvq.supabase.co/functions/v1/EMAIL_WEBHOOK_URL',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
