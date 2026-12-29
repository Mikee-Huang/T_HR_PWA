/* 通訊錄僅於首次離線準備或使用者按更新時下載；瀏覽器自身仍可能檢查此程式。 */
'use strict';

const SCOPE_URL = new URL(self.registration.scope);
const LEGACY = `employee-directory:${SCOPE_URL.pathname}:`;
const PREFIX = `encrypted-directory:${SCOPE_URL.pathname}:`;
const META_CACHE = `${PREFIX}meta`;
const POINTER = new URL('__directory_current__', SCOPE_URL).href;
const INDEX = new URL('index.html', SCOPE_URL).href;
const ASSETS = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'employees.enc'];
let pendingDownload = null;

/** 把快取內容與同一版入口記錄的摘要逐一比對，避免混用不同批次的檔案。 */
async function checksum(response) {
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 50 * 1024 * 1024) throw new Error('TOO_LARGE');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

async function readSnapshot(response) {
  if (!response?.headers.get('Content-Type')?.toLowerCase().includes('text/html')) throw new Error('INVALID_DIRECTORY');
  const html = await response.text();
  const release = html.match(/<meta name="directory-release" content="([a-f0-9]{24})">/)?.[1];
  const json = html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)?.[1];
  const snapshot = JSON.parse(json);
  if (!release || release !== snapshot.release || !snapshot.hashes || 'contacts' in snapshot) throw new Error('INVALID_DIRECTORY');
  return snapshot;
}

async function verifySnapshot(current) {
  if (!current) throw new Error('NOT_INSTALLED');
  const html = await current.cache.match(INDEX);
  if (!html || await checksum(html.clone()) !== current.htmlHash) throw new Error('INVALID_HTML');
  const snapshot = await readSnapshot(html);
  if (snapshot.release !== current.release) throw new Error('WRONG_VERSION');
  for (const name of ASSETS) {
    const response = await current.cache.match(new URL(name, SCOPE_URL).href);
    if (!response || await checksum(response) !== snapshot.hashes[name]) throw new Error('INVALID_ASSET');
  }
  return { release: current.release, dataHash: snapshot.hashes['employees.enc'] };
}

/** 只取得已完整下載且已提交的快照；不因一般查詢自動連線。 */
async function currentSnapshot() {
  const metadata = await caches.open(META_CACHE);
  const pointer = await metadata.match(POINTER);
  if (!pointer) return null;
  let state;
  try { state = await pointer.json(); } catch { return null; }
  if (!state || typeof state !== 'object') return null;
  const { release, htmlHash, name } = state;
  if (!/^[a-f0-9]{24}$/.test(release)) return null;
  if (name !== `${PREFIX}${release}:0` && name !== `${PREFIX}${release}:1`) return null;
  // open 會建立空 cache，因此先確認名稱存在，避免錯誤指標掩蓋未完成的下載。
  if (!(await caches.keys()).includes(name)) return null;
  const cache = await caches.open(name);
  return { release, cache, htmlHash, name };
}

/** 在使用者觸發的下載中使用 HTTPS 同源請求，拒絕登入轉址與非預期內容。 */
async function download(signal, url) {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
  if (!response.ok || response.type === 'opaque' || new URL(response.url).origin !== SCOPE_URL.origin) throw new Error('DOWNLOAD_FAILED');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 50 * 1024 * 1024) throw new Error('DOWNLOAD_TOO_LARGE');
  const headers = new Headers(response.headers);
  // arrayBuffer 已由瀏覽器解壓縮，不能將傳輸壓縮標頭套在解壓縮後的快取內容。
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(bytes, { status: 200, headers });
}

/** 多個分頁的要求依序執行，且等候候選快取清理完畢才交給下一個要求。 */
async function prepareSnapshot(type) {
  if (pendingDownload) {
    // 前一要求的錯誤由原訊息回覆；等其成功或失敗清理完成後，本要求仍可獨立執行。
    await Promise.allSettled([pendingDownload]);
    return prepareSnapshot(type);
  }
  const operation = downloadSnapshot(type);
  pendingDownload = operation;
  try {
    return await operation;
  } finally {
    if (pendingDownload === operation) pendingDownload = null;
  }
}

