// /api/instagram — legenda pela IA e publicação do Reels do imóvel no Instagram (@monteseimoveis), via Graph API (graph.facebook.com).
// Só publica quando a corretora toca em "Publicar no Instagram". Todas as ações exigem login de administrador.
// Ações (POST JSON, com "Authorization: Bearer <token do Supabase>"):
//   { acao: "conta" }                              confere a conta ligada ao token (diagnóstico)
//   { acao: "legenda", id }                        escreve a legenda com a IA
//   { acao: "preparar", id, legenda, rascunho? }   cria o post (container REELS) sem publicar; rascunho=true não mexe no status do imóvel
//   { acao: "status", container }                  situação do processamento do vídeo no Instagram
//   { acao: "publicar", id, container }            publica o post preparado e grava o link
// Variáveis de ambiente (Vercel): INSTAGRAM_ACCESS_TOKEN, INSTAGRAM_USER_ID, ANTHROPIC_API_KEY; opcional INSTAGRAM_GRAPH_VERSION.
import Anthropic from '@anthropic-ai/sdk';
import { exigeAdmin, rest, ErroHttp } from './_supabase.js';

const MODELO = 'claude-sonnet-5-5';
const GRAPH = `https://graph.facebook.com/${process.env.INSTAGRAM_GRAPH_VERSION || 'v23.0'}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NUMERO = /^\d{5,30}$/;
const WHATSAPP = '(86) 9907-2969';

// ---------- Graph API ----------
const credenciais = () => {
  const token = (process.env.INSTAGRAM_ACCESS_TOKEN || '').trim();
  const conta = (process.env.INSTAGRAM_USER_ID || '').trim();
  if (!token || !NUMERO.test(conta)) throw new ErroHttp(500, 'O Instagram não está configurado (faltam INSTAGRAM_ACCESS_TOKEN e INSTAGRAM_USER_ID na Vercel).');
  return { token, conta };
};

function erroGraph(e, status) {
  const { code, error_subcode: sub, message, error_user_msg: msgUsuario, fbtrace_id: trace } = e || {};
  const t = (process.env.INSTAGRAM_ACCESS_TOKEN || '').trim();
  const detalhe = { status, code, subcode: sub, mensagem: msgUsuario || message, fbtrace_id: trace,
    tipo_token: t.startsWith('EAA') ? 'Facebook (EAA…)' : t.startsWith('IG') ? 'Instagram Login (IG…)' : 'desconhecido', versao_api: GRAPH.split('/').pop() };
  console.error('[instagram] erro da Graph API', JSON.stringify(detalhe));
  let msg;
  if (/api access blocked/i.test(String(message))) msg = 'A Meta bloqueou o acesso deste app à API (API access blocked). Isso se resolve no painel do app em developers.facebook.com.';
  else if (code === 190) msg = 'O token do Instagram venceu ou foi revogado. Gere um novo e troque INSTAGRAM_ACCESS_TOKEN na Vercel.';
  else if (code === 10 || (code >= 200 && code < 300)) msg = 'O token do Instagram não tem permissão para publicar (instagram_content_publish).';
  else if ([4, 9, 17, 32, 613].includes(code)) msg = 'O Instagram limitou as publicações por agora. Tente de novo mais tarde.';
  else if (sub === 2207026 || /video|vídeo|aspect|duration/i.test(String(message))) msg = `O Instagram recusou o vídeo: ${msgUsuario || message}`;
  else msg = `O Instagram respondeu com erro: ${msgUsuario || message || 'erro desconhecido'}`;
  return Object.assign(new ErroHttp(502, msg), { detalhe });
}

async function graph(caminho, { method = 'GET', corpo } = {}) {
  const { token } = credenciais();
  const r = await fetch(`${GRAPH}/${caminho}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok || dados.error) throw erroGraph(dados.error, r.status);
  return dados;
}

