// /api/assistente — organiza o anúncio de um imóvel a partir do texto e das fotos que a corretora compartilhou,
// conversa com ela para completar o que faltar e, quando ela confirma, cadastra o imóvel no site.
// Ações (POST JSON, com "Authorization: Bearer <token do Supabase>"):
//   { acao: "conversar", texto, fotos: [caminhos], fotos_ambientes: [..], dados: {..}, historico: [{papel, texto}] }
//   { acao: "publicar",  dados: {..}, fotos: [caminhos], fotos_ambientes: [..] }
//   { acao: "gerar_video", id }   (gera de novo o vídeo de um imóvel)
import Anthropic from '@anthropic-ai/sdk';
import { exigeAdmin, rest, urlFoto, caminhoValido, ErroHttp } from './_supabase.js';

const MODELO = 'claude-sonnet-5-5';
const TIPOS = ['Casa', 'Apartamento', 'Terreno', 'Lote', 'Sala comercial'];
const AMBIENTES = ['Fachada', 'Sala', 'Cozinha', 'Quarto', 'Suíte', 'Banheiro', 'Varanda', 'Área de serviço', 'Garagem',
  'Área externa', 'Piscina', 'Área de lazer', 'Academia', 'Salão de festas', 'Escritório', 'Vista', 'Planta', 'Terreno', 'Outro'];
const CAMPOS_NUM = ['preco', 'area', 'valor_condominio', 'iptu'];
const CAMPOS_INT = ['quartos', 'suites', 'banheiros', 'vagas'];

const anulavel = tipo => ({ type: [tipo, 'null'] });
const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['dados', 'fotos_ambientes', 'mensagem', 'pergunta'],
  properties: {
    dados: {
      type: 'object',
      additionalProperties: false,
      required: ['titulo', 'tipo', 'preco', 'bairro', 'condominio', 'area', 'quartos', 'suites', 'banheiros', 'vagas',
        'valor_condominio', 'iptu', 'descricao', 'caracteristicas'],
      properties: {
        titulo: anulavel('string'),
        tipo: { anyOf: [{ type: 'string', enum: TIPOS }, { type: 'null' }] },
        preco: anulavel('number'),
        bairro: anulavel('string'),
        condominio: anulavel('string'),
        area: anulavel('number'),
        quartos: anulavel('integer'),
        suites: anulavel('integer'),
        banheiros: anulavel('integer'),
        vagas: anulavel('integer'),
        valor_condominio: anulavel('number'),
        iptu: anulavel('number'),
        descricao: anulavel('string'),
        caracteristicas: { type: 'array', items: { type: 'string' } },
      },
    },
    fotos_ambientes: { type: 'array', items: { type: 'string', enum: AMBIENTES } },
    mensagem: { type: 'string' },
    pergunta: anulavel('string'),
  },
};

const SISTEMA = `Você é o assistente de cadastro da Montese Imóveis, imobiliária de Teresina (PI). A corretora compartilha o texto e as fotos de um imóvel (muitas vezes um post de Instagram ou uma mensagem de WhatsApp, com emojis e abreviações) e você organiza os dados para o anúncio no site.

REGRAS
- Nunca invente dados. Use só o que está no texto, nas respostas da corretora ou no que é claramente visível nas fotos (as fotos servem para classificar os ambientes, não para deduzir números). O que não foi informado fica null.
- Valores em reais como número puro: "R$ 350 mil" = 350000; "1,2 mi" = 1200000; "cond. 450" = 450. Área em m² como número.
- tipo deve ser um destes: ${TIPOS.join(', ')}. Kitnet, flat e cobertura contam como Apartamento; sobrado e duplex como Casa.
- bairro: só o nome do bairro de Teresina, sem "bairro" nem cidade. condominio: nome do condomínio ou edifício, se houver.
- titulo: curto e objetivo, sem emojis, no padrão "Apartamento 3 quartos com suíte no Jóquei" ou "Casa em condomínio com 4 suítes no Vale do Gavião".
- descricao: 2 a 4 frases no tom da Montese — profissional, acolhedor, sem emojis, sem exageros, sem repetir o preço. Só fatos informados.
- caracteristicas: itens curtos, um por item, sem emojis (ex.: "Piscina", "Portaria 24h", "Armários planejados", "Aceita financiamento", "Nascente"). Lazer do condomínio, condições de pagamento e cômodos extras entram aqui.
- fotos_ambientes: um ambiente por foto, na mesma ordem das fotos recebidas, escolhido da lista permitida.

CONVERSA
- Obrigatórios: tipo, preco e bairro. Importantes: area e quartos (quartos não se aplica a Terreno, Lote ou Sala comercial).
- Se faltar algo, faça UMA pergunta por vez em "pergunta", em linguagem simples e curta (ex.: "Qual é o preço de venda?"). Primeiro os obrigatórios, depois os importantes.
- Se a corretora disser que não sabe ou que quer deixar em branco um campo importante, deixe null e não pergunte de novo. Nunca deixe de perguntar um obrigatório.
- Quando ela pedir uma correção, aplique e confirme em "mensagem".
- "mensagem": 1 a 2 frases para a corretora, em português, dizendo o que você entendeu ou mudou. Sem emojis.
- Se não houver nada a perguntar, "pergunta" = null.`;

