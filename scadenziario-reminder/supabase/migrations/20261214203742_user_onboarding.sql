-- Guida al primo accesso: si registra se l'utente l'ha completata o saltata, così non ricompare
-- su un altro telefono o dopo una reinstallazione. Una riga per utente, scritta dall'utente stesso.
create table public.user_onboarding (
  user_id uuid primary key references auth.users(id) on delete cascade,
  completed_at timestamptz not null default now(),
  skipped boolean not null default false
);
alter table public.user_onboarding enable row level security;
create policy user_onboarding_select_own on public.user_onboarding
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_onboarding_insert_own on public.user_onboarding
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_onboarding_update_own on public.user_onboarding
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.user_onboarding from anon, authenticated;
grant select, insert, update on public.user_onboarding to authenticated;
