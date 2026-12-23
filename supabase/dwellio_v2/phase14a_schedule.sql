-- Optional, separate scheduler activation. Run only in the intended project.
-- Uses the database's UTC cron schedule. Secrets stay out of cron.job.
begin;
do $$
begin
 if not exists(select 1 from vault.decrypted_secrets where name='dwellio_sms_project_url' and decrypted_secret ~ '^https://[a-z0-9]+[.]supabase[.]co$')
 or not exists(select 1 from vault.decrypted_secrets where name='dwellio_sms_worker_secret' and length(decrypted_secret)>=32)
 or not exists(select 1 from vault.decrypted_secrets where name='dwellio_sms_anon_jwt' and length(decrypted_secret)>30)
 then raise exception 'Configure the SMS scheduler secrets first'; end if;
end $$;
-- 08:00 through 18:59 Nairobi time. Up to ten records per invocation.
select cron.schedule('dwellio-tenant-sms','* 5-15 * * *',$job$
 select net.http_post(
  url:=(select decrypted_secret from vault.decrypted_secrets where name='dwellio_sms_project_url')||'/functions/v1/dwellio-sms-worker',
  headers:=jsonb_build_object('Content-Type','application/json',
    'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='dwellio_sms_anon_jwt'),
    'x-dwellio-worker',(select decrypted_secret from vault.decrypted_secrets where name='dwellio_sms_worker_secret')),
  body:='{}'::jsonb,timeout_milliseconds:=120000
 );
$job$);
commit;
