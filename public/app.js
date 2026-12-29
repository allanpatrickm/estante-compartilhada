'use strict';

const $ = (s) => document.querySelector(s);

let shelf = null;
let shelfId = getInitialShelfId();
let filter = '';
let searchQuery = '';
let currentItem = null; // item open in reader or manage modal
let pages = [];
let pageIdx = 0;
let twoPage = false;
let forceSingle = false;
let flipBusy = false;
let pageRatio = 0.66;
let dragPageId = null;

function getInitialShelfId() {
  const params = new URLSearchParams(location.search);
  const fromQuery = params.get('estante');
  if (fromQuery) return fromQuery;
  const m = location.pathname.match(/^\/estante\/([^/]+)/);
  if (m) return decodeURIComponent(m[1]);
  return 'principal';
}

function getUserName() {
  try { return localStorage.getItem('estante_usuario') || ''; } catch { return ''; }
}
function setUserName(name) {
  try { localStorage.setItem('estante_usuario', name); } catch {}
  $('#user-label').textContent = name || 'Definir nome';
}

function getPin(id) {
  try { return sessionStorage.getItem('estante_pin_' + id) || ''; } catch { return ''; }
}
function setPin(id, pin) {
  try {
    if (pin) sessionStorage.setItem('estante_pin_' + id, pin);
    else sessionStorage.removeItem('estante_pin_' + id);
  } catch {}
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

async function api(url, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  const pin = getPin(shelfId);
  if (pin) headers['X-Shelf-Pin'] = encodeURIComponent(pin);
  const res = await fetch(url, { ...opts, headers });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    const err = new Error((data && data.error) || `Erro ${res.status}`);
    err.status = res.status;
    err.needsPin = Boolean(data && data.needsPin);
    throw err;
  }
  return data;
}

