-- =====================================================================
-- MONTESE IMÓVEIS — estrutura do banco no Supabase
-- Cole tudo no SQL Editor do Supabase e clique em "Run".
-- =====================================================================

-- 1) ADMINISTRADORES ---------------------------------------------------
-- Só quem estiver nesta tabela pode cadastrar/editar imóveis e ver os contatos.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text,
  criado_em timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

create policy "admin vê admins" on public.admins
  for select to authenticated using (public.is_admin());

-- 2) IMÓVEIS -----------------------------------------------------------
create sequence if not exists public.imoveis_ref_seq start 1;

create table if not exists public.imoveis (
  id               uuid primary key default gen_random_uuid(),
  ref              text unique not null default ('MON' || lpad(nextval('public.imoveis_ref_seq')::text, 3, '0')),
  slug             text unique not null,
  titulo           text not null,
  tipo             text not null check (tipo in ('Casa','Apartamento','Terreno','Lote','Sala comercial')),
  finalidade       text not null default 'venda' check (finalidade in ('venda','aluguel')),
  status           text not null default 'disponivel' check (status in ('disponivel','reservado','vendido')),
  bairro           text not null,
  cidade           text not null default 'Teresina',
  uf               text not null default 'PI',
  condominio       text,
  endereco         text,                 -- uso interno; não aparece no site
  preco            numeric(12,2) not null check (preco >= 0),
  valor_condominio numeric(10,2),
  iptu             numeric(10,2),
  area             numeric(10,2),
  quartos          int not null default 0,
  suites           int not null default 0,
  banheiros        int not null default 0,
  vagas            int not null default 0,
  descricao        text,
  caracteristicas  text[] not null default '{}',
  fotos            text[] not null default '{}',   -- caminhos no Storage, em ordem; a 1ª é a capa
  destaque         boolean not null default false,
  publicado        boolean not null default true,
  ordem            int not null default 0,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);

create index if not exists imoveis_publicado_idx on public.imoveis (publicado, finalidade, status);
create index if not exists imoveis_bairro_idx on public.imoveis (bairro);

create or replace function public.toca_atualizado_em()
returns trigger language plpgsql as $$
begin new.atualizado_em = now(); return new; end $$;

drop trigger if exists imoveis_atualizado on public.imoveis;
create trigger imoveis_atualizado before update on public.imoveis
  for each row execute function public.toca_atualizado_em();

alter table public.imoveis enable row level security;

-- Visitantes do site só veem imóveis publicados
create policy "site lê publicados" on public.imoveis
  for select to anon, authenticated using (publicado = true or public.is_admin());

create policy "admin cadastra" on public.imoveis
  for insert to authenticated with check (public.is_admin());
create policy "admin edita" on public.imoveis
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin exclui" on public.imoveis
  for delete to authenticated using (public.is_admin());

-- 3) CONTATOS (leads dos formulários do site) --------------------------
create table if not exists public.leads (
  id          uuid primary key default gen_random_uuid(),
  origem      text not null check (origem in ('contato','anunciar','interesse')),
  nome        text not null check (char_length(nome) between 2 and 120),
  telefone    text not null check (char_length(telefone) between 8 and 30),
  mensagem    text check (char_length(mensagem) <= 2000),
  imovel_ref  text,
  atendido    boolean not null default false,
  criado_em   timestamptz not null default now()
);
alter table public.leads enable row level security;

-- Qualquer visitante pode ENVIAR um contato, mas só o admin pode LER
create policy "site envia contato" on public.leads
  for insert to anon, authenticated with check (true);
create policy "admin lê contatos" on public.leads
  for select to authenticated using (public.is_admin());
create policy "admin marca atendido" on public.leads
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin apaga contato" on public.leads
  for delete to authenticated using (public.is_admin());

-- 4) FOTOS (Storage) ---------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imoveis', 'imoveis', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "admin envia fotos" on storage.objects
  for insert to authenticated with check (bucket_id = 'imoveis' and public.is_admin());
create policy "admin troca fotos" on storage.objects
  for update to authenticated using (bucket_id = 'imoveis' and public.is_admin());
create policy "admin apaga fotos" on storage.objects
  for delete to authenticated using (bucket_id = 'imoveis' and public.is_admin());

-- =====================================================================
-- DEPOIS de criar o usuário da Erineuda em Authentication > Users,
-- rode a linha abaixo trocando o e-mail para torná-la administradora:
--
-- insert into public.admins (user_id, nome)
-- select id, 'Erineuda Monte' from auth.users where email = 'EMAIL_DELA_AQUI';
-- =====================================================================
