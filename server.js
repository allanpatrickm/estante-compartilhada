'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || path.join(ROOT_DIR, 'uploads'));
const OBRAS_DIR = path.resolve(process.env.OBRAS_DIR || path.join(ROOT_DIR, 'obras'));
const DB_FILE = path.join(DATA_DIR, 'db.json');

// Supabase configuration (when both URL and Service Role Key are set, Supabase mode is enabled)
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const SUPABASE_BUCKET = String(process.env.SUPABASE_BUCKET || 'estante').trim();
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB per page
const MAX_VIDEO_BYTES = USE_SUPABASE ? 50 * 1024 * 1024 : 500 * 1024 * 1024; // Supabase Free limit is 50 MB/file

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon'
};

const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.webm']);

let db = { shelves: {} };
let staticObras = []; // items loaded from the GitHub repo's /obras folder
let writeQueue = Promise.resolve();

function formatFolderTitle(folderName) {
  return String(folderName || '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function loadStaticObras() {
  const loaded = [];
  let entries;
  try {
    entries = await fsp.readdir(OBRAS_DIR, { withFileTypes: true });
  } catch {
    staticObras = [];
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folderName = entry.name;
    const folderPath = path.join(OBRAS_DIR, folderName);

    let files;
    try {
      files = await fsp.readdir(folderPath, { withFileTypes: true });
    } catch {
      continue;
    }

    const mediaFiles = files
      .filter((f) => f.isFile())
      .map((f) => f.name)
      .filter((name) => {
        const ext = path.extname(name).toLowerCase();
        return ALLOWED_IMAGE_EXT.has(ext) || ALLOWED_VIDEO_EXT.has(ext);
      })
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (!mediaFiles.length) continue;

    let meta = {};
    try {
      const raw = await fsp.readFile(path.join(folderPath, 'info.json'), 'utf8');
      meta = JSON.parse(raw);
    } catch {}

    const videoFiles = mediaFiles.filter((name) => ALLOWED_VIDEO_EXT.has(path.extname(name).toLowerCase()));
    const imageFiles = mediaFiles.filter((name) => ALLOWED_IMAGE_EXT.has(path.extname(name).toLowerCase()));
    const isVideo = meta.type === 'video' || (imageFiles.length === 0 && videoFiles.length > 0);
    const chosenFiles = isVideo ? videoFiles.slice(0, 1) : imageFiles;
    if (!chosenFiles.length) continue;

    let type = meta.type;
    if (!['livro', 'hq', 'video'].includes(type)) {
      if (isVideo) type = 'video';
      else if (/\bhq\b|quadrinho|manga|mangá/i.test(folderName)) type = 'hq';
      else type = 'livro';
    }

    const shelfId = sanitizeSlug(meta.shelf || 'principal') || 'principal';
    const pages = chosenFiles.map((filename) => {
      const ext = path.extname(filename).toLowerCase();
      return {
        id: `gh-${folderName}-${filename}`,
        filename,
        originalName: filename,
        mime: MIME_MAP[ext] || (isVideo ? 'video/mp4' : 'image/jpeg'),
        size: 0,
        addedBy: meta.author || '',
        addedAt: 0,
        url: `/obras/${encodeURIComponent(folderName)}/${encodeURIComponent(filename)}`
      };
    });

    loaded.push({
      id: `gh-${sanitizeSlug(folderName) || encodeURIComponent(folderName)}`,
      shelfId,
      type,
      title: String(meta.title || formatFolderTitle(folderName)).slice(0, 120),
      author: String(meta.author || '').slice(0, 120),
      desc: String(meta.desc || '').slice(0, 600),
      createdBy: '',
      createdAt: 0,
      updatedAt: 0,
      readonly: true,
      source: 'github',
      pages
    });
  }

  loaded.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { numeric: true }));
  staticObras = loaded;
}

function sanitizeSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function randomCode(len = 6) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function safeFileId() {
  return Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}

function hashPin(pin) {
  if (!pin) return null;
  return crypto.createHash('sha256').update(String(pin)).digest('hex');
}

