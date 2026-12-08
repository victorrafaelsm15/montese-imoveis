-- MONTESE IMÓVEIS — migração do Assistente de Cadastro (etapa 1)
-- Cole no SQL Editor do Supabase e clique em Run. Pode rodar mais de uma vez sem problema.

alter table public.imoveis
  add column if not exists fotos_ambientes     text[] not null default '{}',  -- ambiente de cada foto, na mesma ordem de "fotos"
  add column if not exists video_url           text,                          -- vídeo vertical gerado (etapa 2)
  add column if not exists instagram_status    text default 'pendente',       -- pendente | publicando | publicado | erro (etapa 3)
  add column if not exists instagram_permalink text;                          -- link do post no Instagram (etapa 3)

-- As permissões e regras (RLS) da tabela imoveis continuam as mesmas:
-- só administradores gravam; o site só lê imóveis publicados.
