-- LuckyBite: Tabelle für geplante Stellen (Karte → Planung)
-- In Supabase: SQL Editor → New query → alles einfügen → Run (einmalig)

create table if not exists public.plans (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id         text not null,
  lat        double precision,
  lon        double precision,
  country    text default 'DE',
  water      text,
  place      text,
  name       text,
  permit     text default 'offen',
  checked    date,
  target     text,
  notes      text,
  created    date,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.plans enable row level security;
drop policy if exists "eigene plaene" on public.plans;
create policy "eigene plaene" on public.plans for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop trigger if exists t_plans on public.plans;
create trigger t_plans before update on public.plans for each row execute function public.touch_updated_at();

-- Supabase die neue Tabelle sofort bekannt machen
notify pgrst, 'reload schema';
