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

## Assistente de Cadastro (/enviar)
- `enviar.html` — app "Montese Cadastro" (PWA). No Android, instale pelo menu do Chrome ("Instalar app") e ele aparece no "Compartilhar" do WhatsApp. No iPhone, use "Anexar fotos" e cole o texto.
- `api/assistente.js` — função da Vercel que usa a IA (Claude) para organizar o anúncio e cadastrar o imóvel. Só aceita usuários da tabela `admins`.
- `supabase-migracao-assistente.sql` — rode uma vez no SQL Editor do Supabase (novas colunas).
- Variável de ambiente na Vercel: `ANTHROPIC_API_KEY` (nunca no código).