// ---------- imóvel ----------
async function imovel(token, id) {
  if (!UUID.test(String(id || ''))) throw new ErroHttp(400, 'Imóvel inválido.');
  const [i] = await rest(token, `imoveis?id=eq.${id}&select=id,ref,titulo,tipo,bairro,condominio,preco,area,quartos,suites,banheiros,vagas,valor_condominio,descricao,caracteristicas,video_url,video_status,instagram_status,instagram_permalink`);
  if (!i) throw new ErroHttp(404, 'Imóvel não encontrado.');
  return i;
}
const marca = (token, id, campos) => rest(token, `imoveis?id=eq.${id}`, { method: 'PATCH', body: campos, prefer: 'return=minimal' });
const urlCapa = videoUrl => videoUrl.split('?')[0].replace(/\.mp4$/, '-capa.jpg');

// ---------- legenda ----------
const SISTEMA = `Você escreve a legenda do Reels de um imóvel à venda para o Instagram da Montese Imóveis, imobiliária de Teresina (PI). O vídeo mostra as fotos do imóvel; a legenda apoia o vídeo.

Regras:
- Use só os dados recebidos. Nunca invente número, medida, preço, característica ou localização. Se um dado não veio, não fale dele.
- Primeira linha (gancho, até 125 caracteres): precisa funcionar sozinha antes do "mais". Traga o que o comprador quer saber: tipo, o principal atrativo concreto e o bairro (e o preço, se vier). Nada de título seco nem de abertura vazia.
- Corpo: linhas curtas, com espaço entre os blocos. Os dados principais (quartos, suítes, área, vagas, condomínio) e no máximo 3 diferenciais reais da lista de características. Uma ideia só: este imóvel.
- Uma única chamada no fim: agendar visita pelo WhatsApp ${WHATSAPP}. Pode citar a referência do imóvel (ex.: Ref. MON006) para facilitar o atendimento.
- Tom: profissional, próximo e direto, em português do Brasil. De 0 a 3 emojis, só onde ajudam a ler (ex.: um antes do WhatsApp).
- Proibido: "Vamos falar sobre", "Deixa eu te contar", "O resultado?", "papo reto", "Sem X. Sem Y. Só Z.", frases de uma palavra para drama, isca de engajamento ("comenta SIM", "marca um amigo"), "alavancar", "fundamental", "divisor de águas", "próximo nível", "mergulhar", "imperdível", "oportunidade única", "sonho".
- Use no máximo um travessão na legenda inteira.
- Termine com 3 a 5 hashtags locais e coerentes, numa linha só: 2 ou 3 de nicho (ex.: tipo + Teresina, bairro sem espaços), 1 ou 2 médias (ex.: #imoveisteresina) e no máximo 1 ampla (ex.: #teresina).
- Até 1.200 caracteres no total.`;
const ESQUEMA = { type: 'object', additionalProperties: false, required: ['legenda'], properties: { legenda: { type: 'string' } } };

