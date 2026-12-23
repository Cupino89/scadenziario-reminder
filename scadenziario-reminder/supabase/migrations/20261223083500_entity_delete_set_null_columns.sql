-- Eliminando una persona o un bene, le scadenze collegate devono solo perdere il collegamento.
-- I vincoli di owner_id e asset_id avevano "on delete set null" senza colonna: Postgres provava ad
-- azzerare anche user_id (che fa parte della chiave) e l'eliminazione falliva con
-- "null value in column user_id". Come già per entity_id, si azzera solo la colonna del collegamento.
alter table public.deadlines
  drop constraint deadlines_owner_id_user_id_fkey,
  add constraint deadlines_owner_id_user_id_fkey foreign key (owner_id, user_id)
    references public.entities(id, user_id) on delete set null (owner_id);

alter table public.deadlines
  drop constraint deadlines_asset_id_user_id_fkey,
  add constraint deadlines_asset_id_user_id_fkey foreign key (asset_id, user_id)
    references public.entities(id, user_id) on delete set null (asset_id);
