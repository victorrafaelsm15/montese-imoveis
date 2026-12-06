-- MONTESE IMÓVEIS — liberar o acesso da API às tabelas
-- (projetos novos do Supabase não dão essas permissões automaticamente)
-- Cole no SQL Editor e clique em Run. Pode rodar mais de uma vez sem problema.

grant usage on schema public to anon, authenticated;

grant select on public.imoveis to anon, authenticated;
grant insert, update, delete on public.imoveis to authenticated;
grant usage, select on sequence public.imoveis_ref_seq to authenticated;

grant insert on public.leads to anon, authenticated;
grant select, update, delete on public.leads to authenticated;

grant select on public.admins to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- As regras de segurança (RLS) continuam valendo: visitantes só leem imóveis
-- publicados e só enviam contatos; editar e ler contatos continua só para admin.