function ensurePinModal() {
  return new Promise((resolve) => {
    $('#pin-input').value = '';
    $('#pin-status').textContent = '';
    const dlg = $('#dlg-pin');
    const onSubmit = async (e) => {
      e.preventDefault();
      const val = $('#pin-input').value.trim();
      setPin(shelfId, val);
      try {
        await api(`/api/shelves/${encodeURIComponent(shelfId)}/verify-pin`, { method: 'POST' });
        cleanup();
        dlg.close();
        resolve(true);
      } catch (err) {
        setPin(shelfId, '');
        $('#pin-status').textContent = err.message || 'PIN incorreto.';
      }
    };
    const onClose = () => { cleanup(); resolve(false); };
    const cleanup = () => {
      $('#form-pin').removeEventListener('submit', onSubmit);
      dlg.removeEventListener('close', onClose);
    };
    $('#form-pin').addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

async function runWithPin(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.needsPin) {
      const ok = await ensurePinModal();
      if (ok) return await fn();
      throw new Error('Edição cancelada.');
    }
    throw err;
  }
}

async function loadShelf(id = shelfId) {
  shelfId = id;
  const targetUrl = id === 'principal' ? '/' : `/?estante=${encodeURIComponent(id)}`;
  if (location.pathname + location.search !== targetUrl) {
    history.replaceState(null, '', targetUrl);
  }
  try {
    shelf = await api(`/api/shelves/${encodeURIComponent(id)}`);
    $('#shelf-title').textContent = shelf.name;
    $('#shelf-desc').textContent = shelf.description || '';
    document.title = shelf.name + ' · Estante Compartilhada';
    renderGrid();
  } catch (err) {
    $('#msg').textContent = err.message || 'Não foi possível carregar esta estante.';
    if (id !== 'principal') {
      toast('Estante não encontrada. Voltando para a principal.');
      setTimeout(() => loadShelf('principal'), 1500);
    }
  }
}

function contributorsOf(item) {
  const names = new Set();
  if (item.createdBy) names.add(item.createdBy);
  for (const p of item.pages || []) if (p.addedBy) names.add(p.addedBy);
  return [...names];
}

function typeLabel(t) {
  return t === 'hq' ? 'HQ' : t === 'video' ? 'Vídeo' : 'Livro';
}

function renderGrid() {
  if (!shelf) return;
  const q = searchQuery.trim().toLowerCase();
  const list = (shelf.items || []).filter((o) => {
    if (filter && o.type !== filter) return false;
    if (!q) return true;
    const hay = [
      o.title, o.author, o.desc, ...contributorsOf(o)
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  $('#grid').replaceChildren(...list.map((o) => {
    const first = o.pages && o.pages[0];
    let media;
    if (!first) {
      media = el('div', { className: 'cover-empty', textContent: 'Sem páginas ainda' });
    } else if (o.type === 'video') {
      media = el('video', { src: first.url + '#t=0.5', muted: true, preload: 'metadata', playsInline: true });
    } else {
      media = el('img', { src: first.url, alt: '', loading: 'lazy' });
    }
    const badge = el('span', { className: 'badge', textContent: typeLabel(o.type) });
    const cover = el('button', { className: 'cover', onclick: () => openReader(o) }, media, badge);
    cover.setAttribute('aria-label', 'Abrir ' + o.title);

    const countText = o.type === 'video' ? 'Vídeo' : `${(o.pages || []).length} pág.`;
    const by = o.author ? `, de ${o.author}` : '';
    const contribs = contributorsOf(o);
    const contribLine = contribs.length ? `Enviado por: ${contribs.join(', ')}` : '';

    const manageBtn = el('button', {
      className: 'link-btn',
      textContent: o.type === 'video' ? 'Gerenciar' : '+ Páginas / Gerenciar',
      onclick: () => openManage(o)
    });

    const delBtn = el('button', { className: 'link-btn', textContent: 'Excluir' });
    delBtn.onclick = async () => {
      if (delBtn.textContent === 'Excluir') {
        delBtn.textContent = 'Confirmar';
        setTimeout(() => { delBtn.textContent = 'Excluir'; }, 4000);
        return;
      }
      try {
        await runWithPin(() => api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(o.id)}`, { method: 'DELETE' }));
        shelf.items = shelf.items.filter((x) => x.id !== o.id);
        renderGrid();
        toast('Obra excluída.');
      } catch (err) {
        toast(err.message);
      }
    };

    const actions = o.readonly
      ? el('div', { className: 'item-actions' }, el('span', { className: 'muted small', textContent: '📌 Salvo no GitHub' }))
      : el('div', { className: 'item-actions' }, manageBtn, delBtn);

    return el(
      'div', { className: 'item' },
      cover,
      el('h3', { textContent: o.title }),
      el('p', { textContent: countText + by }),
      el('p', { textContent: o.desc }),
      el('p', { className: 'small', textContent: contribLine }),
      actions
    );
  }));

  if (!list.length) {
    $('#msg').textContent = (shelf.items || []).length
      ? 'Nenhuma obra encontrada com esse filtro.'
      : 'Esta estante está vazia. Clique em "+ Publicar" para criar um livro, HQ ou vídeo.';
  } else {
    $('#msg').textContent = '';
  }
}

// Client-side image resize for fast collaborative uploads
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = el('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  const mime = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  return new Promise((ok) => c.toBlob((b) => ok(b || file), mime, 0.85));
}

async function uploadFilesToItem(item, fileList, onProgress) {
  const isVideo = item.type === 'video';
  const sorted = [...fileList].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const addedBy = getUserName();
  const uploaded = [];

  for (let idx = 0; idx < sorted.length; idx++) {
    const file = sorted[idx];
    if (onProgress) onProgress(idx, sorted.length, file.name);
    let payload = file;
    let contentType = file.type || (isVideo ? 'video/mp4' : 'image/jpeg');
    if (!isVideo && file.type.startsWith('image/')) {
      payload = await shrinkImage(file);
      contentType = payload.type || 'image/jpeg';
    }
    const page = await api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(item.id)}/files`, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'X-Filename': encodeURIComponent(file.name),
        'X-Added-By': encodeURIComponent(addedBy)
      },
      body: payload
    });
    uploaded.push(page);
  }
  if (onProgress) onProgress(sorted.length, sorted.length, 'Concluído');
  return uploaded;
}

// Tabs & Search
document.querySelectorAll('[data-f]').forEach((b) => {
  b.onclick = () => {
    filter = b.dataset.f;
    document.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    renderGrid();
  };
});
$('#search').oninput = (e) => { searchQuery = e.target.value; renderGrid(); };

// Generic dialog close buttons
document.querySelectorAll('[data-close]').forEach((b) => {
  b.onclick = () => document.getElementById(b.dataset.close).close();
});

// New Item Dialog
$('#btn-new').onclick = () => {
  $('#form-new').reset();
  $('#n-status').textContent = '';
  $('#n-progress').hidden = true;
  updateNewTypeUI();
  $('#dlg-new').showModal();
};
function updateNewTypeUI() {
  const isVideo = $('#n-type').value === 'video';
  $('#n-flabel').textContent = isVideo
    ? 'Arquivo de vídeo (MP4 ou WebM)'
    : 'Páginas em JPG, PNG ou WebP (a 1ª é a capa; a ordem segue o nome: 01, 02, 03…)';
  $('#n-files').accept = isVideo ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp';
  $('#n-files').multiple = !isVideo;
}
$('#n-type').onchange = updateNewTypeUI;

$('#form-new').onsubmit = async (e) => {
  e.preventDefault();
  const files = $('#n-files').files;
  if (!files.length) return;
  $('#n-send').disabled = true;
  $('#n-status').textContent = 'Criando obra…';
  $('#n-progress').hidden = false;
  $('#n-progress-fill').style.width = '5%';

  try {
    const created = await runWithPin(async () => {
      const item = await api(`/api/shelves/${encodeURIComponent(shelfId)}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: $('#n-type').value,
          title: $('#n-title').value,
          author: $('#n-author').value,
          desc: $('#n-desc').value,
          createdBy: getUserName()
        })
      });
      const uploaded = await uploadFilesToItem(item, files, (done, total, name) => {
        const pct = Math.round((done / Math.max(1, total)) * 100);
        $('#n-progress-fill').style.width = Math.max(5, pct) + '%';
        $('#n-progress-text').textContent = `${done}/${total}`;
        $('#n-status').textContent = done < total ? `Enviando ${name}…` : 'Finalizando…';
      });
      item.pages = uploaded;
      return item;
    });

    shelf.items.unshift(created);
    $('#dlg-new').close();
    renderGrid();
    toast(`"${created.title}" publicado na estante!`);
  } catch (err) {
    $('#n-status').textContent = err.message || 'Erro ao publicar.';
  } finally {
    $('#n-send').disabled = false;
  }
};

// Manage / Collaborate Dialog
function openManage(item) {
  currentItem = item;
  const isVideo = item.type === 'video';
  $('#m-heading').textContent = isVideo ? 'Gerenciar vídeo' : 'Colaborar / Gerenciar páginas';
  $('#m-title').value = item.title;
  $('#m-author').value = item.author || '';
  $('#m-desc').value = item.desc || '';
  $('#m-type-wrap').hidden = isVideo;
  if (!isVideo) $('#m-type').value = item.type;
  $('#m-edit-status').textContent = '';
  $('#m-progress').hidden = true;

  const contribs = contributorsOf(item);
  $('#m-meta').textContent = contribs.length ? `Contribuições de: ${contribs.join(', ')}` : 'Sem contribuidores registrados';

  $('#m-pages-section').hidden = isVideo;
  $('#m-video-section').hidden = !isVideo;
  if (isVideo) {
    const v = item.pages && item.pages[0];
    $('#m-video-info').textContent = v
      ? `Arquivo: ${v.originalName} (${(v.size / (1024 * 1024)).toFixed(1)} MB)`
      : 'Nenhum vídeo enviado.';
  } else {
    renderManagePages();
  }

  $('#dlg-manage').showModal();
}

function renderManagePages() {
  const item = currentItem;
  if (!item) return;
  const list = item.pages || [];
  $('#m-page-count').textContent = String(list.length);

  $('#m-pages-grid').replaceChildren(...list.map((p, idx) => {
    const card = el('div', { className: 'pg-card', draggable: true });
    card.dataset.id = p.id;

    card.addEventListener('dragstart', () => { dragPageId = p.id; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => { dragPageId = null; card.classList.remove('dragging'); });
    card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('over'); });
    card.addEventListener('dragleave', () => card.classList.remove('over'));
    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.classList.remove('over');
      if (!dragPageId || dragPageId === p.id) return;
      const from = list.findIndex((x) => x.id === dragPageId);
      const to = list.findIndex((x) => x.id === p.id);
      if (from === -1 || to === -1) return;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      await persistOrder(item);
    });

    const thumb = el('div', { className: 'pg-thumb' },
      el('img', { src: p.url, alt: 'Página ' + (idx + 1), loading: 'lazy' }),
      el('span', { className: 'pg-num', textContent: String(idx + 1) }),
      ...(idx === 0 ? [el('span', { className: 'pg-cover-tag', textContent: 'CAPA' })] : [])
    );

    const meta = el('div', {
      className: 'pg-meta',
      title: p.originalName + (p.addedBy ? ' · ' + p.addedBy : ''),
      textContent: p.addedBy ? `por ${p.addedBy}` : p.originalName
    });

    const leftBtn = el('button', {
      type: 'button', textContent: '←', title: 'Mover para trás', disabled: idx === 0,
      onclick: async () => {
        [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
        await persistOrder(item);
      }
    });
    const coverBtn = el('button', {
      type: 'button', textContent: '★', title: 'Definir como capa', disabled: idx === 0,
      onclick: async () => {
        const [moved] = list.splice(idx, 1);
        list.unshift(moved);
        await persistOrder(item);
      }
    });
    const rightBtn = el('button', {
      type: 'button', textContent: '→', title: 'Mover para frente', disabled: idx === list.length - 1,
      onclick: async () => {
        [list[idx + 1], list[idx]] = [list[idx], list[idx + 1]];
        await persistOrder(item);
      }
    });
    const delBtn = el('button', {
      type: 'button', textContent: '✕', title: 'Remover página',
      onclick: async () => {
        if (!confirm(`Remover a página ${idx + 1}?`)) return;
        try {
          await runWithPin(() => api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(item.id)}/files/${encodeURIComponent(p.id)}`, { method: 'DELETE' }));
          item.pages = item.pages.filter((x) => x.id !== p.id);
          renderManagePages();
          renderGrid();
          toast('Página removida.');
        } catch (err) {
          toast(err.message);
        }
      }
    });

    card.append(thumb, meta, el('div', { className: 'pg-btns' }, leftBtn, coverBtn, rightBtn, delBtn));
    return card;
  }));
}

