// Notion-style Block Editor with / slash command menu, drag-and-drop, image upload & Publish to Blog

import { api, esc, toast, uploadImageR2, pickImage, fmtDateTime, withLoading } from './api.js';
import { icon, renderPageIcon, PAGE_ICON_KEYS } from './icons.js';

const BLOCK_TYPES = [
  { type: 'paragraph', iconHtml: icon('type', 14), title: 'Texto', desc: 'Párrafo de texto normal' },
  { type: 'h1', iconHtml: '<strong>H1</strong>', title: 'Título 1', desc: 'Encabezado principal grande' },
  { type: 'h2', iconHtml: '<strong>H2</strong>', title: 'Título 2', desc: 'Sección intermedia' },
  { type: 'h3', iconHtml: '<strong>H3</strong>', title: 'Título 3', desc: 'Subsección' },
  { type: 'todo', iconHtml: icon('checkSquare', 14), title: 'Lista de tareas', desc: 'Checkbox interactivo' },
  { type: 'bullet', iconHtml: icon('list', 14), title: 'Lista con viñetas', desc: 'Ítem con punto' },
  { type: 'numbered', iconHtml: icon('listOrdered', 14), title: 'Lista numerada', desc: 'Ítem ordenado' },
  { type: 'callout', iconHtml: icon('info', 14), title: 'Callout', desc: 'Bloque destacado con ícono' },
  { type: 'quote', iconHtml: icon('quote', 14), title: 'Cita', desc: 'Texto citado destacado' },
  { type: 'code', iconHtml: icon('code', 14), title: 'Código', desc: 'Bloque de código monoespaciado' },
  { type: 'image', iconHtml: icon('image', 14), title: 'Imagen', desc: 'Subir imagen desde tu equipo' },
  { type: 'divider', iconHtml: icon('minus', 14), title: 'Separador', desc: 'Línea horizontal divisoria' },
];

let activePage = null;
let saveTimer = null;
let slashState = { open: false, blockId: null, filter: '', selectedIdx: 0 };
let dragBlockId = null;
let onPageMetaChanged = null;

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function autoResize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function scheduleSave() {
  if (!activePage) return;
  const statusEl = document.getElementById('notion-save-status');
  if (statusEl) statusEl.textContent = 'Guardando…';

  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await api(`/api/workspace/pages/${activePage.id}`, {
        method: 'PUT',
        body: {
          title: activePage.title,
          icon: activePage.icon,
          cover_url: activePage.cover_url,
          blocks: activePage.blocks,
          tags: activePage.tags,
          is_favorite: activePage.is_favorite,
        },
      });
      if (statusEl) statusEl.textContent = 'Guardado ✓';
      if (onPageMetaChanged) onPageMetaChanged(activePage);
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Error al guardar';
      toast(err.message, 'err');
    }
  }, 650);
}

function getSlashMenuEl() {
  let el = document.getElementById('slash-menu');
  if (!el) {
    el = document.createElement('div');
    el.id = 'slash-menu';
    el.className = 'slash-menu';
    document.body.appendChild(el);
  }
  return el;
}

function closeSlashMenu() {
  slashState.open = false;
  const el = getSlashMenuEl();
  el.classList.remove('open');
}

function renderSlashMenu(anchorEl) {
  const menu = getSlashMenuEl();
  const q = slashState.filter.toLowerCase();
  const matches = BLOCK_TYPES.filter(
    (b) => b.title.toLowerCase().includes(q) || b.type.includes(q) || b.desc.toLowerCase().includes(q)
  );
  if (!matches.length) {
    closeSlashMenu();
    return;
  }
  if (slashState.selectedIdx >= matches.length) slashState.selectedIdx = 0;

  menu.innerHTML = matches
    .map(
      (b, i) => `
      <button type="button" class="slash-item ${i === slashState.selectedIdx ? 'active' : ''}" data-slash-type="${b.type}">
        <span class="slash-item-icon">${b.iconHtml}</span>
        <span>
          <span class="slash-item-title">${b.title}</span>
          <span class="slash-item-desc">${b.desc}</span>
        </span>
      </button>`
    )
    .join('');

  if (anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const top = Math.min(window.innerHeight - 330, rect.bottom + 6);
    const left = Math.min(window.innerWidth - 275, rect.left);
    menu.style.top = `${Math.max(10, top)}px`;
    menu.style.left = `${Math.max(10, left)}px`;
  }
  menu.classList.add('open');

  menu.querySelectorAll('.slash-item').forEach((btn) => {
    btn.onmousedown = (e) => {
      e.preventDefault();
      applyBlockType(slashState.blockId, btn.dataset.slashType);
      closeSlashMenu();
    };
  });
}

