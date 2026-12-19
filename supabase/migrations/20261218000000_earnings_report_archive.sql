create table public.earnings_report_archive (
  ticker text not null,
  report_date date not null,
  report jsonb not null,
  primary key (ticker, report_date)
);
create index earnings_report_archive_date on public.earnings_report_archive(report_date);
alter table public.earnings_report_archive enable row level security;
revoke all on public.earnings_report_archive from anon, authenticated;
grant select, insert, update on public.earnings_report_archive to service_role;
