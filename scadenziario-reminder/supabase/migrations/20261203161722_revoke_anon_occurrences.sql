-- Le occorrenze sono visibili solo agli utenti autenticati tramite RLS: il ruolo anon non deve avere alcun privilegio.
revoke all on table public.deadline_occurrences from anon;