function supabaseHeaders(extra = {}) {
  return Object.assign({
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`
  }, extra);
}

function supabasePublicUrl(objectPath) {
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  return `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/${encoded}`;
}

async function supabaseLoadState() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/estante_state?id=eq.main&select=data`, {
    headers: supabaseHeaders()
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Falha ao ler estado no Supabase (${res.status}): ${txt}`);
  }
  const rows = await res.json();
  if (Array.isArray(rows) && rows[0] && rows[0].data && rows[0].data.shelves) {
    return rows[0].data;
  }
  return null;
}

async function supabaseSaveState(state) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/estante_state?on_conflict=id`, {
    method: 'POST',
    headers: supabaseHeaders({
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    }),
    body: JSON.stringify({
      id: 'main',
      data: state,
      updated_at: new Date().toISOString()
    })
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Falha ao salvar estado no Supabase (${res.status}): ${txt}`);
  }
}

async function supabaseUploadObject(objectPath, bodyBuffer, contentType) {
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${encoded}`, {
    method: 'POST',
    headers: supabaseHeaders({
      'Content-Type': contentType,
      'x-upsert': 'true',
      'cache-control': '31536000'
    }),
    body: bodyBuffer
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Falha ao enviar arquivo para o Supabase Storage (${res.status}): ${txt}`);
  }
}

async function supabaseDeleteObjects(prefixes) {
  const list = (prefixes || []).filter(Boolean);
  if (!list.length) return;
  try {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}`, {
      method: 'DELETE',
      headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: list })
    });
    if (!res.ok) {
      console.error('Aviso ao excluir no Supabase Storage:', res.status, await res.text().catch(() => ''));
    }
  } catch (err) {
    console.error('Erro ao excluir no Supabase Storage:', err);
  }
}

async function ensureDirs() {
  if (USE_SUPABASE) return;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(UPLOADS_DIR, { recursive: true });
  await fsp.mkdir(OBRAS_DIR, { recursive: true });
  await fsp.mkdir(PUBLIC_DIR, { recursive: true });
}

async function loadDb() {
  await ensureDirs();
  if (USE_SUPABASE) {
    const remote = await supabaseLoadState();
    db = remote || { shelves: {} };
  } else {
    try {
      const raw = await fsp.readFile(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.shelves) {
        db = parsed;
      }
    } catch {
      db = { shelves: {} };
    }
  }

  if (!db.shelves.principal) {
    db.shelves.principal = {
      id: 'principal',
      name: 'Nossa Estante',
      description: 'Espaço compartilhado para montar livros, HQs e guardar vídeos com amigos.',
      pinHash: null,
      createdAt: Date.now(),
      items: []
    };
    await saveDb();
  }

  await loadStaticObras();
}

function saveDb() {
  writeQueue = writeQueue.then(async () => {
    if (USE_SUPABASE) {
      await supabaseSaveState(db);
    } else {
      const tmp = DB_FILE + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8');
      await fsp.rename(tmp, DB_FILE);
    }
  }).catch((err) => {
    console.error('Erro ao salvar banco de dados:', err);
  });
  return writeQueue;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Corpo da requisição muito grande.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function readBinaryBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error(`Arquivo excede o limite de ${Math.round(maxBytes / (1024 * 1024))} MB.`), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) return reject(Object.assign(new Error('Arquivo vazio.'), { status: 400 }));
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function checkPin(shelf, req) {
  if (!shelf.pinHash) return true;
  const supplied = req.headers['x-shelf-pin'];
  if (!supplied) return false;
  return hashPin(decodeURIComponent(String(supplied))) === shelf.pinHash;
}

function pageUrlFor(shelfId, itemId, p) {
  if (p.storagePath && USE_SUPABASE) {
    return supabasePublicUrl(p.storagePath);
  }
  if (p.url) return p.url;
  return `/uploads/${encodeURIComponent(shelfId)}/${encodeURIComponent(itemId)}/${encodeURIComponent(p.filename)}`;
}

function publicShelfView(shelf) {
  const fixedItems = staticObras.filter((o) => o.shelfId === shelf.id);
  const dynamicItems = (shelf.items || []).map((item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    author: item.author || '',
    desc: item.desc || '',
    createdBy: item.createdBy || '',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt || item.createdAt,
    readonly: false,
    pages: (item.pages || []).map((p) => ({
      id: p.id,
      filename: p.filename,
      originalName: p.originalName || p.filename,
      mime: p.mime || 'image/jpeg',
      size: p.size || 0,
      addedBy: p.addedBy || '',
      addedAt: p.addedAt,
      url: pageUrlFor(shelf.id, item.id, p)
    }))
  }));

  return {
    id: shelf.id,
    name: shelf.name,
    description: shelf.description || '',
    hasPin: Boolean(shelf.pinHash),
    createdAt: shelf.createdAt,
    items: [...fixedItems, ...dynamicItems]
  };
}