let cliente;
async function legenda(body, token) {
  const i = await imovel(token, body.id);
  const dados = Object.fromEntries(Object.entries({
    referencia: i.ref, titulo: i.titulo, tipo: i.tipo, bairro: i.bairro, condominio: i.condominio, cidade: 'Teresina - PI',
    preco: i.preco ? Number(i.preco) : null, area_m2: i.area ? Number(i.area) : null, quartos: i.quartos || null, suites: i.suites || null,
    banheiros: i.banheiros || null, vagas: i.vagas || null, valor_condominio: i.valor_condominio ? Number(i.valor_condominio) : null,
    descricao: i.descricao || null, caracteristicas: i.caracteristicas?.length ? i.caracteristicas : null,
  }).filter(([, v]) => v !== null && v !== ''));
  let r;
  try {
    r = await (cliente ??= new Anthropic()).beta.messages.create({
      model: MODELO, max_tokens: 4000, system: SISTEMA,
      messages: [{ role: 'user', content: `Dados do imóvel (JSON):\n${JSON.stringify(dados, null, 2)}\n\nEscreva a legenda.` }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    });
  } catch (e) {
    console.error('[instagram] erro da IA', e?.status, e?.message);
    if (e instanceof Anthropic.AuthenticationError) throw new ErroHttp(500, 'A chave da IA (ANTHROPIC_API_KEY) é inválida na Vercel.');
    if (e instanceof Anthropic.RateLimitError) throw new ErroHttp(503, 'A IA está ocupada agora. Tente de novo em um minuto.');
    throw new ErroHttp(502, 'A IA está indisponível no momento. Tente de novo em instantes.');
  }
  if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') throw new ErroHttp(502, 'A IA não conseguiu escrever a legenda. Tente de novo.');
  const texto = JSON.parse(r.content.find(b => b.type === 'text')?.text || '{}').legenda?.trim();
  if (!texto) throw new ErroHttp(502, 'A IA não conseguiu escrever a legenda. Tente de novo.');
  return { legenda: texto.slice(0, 2200) };
}

// ---------- publicação ----------
async function preparar(body, token) {
  const i = await imovel(token, body.id);
  const texto = String(body.legenda || '').trim();
  if (!texto) throw new ErroHttp(400, 'Escreva a legenda antes de publicar.');
  if (texto.length > 2200) throw new ErroHttp(400, 'A legenda passou de 2.200 caracteres, o limite do Instagram.');
  if ((texto.match(/#[\p{L}\p{N}_]+/gu) || []).length > 30) throw new ErroHttp(400, 'O Instagram aceita no máximo 30 hashtags.');
  if (i.video_status !== 'pronto' || !i.video_url) throw new ErroHttp(409, 'O vídeo deste imóvel ainda não está pronto.');
  if (!body.rascunho && i.instagram_status === 'publicado') throw new ErroHttp(409, 'Este imóvel já foi publicado no Instagram.');
  const { conta } = credenciais();
  try {
    const c = await graph(`${conta}/media`, { method: 'POST', corpo: {
      media_type: 'REELS', video_url: i.video_url, cover_url: urlCapa(i.video_url), caption: texto, share_to_feed: true,
    } });
    if (!body.rascunho) await marca(token, i.id, { instagram_status: 'publicando' });
    return { container: c.id, resposta: c };
  } catch (e) {
    if (!body.rascunho) await marca(token, i.id, { instagram_status: 'erro' }).catch(() => {});
    throw e;
  }
}

async function status(body) {
  const id = String(body.container || '');
  if (!NUMERO.test(id)) throw new ErroHttp(400, 'Post inválido.');
  const r = await graph(`${id}?fields=status_code,status`);
  return { status_code: r.status_code, status: r.status, resposta: r };
}

async function publicar(body, token) {
  const i = await imovel(token, body.id);
  const id = String(body.container || '');
  if (!NUMERO.test(id)) throw new ErroHttp(400, 'Post inválido.');
  if (i.instagram_status === 'publicado') throw new ErroHttp(409, 'Este imóvel já foi publicado no Instagram.');
  const { conta } = credenciais();
  try {
    const p = await graph(`${conta}/media_publish`, { method: 'POST', corpo: { creation_id: id } });
    let permalink = null;
    try { permalink = (await graph(`${p.id}?fields=permalink`)).permalink || null; } catch (e) { /* o post saiu; só não veio o link */ }
    await marca(token, i.id, { instagram_status: 'publicado', instagram_permalink: permalink });
    return { media: p.id, permalink };
  } catch (e) {
    if (e instanceof ErroHttp && e.detalhe) await marca(token, i.id, { instagram_status: 'erro' }).catch(() => {});
    throw e;
  }
}

async function contaInfo() {
  const { conta } = credenciais();
  const r = await graph(`${conta}?fields=id,username,name`);
  return { conta: r, versao_api: GRAPH.split('/').pop() };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Use POST.');
    const { token } = await exigeAdmin(req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const acoes = { conta: contaInfo, legenda, preparar, status, publicar };
    if (!Object.hasOwn(acoes, body.acao)) throw new ErroHttp(400, 'Ação desconhecida.');
    return res.status(200).json(await acoes[body.acao](body, token));
  } catch (e) {
    const st = e instanceof ErroHttp ? e.status : 500;
    if (!(e instanceof ErroHttp)) console.error(e);
    return res.status(st).json({ erro: e instanceof ErroHttp ? e.message : 'Erro inesperado no servidor. Tente de novo.', ...(e?.detalhe ? { detalhe: e.detalhe } : {}) });
  }
}
