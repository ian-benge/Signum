-- Trade emails are opt-in. Flip the column default and existing rows that
-- inherited the old default-on value. Members can turn mail back on from Positions.

alter table public.profiles
  alter column position_trade_emails set default false;

update public.profiles
  set position_trade_emails = false
  where position_trade_emails is distinct from false;

comment on column public.profiles.position_trade_emails is
  'When true, IB Market Data sends desk email for position open/close alerts on this member''s books. Default off.';

notify pgrst, 'reload schema';
