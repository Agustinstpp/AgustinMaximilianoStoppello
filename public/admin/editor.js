// Notes Studio Pro — 100% Notion-style Workspace Notes (Rich Text, Selection Highlighter, Right-Click Block Menu, Toggle, Yvy IA & Live TOC)

import { api, esc, toast, uploadImageR2, pickImage, fmtDateTime, withLoading, renderSkeleton, registerViewCleanup, getViewToken, isViewActive } from './api.js';
import { icon, renderPageIcon, PAGE_ICON_KEYS } from './icons.js';

const BLOCK_TYPES = [
  { type: 'paragraph', iconHtml: icon('type', 14), title: 'Texto', desc: 'Párrafo de texto normal' },
  { type: 'h1', iconHtml: '<strong>H1</strong>', title: 'Título 1', desc: 'Encabezado principal grande' },
  { type: 'h2', iconHtml: '<strong>H2</strong>', title: 'Título 2', desc: 'Sección intermedia' },
  { type: 'h3', iconHtml: '<strong>H3</strong>', title: 'Título 3', desc: 'Subsección' },
  { type: 'todo', iconHtml: icon('checkSquare', 14), title: 'Lista de tareas', desc: 'Checkbox interactivo' },
  { type: 'bullet', iconHtml: icon('list', 14), title: 'Lista con viñetas', desc: 'Ítem con punto' },
  { type: 'numbered', iconHtml: icon('listOrdered', 14), title: 'Lista numerada', desc: 'Ítem ordenado' },
  { type: 'toggle', iconHtml: '<strong>▸</strong>', title: 'Desplegable', desc: 'Bloque colapsable tipo Notion' },
  { type: 'callout', iconHtml: icon('info', 14), title: 'Callout', desc: 'Bloque destacado con ícono' },
  { type: 'quote', iconHtml: icon('quote', 14), title: 'Cita', desc: 'Texto citado destacado' },
  { type: 'code', iconHtml: icon('code', 14), title: 'Código', desc: 'Bloque de código monoespaciado' },
  { type: 'image', iconHtml: icon('image', 14), title: 'Imagen', desc: 'Subir imagen desde tu equipo' },
  { type: 'divider', iconHtml: icon('minus', 14), title: 'Separador', desc: 'Línea horizontal divisoria' },
];

const HIGHLIGHT_SWATCHES = [
  { name: 'Amarillo', bg: 'rgba(250, 204, 21, 0.34)', dot: '#facc15' },
  { name: 'Lima', bg: 'rgba(200, 243, 29, 0.28)', dot: '#c8f31d' },
  { name: 'Azul', bg: 'rgba(56, 189, 248, 0.30)', dot: '#38bdf8' },
  { name: 'Violeta', bg: 'rgba(167, 139, 250, 0.32)', dot: '#a78bfa' },
  { name: 'Rosa', bg: 'rgba(244, 114, 182, 0.32)', dot: '#f472b6' },
  { name: 'Rojo', bg: 'rgba(251, 113, 133, 0.32)', dot: '#fb7185' },
];

const TEXT_COLOR_SWATCHES = [
  { name: 'Default', color: '#f4f4f6' },
  { name: 'Lima', color: '#c8f31d' },
  { name: 'Azul', color: '#60a5fa' },
  { name: 'Violeta', color: '#c084fc' },
  { name: 'Ámbar', color: '#fbbf24' },
  { name: 'Coral', color: '#fb7185' },
];

const BLOCK_BG_SWATCHES = [
  { id: '', name: 'Sin fondo', dot: 'transparent' },
  { id: 'lime', name: 'Lima', dot: '#c8f31d' },
  { id: 'blue', name: 'Azul', dot: '#38bdf8' },
  { id: 'purple', name: 'Violeta', dot: '#a78bfa' },
  { id: 'amber', name: 'Ámbar', dot: '#fbbf24' },
  { id: 'red', name: 'Rojo', dot: '#fb7185' },
];

const NOTE_TEMPLATES = [
  {
    id: 'minuta',
    name: 'Minuta de Reunión',
    desc: 'Asistentes, agenda, acuerdos y próximos pasos',
    icon: 'users',
    tags: ['Reunión', 'Smart Techs'],
    blocks: () => [
      { id: uid(), type: 'callout', icon: 'info', content: 'Fecha:  · Participantes: Agustín Stoppello, … · Cliente / Área: ' },
      { id: uid(), type: 'h2', content: 'Agenda y temas tratados' },
      { id: uid(), type: 'bullet', content: '' },
      { id: uid(), type: 'h2', content: 'Decisiones y acuerdos clave' },
      { id: uid(), type: 'bullet', content: '' },
      { id: uid(), type: 'h2', content: 'Próximos pasos' },
      { id: uid(), type: 'todo', checked: false, content: '' },
    ],
  },
  {
    id: 'propuesta',
    name: 'Brief / Propuesta de Proyecto',
    desc: 'Objetivo, alcance, entregables y cronograma',
    icon: 'briefcase',
    tags: ['Propuesta', 'Comercial'],
    blocks: () => [
      { id: uid(), type: 'callout', icon: 'info', content: 'Cliente:  · Responsable: Smart Techs S.A.S. · Estado: Borrador' },
      { id: uid(), type: 'h2', content: 'Objetivo del proyecto' },
      { id: uid(), type: 'paragraph', content: '' },
      { id: uid(), type: 'h2', content: 'Alcance y entregables' },
      { id: uid(), type: 'bullet', content: 'Diseño UX/UI y sistema visual' },
      { id: uid(), type: 'bullet', content: 'Desarrollo e infraestructura en Cloudflare' },
      { id: uid(), type: 'h2', content: 'Cronograma e inversión' },
      { id: uid(), type: 'numbered', content: 'Fase 1 — Descubrimiento y prototipo' },
      { id: uid(), type: 'numbered', content: 'Fase 2 — Implementación y QA' },
      { id: uid(), type: 'numbered', content: 'Fase 3 — Lanzamiento y soporte' },
    ],
  },
  {
    id: 'rfc',
    name: 'Especificación Técnica (RFC)',
    desc: 'Arquitectura, endpoints, base de datos y riesgos',
    icon: 'code',
    tags: ['Ingeniería', 'RFC'],
    blocks: () => [
      { id: uid(), type: 'h2', content: 'Contexto y problema' },
      { id: uid(), type: 'paragraph', content: '' },
      { id: uid(), type: 'h2', content: 'Arquitectura propuesta' },
      { id: uid(), type: 'code', content: '// Esquema, rutas o pseudocódigo\n' },
      { id: uid(), type: 'h2', content: 'Checklist de implementación' },
      { id: uid(), type: 'todo', checked: false, content: 'Migración D1 / esquema' },
      { id: uid(), type: 'todo', checked: false, content: 'Endpoints API y validaciones' },
      { id: uid(), type: 'todo', checked: false, content: 'Pruebas y despliegue' },
    ],
  },
  {
    id: 'semanal',
    name: 'Plan Semanal Ejecutivo',
    desc: 'Prioridades P0, foco por sector y bloqueos',
    icon: 'calendar',
    tags: ['Planificación', 'Ejecutivo'],
    blocks: () => [
      { id: uid(), type: 'h2', content: 'Prioridades clave (P0)' },
      { id: uid(), type: 'todo', checked: false, content: '' },
      { id: uid(), type: 'todo', checked: false, content: '' },
      { id: uid(), type: 'h2', content: 'Seguimiento por sector (Smart Techs S.A.S.)' },
      { id: uid(), type: 'bullet', content: 'Desarrollo: ' },
      { id: uid(), type: 'bullet', content: 'Diseño: ' },
      { id: uid(), type: 'bullet', content: 'Comercial / Administración: ' },
      { id: uid(), type: 'h2', content: 'Notas y bloqueos' },
      { id: uid(), type: 'paragraph', content: '' },
    ],
  },
];

