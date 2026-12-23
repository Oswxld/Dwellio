-- Optional, after phase14b.sql. Daily 06:00 Nairobi, UTC scheduler.
select cron.schedule('dwellio-monthly-drafts','0 3 * * *','select dwellio_private.open_monthly_drafts()');
