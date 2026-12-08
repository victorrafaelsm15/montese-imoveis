// Acesso ao Supabase pelas funções em /api, sempre com o login de quem chamou.
// A URL e a chave "anon" são públicas (as mesmas do config.js); quem protege os dados são as regras (RLS) do banco.
export const SUPABASE_URL = process.env.SUPABASE_URL || 'https://atbsqjuvuuoraoqlmhle.supabase.co';
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF0YnNxanV2dXVvcmFvcWxtaGxlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1MTM0NTIsImV4cCI6MjExMjA4OTQ1Mn0.Lct2ScndSlTw049BPrqthCDIPKy4QQ336Hfq6CqSo7k';

export class ErroHttp extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

const cabecalhos = token => ({ apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` });

// Confere o login (token do Supabase Auth) e se o usuário está na tabela admins.
export async function exigeAdmin(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new ErroHttp(401, 'Faça login para continuar.');
  const ru = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: cabecalhos(token) });
  if (!ru.ok) throw new ErroHttp(401, 'Sua sessão expirou. Entre de novo.');
  const user = await ru.json();
  const ra = await fetch(`${SUPABASE_URL}/rest/v1/admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}`, { headers: cabecalhos(token) });
  const linhas = ra.ok ? await ra.json() : [];
  if (!Array.isArray(linhas) || !linhas.length) throw new ErroHttp(403, 'Este login não tem permissão de administrador.');
  return { user, token };
}

// Chamada à API REST do banco com o login do usuário (as regras do banco continuam valendo).
export async function rest(token, caminho, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, {
    method,
    headers: { ...cabecalhos(token), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await r.text();
  const dados = texto ? JSON.parse(texto) : null;
  if (!r.ok) {
    const msg = dados?.message || `Erro ${r.status} no banco`;
    if (/video_status/.test(msg)) throw new ErroHttp(500, 'Falta rodar a migração supabase-migracao-video.sql no Supabase.');
    if (/fotos_ambientes|video_url|instagram_/.test(msg)) throw new ErroHttp(500, 'Falta rodar a migração supabase-migracao-assistente.sql no Supabase.');
    if (/permission denied/i.test(msg)) throw new ErroHttp(500, 'Sem permissão no banco. Rode o arquivo supabase-permissoes.sql no Supabase.');
    throw new ErroHttp(500, msg);
  }
  return dados;
}

// URL pública original de uma foto do Storage (sem redimensionar).
export const urlFoto = caminho => `${SUPABASE_URL}/storage/v1/object/public/imoveis/${caminho.split('/').map(encodeURIComponent).join('/')}`;

// Só aceita caminhos simples dentro do bucket "imoveis" (ex.: novos/123-abc.jpg).
export const caminhoValido = p => typeof p === 'string' && /^[a-z0-9-]+\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(p) && !p.includes('..');