function extFromUpload(filename, contentType, isVideo) {
  let ext = path.extname(String(filename || '')).toLowerCase();
  if (ext === '.jpeg') ext = '.jpg';
  if (isVideo) {
    if (ALLOWED_VIDEO_EXT.has(ext)) return ext;
    if (String(contentType).includes('webm')) return '.webm';
    if (String(contentType).includes('mp4')) return '.mp4';
    return null;
  } else {
    if (ALLOWED_IMAGE_EXT.has(ext)) return ext;
    if (String(contentType).includes('png')) return '.png';
    if (String(contentType).includes('webp')) return '.webp';
    if (String(contentType).includes('jpeg') || String(contentType).includes('jpg')) return '.jpg';
    return null;
  }
}

async function streamUploadToFile(req, destPath, maxBytes) {
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  return new Promise((resolve, reject) => {
    let written = 0;
    let failed = false;
    const out = fs.createWriteStream(destPath);

    const fail = (err) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.unlink(destPath, () => {});
      reject(err);
    };

    req.on('data', (chunk) => {
      if (failed) return;
      written += chunk.length;
      if (written > maxBytes) {
        req.pause();
        fail(Object.assign(new Error(`Arquivo excede o limite de ${Math.round(maxBytes / (1024 * 1024))} MB.`), { status: 413 }));
        req.destroy();
        return;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      if (failed) return;
      out.end(() => {
        if (written === 0) {
          fs.unlink(destPath, () => {});
          return reject(Object.assign(new Error('Arquivo vazio.'), { status: 400 }));
        }
        resolve(written);
      });
    });

    req.on('error', (err) => fail(err));
    out.on('error', (err) => fail(err));
  });
}

async function serveFileWithRange(req, res, filePath, contentType, cacheControl = 'public, max-age=3600') {
  let stat;
  try {
    stat = await fsp.stat(filePath);
    if (!stat.isFile()) return false;
  } catch {
    return false;
  }

  const total = stat.size;
  const range = req.headers.range;
  const isMedia = contentType.startsWith('video/');

  if (range && isMedia) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': cacheControl
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return true;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function safeJoin(baseDir, ...segments) {
  const target = path.resolve(baseDir, ...segments);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!target.startsWith(normalizedBase)) {
    return null;
  }
  return target;
}

async function removeDirSafe(dirPath) {
  try {
    await fsp.rm(dirPath, { recursive: true, force: true });
  } catch {}
}

