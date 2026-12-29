-- Execute este script no SQL Editor do seu projeto Supabase

-- 1. Tabela que guarda as estantes, obras e ordem das páginas (protegida por RLS)
create table if not exists public.estante_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.estante_state enable row level security;

-- Sem políticas públicas: apenas a chave SUPABASE_SERVICE_ROLE_KEY (no servidor Render) acessa esta tabela.

-- 2. Bucket público para guardar JPG/PNG/WebP e vídeos MP4/WebM
insert into storage.buckets (id, name, public)
values ('estante', 'estante', true)
on conflict (id) do update set public = true;