function applyBlockType(blockId, newType) {
  if (!activePage) return;
  const idx = activePage.blocks.findIndex((b) => b.id === blockId);
  if (idx === -1) return;
  const blk = activePage.blocks[idx];

  if (newType === 'image') {
    pickImage(async (file) => {
      toast('Subiendo imagen…');
      try {
        const url = await uploadImageR2(file);
        blk.type = 'image';
        blk.url = url;
        blk.caption = '';
        blk.content = '';
        renderBlocks();
        scheduleSave();
        toast('Imagen agregada');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    return;
  }

  blk.type = newType;
  if (blk.content && blk.content.startsWith('/')) blk.content = '';
  if (newType === 'todo' && blk.checked === undefined) blk.checked = false;
  if (newType === 'callout' && !blk.icon) blk.icon = 'info';
  if (newType === 'divider') {
    blk.content = '';
    activePage.blocks.splice(idx + 1, 0, { id: uid(), type: 'paragraph', content: '' });
  }

  renderBlocks(newType === 'divider' ? activePage.blocks[idx + 1].id : blk.id);
  scheduleSave();
}

function renderBlocks(focusId = null) {
  const container = document.getElementById('notion-blocks-root');
  if (!container || !activePage) return;

  if (!activePage.blocks.length) {
    activePage.blocks.push({ id: uid(), type: 'paragraph', content: '' });
  }

  let numCount = 1;
  container.innerHTML = activePage.blocks
    .map((b, index) => {
      if (b.type !== 'numbered') numCount = 1;
      const numLabel = b.type === 'numbered' ? `${numCount++}.` : '';
      let bodyHtml = '';

      if (b.type === 'divider') {
        bodyHtml = `<hr class="notion-divider">`;
      } else if (b.type === 'image') {
        bodyHtml = `
          <div class="notion-image-block">
            ${b.url ? `<img src="${esc(b.url)}" alt="${esc(b.caption || '')}">` : ''}
            <input type="text" class="notion-input" data-caption-id="${b.id}" value="${esc(b.caption || '')}" placeholder="Agregar epígrafe…" style="font-size:12.5px;color:var(--os-text-3);margin-top:4px;">
          </div>`;
      } else if (b.type === 'todo') {
        bodyHtml = `
          <input type="checkbox" data-check-id="${b.id}" ${b.checked ? 'checked' : ''}>
          <textarea rows="1" class="notion-input" data-block-input="${b.id}" placeholder="Tarea…">${esc(b.content || '')}</textarea>`;
      } else if (b.type === 'bullet') {
        bodyHtml = `
          <span class="notion-list-marker">•</span>
          <textarea rows="1" class="notion-input" data-block-input="${b.id}" placeholder="Elemento de lista…">${esc(b.content || '')}</textarea>`;
      } else if (b.type === 'numbered') {
        bodyHtml = `
          <span class="notion-list-marker">${numLabel}</span>
          <textarea rows="1" class="notion-input" data-block-input="${b.id}" placeholder="Elemento numerado…">${esc(b.content || '')}</textarea>`;
      } else if (b.type === 'callout') {
        bodyHtml = `
          <span style="margin-top:4px;color:var(--os-accent);display:inline-flex;">${icon('info', 16)}</span>
          <textarea rows="1" class="notion-input" data-block-input="${b.id}" placeholder="Escribí una nota destacada…">${esc(b.content || '')}</textarea>`;
      } else {
        const placeholders = {
          h1: 'Título 1',
          h2: 'Título 2',
          h3: 'Título 3',
          quote: 'Cita destacada…',
          code: 'Escribí o pegá tu código…',
          paragraph: index === 0 ? 'Escribí "/" para ver bloques y comandos…' : 'Escribí "/" para comandos…',
        };
        bodyHtml = `<textarea rows="1" class="notion-input" data-block-input="${b.id}" placeholder="${placeholders[b.type] || ''}">${esc(b.content || '')}</textarea>`;
      }

      return `
        <div class="notion-block notion-block--${b.type} ${b.checked ? 'is-checked' : ''}" data-block-id="${b.id}" draggable="true">
          <div class="notion-block-controls">
            <button type="button" class="notion-block-handle" data-add-after="${b.id}" title="Agregar bloque debajo">+</button>
            <button type="button" class="notion-block-handle" data-drag-handle="${b.id}" title="Arrastrar para reordenar">⋮⋮</button>
            <button type="button" class="notion-block-handle" data-del-block="${b.id}" title="Eliminar bloque">×</button>
          </div>
          <div class="notion-block-body">${bodyHtml}</div>
        </div>`;
    })
    .join('');

  // Bind block events
  container.querySelectorAll('textarea[data-block-input]').forEach((ta) => {
    autoResize(ta);
    const id = ta.dataset.blockInput;

    ta.addEventListener('input', () => {
      autoResize(ta);
      const blk = activePage.blocks.find((x) => x.id === id);
      if (!blk) return;
      blk.content = ta.value;

      // Instant markdown shortcuts on paragraph
      if (blk.type === 'paragraph') {
        if (ta.value === '# ') { blk.type = 'h1'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '## ') { blk.type = 'h2'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '### ') { blk.type = 'h3'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '- ' || ta.value === '* ') { blk.type = 'bullet'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '1. ') { blk.type = 'numbered'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '[] ' || ta.value === '[ ] ') { blk.type = 'todo'; blk.checked = false; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '> ') { blk.type = 'quote'; blk.content = ''; renderBlocks(id); scheduleSave(); return; }
        if (ta.value === '---') { applyBlockType(id, 'divider'); return; }
      }

      // Slash menu trigger
      if (ta.value.startsWith('/')) {
        slashState = { open: true, blockId: id, filter: ta.value.slice(1), selectedIdx: 0 };
        renderSlashMenu(ta);
      } else if (slashState.open && slashState.blockId === id) {
        closeSlashMenu();
      }

      scheduleSave();
    });

    ta.addEventListener('keydown', (e) => {
      const idx = activePage.blocks.findIndex((x) => x.id === id);
      const blk = activePage.blocks[idx];
      if (!blk) return;

      if (slashState.open && slashState.blockId === id) {
        const q = slashState.filter.toLowerCase();
        const matches = BLOCK_TYPES.filter(
          (b) => b.title.toLowerCase().includes(q) || b.type.includes(q) || b.desc.toLowerCase().includes(q)
        );
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slashState.selectedIdx = (slashState.selectedIdx + 1) % matches.length;
          renderSlashMenu(ta);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          slashState.selectedIdx = (slashState.selectedIdx - 1 + matches.length) % matches.length;
          renderSlashMenu(ta);
          return;
        }
        if (e.key === 'Enter' && matches[slashState.selectedIdx]) {
          e.preventDefault();
          applyBlockType(id, matches[slashState.selectedIdx].type);
          closeSlashMenu();
          return;
        }
        if (e.key === 'Escape') {
          closeSlashMenu();
          return;
        }
      }

      // Enter creates next block (unless Shift+Enter or inside code block)
      if (e.key === 'Enter' && !e.shiftKey && blk.type !== 'code') {
        e.preventDefault();
        if (['todo', 'bullet', 'numbered'].includes(blk.type) && !ta.value.trim()) {
          blk.type = 'paragraph';
          renderBlocks(id);
          scheduleSave();
          return;
        }
        const nextType = ['todo', 'bullet', 'numbered'].includes(blk.type) ? blk.type : 'paragraph';
        const newBlk = { id: uid(), type: nextType, content: '', checked: false };
        activePage.blocks.splice(idx + 1, 0, newBlk);
        renderBlocks(newBlk.id);
        scheduleSave();
        return;
      }

      // Backspace on empty block removes it
      if (e.key === 'Backspace' && !ta.value && activePage.blocks.length > 1) {
        e.preventDefault();
        const prev = activePage.blocks[Math.max(0, idx - 1)];
        activePage.blocks.splice(idx, 1);
        renderBlocks(prev ? prev.id : null);
        scheduleSave();
      }
    });
  });

  container.querySelectorAll('input[data-check-id]').forEach((cb) => {
    cb.onchange = () => {
      const blk = activePage.blocks.find((x) => x.id === cb.dataset.checkId);
      if (!blk) return;
      blk.checked = cb.checked;
      renderBlocks();
      scheduleSave();
    };
  });

  container.querySelectorAll('input[data-caption-id]').forEach((inp) => {
    inp.oninput = () => {
      const blk = activePage.blocks.find((x) => x.id === inp.dataset.captionId);
      if (!blk) return;
      blk.caption = inp.value;
      scheduleSave();
    };
  });

  container.querySelectorAll('[data-add-after]').forEach((btn) => {
    btn.onclick = () => {
      const idx = activePage.blocks.findIndex((x) => x.id === btn.dataset.addAfter);
      const newBlk = { id: uid(), type: 'paragraph', content: '/' };
      activePage.blocks.splice(idx + 1, 0, newBlk);
      renderBlocks(newBlk.id);
      const ta = container.querySelector(`textarea[data-block-input="${newBlk.id}"]`);
      if (ta) {
        slashState = { open: true, blockId: newBlk.id, filter: '', selectedIdx: 0 };
        renderSlashMenu(ta);
      }
    };
  });

  container.querySelectorAll('[data-del-block]').forEach((btn) => {
    btn.onclick = () => {
      const idx = activePage.blocks.findIndex((x) => x.id === btn.dataset.delBlock);
      if (idx === -1) return;
      activePage.blocks.splice(idx, 1);
      renderBlocks();
      scheduleSave();
    };
  });

  // Drag & drop block reordering
  container.querySelectorAll('.notion-block').forEach((row) => {
    row.addEventListener('dragstart', () => {
      dragBlockId = row.dataset.blockId;
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over'));
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const targetId = row.dataset.blockId;
      if (!dragBlockId || dragBlockId === targetId) return;
      const fromIdx = activePage.blocks.findIndex((x) => x.id === dragBlockId);
      const toIdx = activePage.blocks.findIndex((x) => x.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = activePage.blocks.splice(fromIdx, 1);
      activePage.blocks.splice(toIdx, 0, moved);
      renderBlocks();
      scheduleSave();
    });
  });

  if (focusId) {
    const el = container.querySelector(`textarea[data-block-input="${focusId}"]`);
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }
}

export async function renderWorkspacePageView(container, topbarRight, pageId, callbacks = {}) {
  onPageMetaChanged = callbacks.onMetaChanged || null;
  container.innerHTML = `<div class="notion-doc"><p style="color:var(--os-text-3);">Cargando página…</p></div>`;

  const { page } = await api(`/api/workspace/pages/${pageId}`);
  activePage = page;

  topbarRight.innerHTML = `
    <span id="notion-save-status" style="font-size:12px;color:var(--os-text-3);margin-right:6px;">Guardado</span>
    <button type="button" class="os-btn os-btn-sm" id="btn-page-fav">${page.is_favorite ? `${icon('starFilled', 13)} Favorito` : `${icon('star', 13)} Favorito`}</button>
    <button type="button" class="os-btn os-btn-sm" id="btn-page-sub">${icon('plus', 13)} Subpágina</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-page-publish">${page.published_post_id ? `${icon('refresh', 13)} Actualizar en Blog` : `${icon('external', 13)} Publicar al Blog`}</button>
    <button type="button" class="os-btn os-btn-danger os-btn-sm" id="btn-page-del" title="Eliminar página">${icon('trash', 13)}</button>
  `;

  const renderDocShell = () => {
    container.innerHTML = `
      <div class="notion-doc">
        ${
          activePage.cover_url
            ? `<div class="notion-cover">
                 <img src="${esc(activePage.cover_url)}" alt="Portada">
                 <div class="notion-cover-actions">
                   <button type="button" class="os-btn os-btn-sm" id="btn-change-cover">Cambiar portada</button>
                   <button type="button" class="os-btn os-btn-sm" id="btn-remove-cover">Quitar</button>
                 </div>
               </div>`
            : `<div class="notion-header-tools">
                 <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-add-cover">${icon('image', 14)} Agregar portada</button>
               </div>`
        }

        <div class="notion-title-row">
          <button type="button" class="notion-icon-btn" id="btn-pick-emoji" title="Cambiar ícono">${renderPageIcon(activePage.icon, 20)}</button>
          <input type="text" class="notion-title-input" id="notion-title-input" value="${esc(activePage.title)}" placeholder="Sin título">
        </div>

        <div class="notion-meta-bar">
          <span>Actualizado: ${fmtDateTime(activePage.updated_at)}</span>
          ${activePage.published_post_id ? `<span class="os-pill os-pill--accent">Publicado en Blog (#${activePage.published_post_id})</span>` : ''}
          <input type="text" id="notion-tags-input" value="${esc((activePage.tags || []).join(', '))}" placeholder="+ Tags (separados por coma)" style="background:transparent;border:none;outline:none;color:var(--os-text-2);font-size:12px;min-width:180px;">
        </div>

        <div id="notion-blocks-root" class="notion-blocks"></div>

        <div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-append-block">${icon('plus', 14)} Agregar bloque</button>
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-append-img">${icon('image', 14)} Subir imagen</button>
        </div>
      </div>
    `;

    renderBlocks();

    const titleInp = document.getElementById('notion-title-input');
    titleInp.oninput = () => {
      activePage.title = titleInp.value || 'Sin título';
      scheduleSave();
    };

    const tagsInp = document.getElementById('notion-tags-input');
    tagsInp.oninput = () => {
      activePage.tags = tagsInp.value.split(',').map((t) => t.trim()).filter(Boolean);
      scheduleSave();
    };

    document.getElementById('btn-pick-emoji').onclick = () => {
      const currentIdx = PAGE_ICON_KEYS.indexOf(activePage.icon);
      activePage.icon = PAGE_ICON_KEYS[(currentIdx + 1) % PAGE_ICON_KEYS.length];
      document.getElementById('btn-pick-emoji').innerHTML = renderPageIcon(activePage.icon, 20);
      scheduleSave();
    };

    const uploadCover = () => {
      pickImage(async (file) => {
        toast('Subiendo portada…');
        try {
          activePage.cover_url = await uploadImageR2(file);
          renderDocShell();
          scheduleSave();
          toast('Portada actualizada');
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    };

    document.getElementById('btn-add-cover')?.addEventListener('click', uploadCover);
    document.getElementById('btn-change-cover')?.addEventListener('click', uploadCover);
    document.getElementById('btn-remove-cover')?.addEventListener('click', () => {
      activePage.cover_url = null;
      renderDocShell();
      scheduleSave();
    });

    document.getElementById('btn-append-block').onclick = () => {
      const nb = { id: uid(), type: 'paragraph', content: '' };
      activePage.blocks.push(nb);
      renderBlocks(nb.id);
      scheduleSave();
    };

    document.getElementById('btn-append-img').onclick = () => {
      const nb = { id: uid(), type: 'paragraph', content: '' };
      activePage.blocks.push(nb);
      applyBlockType(nb.id, 'image');
    };
  };

  renderDocShell();

  // Topbar actions
  document.getElementById('btn-page-fav').onclick = () => {
    activePage.is_favorite = !activePage.is_favorite;
    document.getElementById('btn-page-fav').innerHTML = activePage.is_favorite ? `${icon('starFilled', 13)} Favorito` : `${icon('star', 13)} Favorito`;
    scheduleSave();
  };

  document.getElementById('btn-page-sub').onclick = async () => {
    if (callbacks.onCreateSubpage) callbacks.onCreateSubpage(activePage.id);
  };

  document.getElementById('btn-page-publish').onclick = () =>
    withLoading(document.getElementById('btn-page-publish'), async () => {
      try {
        await api(`/api/workspace/pages/${activePage.id}`, {
          method: 'PUT',
          body: {
            title: activePage.title,
            icon: activePage.icon,
            cover_url: activePage.cover_url,
            blocks: activePage.blocks,
            tags: activePage.tags,
            is_favorite: activePage.is_favorite,
          },
        });
        const res = await api(`/api/workspace/pages/${activePage.id}/publish`, {
          method: 'POST',
          body: { is_visible: true },
        });
        activePage.published_post_id = res.published_post_id;
        toast('Página publicada en el Blog');
        renderDocShell();
      } catch (err) {
        toast(err.message, 'err');
      }
    }, 'Publicando…');

  document.getElementById('btn-page-del').onclick = () => {
    if (!confirm(`¿Eliminar permanentemente "${activePage.title}"?`)) return;
    withLoading(document.getElementById('btn-page-del'), async () => {
      try {
        await api(`/api/workspace/pages/${activePage.id}`, { method: 'DELETE' });
        toast('Página eliminada');
        if (callbacks.onDeleted) callbacks.onDeleted(activePage.id);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  };
}
