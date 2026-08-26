-- Desk members can read every blotter on the firm. Positions no longer
-- hide teammate lots behind the desk unlock secret. Writes stay
-- owner-or-admin. Brokerage connection rows stay own-or-admin.

drop policy if exists positions_select_own on public.positions;

create policy positions_select_firm
  on public.positions for select to authenticated
  using (firm_id = public.auth_firm_id() and public.auth_is_active_member());

drop policy if exists position_books_select_own on public.position_books;

create policy position_books_select_firm
  on public.position_books for select to authenticated
  using (firm_id = public.auth_firm_id() and public.auth_is_active_member());