/** 先建立完整候選快照，再切換指標；任何下載失敗都維持既有快照。 */
async function downloadSnapshot(type) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 30000);
  let candidateName;
  let committed = false;
  try {
    const current = await currentSnapshot();
    if (type === 'VERIFY_OFFLINE') return await verifySnapshot(current);
    if (type === 'PREPARE_OFFLINE' && current) {
      try { return await verifySnapshot(current); } catch { /* 損壞時嘗試從下載站恢復。 */ }
    }
    const htmlResponse = await download(abort.signal, INDEX);
    const { release } = await readSnapshot(htmlResponse.clone());
    if (current?.release === release) {
      try { return await verifySnapshot(current); } catch { /* 同版但快取不完整，重新下載。 */ }
    }
    const responses = await Promise.all(ASSETS.map(name => download(abort.signal, new URL(name, SCOPE_URL).href)));
    const manifest = await responses[0].clone().json();
    if (manifest.start_url !== './' || manifest.scope !== './') throw new Error('INVALID_MANIFEST');
    candidateName = `${PREFIX}${release}:${current?.name === `${PREFIX}${release}:0` ? 1 : 0}`;
    const candidate = await caches.open(candidateName);
    for (let index = 0; index < ASSETS.length; index += 1) {
      await candidate.put(new URL(ASSETS[index], SCOPE_URL).href, responses[index]);
    }
    const htmlHash = await checksum(htmlResponse.clone());
    await candidate.put(INDEX, htmlResponse);
    const verified = await verifySnapshot({ release, htmlHash, cache: candidate });
    const metadata = await caches.open(META_CACHE);
    await metadata.put(POINTER, new Response(JSON.stringify({ release, htmlHash, name: candidateName })));
    committed = true;
    // 切換成功後通知同一路徑的舊分頁上鎖。訊息只包含公開的版本識別資訊。
    if (current && current.release !== release) {
      try {
        const clients = await self.clients.matchAll({ type:'window' });
        for (const client of clients) {
          if (client.url.startsWith(SCOPE_URL.href)) client.postMessage({ type:'DIRECTORY_CHANGED', ...verified });
        }
      } catch { /* 頁面仍會在解鎖與手動驗證時核對版本。 */ }
    }
    // 刪除的僅為本應用程式自己建立的舊快照，不碰同源其他應用程式的 cache。
    try {
      const names = await caches.keys();
      await Promise.all(names.filter(name => name.startsWith(PREFIX) && name !== META_CACHE && name !== candidateName).map(name => caches.delete(name)));
    } catch { /* 已切換成功，舊密文留待下一次更新清理。 */ }
    return verified;
  } finally {
    clearTimeout(timeout);
    abort.abort();
    if (candidateName && !committed) await caches.delete(candidateName);
  }
}

// Worker 程式本身可更新，但 install 不下載員工名單；名單下載由訊息明確觸發。
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  // 僅清除本路徑舊版的明文快照與指標，保留其他應用的快取。
  const legacy = (await caches.keys()).filter(name => name.startsWith(LEGACY) && /^(meta|[a-f0-9]{24})$/.test(name.slice(LEGACY.length)));
  await Promise.all(legacy.map(name => caches.delete(name)));
  await self.clients.claim();
})()));

self.addEventListener('message', event => {
  const type = event.data?.type;
  if (!['PREPARE_OFFLINE', 'VERIFY_OFFLINE', 'DOWNLOAD_UPDATE'].includes(type) || !event.ports[0] || !event.source?.url) return;
  const source = new URL(event.source.url);
  if (source.origin !== SCOPE_URL.origin || !source.pathname.startsWith(SCOPE_URL.pathname)) return;
  event.waitUntil((async () => {
    try {
      const result = await prepareSnapshot(type);
      event.ports[0].postMessage({ ok: true, ...result });
    } catch {
      // 對頁面僅提供固定錯誤碼，不回傳網址、登入資訊或伺服器錯誤內容。
      event.ports[0].postMessage({ ok: false, code: 'DOWNLOAD_FAILED' });
    }
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== SCOPE_URL.origin || !url.pathname.startsWith(SCOPE_URL.pathname)) return;
  event.respondWith((async () => {
    if (event.request.method !== 'GET') return new Response(null, { status: 405 });
    const isIndex = url.pathname === SCOPE_URL.pathname || url.pathname === new URL(INDEX).pathname;
    const current = await currentSnapshot();
    const entry = isIndex && current ? await current.cache.match(INDEX) : null;
    if (!current || (isIndex && (!entry || await checksum(entry.clone()) !== current.htmlHash))) {
      // 首次離線準備失敗時仍允許重新從網站開啟入口，避免 Worker 接管後永遠只回 503。
      // 只有尚未有快照的入口導覽可連線；一旦有快照，日常重開仍完全讀取本機。
      if (isIndex && event.request.mode === 'navigate') {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try { return await fetch(event.request, { signal: controller.signal }); }
        finally { clearTimeout(timeout); }
      }
      return new Response(null, { status: 503 });
    }
    const cached = isIndex ? entry : await current.cache.match(`${url.origin}${url.pathname}`);
    // 查詢期間不使用網路 fallback；沒有快取的資源直接回報不存在。
    return cached || new Response(null, { status: 404 });
  })().catch(() => new Response(null, { status: 503 })));
});
