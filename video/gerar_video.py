#!/usr/bin/env python3
"""MONTESE IMÓVEIS — gera o vídeo vertical (1080x1920, 30fps) e a capa de um imóvel.

Uso no GitHub Actions (com SUPABASE_SERVICE_ROLE_KEY nos Secrets):
    python video/gerar_video.py --id <uuid> --enviar
Uso local, para testar sem banco:
    python video/gerar_video.py --json exemplo.json --fotos pasta/ --saida teste/

Estrutura: abertura 2,6s · cada foto ~3,5s (Ken Burns + selo do ambiente + logo) · fechamento 4s,
transições em fade de 0,6s, trilha de áudio silenciosa, H.264 CRF 22 com faststart, no máximo 12 fotos.
"""
import argparse
import io
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
FONTES = os.path.join(AQUI, 'fontes')

W, H, FPS = 1080, 1920, 30
ABERTURA, FOTO, FECHAMENTO, FADE = 2.6, 3.5, 4.0, 0.6
MAX_FOTOS = 12

OLIVA = (62, 69, 51)
OURO = (217, 180, 74)
CLARO = (244, 241, 230)

SUPABASE_URL = os.environ.get('SUPABASE_URL') or 'https://atbsqjuvuuoraoqlmhle.supabase.co'
BUCKET_FOTOS, BUCKET_VIDEOS = 'imoveis', 'videos'

WHATSAPP = 'WhatsApp (86) 9907-2969'
INSTAGRAM = '@monteseimoveis'
CRECI = 'CRECI-PI PJ 0679'


def fonte(peso, tamanho):
    return ImageFont.truetype(os.path.join(FONTES, f'Montserrat-{peso}.ttf'), tamanho)


def suave(x):
    """Curva ease-in-out de 0 a 1."""
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


# ---------------------------------------------------------------- Supabase
def chave_servico():
    k = (os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or '').strip()
    if not k:
        sys.exit('Falta o segredo SUPABASE_SERVICE_ROLE_KEY no GitHub (Settings → Secrets and variables → Actions).')
    return k


def http(metodo, url, corpo=None, cabecalhos=None, tentativas=3):
    for n in range(tentativas):
        req = urllib.request.Request(url, data=corpo, method=metodo, headers=cabecalhos or {})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            detalhe = e.read()[:300].decode('utf-8', 'replace')
            if e.code < 500 or n == tentativas - 1:
                raise RuntimeError(f'{metodo} {url.split("?")[0]} → {e.code}: {detalhe}') from None
        except urllib.error.URLError:
            if n == tentativas - 1:
                raise
        time.sleep(2 * (n + 1))


def auth(k):
    """Chave service_role antiga (JWT "eyJ...") vai também no Authorization; a nova (sb_secret_...) só no apikey."""
    return {'apikey': k, **({'Authorization': f'Bearer {k}'} if k.startswith('eyJ') else {})}


def rest(metodo, caminho, corpo=None):
    k = chave_servico()
    cab = {**auth(k), 'Content-Type': 'application/json'}
    if metodo == 'PATCH':
        cab['Prefer'] = 'return=minimal'
    dados = json.dumps(corpo).encode() if corpo is not None else None
    r = http(metodo, f'{SUPABASE_URL}/rest/v1/{caminho}', dados, cab)
    return json.loads(r) if r else None


def busca_imovel(id_):
    linhas = rest('GET', f'imoveis?id=eq.{id_}&select=id,ref,titulo,tipo,bairro,preco,fotos,fotos_ambientes')
    if not linhas:
        sys.exit(f'Imóvel {id_} não encontrado.')
    return linhas[0]


def marca(id_, **campos):
    rest('PATCH', f'imoveis?id=eq.{id_}', campos)


def url_foto(caminho):
    if re.match(r'^https?://', caminho):
        return caminho
    return f'{SUPABASE_URL}/storage/v1/object/public/{BUCKET_FOTOS}/{caminho}'


def envia(caminho_bucket, dados, tipo):
    k = chave_servico()
    http('POST', f'{SUPABASE_URL}/storage/v1/object/{BUCKET_VIDEOS}/{caminho_bucket}', dados,
         {**auth(k), 'Content-Type': tipo, 'x-upsert': 'true',
          'Cache-Control': 'max-age=31536000'})
    return f'{SUPABASE_URL}/storage/v1/object/public/{BUCKET_VIDEOS}/{caminho_bucket}'


# ---------------------------------------------------------------- peças gráficas
_cache = {}