let activePage = null;
let saveTimer = null;
let slashState = { open: false, blockId: null, filter: '', selectedIdx: 0 };
let dragBlockId = null;
let onPageMetaChanged = null;
let focusMode = false;
let lastAiResult = null;
let activeRichBlockId = null;

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function autoResize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function sanitizeInlineHtml(raw) {
  const tmp = document.createElement('div');
  tmp.innerHTML = String(raw || '');
  tmp.querySelectorAll('script, style, iframe, object, embed').forEach((el) => el.remove());
  tmp.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || (attr.name === 'href' && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return tmp.innerHTML;
}

function blockDisplayHtml(blk) {
  if (blk.html && String(blk.html).trim()) return sanitizeInlineHtml(blk.html);
  return esc(blk.content || '').replace(/\r?\n/g, '<br>');
}

function placeCaretAtEnd(el) {
  if (!el) return;
  el.focus();
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    el.setSelectionRange(el.value.length, el.value.length);
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function localBlocksToMarkdown(blocks) {
  if (!Array.isArray(blocks)) return '';
  const lines = [];
  let num = 1;
  for (const b of blocks) {
    if (!b) continue;
    const text = String(b.content || '').trim();
    if (b.type !== 'numbered') num = 1;
    switch (b.type) {
      case 'h1':
        if (text) lines.push(`# ${text}`);
        break;
      case 'h2':
        if (text) lines.push(`## ${text}`);
        break;
      case 'h3':
        if (text) lines.push(`### ${text}`);
        break;
      case 'bullet':
        if (text) lines.push(`- ${text}`);
        break;
      case 'numbered':
        if (text) lines.push(`${num++}. ${text}`);
        break;
      case 'todo':
        if (text) lines.push(`- [${b.checked ? 'x' : ' '}] ${text}`);
        break;
      case 'toggle':
        if (text) lines.push(`- **${text}**${b.details ? `\n  ${b.details}` : ''}`);
        break;
      case 'quote':
      case 'callout':
        if (text) lines.push(`> ${text}`);
        break;
      case 'code':
        lines.push(`\`\`\`\n${b.content || ''}\n\`\`\``);
        break;
      case 'divider':
        lines.push('---');
        break;
      case 'image':
        if (b.url) lines.push(`![${b.caption || 'Imagen'}](${b.url})`);
        break;
      default:
        if (text) lines.push(text);
        break;
    }
  }
  return lines.join('\n\n');
}

function markdownToBlocks(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inCode = false;
  let codeBuf = [];

  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      if (inCode) {
        out.push({ id: uid(), type: 'code', content: codeBuf.join('\n') });
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }

    const line = raw.trim();
    if (!line) continue;

    if (/^---+$/.test(line)) {
      out.push({ id: uid(), type: 'divider', content: '' });
    } else if (/^###\s+/.test(line)) {
      out.push({ id: uid(), type: 'h3', content: line.replace(/^###\s+/, '') });
    } else if (/^##\s+/.test(line)) {
      out.push({ id: uid(), type: 'h2', content: line.replace(/^##\s+/, '') });
    } else if (/^#\s+/.test(line)) {
      out.push({ id: uid(), type: 'h1', content: line.replace(/^#\s+/, '') });
    } else if (/^[-*]\s+\[( |x|X)\]\s+/.test(line)) {
      const checked = /^[-*]\s+\[[xX]\]/.test(line);
      out.push({ id: uid(), type: 'todo', checked, content: line.replace(/^[-*]\s+\[( |x|X)\]\s+/, '') });
    } else if (/^[-*•]\s+/.test(line)) {
      out.push({ id: uid(), type: 'bullet', content: line.replace(/^[-*•]\s+/, '') });
    } else if (/^\d+\.\s+/.test(line)) {
      out.push({ id: uid(), type: 'numbered', content: line.replace(/^\d+\.\s+/, '') });
    } else if (/^>\s+/.test(line)) {
      out.push({ id: uid(), type: 'quote', content: line.replace(/^>\s+/, '') });
    } else {
      const plain = line.replace(/\*\*([^*]+)\*\*/g, '$1');
      const html = esc(line).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out.push({ id: uid(), type: 'paragraph', content: plain, html });
    }
  }
  if (inCode && codeBuf.length) {
    out.push({ id: uid(), type: 'code', content: codeBuf.join('\n') });
  }
  return out;
}

function updateOutlineAndStats() {
  if (!activePage) return;
  const blocks = activePage.blocks || [];

  const fullText = [activePage.title || '', ...blocks.map((b) => `${b.content || ''} ${b.details || ''}`)].join(' ').trim();
  const words = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  const mins = Math.max(1, Math.ceil(words / 200));

  const statsEl = document.getElementById('notion-doc-stats');
  if (statsEl) {
    statsEl.textContent = `${words} palabra${words === 1 ? '' : 's'} · ${mins} min lectura · ${blocks.length} bloques`;
  }

  const todos = blocks.filter((b) => b.type === 'todo' && (b.content || '').trim());
  const doneTodos = todos.filter((b) => b.checked);
  const todoBox = document.getElementById('notion-todo-progress');
  if (todoBox) {
    if (!todos.length) {
      todoBox.style.display = 'none';
    } else {
      const pct = Math.round((doneTodos.length / todos.length) * 100);
      todoBox.style.display = 'block';
      todoBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="notion-outline-title">Checklist</span>
          <strong style="color:var(--os-accent);font-size:11.5px;">${doneTodos.length}/${todos.length} (${pct}%)</strong>
        </div>
        <div class="notion-progress-track"><div class="notion-progress-fill" style="width:${pct}%;"></div></div>
      `;
    }
  }

  const tocHost = document.getElementById('notion-toc-list');
  if (tocHost) {
    const headings = blocks.filter((b) => ['h1', 'h2', 'h3'].includes(b.type) && (b.content || '').trim());
    if (!headings.length) {
      tocHost.innerHTML = `<div style="font-size:11.5px;color:var(--os-text-3);padding:2px 4px;">Agregá encabezados (H1, H2, H3) para generar el índice automático.</div>`;
    } else {
      tocHost.innerHTML = headings
        .map(
          (h) =>
            `<button type="button" class="notion-toc-link notion-toc-link--${h.type}" data-toc-id="${esc(h.id)}">${esc(h.content)}</button>`
        )
        .join('');
      tocHost.querySelectorAll('[data-toc-id]').forEach((btn) => {
        btn.onclick = () => {
          const target = document.querySelector(`[data-block-id="${btn.dataset.tocId}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const editable = target.querySelector('[data-block-input]');
            if (editable) placeCaretAtEnd(editable);
          }
        };
      });
    }
  }
}

function scheduleSave() {
  if (!activePage) return;
  updateOutlineAndStats();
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
  }, 600);
}

// ─── Floating Notion Selection Toolbar (Highlight, Colors, Bold/Italic/Code/Link) ──

function getSelToolbarEl() {
  let el = document.getElementById('notion-sel-toolbar');
  if (!el) {
    el = document.createElement('div');
    el.id = 'notion-sel-toolbar';
    el.className = 'notion-sel-toolbar';
    el.innerHTML = `
      <button type="button" class="notion-sel-btn" data-sel-cmd="bold" title="Negrita (Ctrl+B)"><strong>B</strong></button>
      <button type="button" class="notion-sel-btn" data-sel-cmd="italic" title="Cursiva (Ctrl+I)"><em>I</em></button>
      <button type="button" class="notion-sel-btn" data-sel-cmd="underline" title="Subrayado (Ctrl+U)"><u>U</u></button>
      <button type="button" class="notion-sel-btn" data-sel-cmd="strikeThrough" title="Tachado"><s>S</s></button>
      <button type="button" class="notion-sel-btn" data-sel-code="1" title="Código inline" style="font-family:monospace;font-size:11.5px;">&lt;/&gt;</button>
      <button type="button" class="notion-sel-btn" data-sel-link="1" title="Insertar enlace">${icon('external', 13)}</button>
      <span class="notion-sel-sep"></span>
      ${HIGHLIGHT_SWATCHES.map(
        (h) =>
          `<button type="button" class="notion-color-dot" data-sel-hl="${esc(h.bg)}" title="Resaltar ${h.name}" style="background:${h.dot};"></button>`
      ).join('')}
      <button type="button" class="notion-sel-btn" data-sel-hl="transparent" title="Quitar resaltado" style="font-size:11px;">∅</button>
      <span class="notion-sel-sep"></span>
      ${TEXT_COLOR_SWATCHES.map(
        (c) =>
          `<button type="button" class="notion-sel-btn" data-sel-fg="${c.color}" title="Texto ${c.name}" style="color:${c.color};font-weight:800;min-width:22px;padding:0 4px;">A</button>`
      ).join('')}
    `;
    document.body.appendChild(el);

    el.addEventListener('mousedown', (e) => {
      e.preventDefault(); // Keep text selection intact!
    });

    const syncActiveRichBlock = () => {
      if (!activeRichBlockId || !activePage) return;
      const domEl = document.querySelector(`[data-block-input="${activeRichBlockId}"]`);
      const blk = activePage.blocks.find((x) => x.id === activeRichBlockId);
      if (domEl && blk) {
        blk.html = sanitizeInlineHtml(domEl.innerHTML);
        blk.content = domEl.innerText || '';
        scheduleSave();
      }
    };

    el.querySelectorAll('[data-sel-cmd]').forEach((btn) => {
      btn.onclick = () => {
        document.execCommand(btn.dataset.selCmd, false, null);
        syncActiveRichBlock();
      };
    });

    el.querySelector('[data-sel-code]').onclick = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const txt = sel.toString();
      document.execCommand('insertHTML', false, `<code>${esc(txt)}</code>`);
      syncActiveRichBlock();
    };

    el.querySelector('[data-sel-link]').onclick = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const savedRange = sel.getRangeAt(0).cloneRange();
      const url = prompt('URL del enlace (https://…):', 'https://');
      if (!url || !/^https?:\/\//i.test(url.trim())) return;
      sel.removeAllRanges();
      sel.addRange(savedRange);
      document.execCommand('createLink', false, url.trim());
      syncActiveRichBlock();
    };

    el.querySelectorAll('[data-sel-hl]').forEach((btn) => {
      btn.onclick = () => {
        const bg = btn.dataset.selHl;
        try {
          document.execCommand('hiliteColor', false, bg);
        } catch {
          document.execCommand('backColor', false, bg);
        }
        syncActiveRichBlock();
      };
    });

    el.querySelectorAll('[data-sel-fg]').forEach((btn) => {
      btn.onclick = () => {
        document.execCommand('foreColor', false, btn.dataset.selFg);
        syncActiveRichBlock();
      };
    });
  }
  return el;
}

function hideSelToolbar() {
  document.getElementById('notion-sel-toolbar')?.classList.remove('open');
}

function updateSelToolbarPosition() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) {
    hideSelToolbar();
    return;
  }
  const anchorNode = sel.anchorNode;
  const hostEl = anchorNode?.nodeType === 3 ? anchorNode.parentElement : anchorNode;
  const richInput = hostEl?.closest?.('.notion-rich-input');
  if (!richInput) {
    hideSelToolbar();
    return;
  }
  activeRichBlockId = richInput.dataset.blockInput || null;

  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    hideSelToolbar();
    return;
  }

  const bar = getSelToolbarEl();
  bar.classList.add('open');
  const bw = bar.offsetWidth || 380;
  const bh = bar.offsetHeight || 38;
  const top = Math.max(10, rect.top - bh - 10);
  const left = Math.max(8, Math.min(window.innerWidth - bw - 8, rect.left + rect.width / 2 - bw / 2));
  bar.style.top = `${top}px`;
  bar.style.left = `${left}px`;
}

// ─── Right-Click Block Context Menu (Notion-style) ───────────────────────────

function getCtxMenuEl() {
  let el = document.getElementById('notion-ctx-menu');
  if (!el) {
    el = document.createElement('div');
    el.id = 'notion-ctx-menu';
    el.className = 'notion-ctx-menu';
    document.body.appendChild(el);
  }
  return el;
}

function closeCtxMenu() {
  document.getElementById('notion-ctx-menu')?.classList.remove('open');
}

function openBlockContextMenu(blockId, x, y) {
  if (!activePage) return;
  const idx = activePage.blocks.findIndex((b) => b.id === blockId);
  if (idx === -1) return;
  const blk = activePage.blocks[idx];
  const menu = getCtxMenuEl();

  const turnTypes = BLOCK_TYPES.filter((t) => !['image', 'divider'].includes(t.type));

  menu.innerHTML = `
    <div class="notion-ctx-section">Acciones de bloque</div>
    <button type="button" class="notion-ctx-item" data-ctx-act="duplicate">
      <span class="notion-ctx-item-left">${icon('layers', 13)} Duplicar</span>
      <span class="notion-ctx-kbd">Ctrl+D</span>
    </button>
    <button type="button" class="notion-ctx-item" data-ctx-act="add_below">
      <span class="notion-ctx-item-left">${icon('plus', 13)} Agregar bloque debajo</span>
    </button>
    <button type="button" class="notion-ctx-item" data-ctx-act="move_up" ${idx === 0 ? 'disabled style="opacity:0.4;"' : ''}>
      <span class="notion-ctx-item-left">↑ Mover arriba</span>
    </button>
    <button type="button" class="notion-ctx-item" data-ctx-act="move_down" ${idx === activePage.blocks.length - 1 ? 'disabled style="opacity:0.4;"' : ''}>
      <span class="notion-ctx-item-left">↓ Mover abajo</span>
    </button>
    <button type="button" class="notion-ctx-item" data-ctx-act="to_todo">
      <span class="notion-ctx-item-left">${icon('checkSquare', 13)} Enviar a Tareas</span>
    </button>

    <div class="notion-ctx-divider"></div>
    <div class="notion-ctx-section">Resaltado de bloque</div>
    <div class="notion-ctx-swatches">
      ${BLOCK_BG_SWATCHES.map(
        (sw) => `
        <button type="button" class="notion-color-dot" data-ctx-bg="${sw.id}" title="${sw.name}" style="background:${sw.dot === 'transparent' ? 'rgba(255,255,255,0.06)' : sw.dot};${blk.bg === sw.id ? 'border-color:#fff;transform:scale(1.15);' : ''}"></button>`
      ).join('')}
    </div>

    <div class="notion-ctx-divider"></div>
    <div class="notion-ctx-section">Convertir en…</div>
    <div class="notion-ctx-turn-grid">
      ${turnTypes
        .map(
          (t) =>
            `<button type="button" class="notion-ctx-turn-btn ${blk.type === t.type ? 'active' : ''}" data-ctx-turn="${t.type}">${esc(t.title)}</button>`
        )
        .join('')}
    </div>

    <div class="notion-ctx-divider"></div>
    <button type="button" class="notion-ctx-item is-danger" data-ctx-act="delete">
      <span class="notion-ctx-item-left">${icon('trash', 13)} Eliminar bloque</span>
      <span class="notion-ctx-kbd">Del</span>
    </button>
  `;

  menu.classList.add('open');
  const mw = menu.offsetWidth || 248;
  const mh = menu.offsetHeight || 380;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, x))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 8, y))}px`;

  menu.querySelectorAll('[data-ctx-act]').forEach((btn) => {
    btn.onclick = async () => {
      const act = btn.dataset.ctxAct;
      closeCtxMenu();
      if (act === 'duplicate') {
        const copy = { ...blk, id: uid() };
        activePage.blocks.splice(idx + 1, 0, copy);
        renderBlocks(copy.id);
        scheduleSave();
      } else if (act === 'add_below') {
        const nb = { id: uid(), type: 'paragraph', content: '' };
        activePage.blocks.splice(idx + 1, 0, nb);
        renderBlocks(nb.id);
        scheduleSave();
      } else if (act === 'move_up' && idx > 0) {
        const [m] = activePage.blocks.splice(idx, 1);
        activePage.blocks.splice(idx - 1, 0, m);
        renderBlocks(m.id);
        scheduleSave();
      } else if (act === 'move_down' && idx < activePage.blocks.length - 1) {
        const [m] = activePage.blocks.splice(idx, 1);
        activePage.blocks.splice(idx + 1, 0, m);
        renderBlocks(m.id);
        scheduleSave();
      } else if (act === 'to_todo') {
        const txt = String(blk.content || '').trim();
        if (!txt) return toast('Este bloque está vacío', 'err');
        await api('/api/todos', {
          method: 'POST',
          body: { task: txt, priority: 'medium', category: activePage.tags[0] || 'Notas', notes: `Desde nota: ${activePage.title}` },
        });
        toast('Bloque enviado al Tablero de Tareas');
      } else if (act === 'delete') {
        activePage.blocks.splice(idx, 1);
        renderBlocks();
        scheduleSave();
      }
    };
  });

  menu.querySelectorAll('[data-ctx-bg]').forEach((btn) => {
    btn.onclick = () => {
      blk.bg = btn.dataset.ctxBg || '';
      closeCtxMenu();
      renderBlocks(blk.id);
      scheduleSave();
    };
  });

  menu.querySelectorAll('[data-ctx-turn]').forEach((btn) => {
    btn.onclick = () => {
      closeCtxMenu();
      applyBlockType(blk.id, btn.dataset.ctxTurn);
    };
  });
}

// ─── Slash Command Menu ──────────────────────────────────────────────────────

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
  getSlashMenuEl().classList.remove('open');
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
        blk.html = '';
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
  if (blk.content && blk.content.startsWith('/')) {
    blk.content = '';
    blk.html = '';
  }
  if (newType === 'todo' && blk.checked === undefined) blk.checked = false;
  if (newType === 'toggle' && blk.open === undefined) blk.open = true;
  if (newType === 'callout' && !blk.icon) blk.icon = 'info';
  if (newType === 'divider') {
    blk.content = '';
    blk.html = '';
    activePage.blocks.splice(idx + 1, 0, { id: uid(), type: 'paragraph', content: '' });
  }

  renderBlocks(newType === 'divider' ? activePage.blocks[idx + 1].id : blk.id);
  scheduleSave();
}

// ─── Render Notion Blocks ────────────────────────────────────────────────────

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

      const richDiv = (ph) =>
        `<div class="notion-rich-input" contenteditable="true" data-block-input="${b.id}" data-placeholder="${esc(ph)}">${blockDisplayHtml(b)}</div>`;

      if (b.type === 'divider') {
        bodyHtml = `<hr class="notion-divider">`;
      } else if (b.type === 'image') {
        bodyHtml = `
          <div class="notion-image-block">
            ${b.url ? `<img src="${esc(b.url)}" alt="${esc(b.caption || '')}">` : ''}
            <input type="text" class="notion-input" data-caption-id="${b.id}" value="${esc(b.caption || '')}" placeholder="Agregar epígrafe…" style="font-size:12.5px;color:var(--os-text-3);margin-top:4px;">
          </div>`;
      } else if (b.type === 'code') {
        bodyHtml = `<textarea rows="1" class="notion-input" data-code-input="${b.id}" placeholder="Escribí o pegá tu código…">${esc(b.content || '')}</textarea>`;
      } else if (b.type === 'todo') {
        bodyHtml = `
          <input type="checkbox" data-check-id="${b.id}" ${b.checked ? 'checked' : ''}>
          ${richDiv('Tarea…')}`;
      } else if (b.type === 'bullet') {
        bodyHtml = `
          <span class="notion-list-marker">•</span>
          ${richDiv('Elemento de lista…')}`;
      } else if (b.type === 'numbered') {
        bodyHtml = `
          <span class="notion-list-marker">${numLabel}</span>
          ${richDiv('Elemento numerado…')}`;
      } else if (b.type === 'callout') {
        bodyHtml = `
          <span style="margin-top:3px;color:var(--os-accent);display:inline-flex;">${icon('info', 16)}</span>
          ${richDiv('Escribí una nota destacada…')}`;
      } else if (b.type === 'toggle') {
        bodyHtml = `
          <div class="notion-toggle-wrap ${b.open !== false ? 'is-open' : ''}">
            <div class="notion-toggle-head">
              <button type="button" class="notion-toggle-arrow" data-toggle-id="${b.id}" title="Abrir / cerrar">▸</button>
              ${richDiv('Título desplegable…')}
            </div>
            <div class="notion-toggle-details">
              <textarea rows="1" class="notion-input" data-toggle-details="${b.id}" placeholder="Contenido oculto dentro del desplegable…">${esc(b.details || '')}</textarea>
            </div>
          </div>`;
      } else {
        const placeholders = {
          h1: 'Título 1',
          h2: 'Título 2',
          h3: 'Título 3',
          quote: 'Cita destacada…',
          paragraph: index === 0 ? 'Escribí "/" para bloques, seleccioná texto para resaltar o clic derecho…' : 'Escribí "/" para comandos…',
        };
        bodyHtml = richDiv(placeholders[b.type] || '');
      }

      return `
        <div class="notion-block notion-block--${b.type} ${b.checked ? 'is-checked' : ''}" data-block-id="${b.id}" ${b.bg ? `data-bg="${esc(b.bg)}"` : ''} draggable="true">
          <div class="notion-block-controls">
            <button type="button" class="notion-block-handle" data-add-after="${b.id}" title="Agregar bloque debajo">+</button>
            <button type="button" class="notion-block-handle" data-block-menu="${b.id}" title="Opciones de bloque (o clic derecho)">⋮⋮</button>
          </div>
          <div class="notion-block-body">${bodyHtml}</div>
        </div>`;
    })
    .join('');

  // Rich contenteditable inputs
  container.querySelectorAll('.notion-rich-input[data-block-input]').forEach((el) => {
    const id = el.dataset.blockInput;

    el.addEventListener('focus', () => {
      activeRichBlockId = id;
    });

    el.addEventListener('input', () => {
      const blk = activePage.blocks.find((x) => x.id === id);
      if (!blk) return;
      const plain = el.innerText.replace(/\u00A0/g, ' ');
      blk.content = plain;
      blk.html = sanitizeInlineHtml(el.innerHTML);

      // Instant markdown shortcuts on paragraph
      if (blk.type === 'paragraph') {
        if (plain === '# ') { blk.type = 'h1'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '## ') { blk.type = 'h2'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '### ') { blk.type = 'h3'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '- ' || plain === '* ') { blk.type = 'bullet'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '1. ') { blk.type = 'numbered'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '[] ' || plain === '[ ] ') { blk.type = 'todo'; blk.checked = false; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '> ') { blk.type = 'quote'; blk.content = ''; blk.html = ''; renderBlocks(id); scheduleSave(); return; }
        if (plain === '---') { applyBlockType(id, 'divider'); return; }
      }

      if (plain.startsWith('/')) {
        slashState = { open: true, blockId: id, filter: plain.slice(1).trim(), selectedIdx: 0 };
        renderSlashMenu(el);
      } else if (slashState.open && slashState.blockId === id) {
        closeSlashMenu();
      }

      scheduleSave();
    });

    el.addEventListener('keydown', (e) => {
      const idx = activePage.blocks.findIndex((x) => x.id === id);
      const blk = activePage.blocks[idx];
      if (!blk) return;

      // Ctrl+D duplicates current block (Notion shortcut!)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const copy = { ...blk, id: uid() };
        activePage.blocks.splice(idx + 1, 0, copy);
        renderBlocks(copy.id);
        scheduleSave();
        return;
      }

      // Ctrl+Shift+H quick yellow highlight (Notion shortcut!)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        try {
          document.execCommand('hiliteColor', false, 'rgba(250, 204, 21, 0.34)');
        } catch {
          document.execCommand('backColor', false, 'rgba(250, 204, 21, 0.34)');
        }
        blk.html = sanitizeInlineHtml(el.innerHTML);
        blk.content = el.innerText || '';
        scheduleSave();
        return;
      }

      if (slashState.open && slashState.blockId === id) {
        const q = slashState.filter.toLowerCase();
        const matches = BLOCK_TYPES.filter(
          (b) => b.title.toLowerCase().includes(q) || b.type.includes(q) || b.desc.toLowerCase().includes(q)
        );
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slashState.selectedIdx = (slashState.selectedIdx + 1) % matches.length;
          renderSlashMenu(el);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          slashState.selectedIdx = (slashState.selectedIdx - 1 + matches.length) % matches.length;
          renderSlashMenu(el);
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

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const plain = (el.innerText || '').trim();
        if (['todo', 'bullet', 'numbered'].includes(blk.type) && !plain) {
          blk.type = 'paragraph';
          renderBlocks(id);
          scheduleSave();
          return;
        }
        const nextType = ['todo', 'bullet', 'numbered'].includes(blk.type) ? blk.type : 'paragraph';
        const newBlk = { id: uid(), type: nextType, content: '', html: '', checked: false };
        activePage.blocks.splice(idx + 1, 0, newBlk);
        renderBlocks(newBlk.id);
        scheduleSave();
        return;
      }

      if (e.key === 'Backspace' && !(el.innerText || '').replace(/\n/g, '').trim() && activePage.blocks.length > 1) {
        e.preventDefault();
        const prev = activePage.blocks[Math.max(0, idx - 1)];
        activePage.blocks.splice(idx, 1);
        renderBlocks(prev ? prev.id : null);
        scheduleSave();
      }
    });

    el.addEventListener('mouseup', () => setTimeout(updateSelToolbarPosition, 10));
    el.addEventListener('keyup', () => setTimeout(updateSelToolbarPosition, 10));
  });

  // Code block textareas
  container.querySelectorAll('textarea[data-code-input]').forEach((ta) => {
    autoResize(ta);
    const id = ta.dataset.codeInput;
    ta.oninput = () => {
      autoResize(ta);
      const blk = activePage.blocks.find((x) => x.id === id);
      if (blk) {
        blk.content = ta.value;
        scheduleSave();
      }
    };
  });

  // Toggle arrows & details
  container.querySelectorAll('[data-toggle-id]').forEach((btn) => {
    btn.onclick = () => {
      const blk = activePage.blocks.find((x) => x.id === btn.dataset.toggleId);
      if (!blk) return;
      blk.open = blk.open === false ? true : false;
      renderBlocks();
      scheduleSave();
    };
  });
  container.querySelectorAll('textarea[data-toggle-details]').forEach((ta) => {
    autoResize(ta);
    const id = ta.dataset.toggleDetails;
    ta.oninput = () => {
      autoResize(ta);
      const blk = activePage.blocks.find((x) => x.id === id);
      if (blk) {
        blk.details = ta.value;
        scheduleSave();
      }
    };
  });

  // Checkboxes & image captions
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

  // Block controls (+ and ⋮⋮ menu)
  container.querySelectorAll('[data-add-after]').forEach((btn) => {
    btn.onclick = () => {
      const idx = activePage.blocks.findIndex((x) => x.id === btn.dataset.addAfter);
      const newBlk = { id: uid(), type: 'paragraph', content: '/' };
      activePage.blocks.splice(idx + 1, 0, newBlk);
      renderBlocks(newBlk.id);
      const el = container.querySelector(`[data-block-input="${newBlk.id}"]`);
      if (el) {
        slashState = { open: true, blockId: newBlk.id, filter: '', selectedIdx: 0 };
        renderSlashMenu(el);
      }
    };
  });

  container.querySelectorAll('[data-block-menu]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const rect = btn.getBoundingClientRect();
      openBlockContextMenu(btn.dataset.blockMenu, rect.left, rect.bottom + 6);
    };
  });

  // Right-click context menu & drag-and-drop on every block
  container.querySelectorAll('.notion-block').forEach((row) => {
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBlockContextMenu(row.dataset.blockId, e.clientX, e.clientY);
    });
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

  updateOutlineAndStats();

  if (focusId) {
    const el = container.querySelector(`[data-block-input="${focusId}"], [data-code-input="${focusId}"]`);
    if (el) placeCaretAtEnd(el);
  }
}

export async function renderWorkspacePageView(container, topbarRight, pageId, callbacks = {}) {
  const viewToken = getViewToken();
  onPageMetaChanged = callbacks.onMetaChanged || null;
  lastAiResult = null;
  container.innerHTML = renderSkeleton('doc');

  const { page } = await api(`/api/workspace/pages/${pageId}`);
  if (!isViewActive(viewToken)) return;
  activePage = page;
  if (!Array.isArray(activePage.tags)) activePage.tags = [];
  if (!Array.isArray(activePage.blocks)) activePage.blocks = [];

  topbarRight.innerHTML = `
    <span id="notion-save-status" style="font-size:12px;color:var(--os-text-3);margin-right:4px;">Guardado</span>
    <button type="button" class="os-btn os-btn-sm" id="btn-page-focus" title="Modo enfoque (ocultar panel lateral)">${icon('eye', 13)} Enfoque</button>
    <button type="button" class="os-btn os-btn-sm" id="btn-page-fav">${page.is_favorite ? `${icon('starFilled', 13)} Favorito` : `${icon('star', 13)} Favorito`}</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-page-sub">${icon('plus', 13)} Subpágina</button>
    <button type="button" class="os-btn os-btn-danger os-btn-sm" id="btn-page-del" title="Eliminar nota">${icon('trash', 13)}</button>
  `;

  function exportMarkdownFile() {
    const md = `# ${activePage.title}\n\n${
      activePage.tags.length ? `Tags: ${activePage.tags.join(', ')}\n\n` : ''
    }${localBlocksToMarkdown(activePage.blocks)}`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(activePage.title || 'nota').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Nota exportada en Markdown (.md)');
  }

  function copyMarkdown() {
    const md = `# ${activePage.title}\n\n${localBlocksToMarkdown(activePage.blocks)}`;
    navigator.clipboard?.writeText(md).then(() => toast('Markdown copiado al portapapeles'));
  }

  async function syncTodosToBoard(btnEl, customTasks = null) {
    const tasks =
      customTasks ||
      activePage.blocks
        .filter((b) => b.type === 'todo' && !b.checked && (b.content || '').trim())
        .map((b) => b.content.trim());
    if (!tasks.length) return toast('No hay tareas pendientes en esta nota', 'err');
    return withLoading(
      btnEl,
      async () => {
        for (const t of tasks.slice(0, 15)) {
          await api('/api/todos', {
            method: 'POST',
            body: {
              task: t,
              priority: 'medium',
              category: activePage.tags[0] || 'Notas',
              notes: `Desde nota: ${activePage.title}`,
            },
          });
        }
        toast(`${Math.min(15, tasks.length)} tarea(s) enviadas a tu Tablero`);
      },
      'Enviando…'
    );
  }

  const renderDocShell = () => {
    container.innerHTML = `
      <div class="notion-studio ${focusMode ? 'is-focus' : ''}" id="notion-studio-root">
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
            <div class="notion-icon-picker-wrap">
              <button type="button" class="notion-icon-btn" id="btn-pick-emoji" title="Elegir ícono">${renderPageIcon(activePage.icon, 20)}</button>
              <div class="notion-icon-popover" id="notion-icon-popover">
                ${PAGE_ICON_KEYS.map(
                  (k) =>
                    `<button type="button" class="notion-icon-opt ${activePage.icon === k ? 'active' : ''}" data-icon-key="${k}" title="${k}">${renderPageIcon(k, 16)}</button>`
                ).join('')}
              </div>
            </div>
            <input type="text" class="notion-title-input" id="notion-title-input" value="${esc(activePage.title)}" placeholder="Sin título">
          </div>

          <div class="notion-meta-bar" style="flex-wrap:wrap;gap:8px;">
            <span>Actualizado: ${fmtDateTime(activePage.updated_at)}</span>
            <div class="notion-tags-wrap" id="notion-tags-wrap">
              ${(activePage.tags || [])
                .map(
                  (t, i) =>
                    `<span class="notion-tag-chip">${esc(t)}<button type="button" data-rm-tag="${i}" title="Quitar tag">×</button></span>`
                )
                .join('')}
              <input type="text" id="notion-tag-add-inp" placeholder="+ Tag (Enter)" style="background:transparent;border:none;outline:none;color:var(--os-text-2);font-size:12px;width:96px;">
            </div>
          </div>

          <div class="notion-quick-bar">
            <div class="notion-quick-insert-group">
              <button type="button" class="notion-qbtn" data-qinsert="h1" title="Título 1">H1</button>
              <button type="button" class="notion-qbtn" data-qinsert="h2" title="Título 2">H2</button>
              <button type="button" class="notion-qbtn" data-qinsert="todo" title="Checklist">${icon('checkSquare', 13)} Todo</button>
              <button type="button" class="notion-qbtn" data-qinsert="toggle" title="Desplegable">▸ Toggle</button>
              <button type="button" class="notion-qbtn" data-qinsert="bullet" title="Lista">${icon('list', 13)}</button>
              <button type="button" class="notion-qbtn" data-qinsert="callout" title="Callout">${icon('info', 13)}</button>
              <button type="button" class="notion-qbtn" data-qinsert="quote" title="Cita">${icon('quote', 13)}</button>
              <button type="button" class="notion-qbtn" data-qinsert="code" title="Código">${icon('code', 13)}</button>
              <button type="button" class="notion-qbtn" data-qinsert="image" title="Imagen">${icon('image', 13)}</button>
              <button type="button" class="notion-qbtn" data-qinsert="divider" title="Separador">${icon('minus', 13)}</button>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              <button type="button" class="notion-qbtn" id="btn-toggle-tpl">${icon('layers', 13)} Plantillas</button>
              <button type="button" class="notion-qbtn active" id="btn-toggle-ai">${icon('sparkles', 13)} Yvy IA</button>
            </div>
          </div>

          <div class="notion-templates-drawer" id="notion-tpl-drawer">
            ${NOTE_TEMPLATES.map(
              (tpl) => `
              <button type="button" class="notion-tpl-card" data-apply-tpl="${tpl.id}">
                <div style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;color:var(--os-text);">
                  <span style="color:var(--os-accent);display:inline-flex;">${icon(tpl.icon, 14)}</span>
                  <span>${esc(tpl.name)}</span>
                </div>
                <div style="font-size:11.5px;color:var(--os-text-3);">${esc(tpl.desc)}</div>
              </button>`
            ).join('')}
          </div>

          <div class="notion-ai-panel" id="notion-ai-panel">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-size:11.5px;font-weight:700;color:var(--os-accent);display:inline-flex;align-items:center;gap:5px;">${icon('sparkles', 13)} Yvy IA en Notas:</span>
              <button type="button" class="os-chip" data-note-ai="summarize">Resumir nota</button>
              <button type="button" class="os-chip" data-note-ai="continue">Continuar escribiendo</button>
              <button type="button" class="os-chip" data-note-ai="improve">Mejorar y estructurar</button>
              <button type="button" class="os-chip" data-note-ai="extract_tasks">Extraer tareas</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input type="text" class="os-input" id="notion-ai-prompt" placeholder="Pedile a Yvy cualquier cosa sobre esta nota…" style="flex:1;min-width:180px;padding:7px 10px;font-size:12.5px;">
              <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-note-ai-run">Ejecutar</button>
            </div>
            <div id="notion-ai-output-wrap" style="display:${lastAiResult ? 'flex' : 'none'};flex-direction:column;gap:8px;">
              <div class="notion-ai-result" id="notion-ai-output">${esc(lastAiResult?.text || '')}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span style="font-size:11px;color:var(--os-text-3);">${esc(lastAiResult?.poweredBy || 'Yvy · Smart Techs IA')}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-ai-insert-blocks">${icon('plus', 12)} Insertar en la nota</button>
                  <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-ai-replace-blocks">Reemplazar nota</button>
                  <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-ai-to-todos">${icon('checkSquare', 12)} Enviar a Tareas</button>
                  <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-ai-clear">Cerrar</button>
                </div>
              </div>
            </div>
          </div>

          <div id="notion-blocks-root" class="notion-blocks"></div>

          <div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-append-block">${icon('plus', 14)} Agregar bloque</button>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-append-img">${icon('image', 14)} Subir imagen</button>
            <span style="font-size:11.5px;color:var(--os-text-3);margin-left:auto;">Tip: seleccioná texto para resaltar · clic derecho en cualquier bloque</span>
          </div>
        </div>

        <aside class="notion-outline">
          <div>
            <div class="notion-outline-title" style="margin-bottom:6px;">Índice del documento</div>
            <div class="notion-toc-list" id="notion-toc-list"></div>
          </div>

          <div id="notion-todo-progress" style="display:none;padding-top:10px;border-top:1px solid var(--os-border);"></div>

          <div style="padding-top:10px;border-top:1px solid var(--os-border);">
            <div class="notion-outline-title" style="margin-bottom:4px;">Estadísticas</div>
            <div id="notion-doc-stats" style="font-size:11.5px;color:var(--os-text-2);line-height:1.5;"></div>
          </div>

          <div class="notion-outline-actions">
            <div class="notion-outline-title" style="margin-bottom:4px;">Acciones de Nota</div>
            <button type="button" class="mail-rail-item" id="btn-outline-sync-todos">
              <span class="mail-rail-item-left">${icon('checkSquare', 13)} <span>Enviar checklist a Tareas</span></span>
            </button>
            <button type="button" class="mail-rail-item" id="btn-outline-copy-md">
              <span class="mail-rail-item-left">${icon('fileText', 13)} <span>Copiar Markdown</span></span>
            </button>
            <button type="button" class="mail-rail-item" id="btn-outline-export-md">
              <span class="mail-rail-item-left">${icon('download', 13)} <span>Exportar .md</span></span>
            </button>
            <button type="button" class="mail-rail-item" id="btn-outline-dup">
              <span class="mail-rail-item-left">${icon('layers', 13)} <span>Duplicar nota</span></span>
            </button>
          </div>
        </aside>
      </div>
    `;

    renderBlocks();

    const titleInp = document.getElementById('notion-title-input');
    titleInp.oninput = () => {
      activePage.title = titleInp.value || 'Sin título';
      scheduleSave();
    };

    const tagInp = document.getElementById('notion-tag-add-inp');
    const commitTag = () => {
      const val = tagInp.value.replace(/,/g, '').trim();
      if (val && !activePage.tags.includes(val)) {
        activePage.tags.push(val);
        renderDocShell();
        scheduleSave();
      } else {
        tagInp.value = '';
      }
    };
    tagInp.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        commitTag();
      }
    };
    tagInp.onblur = commitTag;
    container.querySelectorAll('[data-rm-tag]').forEach((btn) => {
      btn.onclick = () => {
        activePage.tags.splice(Number(btn.dataset.rmTag), 1);
        renderDocShell();
        scheduleSave();
      };
    });

    const iconBtn = document.getElementById('btn-pick-emoji');
    const iconPop = document.getElementById('notion-icon-popover');
    iconBtn.onclick = (e) => {
      e.stopPropagation();
      iconPop.classList.toggle('open');
    };
    iconPop.querySelectorAll('[data-icon-key]').forEach((opt) => {
      opt.onclick = () => {
        activePage.icon = opt.dataset.iconKey;
        iconBtn.innerHTML = renderPageIcon(activePage.icon, 20);
        iconPop.querySelectorAll('.notion-icon-opt').forEach((o) => o.classList.toggle('active', o === opt));
        iconPop.classList.remove('open');
        scheduleSave();
      };
    });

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

    container.querySelectorAll('[data-qinsert]').forEach((btn) => {
      btn.onclick = () => {
        const type = btn.dataset.qinsert;
        const nb = { id: uid(), type: 'paragraph', content: '' };
        activePage.blocks.push(nb);
        applyBlockType(nb.id, type);
      };
    });

    const tplDrawer = document.getElementById('notion-tpl-drawer');
    document.getElementById('btn-toggle-tpl').onclick = () => tplDrawer.classList.toggle('open');
    tplDrawer.querySelectorAll('[data-apply-tpl]').forEach((btn) => {
      btn.onclick = () => {
        const tpl = NOTE_TEMPLATES.find((t) => t.id === btn.dataset.applyTpl);
        if (!tpl) return;
        const hasContent = activePage.blocks.some((b) => (b.content || '').trim());
        const newBlocks = tpl.blocks();
        if (hasContent && confirm('¿Reemplazar el contenido actual con esta plantilla? (Cancelar = agregar debajo)')) {
          activePage.blocks = newBlocks;
        } else if (!hasContent) {
          activePage.blocks = newBlocks;
          if (!activePage.title || activePage.title === 'Sin título') activePage.title = tpl.name;
        } else {
          activePage.blocks.push({ id: uid(), type: 'divider', content: '' }, ...newBlocks);
        }
        activePage.icon = tpl.icon || activePage.icon;
        for (const tg of tpl.tags || []) {
          if (!activePage.tags.includes(tg)) activePage.tags.push(tg);
        }
        tplDrawer.classList.remove('open');
        renderDocShell();
        scheduleSave();
        toast(`Plantilla "${tpl.name}" aplicada`);
      };
    });

    const aiPanel = document.getElementById('notion-ai-panel');
    document.getElementById('btn-toggle-ai').onclick = () => {
      aiPanel.classList.toggle('open');
      if (aiPanel.classList.contains('open')) document.getElementById('notion-ai-prompt')?.focus();
    };

    const runNoteAi = (mode, btnEl, customInstruction = '') => {
      const md = localBlocksToMarkdown(activePage.blocks);
      withLoading(
        btnEl,
        async () => {
          const res = await api('/api/workspace/ai', {
            method: 'POST',
            timeoutMs: 45000,
            body: { mode, title: activePage.title, markdown: md, instruction: customInstruction },
          });
          lastAiResult = res;
          const outWrap = document.getElementById('notion-ai-output-wrap');
          const outEl = document.getElementById('notion-ai-output');
          if (outEl) outEl.textContent = res.text || '';
          if (outWrap) outWrap.style.display = 'flex';
          toast('Respuesta lista de Yvy IA');
        },
        'Procesando…'
      );
    };

    aiPanel.querySelectorAll('[data-note-ai]').forEach((btn) => {
      btn.onclick = () => runNoteAi(btn.dataset.noteAi, btn);
    });
    document.getElementById('btn-note-ai-run').onclick = (e) => {
      const instr = document.getElementById('notion-ai-prompt')?.value.trim();
      if (!instr) return toast('Escribí una instrucción para Yvy', 'err');
      runNoteAi('custom', e.currentTarget, instr);
    };
    document.getElementById('notion-ai-prompt').onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('btn-note-ai-run')?.click();
      }
    };

    document.getElementById('btn-ai-insert-blocks').onclick = () => {
      if (!lastAiResult?.text) return;
      const newBlocks = markdownToBlocks(lastAiResult.text);
      if (!newBlocks.length) return;
      activePage.blocks.push(...newBlocks);
      renderBlocks(newBlocks[0].id);
      scheduleSave();
      toast(`${newBlocks.length} bloque(s) insertados`);
    };
    document.getElementById('btn-ai-replace-blocks').onclick = () => {
      if (!lastAiResult?.text) return;
      if (!confirm('¿Reemplazar todo el contenido actual de la nota con la versión de Yvy?')) return;
      const newBlocks = markdownToBlocks(lastAiResult.text);
      if (!newBlocks.length) return;
      activePage.blocks = newBlocks;
      renderBlocks(newBlocks[0].id);
      scheduleSave();
      toast('Nota actualizada con Yvy IA');
    };
    document.getElementById('btn-ai-to-todos').onclick = (e) => {
      if (!lastAiResult?.text) return;
      const extracted = markdownToBlocks(lastAiResult.text)
        .filter((b) => ['todo', 'bullet', 'numbered'].includes(b.type) && (b.content || '').trim())
        .map((b) => b.content.trim());
      syncTodosToBoard(e.currentTarget, extracted);
    };
    document.getElementById('btn-ai-clear').onclick = () => {
      lastAiResult = null;
      const outWrap = document.getElementById('notion-ai-output-wrap');
      if (outWrap) outWrap.style.display = 'none';
    };

    document.getElementById('btn-outline-sync-todos').onclick = (e) => syncTodosToBoard(e.currentTarget);
    document.getElementById('btn-outline-copy-md').onclick = copyMarkdown;
    document.getElementById('btn-outline-export-md').onclick = exportMarkdownFile;
    document.getElementById('btn-outline-dup').onclick = (e) =>
      withLoading(
        e.currentTarget,
        async () => {
          await api('/api/workspace/pages', {
            method: 'POST',
            body: {
              parent_id: activePage.parent_id,
              title: `${activePage.title} (Copia)`,
              icon: activePage.icon,
              cover_url: activePage.cover_url,
              tags: activePage.tags,
              blocks: activePage.blocks.map((b) => ({ ...b, id: uid() })),
            },
          });
          toast('Nota duplicada en tu Workspace');
          if (onPageMetaChanged) onPageMetaChanged(activePage);
        },
        'Duplicando…'
      );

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

  const onDocClickClose = (e) => {
    if (!e.target.closest?.('.notion-icon-picker-wrap')) {
      document.getElementById('notion-icon-popover')?.classList.remove('open');
    }
    if (!e.target.closest?.('#notion-ctx-menu')) {
      closeCtxMenu();
    }
  };
  const onSelChange = () => updateSelToolbarPosition();

  document.addEventListener('click', onDocClickClose);
  document.addEventListener('selectionchange', onSelChange);

  registerViewCleanup(() => {
    document.removeEventListener('click', onDocClickClose);
    document.removeEventListener('selectionchange', onSelChange);
    closeSlashMenu();
    closeCtxMenu();
    hideSelToolbar();
  }, viewToken);

  document.getElementById('btn-page-focus').onclick = () => {
    focusMode = !focusMode;
    document.getElementById('notion-studio-root')?.classList.toggle('is-focus', focusMode);
  };

  document.getElementById('btn-page-fav').onclick = () => {
    activePage.is_favorite = !activePage.is_favorite;
    document.getElementById('btn-page-fav').innerHTML = activePage.is_favorite
      ? `${icon('starFilled', 13)} Favorito`
      : `${icon('star', 13)} Favorito`;
    scheduleSave();
  };

  document.getElementById('btn-page-sub').onclick = async () => {
    if (callbacks.onCreateSubpage) callbacks.onCreateSubpage(activePage.id);
  };

  document.getElementById('btn-page-del').onclick = () => {
    if (!confirm(`¿Eliminar permanentemente "${activePage.title}"?`)) return;
    withLoading(document.getElementById('btn-page-del'), async () => {
      try {
        await api(`/api/workspace/pages/${activePage.id}`, { method: 'DELETE' });
        toast('Nota eliminada');
        if (callbacks.onDeleted) callbacks.onDeleted(activePage.id);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  };
}