let cliente;
const claude = () => (cliente ??= new Anthropic()); // lê ANTHROPIC_API_KEY das variáveis de ambiente da Vercel

// ---------- validação e limpeza ----------
const texto = (v, max = 4000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const numero = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const inteiro = v => { const n = numero(v); return n === null ? null : Math.round(n); };

export function limpaDados(d = {}) {
  const r = {
    titulo: texto(d.titulo, 160), tipo: TIPOS.includes(d.tipo) ? d.tipo : null, bairro: texto(d.bairro, 80),
    condominio: texto(d.condominio, 120), descricao: texto(d.descricao, 4000),
    caracteristicas: Array.isArray(d.caracteristicas) ? [...new Set(d.caracteristicas.map(c => texto(c, 80)).filter(Boolean))].slice(0, 40) : [],
  };
  CAMPOS_NUM.forEach(k => (r[k] = numero(d[k])));
  CAMPOS_INT.forEach(k => (r[k] = inteiro(d[k])));
  return r;
}
const semQuartos = tipo => ['Terreno', 'Lote', 'Sala comercial'].includes(tipo);
const faltaObrigatorio = d => (!d.tipo ? 'tipo' : !d.preco ? 'preco' : !d.bairro ? 'bairro' : null);
const PERGUNTA_PADRAO = {
  tipo: 'Que tipo de imóvel é: casa, apartamento, terreno, lote ou sala comercial?',
  preco: 'Qual é o preço de venda?',
  bairro: 'Em qual bairro de Teresina fica o imóvel?',
};

const historicoValido = h => (Array.isArray(h) ? h : [])
  .filter(m => m && (m.papel === 'assistente' || m.papel === 'corretora') && texto(m.texto))
  .slice(-30)
  .map(m => ({ role: m.papel === 'assistente' ? 'assistant' : 'user', content: texto(m.texto, 2000) }));

// ---------- conversar ----------
async function conversar(body) {
  const fotos = (Array.isArray(body.fotos) ? body.fotos : []).filter(caminhoValido).slice(0, 30);
  const textoOriginal = texto(body.texto, 8000) || '';
  const conhecidos = Array.isArray(body.fotos_ambientes) ? body.fotos_ambientes : [];
  const ambientesProntos = fotos.length > 0 && fotos.every((_, i) => AMBIENTES.includes(conhecidos[i]));
  const dadosAtuais = limpaDados(body.dados || {});

  // Primeira mensagem: texto compartilhado + fotos (as fotos só vão quando ainda falta classificar algum ambiente).
  const primeira = [];
  if (!ambientesProntos) fotos.forEach(p => primeira.push({ type: 'image', source: { type: 'url', url: urlFoto(p) } }));
  primeira.push({ type: 'text', text:
    `TEXTO COMPARTILHADO PELA CORRETORA:\n"""\n${textoOriginal || '(nenhum texto)'}\n"""\n` +
    (fotos.length ? (ambientesProntos
      ? `São ${fotos.length} fotos, já classificadas nesta ordem: ${conhecidos.slice(0, fotos.length).join(', ')}. Repita essa lista em fotos_ambientes.`
      : `Acima estão as ${fotos.length} fotos do imóvel, na ordem.`) : 'Nenhuma foto enviada; fotos_ambientes = [].') });

  const mensagens = [{ role: 'user', content: primeira }];
  for (const m of historicoValido(body.historico)) {
    const ultima = mensagens[mensagens.length - 1];
    if (ultima.role === m.role) {
      if (typeof ultima.content === 'string') ultima.content += `\n\n${m.content}`;
      else ultima.content.push({ type: 'text', text: m.content });
    } else mensagens.push({ role: m.role, content: m.content });
  }
  const contexto = `DADOS ORGANIZADOS ATÉ AGORA (atualize com o que foi dito; mantenha o que não mudou):\n${JSON.stringify(dadosAtuais)}`;
  const ultima = mensagens[mensagens.length - 1];
  if (ultima.role === 'user') {
    if (typeof ultima.content === 'string') ultima.content = [{ type: 'text', text: ultima.content }];
    ultima.content.push({ type: 'text', text: contexto });
  } else mensagens.push({ role: 'user', content: contexto });

  const chave = process.env.ANTHROPIC_API_KEY || '';
  if (!chave.trim()) throw new ErroHttp(500, 'A variável ANTHROPIC_API_KEY não chegou a esta publicação da Vercel. Publique de novo depois de salvar a variável.');
  let resposta;
  try {
    resposta = await claude().beta.messages.create({
      model: MODELO,
      max_tokens: 16000,
      system: SISTEMA,
      messages: mensagens,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (e) {
    // Log do erro real da Anthropic (sem a chave): status, tipo, mensagem e um diagnóstico do formato da chave.
    const diag = {
      status: e?.status, tipo: e?.error?.error?.type, mensagem: e?.error?.error?.message || e?.message, request_id: e?.requestID || e?.request_id,
      chave: { tamanho: chave.length, prefixo_padrao: chave.startsWith('sk-ant-'), espacos_ou_quebras: /\s/.test(chave), aspas: /["']/.test(chave) },
    };
    console.error('[assistente] erro da Anthropic', JSON.stringify(diag));
    const erroIA = (status, msg) => Object.assign(new ErroHttp(status, msg), { detalhe: diag });
    if (e instanceof Anthropic.AuthenticationError) throw erroIA(500, 'A chave da IA (ANTHROPIC_API_KEY) não está configurada ou é inválida na Vercel.');
    if (e instanceof Anthropic.RateLimitError) throw erroIA(503, 'A IA está ocupada agora. Tente de novo em um minuto.');
    if (e instanceof Anthropic.BadRequestError) throw erroIA(502, `A IA recusou o pedido: ${e.message}`);
    if (e instanceof Anthropic.APIError) throw erroIA(502, 'A IA está indisponível no momento. Tente de novo em instantes.');
    throw e;
  }
  if (resposta.stop_reason === 'refusal') throw new ErroHttp(422, 'A IA não conseguiu processar este conteúdo. Revise o texto e tente de novo.');
  if (resposta.stop_reason === 'max_tokens') throw new ErroHttp(502, 'A resposta da IA ficou incompleta. Tente de novo.');
  const bloco = resposta.content.find(b => b.type === 'text');
  let saida;
  try { saida = JSON.parse(bloco?.text || ''); } catch { throw new ErroHttp(502, 'A IA respondeu num formato inesperado. Tente de novo.'); }

  const dados = limpaDados(saida.dados);
  if (semQuartos(dados.tipo)) { dados.quartos ??= 0; dados.suites ??= 0; }
  let ambientes = ambientesProntos ? conhecidos.slice(0, fotos.length)
    : fotos.map((_, i) => (AMBIENTES.includes(saida.fotos_ambientes?.[i]) ? saida.fotos_ambientes[i] : 'Outro'));

  // O servidor garante a regra: sem tipo, preço e bairro não há cadastro.
  const falta = faltaObrigatorio(dados);
  let pergunta = texto(saida.pergunta, 400);
  if (falta && !pergunta) pergunta = PERGUNTA_PADRAO[falta];
  const completo = !falta && !pergunta;
  return {
    dados, fotos_ambientes: ambientes, mensagem: texto(saida.mensagem, 600) || '', pergunta, completo, falta,
    uso: { entrada: resposta.usage?.input_tokens, saida: resposta.usage?.output_tokens },
  };
}

// ---------- publicar ----------
const slugify = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

async function publicar(body, token, req) {
  const d = limpaDados(body.dados || {});
  const falta = faltaObrigatorio(d);
  if (falta) throw new ErroHttp(400, `Falta informar: ${{ tipo: 'o tipo', preco: 'o preço', bairro: 'o bairro' }[falta]}.`);
  const fotos = (Array.isArray(body.fotos) ? body.fotos : []).filter(caminhoValido).slice(0, 30);
  const amb = Array.isArray(body.fotos_ambientes) ? body.fotos_ambientes : [];
  const titulo = d.titulo || `${d.tipo} no ${d.bairro}`;
  const registro = {
    titulo, tipo: d.tipo, finalidade: 'venda', status: 'disponivel', bairro: d.bairro, condominio: d.condominio,
    preco: d.preco, valor_condominio: d.valor_condominio, iptu: d.iptu, area: d.area,
    quartos: d.quartos || 0, suites: d.suites || 0, banheiros: d.banheiros || 0, vagas: d.vagas || 0,
    descricao: d.descricao || '', caracteristicas: d.caracteristicas, fotos,
    fotos_ambientes: fotos.map((_, i) => (AMBIENTES.includes(amb[i]) ? amb[i] : 'Outro')),
    publicado: true, destaque: false, instagram_status: 'pendente',
    slug: `${slugify(titulo)}-${Date.now().toString(36)}`,
  };
  const [linha] = await rest(token, 'imoveis?select=id,ref,slug', { method: 'POST', body: registro, prefer: 'return=representation' });
  const origem = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  let video = 'indisponivel', videoErro = '';
  try { video = await disparaVideo(linha.id, token); } catch (e) { console.error('[assistente] vídeo não disparado:', e.message); videoErro = e instanceof ErroHttp ? e.message : 'Não consegui pedir o vídeo agora.'; }
  return { id: linha.id, ref: linha.ref, slug: linha.slug, link: `${origem}/#imovel-${linha.slug}`, video, ...(videoErro ? { video_erro: videoErro } : {}) };
}

// Vídeo automático: pede ao GitHub Actions (workflow "Vídeo do imóvel") que gere o vídeo deste imóvel.
// Usa GITHUB_DISPATCH_TOKEN (token do GitHub só deste repositório, permissão Contents: Read and write), guardado na Vercel.
const REPO = process.env.GITHUB_REPO ||
  (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
    ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}` : 'victorrafaelsm15/montese-imoveis');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function disparaVideo(id, token) {
  const gh = (process.env.GITHUB_DISPATCH_TOKEN || '').trim();
  if (!gh) return 'sem_configuracao';
  const r = await fetch(`https://api.github.com/repos/${REPO}/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gh}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'montese-imoveis', 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_type: 'gerar-video', client_payload: { id } }),
  });
  if (!r.ok) {
    const msg = (await r.text()).slice(0, 200);
    console.error('[assistente] GitHub recusou o disparo do vídeo', r.status, msg);
    throw new ErroHttp(502, r.status === 401 || r.status === 403 || r.status === 404
      ? 'O token do GitHub (GITHUB_DISPATCH_TOKEN) está vencido ou sem permissão.' : 'O GitHub não aceitou o pedido do vídeo agora. Tente de novo.');
  }
  await rest(token, `imoveis?id=eq.${id}`, { method: 'PATCH', body: { video_status: 'gerando' }, prefer: 'return=minimal' });
  return 'gerando';
}

async function gerarVideo(body, token) {
  const id = String(body.id || '');
  if (!UUID.test(id)) throw new ErroHttp(400, 'Imóvel inválido.');
  const linhas = await rest(token, `imoveis?id=eq.${id}&select=id`);
  if (!linhas?.length) throw new ErroHttp(404, 'Imóvel não encontrado.');
  const video = await disparaVideo(id, token);
  if (video === 'sem_configuracao') throw new ErroHttp(500, 'O vídeo automático ainda não está configurado (falta GITHUB_DISPATCH_TOKEN na Vercel).');
  return { video };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Use POST.');
    const { token } = await exigeAdmin(req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (body.acao === 'conversar') return res.status(200).json(await conversar(body));
    if (body.acao === 'publicar') return res.status(200).json(await publicar(body, token, req));
    if (body.acao === 'gerar_video') return res.status(200).json(await gerarVideo(body, token));
    throw new ErroHttp(400, 'Ação desconhecida.');
  } catch (e) {
    const status = e instanceof ErroHttp ? e.status : 500;
    if (!(e instanceof ErroHttp)) console.error(e);
    return res.status(status).json({ erro: e instanceof ErroHttp ? e.message : 'Erro inesperado no servidor. Tente de novo.', ...(e?.detalhe ? { detalhe: e.detalhe } : {}) });
  }
}