async function handleApi(req, res, urlObj) {
  const parts = urlObj.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;

  // GET /api/info
  if (method === 'GET' && parts.length === 2 && parts[1] === 'info') {
    return sendJson(res, 200, {
      ok: true,
      storage: USE_SUPABASE ? 'supabase' : 'local',
      maxImageMb: Math.round(MAX_IMAGE_BYTES / (1024 * 1024)),
      maxVideoMb: Math.round(MAX_VIDEO_BYTES / (1024 * 1024))
    });
  }

  // GET /api/shelves
  if (method === 'GET' && parts.length === 2 && parts[1] === 'shelves') {
    const list = Object.values(db.shelves)
      .sort((a, b) => (a.id === 'principal' ? -1 : b.id === 'principal' ? 1 : b.createdAt - a.createdAt))
      .map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description || '',
        hasPin: Boolean(s.pinHash),
        itemCount: (s.items || []).length + staticObras.filter((o) => o.shelfId === s.id).length,
        createdAt: s.createdAt
      }));
    return sendJson(res, 200, { shelves: list });
  }

  // POST /api/shelves
  if (method === 'POST' && parts.length === 2 && parts[1] === 'shelves') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name) return sendJson(res, 400, { error: 'Informe um nome para a estante.' });

    let id = sanitizeSlug(body.slug || name);
    if (!id) id = 'estante-' + randomCode(5);
    if (db.shelves[id]) {
      id = `${id.slice(0, 38)}-${randomCode(4)}`;
    }

    const pin = String(body.pin || '').trim().slice(0, 24);
    const shelf = {
      id,
      name,
      description: String(body.description || '').trim().slice(0, 240),
      pinHash: pin ? hashPin(pin) : null,
      createdAt: Date.now(),
      items: []
    };
    db.shelves[id] = shelf;
    await saveDb();
    return sendJson(res, 201, publicShelfView(shelf));
  }

  // Routes under /api/shelves/:shelfId...
  if (parts[1] !== 'shelves' || !parts[2]) {
    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  }

  const shelfId = decodeURIComponent(parts[2]);
  const shelf = db.shelves[shelfId];
  if (!shelf) {
    return sendJson(res, 404, { error: 'Estante não encontrada.' });
  }

  // GET /api/shelves/:shelfId
  if (method === 'GET' && parts.length === 3) {
    return sendJson(res, 200, publicShelfView(shelf));
  }

  // All mutating routes below verify PIN if configured
  if (!checkPin(shelf, req)) {
    return sendJson(res, 403, { error: 'PIN incorreto ou ausente para editar esta estante.', needsPin: true });
  }

  // POST /api/shelves/:shelfId/verify-pin
  if (method === 'POST' && parts.length === 4 && parts[3] === 'verify-pin') {
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/shelves/:shelfId/items
  if (method === 'POST' && parts.length === 4 && parts[3] === 'items') {
    const body = await readJsonBody(req);
    const type = ['livro', 'hq', 'video'].includes(body.type) ? body.type : 'livro';
    const title = String(body.title || '').trim().slice(0, 120);
    if (!title) return sendJson(res, 400, { error: 'Informe o título da obra.' });

    const item = {
      id: safeFileId(),
      type,
      title,
      author: String(body.author || '').trim().slice(0, 120),
      desc: String(body.desc || '').trim().slice(0, 600),
      createdBy: String(body.createdBy || '').trim().slice(0, 60),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: []
    };
    shelf.items.unshift(item);
    await saveDb();
    const view = publicShelfView(shelf);
    return sendJson(res, 201, view.items.find((x) => x.id === item.id));
  }

  // Routes under /api/shelves/:shelfId/items/:itemId...
  if (parts[3] !== 'items' || !parts[4]) {
    return sendJson(res, 404, { error: 'Rota não encontrada.' });
  }

  const itemId = decodeURIComponent(parts[4]);
  const itemIdx = shelf.items.findIndex((x) => x.id === itemId);
  if (itemIdx === -1) {
    return sendJson(res, 404, { error: 'Obra não encontrada.' });
  }
  const item = shelf.items[itemIdx];

  // PATCH /api/shelves/:shelfId/items/:itemId
  if (method === 'PATCH' && parts.length === 5) {
    const body = await readJsonBody(req);
    if (body.title !== undefined) {
      const t = String(body.title).trim().slice(0, 120);
      if (!t) return sendJson(res, 400, { error: 'O título não pode ficar vazio.' });
      item.title = t;
    }
    if (body.author !== undefined) item.author = String(body.author).trim().slice(0, 120);
    if (body.desc !== undefined) item.desc = String(body.desc).trim().slice(0, 600);
    if (body.type !== undefined && ['livro', 'hq', 'video'].includes(body.type)) {
      item.type = body.type;
    }
    item.updatedAt = Date.now();
    await saveDb();
    const view = publicShelfView(shelf);
    return sendJson(res, 200, view.items.find((x) => x.id === item.id));
  }

  // DELETE /api/shelves/:shelfId/items/:itemId
  if (method === 'DELETE' && parts.length === 5) {
    shelf.items.splice(itemIdx, 1);
    if (USE_SUPABASE) {
      const prefixes = (item.pages || []).map((p) => p.storagePath).filter(Boolean);
      await supabaseDeleteObjects(prefixes);
    } else {
      const itemDir = safeJoin(UPLOADS_DIR, shelf.id, item.id);
      if (itemDir) await removeDirSafe(itemDir);
    }
    await saveDb();
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/shelves/:shelfId/items/:itemId/files (raw binary body)
  if (method === 'POST' && parts.length === 6 && parts[5] === 'files') {
    const isVideo = item.type === 'video';
    const rawName = req.headers['x-filename'] ? decodeURIComponent(String(req.headers['x-filename'])) : (isVideo ? 'video.mp4' : 'pagina.jpg');
    const addedBy = req.headers['x-added-by'] ? decodeURIComponent(String(req.headers['x-added-by'])).trim().slice(0, 60) : '';
    const contentType = String(req.headers['content-type'] || '');

    const ext = extFromUpload(rawName, contentType, isVideo);
    if (!ext) {
      return sendJson(res, 400, {
        error: isVideo ? 'Formato inválido. Envie MP4 ou WebM.' : 'Formato inválido. Envie JPG, PNG ou WebP.'
      });
    }

    const pageId = safeFileId();
    const filename = `${pageId}${ext}`;
    const mime = MIME_MAP[ext] || (isVideo ? 'video/mp4' : 'image/jpeg');
    const maxBytes = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    let size = 0;
    let storagePath = null;
    let publicUrl = null;

    if (USE_SUPABASE) {
      const buffer = await readBinaryBody(req, maxBytes);
      size = buffer.length;
      storagePath = `${shelf.id}/${item.id}/${filename}`;
      await supabaseUploadObject(storagePath, buffer, mime);
      publicUrl = supabasePublicUrl(storagePath);

      if (isVideo && item.pages.length > 0) {
        const oldPrefixes = item.pages.map((p) => p.storagePath).filter(Boolean);
        await supabaseDeleteObjects(oldPrefixes);
        item.pages = [];
      }
    } else {
      const destPath = safeJoin(UPLOADS_DIR, shelf.id, item.id, filename);
      if (!destPath) return sendJson(res, 400, { error: 'Caminho inválido.' });
      size = await streamUploadToFile(req, destPath, maxBytes);

      if (isVideo && item.pages.length > 0) {
        for (const old of item.pages) {
          const oldPath = safeJoin(UPLOADS_DIR, shelf.id, item.id, old.filename);
          if (oldPath) fs.unlink(oldPath, () => {});
        }
        item.pages = [];
      }
    }

    const page = {
      id: pageId,
      filename,
      originalName: path.basename(rawName).slice(0, 140),
      mime,
      size,
      addedBy,
      addedAt: Date.now(),
      ...(storagePath ? { storagePath } : {})
    };
    item.pages.push(page);
    item.updatedAt = Date.now();
    await saveDb();

    return sendJson(res, 201, {
      ...page,
      url: publicUrl || pageUrlFor(shelf.id, item.id, page)
    });
  }

  // PUT /api/shelves/:shelfId/items/:itemId/order
  if (method === 'PUT' && parts.length === 6 && parts[5] === 'order') {
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.pageIds) ? body.pageIds : [];
    if (!ids.length) return sendJson(res, 400, { error: 'Ordem inválida.' });
    const byId = new Map(item.pages.map((p) => [p.id, p]));
    const next = [];
    for (const pid of ids) {
      const found = byId.get(pid);
      if (found) {
        next.push(found);
        byId.delete(pid);
      }
    }
    for (const rest of byId.values()) next.push(rest);
    item.pages = next;
    item.updatedAt = Date.now();
    await saveDb();
    const view = publicShelfView(shelf);
    return sendJson(res, 200, view.items.find((x) => x.id === item.id));
  }

  // DELETE /api/shelves/:shelfId/items/:itemId/files/:pageId
  if (method === 'DELETE' && parts.length === 7 && parts[5] === 'files') {
    const pageId = decodeURIComponent(parts[6]);
    const pIdx = item.pages.findIndex((p) => p.id === pageId);
    if (pIdx === -1) return sendJson(res, 404, { error: 'Página não encontrada.' });
    const [removed] = item.pages.splice(pIdx, 1);
    if (USE_SUPABASE && removed.storagePath) {
      await supabaseDeleteObjects([removed.storagePath]);
    } else {
      const filePath = safeJoin(UPLOADS_DIR, shelf.id, item.id, removed.filename);
      if (filePath) fs.unlink(filePath, () => {});
    }
    item.updatedAt = Date.now();
    await saveDb();
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Rota não encontrada.' });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname === '/health') {
      return sendJson(res, 200, { ok: true, storage: USE_SUPABASE ? 'supabase' : 'local' });
    }

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }

    if (pathname.startsWith('/obras/')) {
      const rel = pathname.slice('/obras/'.length).split('/').filter(Boolean).map(decodeURIComponent);
      if (rel.length !== 2) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(rel[1]).toLowerCase();
      if (!ALLOWED_IMAGE_EXT.has(ext) && !ALLOWED_VIDEO_EXT.has(ext)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const filePath = safeJoin(OBRAS_DIR, rel[0], rel[1]);
      if (!filePath) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const ok = await serveFileWithRange(req, res, filePath, MIME_MAP[ext] || 'application/octet-stream', 'public, max-age=3600');
      if (!ok) {
        res.writeHead(404);
        res.end('Not found');
      }
      return;
    }

    if (pathname.startsWith('/uploads/')) {
      if (USE_SUPABASE) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const rel = pathname.slice('/uploads/'.length).split('/').filter(Boolean).map(decodeURIComponent);
      if (rel.length !== 3) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const filePath = safeJoin(UPLOADS_DIR, rel[0], rel[1], rel[2]);
      if (!filePath) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const ext = path.extname(filePath).toLowerCase();
      const ok = await serveFileWithRange(req, res, filePath, MIME_MAP[ext] || 'application/octet-stream', 'public, max-age=86400');
      if (!ok) {
        res.writeHead(404);
        res.end('Not found');
      }
      return;
    }

    // Serve static files from /public
    let relPath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    if (relPath.startsWith('estante/')) relPath = 'index.html';
    const filePath = safeJoin(PUBLIC_DIR, relPath);
    if (!filePath) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const ext = path.extname(filePath).toLowerCase();
    const ok = await serveFileWithRange(req, res, filePath, MIME_MAP[ext] || 'application/octet-stream', 'no-cache');
    if (!ok) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      const servedFallback = await serveFileWithRange(req, res, fallback, 'text/html; charset=utf-8', 'no-cache');
      if (!servedFallback) {
        res.writeHead(404);
        res.end('Not found');
      }
    }
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    console.error('Erro na requisição:', req.method, req.url, err);
    if (!res.headersSent) {
      sendJson(res, status, { error: err && err.message ? err.message : 'Erro interno do servidor.' });
    }
  }
});

loadDb()
  .then(() => {
    server.listen(PORT, HOST, () => {
      console.log(`Estante Compartilhada rodando em http://${HOST}:${PORT} (storage: ${USE_SUPABASE ? 'supabase' : 'local'})`);
    });
  })
  .catch((err) => {
    console.error('Erro ao inicializar a Estante Compartilhada:', err);
    process.exit(1);
  });
