# Montese Imóveis — site + painel

- `index.html` — site público (lê os imóveis do Supabase)
- `admin.html` — painel da corretora (abre em /admin)
- `config.js` — URL e chave pública (anon) do Supabase
- `supabase-schema.sql` — estrutura do banco (já aplicada)

## Publicar na Vercel (via GitHub)
1. Crie um repositório no GitHub (ex.: `montese-imoveis`) e envie todos estes arquivos.
2. Em vercel.com → Add New → Project → importe o repositório.
3. Framework Preset: **Other**. Build Command: vazio. Output Directory: vazio (raiz). Deploy.

## Depois do deploy
- Supabase → Authentication → URL Configuration → Site URL = endereço do site na Vercel.