def logo(largura):
    if largura not in _cache:
        im = Image.open(os.path.join(RAIZ, 'logo.png')).convert('RGBA')
        _cache[largura] = im.resize((largura, round(im.height * largura / im.width)), Image.LANCZOS)
    return _cache[largura]


def texto_centro(d, y, texto, f, cor):
    larg = d.textlength(texto, font=f)
    d.text(((W - larg) / 2, y), texto, font=f, fill=cor)


def quebra(d, texto, f, largura_max):
    linhas, atual = [], ''
    for p in texto.split():
        teste = (atual + ' ' + p).strip()
        if d.textlength(teste, font=f) <= largura_max or not atual:
            atual = teste
        else:
            linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return linhas


def selo(texto):
    """Selo escuro arredondado com o nome do ambiente e um ponto dourado."""
    f = fonte('SemiBold', 40)
    larg = int(ImageDraw.Draw(Image.new('L', (1, 1))).textlength(texto, font=f))
    px, alt = 34, 82
    im = Image.new('RGBA', (larg + 2 * px + 22, alt), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, im.width - 1, alt - 1), radius=alt // 2, fill=(22, 25, 18, 190))
    d.ellipse((px - 8, alt // 2 - 7, px + 6, alt // 2 + 7), fill=OURO + (255,))
    d.text((px + 20, alt / 2), texto, font=f, fill=(255, 255, 255, 255), anchor='lm')
    return im


def degrade_topo():
    """Faixa escura suave no topo, para a logo pequena ficar legível em fotos claras."""
    alt = 360
    g = Image.new('L', (1, alt))
    for y in range(alt):
        g.putpixel((0, y), int(120 * (1 - y / alt) ** 1.6))
    preto = Image.new('RGBA', (W, alt), (0, 0, 0, 255))
    preto.putalpha(g.resize((W, alt)))
    return preto


# ---------------------------------------------------------------- cenas
class Foto:
    """Uma foto com movimento lento (Ken Burns). Fotos deitadas deslizam na horizontal."""

    def __init__(self, im, indice, ambiente):
        im = ImageOps.exif_transpose(im).convert('RGB')
        self.indice = indice
        escala = max(W / im.width, H / im.height) * 1.12
        self.base = im.resize((max(W, round(im.width * escala)), max(H, round(im.height * escala))), Image.LANCZOS)
        bw, bh = self.base.size
        self.zoom_entra = indice % 2 == 0
        folga_x = bw - W / 1.0
        self.pan = min(folga_x * 0.5, 520) if bw / bh > 0.75 else 0  # foto deitada: desliza
        self.dir = 1 if indice % 2 == 0 else -1
        self.selo = selo(ambiente) if ambiente and ambiente != 'Outro' else None
        self.topo = degrade_topo()
        self.marca = logo(190)

    def quadro(self, t, dur):
        bw, bh = self.base.size
        p = suave(t / dur) * 0.85 + (t / dur) * 0.15
        z = 1.0 + 0.08 * (p if self.zoom_entra else 1 - p)  # zoom de 1.00 a 1.08
        cw = min(bw, bh * W / H) / z
        ch = cw * H / W
        cx = bw / 2 + (self.pan * (p - 0.5) * self.dir if self.pan else 0)
        cy = bh / 2
        cx = min(max(cx, cw / 2), bw - cw / 2)
        caixa = (cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)
        q = self.base.resize((W, H), Image.BILINEAR, box=caixa, reducing_gap=None)
        q.paste(self.topo, (0, 0), self.topo)
        q.paste(self.marca, (W - 60 - self.marca.width, 150), self.marca)
        if self.selo:
            a = suave((t - 0.35) / 0.5)
            if a > 0:
                s = self.selo if a >= 1 else self._alfa(self.selo, a)
                q.paste(s, (56, H - 400 - self.selo.height + round(18 * (1 - a))), s)
        return q

    @staticmethod
    def _alfa(im, a):
        c = im.copy()
        c.putalpha(c.getchannel('A').point(lambda v: int(v * a)))
        return c


def fundo_oliva():
    """Fundo verde-oliva com um leve brilho no centro."""
    im = Image.new('RGB', (W, H), OLIVA)
    brilho = Image.new('L', (W, H), 0)
    ImageDraw.Draw(brilho).ellipse((W * 0.5 - 700, H * 0.42 - 700, W * 0.5 + 700, H * 0.42 + 700), fill=46)
    brilho = brilho.filter(ImageFilter.GaussianBlur(220))
    claro = Image.new('RGB', (W, H), (92, 101, 74))
    return Image.composite(claro, im, brilho)


class Cartao:
    """Abertura e fechamento: camadas que entram com fade e sobem um pouco."""

    def __init__(self, camadas):
        self.fundo = fundo_oliva()
        self.camadas = camadas  # [(imagem RGBA do tamanho da tela, início, duração da entrada)]

    def quadro(self, t, dur):
        q = self.fundo.copy()
        for im, ini, entra in self.camadas:
            a = suave((t - ini) / entra)
            if a <= 0:
                continue
            c = im if a >= 1 else Foto._alfa(im, a)
            q.paste(c, (0, round(30 * (1 - a))), c)
        return q


def camada():
    return Image.new('RGBA', (W, H), (0, 0, 0, 0))


def abertura(imovel):
    l1 = camada()
    lg = logo(560)
    l1.paste(lg, ((W - lg.width) // 2, 560), lg)
    l2 = camada()
    d = ImageDraw.Draw(l2)
    tipo = (imovel.get('tipo') or 'Imóvel').upper()
    texto_centro(d, 1030, f'{tipo} À VENDA', fonte('ExtraBold', 70), OURO)
    d.line((W / 2 - 70, 1140, W / 2 + 70, 1140), fill=OURO, width=4)
    bairro = imovel.get('bairro') or ''
    f = fonte('SemiBold', 52)
    for i, linha in enumerate(quebra(d, f'{bairro}, Teresina', f, W - 160)):
        texto_centro(d, 1180 + i * 70, linha, f, CLARO)
    return Cartao([(l1, 0.0, 0.7), (l2, 0.45, 0.7)])


def fechamento():
    l1 = camada()
    lg = logo(440)
    l1.paste(lg, ((W - lg.width) // 2, 420), lg)
    l2 = camada()
    d = ImageDraw.Draw(l2)
    texto_centro(d, 860, 'Agende sua visita', fonte('ExtraBold', 76), OURO)
    l3 = camada()
    d = ImageDraw.Draw(l3)
    texto_centro(d, 1010, WHATSAPP, fonte('SemiBold', 50), CLARO)
    texto_centro(d, 1095, INSTAGRAM, fonte('SemiBold', 50), CLARO)
    d.line((W / 2 - 70, 1215, W / 2 + 70, 1215), fill=OURO, width=4)
    texto_centro(d, 1250, CRECI, fonte('Medium', 36), (205, 208, 190))
    return Cartao([(l1, 0.0, 0.6), (l2, 0.35, 0.6), (l3, 0.7, 0.6)])


def capa(foto_im, imovel):
    """Capa JPG 1080x1920: primeira foto com título e preço (texto na área central, que o perfil mostra)."""
    im = ImageOps.exif_transpose(foto_im).convert('RGB')
    im = ImageOps.fit(im, (W, H), Image.LANCZOS)
    sombra = Image.new('L', (1, H))
    for y in range(H):
        sombra.putpixel((0, y), int(215 * suave((y - 760) / 900)))
    preto = Image.new('RGBA', (W, H), (12, 14, 10, 255))
    preto.putalpha(sombra.resize((W, H)))
    im.paste(preto, (0, 0), preto)
    topo = degrade_topo()
    im.paste(topo, (0, 0), topo)
    lg = logo(220)
    im.paste(lg, (W - 60 - lg.width, 150), lg)
    d = ImageDraw.Draw(im)
    tipo = (imovel.get('tipo') or 'Imóvel').upper()
    chamada, tam = f'{tipo} À VENDA · {(imovel.get("bairro") or "").upper()}', 34
    while tam > 22 and d.textlength(chamada, font=fonte('Bold', tam)) > W - 140:
        tam -= 2
    d.text((70, 1110), chamada, font=fonte('Bold', tam), fill=OURO)
    f = fonte('ExtraBold', 64)
    linhas = quebra(d, imovel.get('titulo') or '', f, W - 140)[:3]
    y = 1170
    for linha in linhas:
        d.text((70, y), linha, font=f, fill=(255, 255, 255))
        y += 80
    preco = imovel.get('preco')
    if preco:
        valor = 'R$ ' + f'{float(preco):,.0f}'.replace(',', '.')
        d.text((70, y + 26), valor, font=fonte('ExtraBold', 84), fill=OURO)
    return im


# ---------------------------------------------------------------- montagem
def monta(cenas, saida_mp4):
    """Cada cena é (objeto com .quadro(t, dur), duração). Cenas vizinhas se sobrepõem em FADE segundos."""
    inicios, t = [], 0.0
    for i, (_, dur) in enumerate(cenas):
        inicios.append(t)
        t += dur - (FADE if i < len(cenas) - 1 else 0)
    total = t
    n_quadros = int(round(total * FPS))
    ff = subprocess.Popen([
        'ffmpeg', '-y', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
        '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-t', f'{n_quadros / FPS:.3f}',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-maxrate', '6M', '-bufsize', '12M',
        '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1', '-g', str(FPS * 2),
        '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', '-shortest', saida_mp4,
    ], stdin=subprocess.PIPE)
    i_cena = 0
    try:
        for n in range(n_quadros):
            tg = n / FPS
            while i_cena < len(cenas) - 1 and tg >= inicios[i_cena + 1] + FADE:
                i_cena += 1
            cena, dur = cenas[i_cena]
            q = cena.quadro(tg - inicios[i_cena], dur)
            if i_cena < len(cenas) - 1 and tg >= inicios[i_cena + 1]:
                prox, dur2 = cenas[i_cena + 1]
                a = suave((tg - inicios[i_cena + 1]) / FADE)
                q = Image.blend(q, prox.quadro(tg - inicios[i_cena + 1], dur2), a)
            ff.stdin.write(q.tobytes())
            if n % (FPS * 5) == 0:
                print(f'  {tg:5.1f}s de {total:.1f}s', flush=True)
    finally:
        ff.stdin.close()
        if ff.wait() != 0:
            raise RuntimeError('O ffmpeg falhou ao codificar o vídeo.')
    return total


def gera(imovel, fotos, pasta):
    """fotos: lista de (imagem, ambiente)."""
    os.makedirs(pasta, exist_ok=True)
    cenas = [(abertura(imovel), ABERTURA)]
    for i, (im, ambiente) in enumerate(fotos[:MAX_FOTOS]):
        cenas.append((Foto(im, i, ambiente), FOTO))
    cenas.append((fechamento(), FECHAMENTO))
    mp4 = os.path.join(pasta, 'video.mp4')
    jpg = os.path.join(pasta, 'capa.jpg')
    t0 = time.time()
    total = monta(cenas, mp4)
    capa(fotos[0][0], imovel).save(jpg, quality=90, optimize=True, progressive=True)
    print(f'Vídeo de {total:.1f}s ({len(cenas) - 2} fotos) em {time.time() - t0:.0f}s · {os.path.getsize(mp4) / 1e6:.1f} MB')
    return mp4, jpg


def baixa_fotos(caminhos, ambientes):
    fotos = []
    for i, c in enumerate(caminhos):
        if len(fotos) == MAX_FOTOS:
            break
        try:
            im = Image.open(io.BytesIO(http('GET', url_foto(c))))
            im.load()
            fotos.append((im, ambientes[i] if i < len(ambientes) else ''))
        except Exception as e:  # uma foto com problema não derruba o vídeo
            print(f'  aviso: não consegui usar a foto {c}: {e}')
    return fotos


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--id', help='id (uuid) do imóvel no Supabase')
    ap.add_argument('--enviar', action='store_true', help='envia o vídeo e a capa ao Storage e grava video_url')
    ap.add_argument('--marcar-erro', action='store_true', help='só marca video_status = erro')
    ap.add_argument('--json', help='teste local: arquivo com os dados do imóvel')
    ap.add_argument('--fotos', help='teste local: pasta com as fotos (ordem alfabética)')
    ap.add_argument('--saida', default='saida-video')
    a = ap.parse_args()

    if a.id and not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', a.id):
        sys.exit('id inválido.')
    if a.marcar_erro:
        marca(a.id, video_status='erro')
        return

    if a.id:
        imovel = busca_imovel(a.id)
        fotos = baixa_fotos(imovel.get('fotos') or [], imovel.get('fotos_ambientes') or [])
    else:
        imovel = json.load(open(a.json, encoding='utf-8'))
        nomes = sorted(f for f in os.listdir(a.fotos) if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')))
        amb = imovel.get('fotos_ambientes') or []
        fotos = [(Image.open(os.path.join(a.fotos, f)), amb[i] if i < len(amb) else '') for i, f in enumerate(nomes)]
    if not fotos:
        sys.exit('O imóvel não tem fotos para montar o vídeo.')

    mp4, jpg = gera(imovel, fotos, a.saida)

    if a.id and a.enviar:
        versao = int(time.time())
        url_video = envia(f'{a.id}.mp4', open(mp4, 'rb').read(), 'video/mp4')
        envia(f'{a.id}-capa.jpg', open(jpg, 'rb').read(), 'image/jpeg')
        marca(a.id, video_url=f'{url_video}?v={versao}', video_status='pronto')
        print('Vídeo enviado:', url_video)


if __name__ == '__main__':
    main()
