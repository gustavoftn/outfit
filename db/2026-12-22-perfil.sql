-- Perfil: nome de usuário e foto, uma linha por conta. Cada pessoa só vê e muda a própria (RLS).
-- Já aplicado no Neon (montador-outfits, branch main) em 2026-12-22.
create table if not exists public.profiles (
  user_id text primary key default auth.user_id(),
  username text check (username ~ '^[a-z0-9._]{3,30}$'),
  avatar text check (length(avatar) < 300000 and avatar ~ '^data:image/(png|webp|jpeg);base64,'),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (username);
alter table public.profiles enable row level security;
create policy own_profiles on public.profiles for all to authenticated
  using (user_id = auth.user_id()) with check (user_id = auth.user_id());
grant select, insert, update, delete on public.profiles to authenticated;
notify pgrst, 'reload schema';
