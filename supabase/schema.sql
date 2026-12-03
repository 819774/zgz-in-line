-- ZGZ InLine · base de datos
-- Pegar entero en Supabase > SQL Editor > Run

create table if not exists public.avisos (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  tipo        text not null check (tipo in ('maleza','vertedero','acceso','otro')),
  descripcion text check (char_length(descripcion) <= 140),
  lat         double precision not null,
  lng         double precision not null,
  foto_url    text,
  tramo_id    text,
  estado      text not null default 'abierto' check (estado in ('abierto','resuelto'))
);

alter table public.avisos enable row level security;

-- Para la demo cualquiera puede ver y mandar avisos.
-- (marcar "resuelto" también está abierto: en una versión real
--  eso iría solo para usuarios del ayuntamiento con login)
create policy "ver avisos"      on public.avisos for select to anon, authenticated using (true);
create policy "crear avisos"    on public.avisos for insert to anon, authenticated with check (estado = 'abierto');
create policy "resolver avisos" on public.avisos for update to anon, authenticated using (true) with check (estado in ('abierto','resuelto'));

-- tiempo real
alter publication supabase_realtime add table public.avisos;

-- bucket público para las fotos
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', true)
on conflict (id) do nothing;

create policy "subir fotos" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'fotos');
create policy "ver fotos" on storage.objects for select to anon, authenticated
  using (bucket_id = 'fotos');