async function persistOrder(item) {
  try {
    await runWithPin(() => api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(item.id)}/order`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageIds: item.pages.map((p) => p.id) })
    }));
    renderManagePages();
    renderGrid();
    toast('Ordem das páginas atualizada!');
  } catch (err) {
    toast(err.message);
    await loadShelf(shelfId);
  }
}

$('#form-edit').onsubmit = async (e) => {
  e.preventDefault();
  if (!currentItem) return;
  try {
    const updated = await runWithPin(() => api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(currentItem.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: $('#m-title').value,
        author: $('#m-author').value,
        desc: $('#m-desc').value,
        ...(currentItem.type !== 'video' ? { type: $('#m-type').value } : {})
      })
    }));
    Object.assign(currentItem, updated);
    $('#m-edit-status').textContent = 'Salvo!';
    renderGrid();
    setTimeout(() => { $('#m-edit-status').textContent = ''; }, 2000);
  } catch (err) {
    $('#m-edit-status').textContent = err.message;
  }
};

$('#m-add-files').onchange = async (e) => {
  const files = e.target.files;
  if (!files.length || !currentItem) return;
  $('#m-progress').hidden = false;
  $('#m-progress-fill').style.width = '5%';
  try {
    const added = await runWithPin(() => uploadFilesToItem(currentItem, files, (done, total) => {
      $('#m-progress-fill').style.width = Math.max(5, Math.round((done / Math.max(1, total)) * 100)) + '%';
      $('#m-progress-text').textContent = `${done}/${total}`;
    }));
    currentItem.pages.push(...added);
    renderManagePages();
    renderGrid();
    toast(`${added.length} página(s) adicionada(s)!`);
    if (!$('#view').hidden) {
      pages = currentItem.pages.map((p) => p.url);
      drawBook();
    }
  } catch (err) {
    toast(err.message);
  } finally {
    e.target.value = '';
    setTimeout(() => { $('#m-progress').hidden = true; }, 600);
  }
};

$('#m-replace-video').onchange = async (e) => {
  const files = e.target.files;
  if (!files.length || !currentItem) return;
  try {
    const uploaded = await runWithPin(() => uploadFilesToItem(currentItem, files));
    currentItem.pages = uploaded;
    renderGrid();
    openManage(currentItem);
    toast('Vídeo substituído!');
  } catch (err) {
    toast(err.message);
  } finally {
    e.target.value = '';
  }
};

$('#m-delete-item').onclick = async () => {
  if (!currentItem) return;
  if (!confirm(`Excluir "${currentItem.title}" e todos os arquivos dela?`)) return;
  try {
    await runWithPin(() => api(`/api/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(currentItem.id)}`, { method: 'DELETE' }));
    shelf.items = shelf.items.filter((x) => x.id !== currentItem.id);
    $('#dlg-manage').close();
    if (!$('#view').hidden) closeReader();
    renderGrid();
    toast('Obra excluída.');
  } catch (err) {
    toast(err.message);
  }
};

$('#m-open-reader').onclick = () => {
  if (!currentItem) return;
  const item = currentItem;
  $('#dlg-manage').close();
  openReader(item);
};

// Share Modal
$('#btn-share').onclick = () => {
  const base = location.origin + (shelfId === 'principal' ? '/' : `/?estante=${encodeURIComponent(shelfId)}`);
  $('#sh-url').value = base;
  $('#sh-code').textContent = shelfId;
  $('#sh-pin-info').textContent = shelf && shelf.hasPin ? '· Protegida por PIN' : '· Aberta para colaboração';
  $('#dlg-share').showModal();
};

async function copyText(val) {
  try {
    await navigator.clipboard.writeText(val);
    toast('Link copiado!');
  } catch {
    toast('Selecione e copie o link manualmente.');
  }
}
$('#sh-copy').onclick = () => copyText($('#sh-url').value);

// Shelves Modal
$('#btn-shelves').onclick = async () => {
  $('#sf-status').textContent = '';
  try {
    const data = await api('/api/shelves');
    $('#shelves-list').replaceChildren(...data.shelves.map((s) => {
      const row = el('div', { className: 'shelf-row' + (s.id === shelfId ? ' active' : '') });
      row.append(
        el('div', {},
          el('strong', { textContent: s.name + (s.hasPin ? ' 🔒' : '') }),
          el('span', { textContent: `${s.itemCount} obra(s) · código: ${s.id}` })
        ),
        el('button', {
          type: 'button',
          className: s.id === shelfId ? '' : 'p',
          textContent: s.id === shelfId ? 'Atual' : 'Abrir',
          disabled: s.id === shelfId,
          onclick: () => { $('#dlg-shelves').close(); loadShelf(s.id); }
        })
      );
      return row;
    }));
  } catch (err) {
    $('#shelves-list').textContent = err.message;
  }
  $('#dlg-shelves').showModal();
};

$('#form-shelf').onsubmit = async (e) => {
  e.preventDefault();
  $('#sf-status').textContent = 'Criando…';
  try {
    const created = await api('/api/shelves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('#sf-name').value,
        description: $('#sf-desc').value,
        pin: $('#sf-pin').value
      })
    });
    if ($('#sf-pin').value.trim()) setPin(created.id, $('#sf-pin').value.trim());
    $('#form-shelf').reset();
    $('#dlg-shelves').close();
    await loadShelf(created.id);
    toast(`Estante "${created.name}" criada!`);
  } catch (err) {
    $('#sf-status').textContent = err.message;
  }
};

// User name modal
$('#btn-user').onclick = () => {
  $('#u-name').value = getUserName();
  $('#dlg-user').showModal();
};
$('#form-user').onsubmit = (e) => {
  e.preventDefault();
  setUserName($('#u-name').value.trim());
  $('#dlg-user').close();
  toast('Nome salvo!');
};

// Reader / Flipbook (preserved from original Minha Estante!)
async function openReader(o) {
  currentItem = o;
  $('#view').hidden = false;
  $('#vt').textContent = o.title;
  pageIdx = 0;
  flipBusy = false;

  const isBook = o.type !== 'video';
  $('#nav').hidden = !isBook;
  $('#r-spread').hidden = !isBook;
  $('#r-add').hidden = !isBook || Boolean(o.readonly);
  $('#r-manage').hidden = Boolean(o.readonly);

  if (!isBook) {
    pages = [];
    const v = o.pages && o.pages[0];
    $('#stage').replaceChildren(
      v ? el('video', { src: v.url, controls: true, playsInline: true, autoplay: false })
        : el('div', { className: 'muted', textContent: 'Nenhum vídeo disponível.' })
    );
    return;
  }

  pages = (o.pages || []).map((p) => p.url);
  if (!pages.length) {
    $('#stage').replaceChildren(el('div', { className: 'muted', textContent: 'Este livro ainda não tem páginas. Clique em "+ Páginas" para adicionar!' }));
    $('#num').textContent = '0 de 0';
    $('#page-by').textContent = '';
    $('#prev').disabled = true;
    $('#next').disabled = true;
    return;
  }

  const im = new Image();
  im.src = pages[0];
  try { await im.decode(); pageRatio = im.width / im.height; } catch {}
  drawBook();
}

const pageImg = (n) => pages[n] ? [el('img', { src: pages[n], alt: 'Página ' + (n + 1) })] : [];
function half(cls, n, left, w) {
  const d = el('div', { className: cls }, ...pageImg(n));
  d.style.left = left;
  d.style.width = w;
  return d;
}

function drawBook() {
  if (!pages.length) return;
  const s = $('#stage');
  const W = s.clientWidth;
  const H = s.clientHeight;
  twoPage = !forceSingle && W > 700 && pages.length > 1;
  if (twoPage) pageIdx -= pageIdx % 2;
  const n = twoPage ? 2 : 1;
  const h = Math.min(H, W / (pageRatio * n));

  const b = el('div', { className: 'book' + (twoPage ? ' two' : '') });
  b.style.width = h * pageRatio * n + 'px';
  b.style.height = h + 'px';

  if (twoPage) {
    b.append(half('pg', pageIdx, '0', '50%'), half('pg', pageIdx + 1, '50%', '50%'));
  } else {
    b.append(half('pg', pageIdx, '0', '100%'));
  }

  let startX = null;
  b.onpointerdown = (e) => { startX = e.clientX; };
  b.onpointerup = (e) => {
    if (startX === null) return;
    const d = e.clientX - startX;
    const r = b.getBoundingClientRect();
    turnPage(Math.abs(d) > 30 ? (d < 0 ? 1 : -1) : (e.clientX > r.left + r.width / 2 ? 1 : -1));
    startX = null;
  };
  s.replaceChildren(b);

  $('#num').textContent = (pageIdx + 1) + (twoPage && pages[pageIdx + 1] ? '–' + (pageIdx + 2) : '') + ' de ' + pages.length;
  $('#r-spread').textContent = forceSingle ? '2 páginas' : '1 página';
  const meta = currentItem && currentItem.pages ? currentItem.pages : [];
  const names = new Set();
  if (meta[pageIdx] && meta[pageIdx].addedBy) names.add(meta[pageIdx].addedBy);
  if (twoPage && meta[pageIdx + 1] && meta[pageIdx + 1].addedBy) names.add(meta[pageIdx + 1].addedBy);
  $('#page-by').textContent = names.size ? 'por ' + [...names].join(', ') : '';

  $('#prev').disabled = pageIdx === 0;
  $('#next').disabled = pageIdx + n >= pages.length;
}

function turnPage(dir) {
  const n = twoPage ? 2 : 1;
  const to = pageIdx + dir * n;
  if (flipBusy || !pages.length || to < 0 || to >= pages.length) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    pageIdx = to;
    drawBook();
    return;
  }
  flipBusy = true;
  const b = $('.book');
  const fwd = dir > 0;
  const flip = el('div', { className: 'flip' });
  const front = el('div', { className: 'face' });
  const back = el('div', { className: 'face back' });
  flip.style.width = twoPage ? '50%' : '100%';
  let a, z;
  if (twoPage) {
    const [l, r] = b.children;
    flip.style.left = fwd ? '50%' : '0';
    flip.style.transformOrigin = fwd ? 'left' : 'right';
    front.append(...pageImg(fwd ? pageIdx + 1 : pageIdx));
    back.append(...pageImg(fwd ? to : to + 1));
    if (fwd) r.replaceChildren(...pageImg(to + 1));
    else l.replaceChildren(...pageImg(to));
    a = 0;
    z = fwd ? -180 : 180;
  } else {
    flip.style.left = '0';
    flip.style.transformOrigin = 'left';
    front.append(...pageImg(fwd ? pageIdx : to));
    if (fwd) b.firstChild.replaceChildren(...pageImg(to));
    a = fwd ? 0 : -180;
    z = fwd ? -180 : 0;
  }
  flip.append(front, back);
  b.append(flip);
  const anim = flip.animate(
    [{ transform: `rotateY(${a}deg)` }, { transform: `rotateY(${z}deg)` }],
    { duration: 680, easing: 'ease-in-out', fill: 'forwards' }
  );
  anim.onfinish = () => {
    if (!flipBusy) return;
    pageIdx = to;
    flipBusy = false;
    drawBook();
  };
}

$('#prev').onclick = () => turnPage(-1);
$('#next').onclick = () => turnPage(1);
$('#r-spread').onclick = () => { forceSingle = !forceSingle; drawBook(); };
$('#r-manage').onclick = () => { if (currentItem) openManage(currentItem); };
$('#r-add').onclick = () => {
  if (!currentItem) return;
  openManage(currentItem);
  setTimeout(() => $('#m-add-files').click(), 120);
};

function closeReader() {
  $('#view').hidden = true;
  $('#stage').replaceChildren();
  pages = [];
  flipBusy = false;
}
$('#close').onclick = closeReader;

addEventListener('keydown', (e) => {
  if ($('#view').hidden) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') closeReader();
  if (e.key === 'ArrowRight') turnPage(1);
  if (e.key === 'ArrowLeft') turnPage(-1);
});
addEventListener('resize', () => {
  if (!$('#view').hidden && pages.length) {
    flipBusy = false;
    drawBook();
  }
});

// Theme toggle (preserved from original)
const root = document.documentElement;
const mq = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches;
const updateThemeLabel = () => { $('#theme').textContent = isDark() ? '☀️ Claro' : '🌙 Escuro'; };
try { const t = localStorage.getItem('tema'); if (t) root.dataset.theme = t; } catch {}
$('#theme').onclick = () => {
  root.dataset.theme = isDark() ? 'light' : 'dark';
  try { localStorage.setItem('tema', root.dataset.theme); } catch {}
  updateThemeLabel();
};
new MutationObserver(updateThemeLabel).observe(root, { attributeFilter: ['data-theme'] });
mq.addEventListener('change', updateThemeLabel);
updateThemeLabel();

// Boot
setUserName(getUserName());
loadShelf(shelfId);
