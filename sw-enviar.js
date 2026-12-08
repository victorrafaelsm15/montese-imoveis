// Service worker do app "Montese Cadastro" (escopo /enviar — não interfere no site).
// Recebe o que a corretora compartilha pelo menu "Compartilhar" do Android (fotos + texto),
// guarda no IndexedDB e abre /enviar com o conteúdo.
const DB = 'montese-cadastro', LOJA = 'compartilhado';

const abreDb = () => new Promise((ok, falha) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(LOJA);
  r.onsuccess = () => ok(r.result); r.onerror = () => falha(r.error);
});
const guarda = async valor => {
  const db = await abreDb();
  await new Promise((ok, falha) => { const t = db.transaction(LOJA, 'readwrite'); t.objectStore(LOJA).put(valor, 'ultimo'); t.oncomplete = ok; t.onerror = () => falha(t.error); });
  db.close();
};

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'POST' || url.pathname !== '/enviar-compartilhar') return; // todo o resto segue normal
  e.respondWith((async () => {
    try {
      const form = await e.request.formData();
      const arquivos = form.getAll('fotos').filter(f => f && typeof f === 'object' && f.size);
      const texto = [form.get('titulo'), form.get('texto'), form.get('link')].filter(Boolean).join('\n').trim();
      await guarda({ texto, arquivos, quando: Date.now() });
      return Response.redirect('/enviar?compartilhado=1', 303);
    } catch (err) {
      return Response.redirect('/enviar?erro=compartilhar', 303);
    }
  })());
});
