-- MONTESE IMÓVEIS — migração do vídeo automático (etapa 2)
-- Cole no SQL Editor do Supabase (projeto atbsqjuvuuoraoqlmhle) e clique em Run. Pode rodar mais de uma vez.

-- Situação do vídeo de cada imóvel: gerando | pronto | erro
alter table public.imoveis
  add column if not exists video_status text;

-- Pasta pública "videos" no Storage, para os MP4 e as capas (até 50 MB por arquivo).
-- Só o gerador (GitHub Actions, com a chave service_role) grava nela; o público só lê.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', true, 52428800, array['video/mp4', 'image/jpeg'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- O gerador de vídeo (GitHub Actions) usa a chave service_role: ela precisa ler o imóvel e gravar video_url/video_status.
grant usage on schema public to service_role;
grant select, update on public.imoveis to service_role;
