-- Keep the book and its lots for retention, and remember the SnapTrade account
-- even if the brokerage connection is later removed locally.
alter table public.position_books
  add column removed_brokerage_account_id text;

drop index public.position_books_firm_owner_title_idx;
create unique index position_books_firm_owner_title_idx
  on public.position_books (firm_id, owner_id, lower(trim(title)))
  where removed_brokerage_account_id is null;

-- Archived lots must stay out of firm-wide position reads, including dashboards.
create policy positions_select_active_books
  on public.positions as restrictive for select to authenticated
  using (
    not exists (
      select 1
      from public.position_books as book
      where book.id = positions.book_id
        and book.removed_brokerage_account_id is not null
    )
  );
