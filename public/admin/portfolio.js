// Portfolio CMS (Projects, Brand Works, Blog Posts) + Site Analytics

import { api, esc, toast, uploadImageR2, pickImage, fmtDate, fmtDateTime, withLoading, renderSkeleton, invalidateApiCache, registerViewCleanup, getViewToken, isViewActive } from './api.js';
import { icon } from './icons.js';

// ─── Shared Portfolio Helpers ─────────────────────────────────────────────────

const CATEGORY_PRESETS = [
  'Desarrollo Web',
  'UX/UI · Producto',
  'Branding · Diseño',
  'App Mobile',
  'E-commerce',
  'IA · Automatización',
  'Plataforma SaaS',
];

const TECH_SUGGESTIONS = [
  'React',
  'TypeScript',
  'Next.js',
  'Node.js',
  'Cloudflare Workers',
  'Cloudflare D1',
  'Tailwind CSS',
  'Figma',
  'JavaScript',
  'HTML/CSS',
  'Python',
  'PostgreSQL',
  'Webflow',
  'Framer',
];

const CASE_STUDY_TEMPLATE = `## Contexto y desafío
Explicá brevemente el punto de partida, el objetivo del cliente y el problema principal que había que resolver.

## Solución propuesta
Describí la estrategia, la experiencia de usuario y las decisiones técnicas clave que llevaron al resultado final.

## Proceso y arquitectura
- **Investigación y diseño:** wireframes, prototipado y sistema visual.
- **Desarrollo:** arquitectura, integraciones y optimización de rendimiento.
- **Lanzamiento:** pruebas, despliegue y métricas iniciales.

## Resultados e impacto
> Destacá un logro medible, feedback del cliente o mejora concreta alcanzada con el proyecto.
`;

function renderMarkdownPreview(raw) {
  const src = String(raw || '').trim();
  if (!src) {
    return `<p class="pf-md-empty">Empezá a escribir o usá <strong>Insertar plantilla</strong> para ver la vista previa de tu caso de estudio.</p>`;
  }

  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inCode = false;
  let codeLines = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  const inline = (text) => {
    let s = esc(text);
    // Images ![alt](url)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
      const safe = /^(https?:\/\/|\/)/i.test(url) ? url : '';
      if (!safe) return '';
      return `<img src="${safe}" alt="${alt}" class="pf-md-img" loading="lazy">`;
    });
    // Links [label](url)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const safe = /^(https?:\/\/|\/|mailto:)/i.test(url) ? url : '#';
      return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    return s;
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${esc(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      closeList();
      html.push('<hr>');
      continue;
    }
    const h3 = trimmed.match(/^###\s+(.+)/);
    if (h3) {
      closeList();
      html.push(`<h4>${inline(h3[1])}</h4>`);
      continue;
    }
    const h2 = trimmed.match(/^##\s+(.+)/);
    if (h2) {
      closeList();
      html.push(`<h3>${inline(h2[1])}</h3>`);
      continue;
    }
    const h1 = trimmed.match(/^#\s+(.+)/);
    if (h1) {
      closeList();
      html.push(`<h2>${inline(h1[1])}</h2>`);
      continue;
    }
    const bq = trimmed.match(/^>\s?(.*)/);
    if (bq) {
      closeList();
      html.push(`<blockquote>${inline(bq[1])}</blockquote>`);
      continue;
    }
    const li = trimmed.match(/^[-*]\s+(.+)/);
    if (li) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    closeList();
    html.push(`<p>${inline(trimmed)}</p>`);
  }
  closeList();
  if (inCode && codeLines.length) {
    html.push(`<pre><code>${esc(codeLines.join('\n'))}</code></pre>`);
  }
  return html.join('');
}

function isValidOptionalUrl(val) {
  if (!val) return true;
  if (val.startsWith('/')) return true;
  try {
    const u = new URL(val);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function insertAtCursor(textarea, before, after = '', placeholder = '') {
  if (!textarea) return;
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const selected = textarea.value.slice(start, end) || placeholder;
  const next = textarea.value.slice(0, start) + before + selected + after + textarea.value.slice(end);
  textarea.value = next;
  textarea.focus();
  const cursorStart = start + before.length;
  textarea.setSelectionRange(cursorStart, cursorStart + selected.length);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function wordAndReadStats(text) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const mins = Math.max(1, Math.ceil(words / 200));
  return { words, mins };
}

const CROP_RATIOS = [
  { id: '16:9', label: '16:9 Banner', value: 16 / 9 },
  { id: '16:10', label: '16:10 Tarjeta', value: 16 / 10 },
  { id: '21:9', label: '21:9 Panorámico', value: 21 / 9 },
  { id: '4:3', label: '4:3 Clásico', value: 4 / 3 },
];

function openBannerCropper({ src, file = null, onApply, onUseOriginal = null }) {
  const overlay = document.createElement('div');
  overlay.className = 'pf-crop-backdrop';
  overlay.innerHTML = `
    <div class="pf-crop-modal" role="dialog" aria-modal="true" aria-label="Recortar y mover portada">
      <div class="pf-crop-head">
        <div>
          <h3>Recortar y encuadrar portada</h3>
          <p>Arrastrá la imagen para moverla y ajustá el zoom para elegir el encuadre exacto.</p>
        </div>
        <button type="button" class="os-mini-icon-btn" id="pf-crop-close" style="font-size:18px;" aria-label="Cerrar">×</button>
      </div>

      <div class="pf-crop-ratios" id="pf-crop-ratios">
        ${CROP_RATIOS.map(
          (r, i) => `<button type="button" class="pf-ratio-btn ${i === 0 ? 'is-active' : ''}" data-ratio="${r.id}">${esc(r.label)}</button>`
        ).join('')}
      </div>

      <div class="pf-crop-stage-wrap">
        <div class="pf-crop-viewport" id="pf-crop-viewport">
          <img id="pf-crop-img-el" alt="Recorte de portada" draggable="false">
          <div class="pf-crop-grid" aria-hidden="true">
            <span></span><span></span><span></span>
            <span></span><span></span><span></span>
            <span></span><span></span><span></span>
          </div>
          <div class="pf-crop-loading" id="pf-crop-loading">
            <span class="os-spinner"></span> Cargando imagen…
          </div>
        </div>
      </div>

      <div class="pf-crop-controls">
        <div class="pf-crop-zoom-row">
          <span class="pf-crop-ctrl-lbl">Zoom</span>
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="pf-crop-zout" title="Alejar">−</button>
          <input type="range" id="pf-crop-zoom" min="1" max="3" step="0.02" value="1">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="pf-crop-zin" title="Acercar">+</button>
          <span class="pf-crop-zoom-val" id="pf-crop-zoom-val">100%</span>
        </div>
        <div class="pf-crop-quick-btns">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="pf-crop-reset">${icon('undo', 13)} Centrar</button>
        </div>
      </div>

      <div class="pf-crop-foot">
        <div class="pf-crop-foot-left">
          ${file && onUseOriginal ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="pf-crop-orig">Subir original sin recortar</button>` : ''}
        </div>
        <div class="pf-crop-foot-right">
          <button type="button" class="os-btn os-btn-ghost" id="pf-crop-cancel">Cancelar</button>
          <button type="button" class="os-btn os-btn-accent" id="pf-crop-apply">${icon('check', 14)} Aplicar recorte y subir</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const viewport = overlay.querySelector('#pf-crop-viewport');
  const imgEl = overlay.querySelector('#pf-crop-img-el');
  const loadingEl = overlay.querySelector('#pf-crop-loading');
  const zoomSlider = overlay.querySelector('#pf-crop-zoom');
  const zoomValEl = overlay.querySelector('#pf-crop-zoom-val');
  const applyBtn = overlay.querySelector('#pf-crop-apply');

  let ratio = CROP_RATIOS[0].value;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let natW = 0;
  let natH = 0;
  let isReady = false;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let startOffX = 0;
  let startOffY = 0;

  let objectUrl = null;
  const imgSrc = file ? (objectUrl = URL.createObjectURL(file)) : src;

  const cleanup = () => {
    window.removeEventListener('resize', applyTransform);
    window.removeEventListener('keydown', onKeyDown);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    overlay.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKeyDown);

  function getMetrics() {
    const rect = viewport.getBoundingClientRect();
    const vw = rect.width || 600;
    const vh = rect.height || Math.round(vw / ratio);
    const baseScale = natW && natH ? Math.max(vw / natW, vh / natH) : 1;
    const scale = baseScale * zoom;
    const dispW = natW * scale;
    const dispH = natH * scale;
    const maxOffX = Math.max(0, (dispW - vw) / 2);
    const maxOffY = Math.max(0, (dispH - vh) / 2);
    return { vw, vh, scale, dispW, dispH, maxOffX, maxOffY };
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function applyTransform() {
    if (!isReady) return;
    const { vw, vh, dispW, dispH, maxOffX, maxOffY } = getMetrics();
    offsetX = clamp(offsetX, -maxOffX, maxOffX);
    offsetY = clamp(offsetY, -maxOffY, maxOffY);
    const left = (vw - dispW) / 2 + offsetX;
    const top = (vh - dispH) / 2 + offsetY;
    imgEl.style.width = `${dispW}px`;
    imgEl.style.height = `${dispH}px`;
    imgEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    zoomValEl.textContent = `${Math.round(zoom * 100)}%`;
  }

  function setZoom(nextZoom) {
    const prev = zoom;
    zoom = clamp(Number(nextZoom) || 1, 1, 3);
    zoomSlider.value = String(zoom);
    if (prev > 0) {
      const factor = zoom / prev;
      offsetX *= factor;
      offsetY *= factor;
    }
    applyTransform();
  }

  function setRatio(ratioId) {
    const found = CROP_RATIOS.find((r) => r.id === ratioId) || CROP_RATIOS[0];
    ratio = found.value;
    viewport.style.aspectRatio = String(found.value);
    overlay.querySelectorAll('.pf-ratio-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.ratio === found.id));
    requestAnimationFrame(applyTransform);
  }

  // Load image
  if (!file && /^https?:\/\//i.test(imgSrc) && !imgSrc.startsWith(window.location.origin)) {
    imgEl.crossOrigin = 'anonymous';
  }
  imgEl.onload = () => {
    natW = imgEl.naturalWidth || 1;
    natH = imgEl.naturalHeight || 1;
    isReady = true;
    loadingEl.style.display = 'none';
    setRatio(CROP_RATIOS[0].id);
  };
  imgEl.onerror = () => {
    loadingEl.innerHTML = `<span style="color:#ff8a8a;">No se pudo cargar la imagen para recortar (posible bloqueo CORS del servidor externo).</span>`;
    applyBtn.disabled = true;
  };
  imgEl.src = imgSrc;

  window.addEventListener('resize', applyTransform);

  // Pointer drag (mouse + touch)
  viewport.addEventListener('pointerdown', (e) => {
    if (!isReady) return;
    dragging = true;
    viewport.classList.add('is-dragging');
    viewport.setPointerCapture(e.pointerId);
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startOffX = offsetX;
    startOffY = offsetY;
  });

  viewport.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    offsetX = startOffX + (e.clientX - dragStartX);
    offsetY = startOffY + (e.clientY - dragStartY);
    applyTransform();
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    viewport.classList.remove('is-dragging');
    try {
      viewport.releasePointerCapture(e.pointerId);
    } catch {}
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);

  // Wheel zoom
  viewport.addEventListener(
    'wheel',
    (e) => {
      if (!isReady) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom(zoom + delta);
    },
    { passive: false }
  );

  // Controls
  zoomSlider.oninput = () => setZoom(zoomSlider.value);
  overlay.querySelector('#pf-crop-zout').onclick = () => setZoom(zoom - 0.15);
  overlay.querySelector('#pf-crop-zin').onclick = () => setZoom(zoom + 0.15);
  overlay.querySelector('#pf-crop-reset').onclick = () => {
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    zoomSlider.value = '1';
    applyTransform();
  };
  overlay.querySelectorAll('.pf-ratio-btn').forEach((b) => {
    b.onclick = () => setRatio(b.dataset.ratio);
  });

  overlay.querySelector('#pf-crop-close').onclick = cleanup;
  overlay.querySelector('#pf-crop-cancel').onclick = cleanup;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) cleanup();
  });

  const origBtn = overlay.querySelector('#pf-crop-orig');
  if (origBtn && onUseOriginal) {
    origBtn.onclick = () =>
      withLoading(
        origBtn,
        async () => {
          await onUseOriginal(file);
          cleanup();
        },
        'Subiendo…'
      );
  }

  applyBtn.onclick = () =>
    withLoading(
      applyBtn,
      async () => {
        if (!isReady) return;
        const { vw, vh, scale, dispW, dispH } = getMetrics();
        const imgLeft = (vw - dispW) / 2 + offsetX;
        const imgTop = (vh - dispH) / 2 + offsetY;

        const sx = Math.max(0, -imgLeft / scale);
        const sy = Math.max(0, -imgTop / scale);
        const sw = Math.min(natW - sx, vw / scale);
        const sh = Math.min(natH - sy, vh / scale);

        const outW = Math.min(1600, Math.max(800, Math.round(sw)));
        const outH = Math.round(outW / ratio);

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, outW, outH);

        let blob;
        try {
          blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
          if (!blob) {
            blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
          }
        } catch {
          toast('Esta imagen externa no permite recorte por política CORS. Subila desde tu equipo.', 'err');
          return;
        }
        if (!blob) {
          toast('No se pudo generar la imagen recortada', 'err');
          return;
        }

        const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
        const baseName = (file?.name || 'portada').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-') || 'portada';
        const croppedFile = new File([blob], `${baseName}-banner.${ext}`, { type: blob.type });

        await onApply(croppedFile);
        cleanup();
      },
      'Recortando…'
    );
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export async function renderProjectsView(container, topbarRight, openModal) {
  const viewToken = getViewToken();
  let cache = [];
  let searchQuery = '';
  let statusFilter = 'all'; // all | visible | featured | hidden
  let categoryFilter = 'all';
  let sortMode = 'recent'; // recent | featured | title
  let viewMode = localStorage.getItem('admin_projects_view_mode') || 'grid';

  topbarRight.innerHTML = `
    <a href="/proyect.html" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-ghost os-btn-sm">${icon('external', 13)} Ver portfolio</a>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-proj">${icon('plus', 14)} Nuevo trabajo</button>
  `;

  function getFilteredProjects() {
    const q = searchQuery.trim().toLowerCase();
    let list = cache.filter((p) => {
      if (statusFilter === 'visible' && p.is_visible === false) return false;
      if (statusFilter === 'hidden' && p.is_visible !== false) return false;
      if (statusFilter === 'featured' && !p.featured) return false;
      if (categoryFilter !== 'all' && (p.category || '').trim() !== categoryFilter) return false;
      if (q) {
        const hay = [
          p.title,
          p.category,
          p.description,
          ...(p.technologies || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortMode === 'featured') {
      list = [...list].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || Number(b.id) - Number(a.id));
    } else if (sortMode === 'title') {
      list = [...list].sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'es'));
    }
    return list;
  }

  function renderProjectCard(p) {
    const isHidden = p.is_visible === false;
    const techs = p.technologies || [];
    const visibleTechs = techs.slice(0, 4);
    const extraTechs = Math.max(0, techs.length - visibleTechs.length);
    const hasCase = Boolean((p.content || '').trim());

    return `
      <article class="pf-card ${isHidden ? 'is-hidden' : ''}">
        <div class="pf-card-media">
          ${
            p.image_url
              ? `<img src="${esc(p.image_url)}" alt="${esc(p.title)}" loading="lazy">`
              : `<div class="pf-card-placeholder">${icon('image', 24)}<span>Sin portada</span></div>`
          }
          <div class="pf-card-badges">
            ${p.featured ? `<span class="os-pill os-pill--accent">${icon('starFilled', 11)} Destacado</span>` : ''}
            ${isHidden ? `<span class="os-pill os-pill--warn">Oculto</span>` : `<span class="pf-status-dot" title="Visible en el sitio"></span>`}
          </div>
          <button type="button" class="pf-star-btn ${p.featured ? 'is-active' : ''}" data-proj-feat="${p.id}" title="${p.featured ? 'Quitar de destacados' : 'Marcar como destacado'}">
            ${icon(p.featured ? 'starFilled' : 'star', 14)}
          </button>
        </div>

        <div class="pf-card-body">
          <div class="pf-card-meta">
            ${p.category ? `<span class="pf-cat-label">${esc(p.category)}</span>` : `<span class="pf-cat-label is-empty">Sin categoría</span>`}
            <span class="pf-date-label">${fmtDate(p.updated_at || p.created_at)}</span>
          </div>
          <h3 class="pf-card-title">${esc(p.title)}</h3>
          <p class="pf-card-desc">${esc(p.description || '')}</p>

          ${
            visibleTechs.length
              ? `<div class="pf-tech-row">
                  ${visibleTechs.map((t) => `<span class="pf-tech-chip">${esc(t)}</span>`).join('')}
                  ${extraTechs ? `<span class="pf-tech-chip is-more">+${extraTechs}</span>` : ''}
                </div>`
              : ''
          }

          <div class="pf-indicators">
            ${hasCase ? `<span class="pf-ind-pill" title="Incluye caso de estudio">${icon('fileText', 11)} Caso</span>` : ''}
            ${p.demo_url ? `<a class="pf-ind-pill is-link" href="${esc(p.demo_url)}" target="_blank" rel="noopener noreferrer">${icon('play', 10)} Demo</a>` : ''}
            ${p.project_url ? `<a class="pf-ind-pill is-link" href="${esc(p.project_url)}" target="_blank" rel="noopener noreferrer">${icon('globe', 11)} Sitio</a>` : ''}
            ${p.github_url ? `<a class="pf-ind-pill is-link" href="${esc(p.github_url)}" target="_blank" rel="noopener noreferrer">${icon('github', 11)} Repo</a>` : ''}
          </div>
        </div>

        <div class="pf-card-foot">
          <a href="/proyecto.html?id=${p.id}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-ghost os-btn-sm" title="Ver página pública">${icon('eye', 13)}</a>
          <button type="button" class="os-btn os-btn-sm" data-proj-vis="${p.id}" data-next="${isHidden ? '1' : '0'}">${isHidden ? 'Publicar' : 'Ocultar'}</button>
          <button type="button" class="os-btn os-btn-sm" data-proj-dup="${p.id}" title="Duplicar como borrador">Duplicar</button>
          <button type="button" class="os-btn os-btn-accent os-btn-sm" data-proj-edit="${p.id}">Editar</button>
          <button type="button" class="os-btn os-btn-danger os-btn-sm" data-proj-del="${p.id}" title="Eliminar">${icon('trash', 13)}</button>
        </div>
      </article>
    `;
  }

  function renderProjectRow(p) {
    const isHidden = p.is_visible === false;
    const techs = (p.technologies || []).slice(0, 3);
    return `
      <div class="os-list-row pf-list-row ${isHidden ? 'is-hidden' : ''}">
        <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
          ${
            p.image_url
              ? `<img src="${esc(p.image_url)}" alt="${esc(p.title)}" class="pf-row-thumb" loading="lazy">`
              : `<div class="pf-row-thumb pf-row-thumb--empty">${icon('image', 16)}</div>`
          }
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${esc(p.title)}</span>
              ${p.category ? `<span class="os-pill">${esc(p.category)}</span>` : ''}
              ${p.featured ? `<span class="os-pill os-pill--accent">${icon('starFilled', 10)} Destacado</span>` : ''}
              ${isHidden ? `<span class="os-pill os-pill--warn">Oculto</span>` : ''}
            </div>
            <div style="font-size:12.5px;color:var(--os-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:540px;margin-top:2px;">${esc(p.description)}</div>
            ${
              techs.length
                ? `<div class="pf-tech-row" style="margin-top:6px;">${techs.map((t) => `<span class="pf-tech-chip">${esc(t)}</span>`).join('')}</div>`
                : ''
            }
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-proj-feat="${p.id}" title="${p.featured ? 'Quitar destacado' : 'Destacar'}">${icon(p.featured ? 'starFilled' : 'star', 13)}</button>
          <a href="/proyecto.html?id=${p.id}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-ghost os-btn-sm" title="Ver en el sitio">${icon('eye', 13)}</a>
          <button type="button" class="os-btn os-btn-sm" data-proj-vis="${p.id}" data-next="${isHidden ? '1' : '0'}">${isHidden ? 'Publicar' : 'Ocultar'}</button>
          <button type="button" class="os-btn os-btn-sm" data-proj-dup="${p.id}">Duplicar</button>
          <button type="button" class="os-btn os-btn-accent os-btn-sm" data-proj-edit="${p.id}">Editar</button>
          <button type="button" class="os-btn os-btn-danger os-btn-sm" data-proj-del="${p.id}">${icon('trash', 13)}</button>
        </div>
      </div>
    `;
  }

  function render() {
    if (!isViewActive(viewToken)) return;
    const total = cache.length;
    const visibleCount = cache.filter((p) => p.is_visible !== false).length;
    const featuredCount = cache.filter((p) => p.featured).length;
    const hiddenCount = cache.filter((p) => p.is_visible === false).length;
    const categories = Array.from(new Set(cache.map((p) => (p.category || '').trim()).filter(Boolean))).sort();
    const filtered = getFilteredProjects();

    container.innerHTML = `
      <div class="pf-shell">
        <div class="pf-header">
          <div>
            <h2 class="pf-title">Trabajos y Proyectos</h2>
            <p class="pf-subtitle">Gestioná los proyectos publicados en <strong>Trabajos seleccionados</strong> y sus casos de estudio completos.</p>
          </div>
        </div>

        <div class="pf-stats-row">
          <button type="button" class="pf-stat-card ${statusFilter === 'all' ? 'is-active' : ''}" data-pf-status="all">
            <span class="pf-stat-val">${total}</span>
            <span class="pf-stat-lbl">Total cargados</span>
          </button>
          <button type="button" class="pf-stat-card ${statusFilter === 'visible' ? 'is-active' : ''}" data-pf-status="visible">
            <span class="pf-stat-val is-accent">${visibleCount}</span>
            <span class="pf-stat-lbl">Publicados</span>
          </button>
          <button type="button" class="pf-stat-card ${statusFilter === 'featured' ? 'is-active' : ''}" data-pf-status="featured">
            <span class="pf-stat-val is-blue">${featuredCount}</span>
            <span class="pf-stat-lbl">Destacados</span>
          </button>
          <button type="button" class="pf-stat-card ${statusFilter === 'hidden' ? 'is-active' : ''}" data-pf-status="hidden">
            <span class="pf-stat-val is-warn">${hiddenCount}</span>
            <span class="pf-stat-lbl">Borradores / Ocultos</span>
          </button>
        </div>

        <div class="pf-toolbar">
          <div class="pf-search-wrap">
            ${icon('search', 14)}
            <input type="search" class="os-input pf-search-input" id="pf-search" value="${esc(searchQuery)}" placeholder="Buscar por título, categoría o tecnología…">
          </div>
          <div class="pf-toolbar-controls">
            <select class="os-input pf-select" id="pf-cat-filter" aria-label="Filtrar por categoría">
              <option value="all">Todas las categorías</option>
              ${categories.map((c) => `<option value="${esc(c)}" ${categoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
            <select class="os-input pf-select" id="pf-sort" aria-label="Ordenar proyectos">
              <option value="recent" ${sortMode === 'recent' ? 'selected' : ''}>Más recientes</option>
              <option value="featured" ${sortMode === 'featured' ? 'selected' : ''}>Destacados primero</option>
              <option value="title" ${sortMode === 'title' ? 'selected' : ''}>Alfabético (A-Z)</option>
            </select>
            <div class="pf-view-toggle" role="group" aria-label="Modo de vista">
              <button type="button" class="pf-vt-btn ${viewMode === 'grid' ? 'is-active' : ''}" data-pf-view="grid" title="Vista tarjetas">${icon('grid', 14)}</button>
              <button type="button" class="pf-vt-btn ${viewMode === 'list' ? 'is-active' : ''}" data-pf-view="list" title="Vista lista">${icon('list', 14)}</button>
            </div>
          </div>
        </div>

        ${
          filtered.length
            ? viewMode === 'grid'
              ? `<div class="pf-grid">${filtered.map(renderProjectCard).join('')}</div>`
              : `<div class="pf-list">${filtered.map(renderProjectRow).join('')}</div>`
            : `<div class="pf-empty">
                <div class="pf-empty-ico">${icon('layers', 26)}</div>
                <h3>${cache.length ? 'No hay trabajos que coincidan con el filtro' : 'Todavía no cargaste trabajos'}</h3>
                <p>${cache.length ? 'Probá limpiando la búsqueda o cambiando de categoría.' : 'Subí tu primer proyecto con portada, stack tecnológico y caso de estudio.'}</p>
                <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
                  ${
                    cache.length
                      ? `<button type="button" class="os-btn os-btn-sm" id="pf-clear-filters">Limpiar filtros</button>`
                      : ''
                  }
                  <button type="button" class="os-btn os-btn-accent os-btn-sm" id="pf-empty-new">${icon('plus', 14)} Subir nuevo trabajo</button>
                </div>
              </div>`
        }
      </div>
    `;

    // Wire filters & controls
    container.querySelectorAll('[data-pf-status]').forEach((b) => {
      b.onclick = () => {
        statusFilter = b.dataset.pfStatus;
        render();
      };
    });
    const searchInput = document.getElementById('pf-search');
    if (searchInput) {
      searchInput.oninput = (e) => {
        searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('pf-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      };
    }
    document.getElementById('pf-cat-filter')?.addEventListener('change', (e) => {
      categoryFilter = e.target.value;
      render();
    });
    document.getElementById('pf-sort')?.addEventListener('change', (e) => {
      sortMode = e.target.value;
      render();
    });
    container.querySelectorAll('[data-pf-view]').forEach((b) => {
      b.onclick = () => {
        viewMode = b.dataset.pfView;
        localStorage.setItem('admin_projects_view_mode', viewMode);
        render();
      };
    });
    document.getElementById('pf-clear-filters')?.addEventListener('click', () => {
      searchQuery = '';
      statusFilter = 'all';
      categoryFilter = 'all';
      render();
    });
    document.getElementById('pf-empty-new')?.addEventListener('click', () => openProjectForm());

    // Wire item actions
    container.querySelectorAll('[data-proj-feat]').forEach((b) => {
      b.onclick = () => {
        const proj = cache.find((x) => x.id === Number(b.dataset.projFeat));
        if (!proj) return;
        withLoading(b, async () => {
          await api('/api/update-project', {
            method: 'PUT',
            body: {
              id: proj.id,
              title: proj.title,
              category: proj.category || '',
              description: proj.description,
              technologies: proj.technologies || [],
              image_url: proj.image_url || '',
              demo_url: proj.demo_url || '',
              project_url: proj.project_url || '',
              github_url: proj.github_url || '',
              content: proj.content || '',
              featured: !proj.featured,
              is_visible: proj.is_visible !== false,
            },
          });
          toast(!proj.featured ? 'Marcado como destacado' : 'Quitado de destacados');
          await load();
        });
      };
    });

    container.querySelectorAll('[data-proj-vis]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          const nextVis = b.dataset.next === '1';
          await api('/api/toggle-project-visibility', {
            method: 'PATCH',
            body: { id: Number(b.dataset.projVis), is_visible: nextVis },
          });
          toast(nextVis ? 'Proyecto publicado en el sitio' : 'Proyecto ocultado');
          await load();
        });
    });

    container.querySelectorAll('[data-proj-dup]').forEach((b) => {
      b.onclick = () => {
        const proj = cache.find((x) => x.id === Number(b.dataset.projDup));
        if (!proj) return;
        withLoading(b, async () => {
          await api('/api/create-project', {
            method: 'POST',
            body: {
              title: `${proj.title} (copia)`,
              category: proj.category || '',
              description: proj.description,
              technologies: proj.technologies || [],
              image_url: proj.image_url || '',
              demo_url: proj.demo_url || '',
              project_url: proj.project_url || '',
              github_url: proj.github_url || '',
              content: proj.content || '',
              featured: false,
              is_visible: false,
            },
          });
          toast('Copia creada como borrador oculto');
          await load();
        });
      };
    });

    container.querySelectorAll('[data-proj-edit]').forEach((b) => {
      b.onclick = () => openProjectForm(cache.find((x) => x.id === Number(b.dataset.projEdit)));
    });

    container.querySelectorAll('[data-proj-del]').forEach((b) => {
      b.onclick = () => {
        const proj = cache.find((x) => x.id === Number(b.dataset.projDel));
        if (!confirm(`¿Eliminar permanentemente "${proj?.title || 'este proyecto'}"?`)) return;
        withLoading(b, async () => {
          await api('/api/delete-project', { method: 'DELETE', body: { id: Number(b.dataset.projDel) } });
          toast('Proyecto eliminado');
          await load();
        });
      };
    });
  }

  async function load() {
    if (!cache.length) container.innerHTML = renderSkeleton('list');
    const { projects } = await api('/api/get-projects?include_hidden=true');
    cache = projects || [];
    render();
  }

  function openProjectForm(p = null) {
    let techList = Array.isArray(p?.technologies) ? [...p.technologies] : [];
    let editorMode = 'write'; // write | split | preview
    const existingCats = Array.from(
      new Set([...CATEGORY_PRESETS, ...cache.map((x) => (x.category || '').trim()).filter(Boolean)])
    );

    openModal({
      title: p ? `Editar trabajo · ${p.title}` : 'Subir nuevo trabajo realizado',
      wide: true,
      body: `
        <div class="pf-studio" id="pf-studio-root">
          <!-- Cover Dropzone + Live Card Preview -->
          <div class="pf-studio-top">
            <div class="pf-dropzone-wrap">
              <div class="pf-section-lbl">Portada del proyecto</div>
              <div class="pf-dropzone ${p?.image_url ? 'has-img' : ''}" id="pf-dropzone" tabindex="0">
                <img id="pf-cover-preview" src="${esc(p?.image_url || '')}" alt="Vista previa de portada" style="${p?.image_url ? '' : 'display:none;'}">
                <div class="pf-dropzone-empty" id="pf-dropzone-empty" style="${p?.image_url ? 'display:none;' : ''}">
                  ${icon('upload', 22)}
                  <strong>Arrastrá una imagen, hacé clic o pegá (Ctrl+V)</strong>
                  <span>PNG, JPG, WebP o GIF · Se sube directo a R2</span>
                </div>
                <div class="pf-dropzone-overlay">
                  <button type="button" class="os-btn os-btn-sm" id="pf-crop-img" style="${p?.image_url ? '' : 'display:none;'}">${icon('grid', 13)} Recortar</button>
                  <button type="button" class="os-btn os-btn-sm" id="pf-upload">${icon('upload', 13)} ${p?.image_url ? 'Cambiar' : 'Elegir archivo'}</button>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" id="pf-clear-img" style="${p?.image_url ? '' : 'display:none;'}">Quitar</button>
                </div>
                <div class="pf-upload-progress" id="pf-upload-progress" style="display:none;">
                  <span class="os-spinner"></span> Subiendo a R2…
                </div>
              </div>
              <input class="os-input pf-url-subinput" id="pf-img" value="${esc(p?.image_url || '')}" placeholder="O pegá una URL de imagen (https://… o /imag/…)">
            </div>

            <div class="pf-live-preview-wrap">
              <div class="pf-section-lbl">Vista previa en el portfolio</div>
              <div class="pf-mini-card" id="pf-live-card">
                <div class="pf-mini-thumb" id="pf-live-thumb"></div>
                <div class="pf-mini-cat" id="pf-live-cat"></div>
                <div class="pf-mini-title" id="pf-live-title"></div>
                <div class="pf-mini-desc" id="pf-live-desc"></div>
                <div class="pf-mini-techs" id="pf-live-techs"></div>
              </div>
            </div>
          </div>

          <!-- Core info -->
          <div class="os-grid-2">
            <div class="os-field">
              <label>Título del trabajo *</label>
              <input class="os-input" id="pf-title" value="${esc(p?.title || '')}" placeholder="Ej: LlegaRápido — App de logística urbana">
            </div>
            <div class="os-field">
              <label>Categoría</label>
              <input class="os-input" id="pf-cat" value="${esc(p?.category || '')}" placeholder="Ej: UX/UI · Desarrollo Web">
              <div class="pf-chip-suggestions" id="pf-cat-presets">
                ${existingCats.slice(0, 7).map((c) => `<button type="button" class="pf-sugg-chip" data-cat-pick="${esc(c)}">${esc(c)}</button>`).join('')}
              </div>
            </div>
          </div>

          <div class="os-field">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <label style="margin:0;">Resumen corto *</label>
              <span class="pf-char-counter" id="pf-desc-counter">0 caracteres</span>
            </div>
            <textarea class="os-textarea" id="pf-desc" rows="2" placeholder="Una o dos líneas claras contando qué hiciste y qué problema resuelve…">${esc(p?.description || '')}</textarea>
          </div>

          <!-- Interactive Tech Chips -->
          <div class="os-field">
            <label>Tecnologías y herramientas</label>
            <div class="pf-tags-box" id="pf-tags-box">
              <div class="pf-tags-list" id="pf-tags-list"></div>
              <input type="text" class="pf-tags-input" id="pf-tech-input" placeholder="Escribí una tecnología y presioná Enter…">
            </div>
            <div class="pf-chip-suggestions" id="pf-tech-suggestions"></div>
          </div>

          <!-- Links -->
          <div class="os-grid-3">
            <div class="os-field">
              <label>${icon('play', 12)} Demo en vivo</label>
              <div class="pf-link-field">
                <input class="os-input" id="pf-demo" value="${esc(p?.demo_url || '')}" placeholder="https://demo.ejemplo.com">
                <button type="button" class="os-btn os-btn-ghost os-btn-sm pf-test-url" data-test-input="pf-demo" title="Abrir enlace">${icon('external', 12)}</button>
              </div>
            </div>
            <div class="os-field">
              <label>${icon('globe', 12)} Sitio web</label>
              <div class="pf-link-field">
                <input class="os-input" id="pf-url" value="${esc(p?.project_url || '')}" placeholder="https://proyecto.com">
                <button type="button" class="os-btn os-btn-ghost os-btn-sm pf-test-url" data-test-input="pf-url" title="Abrir enlace">${icon('external', 12)}</button>
              </div>
            </div>
            <div class="os-field">
              <label>${icon('github', 12)} Repositorio GitHub</label>
              <div class="pf-link-field">
                <input class="os-input" id="pf-gh" value="${esc(p?.github_url || '')}" placeholder="https://github.com/…">
                <button type="button" class="os-btn os-btn-ghost os-btn-sm pf-test-url" data-test-input="pf-gh" title="Abrir enlace">${icon('external', 12)}</button>
              </div>
            </div>
          </div>

          <!-- Markdown Case Study Studio -->
          <div class="os-field">
            <div class="pf-md-head">
              <label style="margin:0;">Caso de estudio (Markdown)</label>
              <div class="pf-md-modes">
                <button type="button" class="pf-mode-btn is-active" data-md-mode="write">Escribir</button>
                <button type="button" class="pf-mode-btn" data-md-mode="split">Dividido</button>
                <button type="button" class="pf-mode-btn" data-md-mode="preview">Vista previa</button>
              </div>
            </div>
            <div class="pf-md-toolbar">
              <button type="button" class="pf-tb-btn" data-md-act="h2" title="Título H2">H2</button>
              <button type="button" class="pf-tb-btn" data-md-act="h3" title="Subtítulo H3">H3</button>
              <button type="button" class="pf-tb-btn" data-md-act="bold" title="Negrita"><strong>B</strong></button>
              <button type="button" class="pf-tb-btn" data-md-act="italic" title="Cursiva"><em>I</em></button>
              <button type="button" class="pf-tb-btn" data-md-act="list" title="Lista">${icon('list', 13)}</button>
              <button type="button" class="pf-tb-btn" data-md-act="quote" title="Cita destacada">${icon('quote', 13)}</button>
              <button type="button" class="pf-tb-btn" data-md-act="code" title="Código">${icon('code', 13)}</button>
              <button type="button" class="pf-tb-btn" data-md-act="link" title="Insertar enlace">${icon('external', 13)}</button>
              <span class="pf-tb-sep"></span>
              <button type="button" class="pf-tb-btn is-accent" id="pf-md-upload-img" title="Subir imagen a R2 e insertar">${icon('image', 13)} Insertar imagen</button>
              <button type="button" class="pf-tb-btn" id="pf-md-template" title="Insertar estructura recomendada">${icon('sparkles', 13)} Plantilla</button>
            </div>
            <div class="pf-md-workspace mode-write" id="pf-md-workspace">
              <textarea class="os-textarea pf-md-textarea" id="pf-content" rows="9" placeholder="Contá el contexto, el proceso, capturas y resultados del proyecto usando Markdown…">${esc(p?.content || '')}</textarea>
              <div class="pf-md-preview" id="pf-md-preview"></div>
            </div>
            <div class="pf-md-foot">
              <span id="pf-md-stats">0 palabras · 1 min de lectura</span>
              <span>Podés subir múltiples capturas dentro del caso de estudio</span>
            </div>
          </div>

          <!-- Publish options -->
          <div class="pf-publish-bar">
            <label class="pf-switch-card">
              <input type="checkbox" id="pf-feat" ${p?.featured ? 'checked' : ''}>
              <span>
                <strong>Destacado en inicio</strong>
                <small>Aparece con prioridad e insignia en la página principal</small>
              </span>
            </label>
            <label class="pf-switch-card">
              <input type="checkbox" id="pf-vis" ${p ? (p.is_visible !== false ? 'checked' : '') : 'checked'}>
              <span>
                <strong>Visible en el sitio público</strong>
                <small>Desactivalo si querés guardarlo como borrador privado</small>
              </span>
            </label>
          </div>
        </div>
      `,
      confirmText: p ? 'Guardar cambios' : 'Publicar trabajo',
      onOpen: () => {
        const titleEl = document.getElementById('pf-title');
        const catEl = document.getElementById('pf-cat');
        const descEl = document.getElementById('pf-desc');
        const imgEl = document.getElementById('pf-img');
        const contentEl = document.getElementById('pf-content');
        const dropzone = document.getElementById('pf-dropzone');
        const coverPreview = document.getElementById('pf-cover-preview');
        const dropEmpty = document.getElementById('pf-dropzone-empty');
        const cropImgBtn = document.getElementById('pf-crop-img');
        const clearImgBtn = document.getElementById('pf-clear-img');
        const uploadProg = document.getElementById('pf-upload-progress');
        const tagsListEl = document.getElementById('pf-tags-list');
        const techInput = document.getElementById('pf-tech-input');
        const techSuggEl = document.getElementById('pf-tech-suggestions');
        const mdPreview = document.getElementById('pf-md-preview');
        const mdStats = document.getElementById('pf-md-stats');
        const mdWorkspace = document.getElementById('pf-md-workspace');

        function syncCover(url) {
          const clean = (url || '').trim();
          if (clean) {
            coverPreview.src = clean;
            coverPreview.style.display = '';
            dropEmpty.style.display = 'none';
            cropImgBtn.style.display = '';
            clearImgBtn.style.display = '';
            dropzone.classList.add('has-img');
          } else {
            coverPreview.removeAttribute('src');
            coverPreview.style.display = 'none';
            dropEmpty.style.display = '';
            cropImgBtn.style.display = 'none';
            clearImgBtn.style.display = 'none';
            dropzone.classList.remove('has-img');
          }
          syncLiveCard();
        }

        function syncLiveCard() {
          const titleVal = titleEl.value.trim() || 'Título del proyecto';
          const catVal = catEl.value.trim() || 'CATEGORÍA';
          const descVal = descEl.value.trim() || 'Acá se verá el resumen corto de tu trabajo en la grilla pública.';
          const imgVal = imgEl.value.trim();

          const thumbEl = document.getElementById('pf-live-thumb');
          thumbEl.innerHTML = imgVal
            ? `<img src="${esc(imgVal)}" alt="">`
            : `<span>Sin portada</span>`;
          document.getElementById('pf-live-cat').textContent = catVal;
          document.getElementById('pf-live-title').textContent = titleVal;
          document.getElementById('pf-live-desc').textContent = descVal;
          document.getElementById('pf-live-techs').innerHTML = techList
            .slice(0, 4)
            .map((t) => `<span class="pf-tech-chip">${esc(t)}</span>`)
            .join('');

          const len = descEl.value.trim().length;
          const counter = document.getElementById('pf-desc-counter');
          counter.textContent = `${len} caracteres${len > 180 ? ' (ideal ≤ 180)' : ''}`;
          counter.classList.toggle('is-warn', len > 180);
        }

        function renderTechChips() {
          tagsListEl.innerHTML = techList
            .map(
              (t, idx) =>
                `<span class="pf-tag-pill">${esc(t)}<button type="button" data-rm-tech="${idx}" aria-label="Quitar ${esc(t)}">×</button></span>`
            )
            .join('');
          tagsListEl.querySelectorAll('[data-rm-tech]').forEach((btn) => {
            btn.onclick = () => {
              techList.splice(Number(btn.dataset.rmTech), 1);
              renderTechChips();
              syncLiveCard();
            };
          });

          const lowerSet = new Set(techList.map((t) => t.toLowerCase()));
          const remaining = TECH_SUGGESTIONS.filter((s) => !lowerSet.has(s.toLowerCase())).slice(0, 10);
          techSuggEl.innerHTML = remaining
            .map((s) => `<button type="button" class="pf-sugg-chip" data-add-tech="${esc(s)}">+ ${esc(s)}</button>`)
            .join('');
          techSuggEl.querySelectorAll('[data-add-tech]').forEach((btn) => {
            btn.onclick = () => addTech(btn.dataset.addTech);
          });
        }

        function addTech(raw) {
          const items = String(raw || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          let changed = false;
          for (const item of items) {
            if (!techList.some((x) => x.toLowerCase() === item.toLowerCase())) {
              techList.push(item);
              changed = true;
            }
          }
          if (changed) {
            renderTechChips();
            syncLiveCard();
          }
        }

        async function uploadCoverToR2(file) {
          uploadProg.style.display = 'flex';
          try {
            const url = await uploadImageR2(file);
            imgEl.value = url;
            syncCover(url);
            toast('Portada subida a R2');
          } catch (err) {
            toast(err.message || 'Error al subir imagen', 'err');
            throw err;
          } finally {
            uploadProg.style.display = 'none';
          }
        }

        function handleCoverFile(file) {
          if (!file || !file.type.startsWith('image/')) {
            toast('Seleccioná un archivo de imagen válido', 'err');
            return;
          }
          openBannerCropper({
            file,
            onApply: uploadCoverToR2,
            onUseOriginal: uploadCoverToR2,
          });
        }

        // Upload, Crop & Drag/Drop & Paste
        cropImgBtn.onclick = (e) => {
          e.stopPropagation();
          const currentUrl = imgEl.value.trim();
          if (!currentUrl) return;
          openBannerCropper({
            src: currentUrl,
            onApply: uploadCoverToR2,
          });
        };
        document.getElementById('pf-upload').onclick = (e) => {
          e.stopPropagation();
          pickImage(handleCoverFile);
        };
        dropzone.onclick = (e) => {
          if (e.target.closest('button')) return;
          pickImage(handleCoverFile);
        };
        clearImgBtn.onclick = (e) => {
          e.stopPropagation();
          imgEl.value = '';
          syncCover('');
        };
        ['dragenter', 'dragover'].forEach((ev) => {
          dropzone.addEventListener(ev, (e) => {
            e.preventDefault();
            dropzone.classList.add('is-dragover');
          });
        });
        ['dragleave', 'drop'].forEach((ev) => {
          dropzone.addEventListener(ev, (e) => {
            e.preventDefault();
            dropzone.classList.remove('is-dragover');
          });
        });
        dropzone.addEventListener('drop', (e) => {
          const file = e.dataTransfer?.files?.[0];
          if (file) handleCoverFile(file);
        });
        document.getElementById('pf-studio-root').addEventListener('paste', (e) => {
          const items = e.clipboardData?.items || [];
          for (const item of items) {
            if (item.type && item.type.startsWith('image/')) {
              const file = item.getAsFile();
              if (!file) continue;
              e.preventDefault();
              if (document.activeElement === contentEl) {
                (async () => {
                  toast('Subiendo imagen pegada…');
                  try {
                    const url = await uploadImageR2(file);
                    insertAtCursor(contentEl, `\n![Captura del proyecto](${url})\n`);
                    toast('Imagen insertada en el caso de estudio');
                  } catch (err) {
                    toast(err.message || 'No se pudo subir la imagen', 'err');
                  }
                })();
              } else {
                handleCoverFile(file);
              }
              break;
            }
          }
        });

        // Tech input
        techInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            addTech(techInput.value);
            techInput.value = '';
          } else if (e.key === 'Backspace' && !techInput.value && techList.length) {
            techList.pop();
            renderTechChips();
            syncLiveCard();
          }
        });
        techInput.addEventListener('blur', () => {
          if (techInput.value.trim()) {
            addTech(techInput.value);
            techInput.value = '';
          }
        });
        document.getElementById('pf-tags-box').onclick = () => techInput.focus();

        // Category presets
        document.querySelectorAll('[data-cat-pick]').forEach((btn) => {
          btn.onclick = () => {
            catEl.value = btn.dataset.catPick;
            syncLiveCard();
          };
        });

        // Test URL buttons
        document.querySelectorAll('.pf-test-url').forEach((btn) => {
          btn.onclick = () => {
            const val = document.getElementById(btn.dataset.testInput)?.value.trim();
            if (!val) {
              toast('Ingresá una URL primero', 'err');
              return;
            }
            if (!isValidOptionalUrl(val)) {
              toast('La URL debe empezar con https://, http:// o /', 'err');
              return;
            }
            window.open(val, '_blank', 'noopener,noreferrer');
          };
        });

        // Markdown editor toolbar & live preview
        function syncMarkdown() {
          const text = contentEl.value;
          const { words, mins } = wordAndReadStats(text);
          mdStats.textContent = `${words} palabras · ${mins} min de lectura`;
          if (editorMode !== 'write') {
            mdPreview.innerHTML = renderMarkdownPreview(text);
          }
        }

        document.querySelectorAll('[data-md-mode]').forEach((btn) => {
          btn.onclick = () => {
            editorMode = btn.dataset.mdMode;
            document.querySelectorAll('[data-md-mode]').forEach((x) => x.classList.toggle('is-active', x === btn));
            mdWorkspace.className = `pf-md-workspace mode-${editorMode}`;
            syncMarkdown();
          };
        });

        document.querySelectorAll('[data-md-act]').forEach((btn) => {
          btn.onclick = () => {
            const act = btn.dataset.mdAct;
            if (act === 'h2') insertAtCursor(contentEl, '\n## ', '\n', 'Sección');
            else if (act === 'h3') insertAtCursor(contentEl, '\n### ', '\n', 'Subtítulo');
            else if (act === 'bold') insertAtCursor(contentEl, '**', '**', 'texto destacado');
            else if (act === 'italic') insertAtCursor(contentEl, '*', '*', 'texto en cursiva');
            else if (act === 'list') insertAtCursor(contentEl, '\n- ', '', 'Punto clave');
            else if (act === 'quote') insertAtCursor(contentEl, '\n> ', '\n', 'Cita o resultado destacado');
            else if (act === 'code') insertAtCursor(contentEl, '`', '`', 'código');
            else if (act === 'link') insertAtCursor(contentEl, '[', '](https://)', 'texto del enlace');
          };
        });

        document.getElementById('pf-md-upload-img').onclick = () =>
          pickImage(async (file) => {
            const btn = document.getElementById('pf-md-upload-img');
            await withLoading(
              btn,
              async () => {
                const url = await uploadImageR2(file);
                const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
                insertAtCursor(contentEl, `\n![${alt}](${url})\n`);
                toast('Imagen insertada en el caso de estudio');
              },
              'Subiendo…'
            );
          });

        document.getElementById('pf-md-template').onclick = () => {
          if (contentEl.value.trim() && !confirm('¿Agregar la plantilla al final del texto actual?')) return;
          contentEl.value = contentEl.value.trim()
            ? `${contentEl.value.trim()}\n\n${CASE_STUDY_TEMPLATE}`
            : CASE_STUDY_TEMPLATE;
          contentEl.dispatchEvent(new Event('input', { bubbles: true }));
          toast('Plantilla de caso de estudio insertada');
        };

        // Live sync bindings
        titleEl.oninput = syncLiveCard;
        catEl.oninput = syncLiveCard;
        descEl.oninput = syncLiveCard;
        imgEl.oninput = () => syncCover(imgEl.value);
        contentEl.oninput = syncMarkdown;

        renderTechChips();
        syncCover(imgEl.value);
        syncMarkdown();
      },
      onConfirm: async () => {
        const techInput = document.getElementById('pf-tech-input');
        if (techInput && techInput.value.trim()) {
          techInput.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((item) => {
              if (!techList.some((x) => x.toLowerCase() === item.toLowerCase())) techList.push(item);
            });
        }

        const payload = {
          title: document.getElementById('pf-title').value.trim(),
          category: document.getElementById('pf-cat').value.trim(),
          description: document.getElementById('pf-desc').value.trim(),
          technologies: techList,
          image_url: document.getElementById('pf-img').value.trim(),
          demo_url: document.getElementById('pf-demo').value.trim(),
          project_url: document.getElementById('pf-url').value.trim(),
          github_url: document.getElementById('pf-gh').value.trim(),
          content: document.getElementById('pf-content').value.trim(),
          featured: document.getElementById('pf-feat').checked,
          is_visible: document.getElementById('pf-vis').checked,
        };

        if (!payload.title || !payload.description) {
          toast('Título y resumen corto son obligatorios', 'err');
          return false;
        }
        for (const [label, val] of [
          ['Portada', payload.image_url],
          ['Demo URL', payload.demo_url],
          ['Sitio URL', payload.project_url],
          ['GitHub URL', payload.github_url],
        ]) {
          if (!isValidOptionalUrl(val)) {
            toast(`${label} no es una URL válida (usá https://… o /…)`, 'err');
            return false;
          }
        }

        if (p) payload.id = p.id;
        await api(p ? '/api/update-project' : '/api/create-project', { method: p ? 'PUT' : 'POST', body: payload });
        toast(p ? 'Trabajo actualizado' : 'Trabajo creado');
        await load();
        return true;
      },
    });
  }

  document.getElementById('btn-new-proj').onclick = () => openProjectForm();
  await load();
}

// ─── Brand Works ──────────────────────────────────────────────────────────────

const KNOWN_BRANDS = ['Club Don Bosco', 'TCL', 'Wampa', 'ZenFit', 'Puma', 'Patagonia'];

const BRAND_LOGOS = {
  'Club Don Bosco': '/imag/brands/club-don-bosco.png',
  TCL: '/imag/brands/tcl.svg',
  Wampa: '/imag/brands/wampa.png',
  ZenFit: '/imag/brands/zenfit.png',
  Puma: '/imag/brands/puma.svg',
  Patagonia: '/imag/brands/patagonia.png',
};

const BRAND_TAG_PRESETS = [
  'DISEÑO · DESARROLLO',
  'PLATAFORMA WEB · DISEÑO',
  'PRODUCTO · UX/UI',
  'DISEÑO · CONTENIDO',
  'CONTENIDO · MARCA',
  'DISEÑO · MARCA',
];

function isBrandWorkDraft(b) {
  const txt = `${b?.title || ''} ${b?.description || ''}`;
  return /\[(?:COMPLETAR|TÍTULO)/i.test(txt);
}

export async function renderBrandsView(container, topbarRight, openModal) {
  const viewToken = getViewToken();
  let cache = [];
  let activeBrand = 'all';
  let searchQuery = '';

  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-brand">${icon('plus', 14)} Nuevo trabajo</button>`;

  function render() {
    if (!isViewActive(viewToken)) return;
    const allBrands = Array.from(new Set([...KNOWN_BRANDS, ...cache.map((b) => b.brand).filter(Boolean)]));
    const countsByBrand = new Map();
    for (const b of cache) {
      countsByBrand.set(b.brand, (countsByBrand.get(b.brand) || 0) + 1);
    }
    const draftsCount = cache.filter(isBrandWorkDraft).length;

    const q = searchQuery.trim().toLowerCase();
    const filtered = cache.filter((b) => {
      if (activeBrand !== 'all' && b.brand !== activeBrand) return false;
      if (q) {
        const hay = `${b.brand} ${b.title} ${b.tag || ''} ${b.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    container.innerHTML = `
      <div class="pf-shell">
        <div class="pf-header">
          <div>
            <h2 class="pf-title">Trabajos por Marca (${cache.length})</h2>
            <p class="pf-subtitle">Se muestran al hacer clic en cada logo de <strong>Marcas con las que trabajé</strong> en la página inicial.${draftsCount ? ` <span class="os-pill os-pill--warn" style="margin-left:6px;">${draftsCount} por completar</span>` : ''}</p>
          </div>
        </div>

        <div class="bw-brand-pills">
          <button type="button" class="bw-brand-pill ${activeBrand === 'all' ? 'is-active' : ''}" data-bw-filter="all">
            <span>Todas</span>
            <span class="bw-pill-count">${cache.length}</span>
          </button>
          ${allBrands
            .map((name) => {
              const logo = BRAND_LOGOS[name];
              const count = countsByBrand.get(name) || 0;
              return `
                <button type="button" class="bw-brand-pill ${activeBrand === name ? 'is-active' : ''}" data-bw-filter="${esc(name)}">
                  ${logo ? `<img src="${esc(logo)}" alt="" class="bw-pill-logo">` : ''}
                  <span>${esc(name)}</span>
                  <span class="bw-pill-count">${count}</span>
                </button>`;
            })
            .join('')}
        </div>

        <div class="pf-toolbar" style="margin-bottom:14px;">
          <div class="pf-search-wrap">
            ${icon('search', 14)}
            <input type="search" class="os-input pf-search-input" id="bw-search" value="${esc(searchQuery)}" placeholder="Buscar trabajo por marca, título o rol…">
          </div>
          ${
            activeBrand !== 'all'
              ? `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="bw-add-for-brand">${icon('plus', 13)} Agregar a ${esc(activeBrand)}</button>`
              : ''
          }
        </div>

        ${
          filtered.length
            ? `<div class="bw-grid">
                ${filtered
                  .map((b) => {
                    const logo = BRAND_LOGOS[b.brand];
                    const draft = isBrandWorkDraft(b);
                    return `
                      <article class="bw-card ${draft ? 'is-draft' : ''}">
                        <div class="bw-card-head">
                          <div class="bw-card-brand">
                            ${logo ? `<img src="${esc(logo)}" alt="${esc(b.brand)}" class="bw-card-logo">` : ''}
                            <span class="os-pill os-pill--accent">${esc(b.brand)}</span>
                            ${draft ? `<span class="os-pill os-pill--warn">Por completar</span>` : ''}
                          </div>
                          ${b.tag ? `<span class="bw-card-tag">${esc(b.tag)}</span>` : ''}
                        </div>
                        <h3 class="bw-card-title">${esc(b.title)}</h3>
                        <p class="bw-card-desc">${esc(b.description || '')}</p>
                        ${
                          b.url
                            ? `<a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer" class="bw-card-link">${icon('external', 12)} ${esc(b.url)}</a>`
                            : ''
                        }
                        <div class="bw-card-foot">
                          <button type="button" class="os-btn os-btn-sm" data-b-dup="${b.id}">Duplicar</button>
                          <button type="button" class="os-btn os-btn-accent os-btn-sm" data-b-edit="${b.id}">Editar</button>
                          <button type="button" class="os-btn os-btn-danger os-btn-sm" data-b-del="${b.id}" title="Eliminar">${icon('trash', 13)}</button>
                        </div>
                      </article>`;
                  })
                  .join('')}
              </div>`
            : `<div class="pf-empty">
                <div class="pf-empty-ico">${icon('briefcase', 24)}</div>
                <h3>Sin trabajos en esta selección</h3>
                <p>Agregá un nuevo trabajo realizado para esta marca y aparecerá al instante en la home.</p>
                <button type="button" class="os-btn os-btn-accent os-btn-sm" id="bw-empty-new">${icon('plus', 14)} Crear trabajo</button>
              </div>`
        }
      </div>
    `;

    container.querySelectorAll('[data-bw-filter]').forEach((btn) => {
      btn.onclick = () => {
        activeBrand = btn.dataset.bwFilter;
        render();
      };
    });

    const bwSearch = document.getElementById('bw-search');
    if (bwSearch) {
      bwSearch.oninput = (e) => {
        searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = document.getElementById('bw-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      };
    }

    document.getElementById('bw-add-for-brand')?.addEventListener('click', () => openBrandForm(null, activeBrand));
    document.getElementById('bw-empty-new')?.addEventListener('click', () => openBrandForm(null, activeBrand !== 'all' ? activeBrand : null));

    container.querySelectorAll('[data-b-edit]').forEach((btn) => {
      btn.onclick = () => openBrandForm(cache.find((x) => x.id === Number(btn.dataset.bEdit)));
    });

    container.querySelectorAll('[data-b-dup]').forEach((btn) => {
      btn.onclick = () => {
        const item = cache.find((x) => x.id === Number(btn.dataset.bDup));
        if (!item) return;
        withLoading(btn, async () => {
          await api('/api/create-brand-work', {
            method: 'POST',
            body: {
              brand: item.brand,
              tag: item.tag || 'DISEÑO · DESARROLLO',
              title: `${item.title} (copia)`,
              description: item.description,
              url: item.url || null,
            },
          });
          invalidateApiCache('/api/get-brand-works');
          toast('Trabajo duplicado');
          await load();
        });
      };
    });

    container.querySelectorAll('[data-b-del]').forEach((btn) => {
      btn.onclick = () => {
        const item = cache.find((x) => x.id === Number(btn.dataset.bDel));
        if (!confirm(`¿Eliminar "${item?.title || 'este trabajo de marca'}"?`)) return;
        withLoading(btn, async () => {
          await api('/api/delete-brand-work', { method: 'DELETE', body: { id: Number(btn.dataset.bDel) } });
          invalidateApiCache('/api/get-brand-works');
          toast('Trabajo eliminado');
          await load();
        });
      };
    });
  }

  async function load() {
    if (!cache.length) container.innerHTML = renderSkeleton('list');
    const res = await api('/api/get-brand-works');
    cache = res.works || res.brand_works || [];
    render();
  }

  function openBrandForm(b = null, presetBrand = null) {
    const initialBrand = b?.brand || presetBrand || KNOWN_BRANDS[0];
    const brandOptions = Array.from(new Set([...KNOWN_BRANDS, ...cache.map((x) => x.brand).filter(Boolean), ...(initialBrand ? [initialBrand] : [])]));

    openModal({
      title: b ? 'Editar trabajo de marca' : 'Nuevo trabajo de marca',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Marca *</label>
            <select class="os-input" id="bf-brand">
              ${brandOptions.map((name) => `<option value="${esc(name)}" ${initialBrand === name ? 'selected' : ''}>${esc(name)}</option>`).join('')}
              <option value="__custom__">+ Otra marca personalizada…</option>
            </select>
            <input class="os-input" id="bf-brand-custom" style="display:none;margin-top:6px;" placeholder="Nombre de la marca">
          </div>
          <div class="os-field">
            <label>Etiqueta / Rol</label>
            <input class="os-input" id="bf-tag" value="${esc(b?.tag || 'DISEÑO · DESARROLLO')}" placeholder="Ej: DISEÑO · CONTENIDO">
          </div>
        </div>
        <div class="pf-chip-suggestions" style="margin:-6px 0 12px;">
          ${BRAND_TAG_PRESETS.map((t) => `<button type="button" class="pf-sugg-chip" data-bw-tag="${esc(t)}">${esc(t)}</button>`).join('')}
        </div>
        <div class="os-field"><label>Título *</label><input class="os-input" id="bf-title" value="${esc(b?.title || '')}" placeholder="Ej: Plataforma web institucional"></div>
        <div class="os-field"><label>Descripción *</label><textarea class="os-textarea" id="bf-desc" rows="3" placeholder="Describí el trabajo realizado y el resultado…">${esc(b?.description || '')}</textarea></div>
        <div class="os-field"><label>Link externo (opcional)</label><input class="os-input" id="bf-link" value="${esc(b?.url || '')}" placeholder="https://…"></div>

        <div class="bw-preview-box">
          <div class="pf-section-lbl" style="margin-bottom:6px;">Vista previa en la página inicial</div>
          <div class="bw-preview-card">
            <div class="bw-preview-tag" id="bf-prev-tag"></div>
            <div class="bw-preview-title" id="bf-prev-title"></div>
            <div class="bw-preview-desc" id="bf-prev-desc"></div>
          </div>
        </div>
      `,
      confirmText: b ? 'Guardar cambios' : 'Crear trabajo',
      onOpen: () => {
        const sel = document.getElementById('bf-brand');
        const customIn = document.getElementById('bf-brand-custom');
        const tagIn = document.getElementById('bf-tag');
        const titleIn = document.getElementById('bf-title');
        const descIn = document.getElementById('bf-desc');

        const syncPrev = () => {
          document.getElementById('bf-prev-tag').textContent = tagIn.value.trim() || 'DISEÑO · DESARROLLO';
          document.getElementById('bf-prev-title').textContent = titleIn.value.trim() || 'Título del trabajo';
          document.getElementById('bf-prev-desc').textContent = descIn.value.trim() || 'Descripción del trabajo realizado para la marca.';
        };

        sel.onchange = () => {
          const isCustom = sel.value === '__custom__';
          customIn.style.display = isCustom ? '' : 'none';
          if (isCustom) customIn.focus();
        };

        document.querySelectorAll('[data-bw-tag]').forEach((btn) => {
          btn.onclick = () => {
            tagIn.value = btn.dataset.bwTag;
            syncPrev();
          };
        });

        tagIn.oninput = syncPrev;
        titleIn.oninput = syncPrev;
        descIn.oninput = syncPrev;
        syncPrev();
      },
      onConfirm: async () => {
        const selVal = document.getElementById('bf-brand').value;
        const brandVal = selVal === '__custom__' ? document.getElementById('bf-brand-custom').value.trim() : selVal.trim();
        const urlVal = document.getElementById('bf-link').value.trim();
        if (!isValidOptionalUrl(urlVal)) {
          toast('El link externo debe empezar con https://, http:// o /', 'err');
          return false;
        }
        const payload = {
          brand: brandVal,
          tag: document.getElementById('bf-tag').value.trim() || 'DISEÑO · DESARROLLO',
          title: document.getElementById('bf-title').value.trim(),
          description: document.getElementById('bf-desc').value.trim(),
          url: urlVal || null,
        };
        if (!payload.brand || !payload.title || !payload.description) {
          toast('Marca, título y descripción son obligatorios', 'err');
          return false;
        }
        if (b) payload.id = b.id;
        await api(b ? '/api/update-brand-work' : '/api/create-brand-work', { method: b ? 'PUT' : 'POST', body: payload });
        invalidateApiCache('/api/get-brand-works');
        toast(b ? 'Trabajo actualizado' : 'Trabajo creado');
        await load();
        return true;
      },
    });
  }

  document.getElementById('btn-new-brand').onclick = () => openBrandForm(null, activeBrand !== 'all' ? activeBrand : null);
  await load();
}

// ─── Blog Posts ───────────────────────────────────────────────────────────────

export async function renderPostsView(container, topbarRight, openModal) {
  const viewToken = getViewToken();
  let cache = [];
  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-post">+ Nuevo artículo</button>`;

  async function load() {
    const [{ posts }, commData] = await Promise.all([
      api('/api/get-posts?include_hidden=true'),
      api('/api/admin/blog-comments').catch(() => ({ comments: [] })),
    ]);
    if (!isViewActive(viewToken)) return;
    cache = posts || [];
    const comments = commData.comments || [];

    container.innerHTML = `
      <h2 style="margin:0 0 6px;font-size:19px;">Artículos del Blog (${cache.length})</h2>
      <p style="margin:0 0 16px;font-size:12.5px;color:var(--os-text-3);">Tip: también podés redactar en el editor estilo Notion (Mis Notas) y usar <strong>Publicar al Blog</strong> en un clic.</p>
      ${
        cache.length
          ? cache
              .map(
                (p) => `
              <div class="os-list-row ${p.is_visible === false ? 'is-hidden' : ''}">
                <div style="min-width:0;flex:1;">
                  <div style="font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    ${esc(p.title)}
                    ${p.is_visible === false ? `<span class="os-pill os-pill--warn">Oculto</span>` : `<span class="os-pill os-pill--accent">Publicado</span>`}
                  </div>
                  <div style="font-size:12px;color:var(--os-text-3);margin-top:2px;">${fmtDate(p.created_at)} · ${esc(p.author || 'Agustín Stoppello')}</div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="os-btn os-btn-sm" data-post-vis="${p.id}" data-next="${p.is_visible === false ? '1' : '0'}">${p.is_visible === false ? 'Publicar' : 'Ocultar'}</button>
                  <button type="button" class="os-btn os-btn-sm" data-post-edit="${p.id}">Editar</button>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" data-post-del="${p.id}">Borrar</button>
                </div>
              </div>`
              )
              .join('')
          : `<p style="color:var(--os-text-3);">No hay artículos todavía.</p>`
      }

      <div class="os-card" style="margin-top:24px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
          <div>
            <h3 style="margin:0;font-size:15.5px;">Moderación de Comentarios (${comments.length})</h3>
            <span style="font-size:12px;color:var(--os-text-3);">Filtro automático activo: bloquea teléfonos, correos y groserías en múltiples idiomas.</span>
          </div>
        </div>
        ${
          comments.length
            ? comments
                .map(
                  (c) => `
                <div class="os-list-row" style="margin-bottom:8px;align-items:flex-start;">
                  <div style="flex:1;min-width:0;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                      <strong style="font-size:13.5px;">${esc(c.full_name)}</strong>
                      <span class="os-pill os-pill--purple">${esc(c.alias_tag || '@lector')}</span>
                      ${c.is_admin ? `<span class="os-pill os-pill--accent">Admin</span>` : ''}
                      <span class="os-pill">${c.target_type === 'project' ? 'Proyecto' : 'Blog'}</span>
                      <span class="os-pill">${esc(c.kind || 'general')}</span>
                      <span style="font-size:11.5px;color:var(--os-text-3);">en <strong>${esc(c.post_title || `#${c.post_id}`)}</strong> · ${fmtDateTime(c.created_at)}</span>
                    </div>
                    <div style="font-size:13px;color:var(--os-text-2);white-space:pre-wrap;line-height:1.5;">${esc(c.content)}</div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
                    <button type="button" class="os-btn os-btn-sm" data-adm-like="${c.id}" title="Dar Me gusta">♥ ${c.likes_count || 0}</button>
                    <button type="button" class="os-btn os-btn-accent os-btn-sm" data-adm-reply="${c.id}" data-adm-post="${c.post_id}" data-adm-type="${esc(c.target_type || 'post')}">Responder</button>
                    <button type="button" class="os-btn os-btn-danger os-btn-sm" data-adm-del="${c.id}">Borrar</button>
                  </div>
                </div>`
                )
                .join('')
            : `<p style="color:var(--os-text-3);font-size:13px;margin:0;">Todavía no hay comentarios en los artículos ni proyectos.</p>`
        }
      </div>
    `;

    container.querySelectorAll('[data-adm-like]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          await api('/api/blog/comment-like', { method: 'POST', body: { comment_id: Number(b.dataset.admLike) } });
          toast('Me gusta actualizado');
          await load();
        });
    });

    container.querySelectorAll('[data-adm-reply]').forEach((b) => {
      b.onclick = () => {
        const parentId = Number(b.dataset.admReply);
        const postId = Number(b.dataset.admPost);
        const targetType = b.dataset.admType || 'post';
        openModal({
          title: 'Responder comentario como Admin',
          body: `
            <div class="os-field">
              <label>Tu respuesta (se publicará con insignia Admin)</label>
              <textarea class="os-textarea" id="adm-reply-txt" rows="4" placeholder="Escribí tu respuesta…"></textarea>
            </div>
          `,
          confirmText: 'Publicar respuesta',
          onConfirm: async () => {
            const content = document.getElementById('adm-reply-txt').value.trim();
            if (!content) { toast('Escribí una respuesta', 'err'); return false; }
            await api('/api/blog/comments', {
              method: 'POST',
              body: { post_id: postId, type: targetType, parent_id: parentId, kind: 'general', content },
            });
            toast('Respuesta publicada');
            await load();
            return true;
          },
        });
      };
    });

    container.querySelectorAll('[data-adm-del]').forEach((b) => {
      b.onclick = () => {
        if (!confirm('¿Eliminar permanentemente este comentario?')) return;
        withLoading(b, async () => {
          await api(`/api/blog/comments/${b.dataset.admDel}`, { method: 'DELETE' });
          toast('Comentario eliminado');
          await load();
        });
      };
    });

    container.querySelectorAll('[data-post-vis]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/toggle-post-visibility', {
          method: 'PATCH',
          body: { id: Number(b.dataset.postVis), is_visible: b.dataset.next === '1' },
        });
        toast('Visibilidad actualizada');
        load();
      };
    });
    container.querySelectorAll('[data-post-edit]').forEach((b) => {
      b.onclick = () => openPostForm(cache.find((x) => x.id === Number(b.dataset.postEdit)));
    });
    container.querySelectorAll('[data-post-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('¿Eliminar este artículo?')) return;
        await api('/api/delete-post', { method: 'DELETE', body: { id: Number(b.dataset.postDel) } });
        toast('Artículo eliminado');
        load();
      };
    });
  }

  function openPostForm(p = null) {
    openModal({
      title: p ? 'Editar artículo' : 'Nuevo artículo del Blog',
      wide: true,
      body: `
        <div class="os-field"><label>Título *</label><input class="os-input" id="bo-title" value="${esc(p?.title || '')}"></div>
        <div class="os-grid-2">
          <div class="os-field"><label>Autor</label><input class="os-input" id="bo-author" value="${esc(p?.author || 'Agustín Stoppello')}"></div>
          <div class="os-field"><label>Tags (coma)</label><input class="os-input" id="bo-tags" value="${esc((p?.tags || []).join(', '))}"></div>
        </div>
        <div class="os-field">
          <label>Portada (URL o subir)</label>
          <div style="display:flex;gap:6px;">
            <input class="os-input" id="bo-cover" value="${esc(p?.cover_url || '')}">
            <button type="button" class="os-btn os-btn-sm" id="bo-upload">${icon('upload', 13)} Subir</button>
          </div>
        </div>
        <div class="os-field"><label>Resumen</label><textarea class="os-textarea" id="bo-summary" rows="2">${esc(p?.summary || '')}</textarea></div>
        <div class="os-field"><label>Contenido (Markdown) *</label><textarea class="os-textarea" id="bo-content" rows="10">${esc(p?.content || '')}</textarea></div>
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="bo-vis" ${p ? (p.is_visible !== false ? 'checked' : '') : 'checked'}> Visible en el blog público</label>
      `,
      confirmText: p ? 'Guardar cambios' : 'Publicar',
      onOpen: () => {
        document.getElementById('bo-upload').onclick = () =>
          pickImage(async (file) => {
            const url = await uploadImageR2(file);
            document.getElementById('bo-cover').value = url;
            toast('Portada subida');
          });
      },
      onConfirm: async () => {
        const payload = {
          title: document.getElementById('bo-title').value.trim(),
          author: document.getElementById('bo-author').value.trim() || 'Agustín Stoppello',
          tags: document.getElementById('bo-tags').value,
          cover_url: document.getElementById('bo-cover').value.trim(),
          summary: document.getElementById('bo-summary').value.trim(),
          content: document.getElementById('bo-content').value.trim(),
          is_visible: document.getElementById('bo-vis').checked,
        };
        if (!payload.title || !payload.content) {
          toast('Título y contenido son obligatorios', 'err');
          return false;
        }
        if (p) payload.id = p.id;
        await api(p ? '/api/update-post' : '/api/create-post', { method: p ? 'PUT' : 'POST', body: payload });
        toast('Artículo guardado');
        load();
        return true;
      },
    });
  }

  document.getElementById('btn-new-post').onclick = () => openPostForm();
  await load();
}

// ─── Site Analytics Studio ────────────────────────────────────────────────────

function fmtDayShortAr(dayStr) {
  if (!dayStr) return '';
  const d = new Date(`${dayStr}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayStr;
  return d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: 'numeric',
    month: 'short',
  });
}

function fmtDayLongAr(dayStr) {
  if (!dayStr) return '';
  const d = new Date(`${dayStr}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayStr;
  return d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function renderDeltaBadge(pct, suffix = '') {
  const n = Number(pct || 0);
  const cls = n > 0 ? 'an-delta--up' : n < 0 ? 'an-delta--down' : 'an-delta--flat';
  const arrow = n > 0 ? '▲' : n < 0 ? '▼' : '•';
  const sign = n > 0 ? '+' : '';
  return `<span class="an-delta ${cls}">${arrow} ${sign}${n}%${suffix ? ` ${esc(suffix)}` : ''}</span>`;
}

function classifyReferrer(raw) {
  const val = String(raw || '').trim();
  if (!val || val.toLowerCase() === 'direct' || val.toLowerCase() === 'directo') {
    return { name: 'Acceso Directo', host: 'URL directa / marcador', pill: '', raw: '' };
  }
  let host = val;
  let path = '';
  try {
    const u = new URL(val.startsWith('http') ? val : `https://${val}`);
    host = u.hostname.replace(/^www\./i, '');
    path = u.pathname && u.pathname !== '/' ? u.pathname : '';
  } catch {}
  const h = host.toLowerCase();
  if (h.includes('google.')) return { name: 'Google', host, pill: 'os-pill--blue', raw: val };
  if (h.includes('instagram.') || h === 'l.instagram.com') return { name: 'Instagram', host, pill: 'os-pill--purple', raw: val };
  if (h.includes('linkedin.') || h === 'lnkd.in') return { name: 'LinkedIn', host, pill: 'os-pill--blue', raw: val };
  if (h.includes('github.')) return { name: 'GitHub', host, pill: 'os-pill--accent', raw: val };
  if (h.includes('twitter.') || h === 't.co' || h === 'x.com') return { name: 'X / Twitter', host, pill: '', raw: val };
  if (h.includes('whatsapp.') || h.includes('wa.me')) return { name: 'WhatsApp', host, pill: 'os-pill--accent', raw: val };
  if (h.includes('facebook.') || h.includes('fb.')) return { name: 'Facebook', host, pill: 'os-pill--blue', raw: val };
  if (h.includes('youtube.') || h === 'youtu.be') return { name: 'YouTube', host, pill: 'os-pill--danger', raw: val };
  if (h.includes('tiktok.')) return { name: 'TikTok', host, pill: 'os-pill--purple', raw: val };
  if (h.includes('agustincode.smartechs.dev') || h.includes('smartechs.')) return { name: 'Interno (Sitio)', host: host + path, pill: '', raw: val };
  return { name: host, host: host + path, pill: 'os-pill--purple', raw: val };
}

function buildInteractiveChartMarkup(daily, mode = 'both') {
  if (!daily || !daily.length) {
    return `<p style="color:var(--os-text-3);font-size:13px;margin:10px 0;">Sin datos diarios en este período.</p>`;
  }

  const w = 780;
  const h = 220;
  const padL = 36;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const views = daily.map((d) => Number(d.pageviews || 0));
  const sessions = daily.map((d) => Number(d.sessions || 0));
  const activeVals = mode === 'sessions' ? sessions : mode === 'views' ? views : [...views, ...sessions];
  const maxVal = Math.max(4, ...activeVals);

  const xAt = (i) => (daily.length === 1 ? padL + plotW / 2 : padL + (i / (daily.length - 1)) * plotW);
  const yAt = (v) => padT + plotH - (v / maxVal) * plotH;

  const viewPts = views.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const sessPts = sessions.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const areaSource = mode === 'sessions' ? sessPts : viewPts;
  const areaPts = `${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${areaSource} ${xAt(daily.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)}`;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = (padT + plotH * (1 - f)).toFixed(1);
      const label = Math.round(maxVal * f);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 3" />
              <text x="${padL - 8}" y="${Number(y) + 3}" text-anchor="end" fill="#6c6c75" font-size="10">${label}</text>`;
    })
    .join('');

  const stepLabel = Math.max(1, Math.ceil(daily.length / 7));
  const xLabels = daily
    .map((d, i) => {
      if (i % stepLabel !== 0 && i !== daily.length - 1) return '';
      const short = fmtDayShortAr(d.day);
      return `<text x="${xAt(i).toFixed(1)}" y="${h - 7}" text-anchor="middle" fill="#7c7c88" font-size="10">${esc(short)}</text>`;
    })
    .join('');

  const dots = daily
    .map((d, i) => {
      const primaryY = mode === 'sessions' ? yAt(sessions[i]) : yAt(views[i]);
      const col = mode === 'sessions' ? '#60a5fa' : '#c8f31d';
      return `<circle class="an-dot" data-idx="${i}" cx="${xAt(i).toFixed(1)}" cy="${primaryY.toFixed(1)}" r="3.4" fill="${col}" style="cursor:pointer;" />`;
    })
    .join('');

  return `
    <div class="an-chart-shell" id="an-chart-shell">
      <div class="an-chart-tooltip" id="an-chart-tooltip"></div>
      <div class="dash-chart-wrap" style="overflow-x:auto;">
        <svg id="an-chart-svg" viewBox="0 0 ${w} ${h}" style="width:100%;min-width:420px;height:auto;display:block;cursor:crosshair;">
          <defs>
            <linearGradient id="an-area-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${mode === 'sessions' ? '#60a5fa' : '#c8f31d'}" stop-opacity="0.32" />
              <stop offset="100%" stop-color="${mode === 'sessions' ? '#60a5fa' : '#c8f31d'}" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${gridLines}
          <polygon points="${areaPts}" fill="url(#an-area-grad)" />
          ${mode !== 'views' ? `<polyline points="${sessPts}" fill="none" stroke="#60a5fa" stroke-width="2" stroke-dasharray="${mode === 'both' ? '4 3' : 'none'}" stroke-linecap="round" stroke-linejoin="round" />` : ''}
          ${mode !== 'sessions' ? `<polyline points="${viewPts}" fill="none" stroke="#c8f31d" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />` : ''}
          <rect id="an-brush-rect" x="0" y="${padT}" width="0" height="${plotH}" rx="4" fill="rgba(200,243,29,0.18)" stroke="rgba(200,243,29,0.75)" stroke-width="1.2" style="display:none;pointer-events:none;" />
          <line id="an-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="rgba(200,243,29,0.45)" stroke-width="1.2" stroke-dasharray="3 3" style="display:none;" />
          <circle id="an-active-ring" cx="0" cy="0" r="7.5" fill="rgba(200,243,29,0.22)" stroke="#c8f31d" stroke-width="2" style="display:none;pointer-events:none;" />
          ${dots}
          ${xLabels}
        </svg>
      </div>
    </div>`;
}

export async function renderAnalyticsView(container, topbarRight) {
  const viewToken = getViewToken();
  let days = 30;
  let chartMode = 'both';
  let selectedDay = null;
  let customRange = null; // { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }
  let communityCache = null;
  let hasRenderedOnce = false;
  let loadSeq = 0;
  const analyticsCache = new Map();
  const dayDetailCache = new Map();

  topbarRight.innerHTML = `
    <select class="gtask-filter-select" id="an-days" title="Período de análisis">
      <option value="7">Últimos 7 días (vs sem. ant.)</option>
      <option value="30" selected>Últimos 30 días (vs mes ant.)</option>
      <option value="90">Últimos 90 días (vs trim. ant.)</option>
      <option value="365">Último año (vs año ant.)</option>
    </select>
    <button type="button" class="os-btn os-btn-danger os-btn-sm os-btn-pill" id="an-reset">${icon('trash', 14)} Reiniciar</button>
  `;

  function fmtDur(sec) {
    const s = Number(sec || 0);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  function periodLabel(activeDays) {
    if (customRange) return `vs ${activeDays}d ant.`;
    if (days === 7) return 'vs 7d ant.';
    if (days === 30) return 'vs 30d ant.';
    if (days === 90) return 'vs 90d ant.';
    return 'vs año ant.';
  }

  async function inspectDay(dayStr) {
    selectedDay = dayStr;
    const panel = document.getElementById('an-day-inspector');
    if (!panel) return;
    panel.style.display = 'block';
    const cached = dayDetailCache.get(dayStr);
    if (!cached) {
      panel.innerHTML = `<div style="font-size:13px;color:var(--os-text-3);">Cargando detalle de ${esc(fmtDayLongAr(dayStr))}…</div>`;
    }
    try {
      const det = cached || (await api(`/api/analytics?day=${encodeURIComponent(dayStr)}`));
      dayDetailCache.set(dayStr, det);
      const ds = det.summary || {};
      const dayPages = det.topPages || [];
      const dayRefs = det.referrers || [];
      const dayDevs = det.devices || [];

      panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-size:11.5px;color:var(--os-accent);font-weight:700;text-transform:capitalize;">Detalle del día · ${esc(fmtDayLongAr(dayStr))}</div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:6px;">
              <strong style="font-size:15px;">${ds.pageviews || 0} visitas</strong>
              ${renderDeltaBadge(ds.pageviewsDeltaPct, 'vs día ant.')}
              <strong style="font-size:15px;">${ds.uniqueSessions || 0} sesiones</strong>
              ${renderDeltaBadge(ds.sessionsDeltaPct, 'vs día ant.')}
              <span class="os-pill">Tiempo prom: ${fmtDur(ds.avgDurationSec)}</span>
            </div>
          </div>
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="an-close-day">Cerrar ×</button>
        </div>
        <div class="an-day-inspector-grid">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--os-text-2);margin-bottom:6px;">De dónde ingresaron ese día</div>
            ${
              dayRefs.length
                ? dayRefs
                    .map((r) => {
                      const info = classifyReferrer(r.referrer);
                      return `<div class="dash-event-row" style="padding:5px 0;">
                        <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">
                          <span class="os-pill ${info.pill}" style="font-size:10.5px;">${esc(info.name)}</span>
                        </span>
                        <span style="font-size:12px;"><strong>${r.sessions}</strong> ses · ${r.pageviews} vis</span>
                      </div>`;
                    })
                    .join('')
                : `<p style="font-size:12px;color:var(--os-text-3);margin:0;">Sin orígenes registrados.</p>`
            }
          </div>
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--os-text-2);margin-bottom:6px;">Páginas visitadas ese día</div>
            ${
              dayPages.length
                ? dayPages
                    .map(
                      (p) => `<div class="dash-event-row" style="padding:5px 0;">
                        <span style="font-family:var(--font-mono);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.path)}</span>
                        <strong style="font-size:12px;">${p.views}</strong>
                      </div>`
                    )
                    .join('')
                : `<p style="font-size:12px;color:var(--os-text-3);margin:0;">Sin páginas registradas.</p>`
            }
          </div>
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--os-text-2);margin-bottom:6px;">Dispositivos</div>
            ${
              dayDevs.length
                ? dayDevs
                    .map(
                      (dv) => `<div class="dash-event-row" style="padding:5px 0;">
                        <span style="text-transform:capitalize;font-size:12.5px;">${esc(dv.device || 'desktop')}</span>
                        <strong style="font-size:12px;">${dv.sessions} ses.</strong>
                      </div>`
                    )
                    .join('')
                : `<p style="font-size:12px;color:var(--os-text-3);margin:0;">Sin datos.</p>`
            }
          </div>
        </div>
      `;
      document.getElementById('an-close-day')?.addEventListener('click', () => {
        selectedDay = null;
        panel.style.display = 'none';
      });
    } catch (err) {
      panel.innerHTML = `<div style="font-size:12.5px;color:#fb7185;">No se pudo cargar el detalle: ${esc(err.message)}</div>`;
    }
  }

  function wireInteractiveChart(daily) {
    const shell = document.getElementById('an-chart-shell');
    const svg = document.getElementById('an-chart-svg');
    const tooltip = document.getElementById('an-chart-tooltip');
    const crosshair = document.getElementById('an-crosshair');
    const ring = document.getElementById('an-active-ring');
    const brushRect = document.getElementById('an-brush-rect');
    if (!shell || !svg || !tooltip || !daily.length) return;

    const w = 780;
    const h = 220;
    const padL = 36;
    const padR = 18;
    const padT = 18;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const views = daily.map((d) => Number(d.pageviews || 0));
    const sessions = daily.map((d) => Number(d.sessions || 0));
    const avgViews = views.reduce((a, b) => a + b, 0) / Math.max(1, views.length);
    const activeVals = chartMode === 'sessions' ? sessions : chartMode === 'views' ? views : [...views, ...sessions];
    const maxVal = Math.max(4, ...activeVals);

    const xAt = (i) => (daily.length === 1 ? padL + plotW / 2 : padL + (i / (daily.length - 1)) * plotW);
    const yAt = (v) => padT + plotH - (v / maxVal) * plotH;

    let isBrushing = false;
    let brushPointerId = null;
    let brushStartIdx = -1;
    let brushEndIdx = -1;
    let lastHoverIdx = -1;
    let lastBrushKey = '';
    let pendingClientX = null;
    let rafId = 0;

    // Cache bounding rects to eliminate layout thrashing on pointermove
    let cachedSvgRect = null;
    let cachedShellRect = null;
    function refreshRects() {
      cachedSvgRect = svg.getBoundingClientRect();
      cachedShellRect = shell.getBoundingClientRect();
    }
    refreshRects();

    function positionTooltipAtSvgX(svgX) {
      if (!cachedSvgRect || !cachedShellRect || !cachedSvgRect.width) refreshRects();
      const pxX = cachedSvgRect.left - cachedShellRect.left + (svgX / w) * cachedSvgRect.width;
      const tipW = 204;
      const left = Math.max(8, Math.min(cachedShellRect.width - tipW - 8, pxX - tipW / 2));
      tooltip.style.transform = `translate3d(${Math.round(left)}px, 0, 0)`;
      if (!tooltip.classList.contains('visible')) tooltip.classList.add('visible');
    }

    function showIndex(idx) {
      if (idx < 0 || idx >= daily.length || idx === lastHoverIdx) return;
      lastHoverIdx = idx;
      lastBrushKey = '';
      const d = daily[idx];
      const prev = idx > 0 ? daily[idx - 1] : null;
      const vCurr = Number(d.pageviews || 0);
      const sCurr = Number(d.sessions || 0);
      const vPrev = prev ? Number(prev.pageviews || 0) : null;
      const diffPct = vPrev === null ? null : vPrev === 0 ? (vCurr > 0 ? 100 : 0) : Math.round(((vCurr - vPrev) / vPrev) * 100);
      const vsAvgPct = avgViews > 0 ? Math.round(((vCurr - avgViews) / avgViews) * 100) : 0;

      const cx = xAt(idx);
      const cy = chartMode === 'sessions' ? yAt(sCurr) : yAt(vCurr);

      if (crosshair) {
        crosshair.setAttribute('x1', cx.toFixed(1));
        crosshair.setAttribute('x2', cx.toFixed(1));
        crosshair.style.display = 'block';
      }
      if (ring) {
        ring.setAttribute('cx', cx.toFixed(1));
        ring.setAttribute('cy', cy.toFixed(1));
        ring.style.display = 'block';
      }

      tooltip.innerHTML = `
        <div style="font-size:11px;font-weight:700;color:var(--os-accent);margin-bottom:5px;text-transform:capitalize;">${esc(fmtDayShortAr(d.day))} · ${esc(d.day)}</div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:3px;">
          <span style="color:var(--os-text-2);">Visitas</span>
          <strong style="color:#c8f31d;">${vCurr}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px;">
          <span style="color:var(--os-text-2);">Sesiones</span>
          <strong style="color:#60a5fa;">${sCurr}</strong>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:5px;">
          ${diffPct !== null ? renderDeltaBadge(diffPct, 'vs ayer') : '<span class="an-delta an-delta--flat">Inicio período</span>'}
          ${renderDeltaBadge(vsAvgPct, 'vs prom.')}
        </div>
        <div style="font-size:10.5px;color:var(--os-text-3);">Clic: detalle · Arrastrá: analizar rango</div>
      `;

      positionTooltipAtSvgX(cx);
    }

    function updateBrushVisual() {
      const i0 = Math.min(brushStartIdx, brushEndIdx);
      const i1 = Math.max(brushStartIdx, brushEndIdx);
      if (i0 < 0 || i1 < 0) return;

      if (i0 === i1) {
        if (brushRect) brushRect.style.display = 'none';
        showIndex(i0);
        return;
      }

      const key = `${i0}:${i1}`;
      if (key === lastBrushKey) return;
      lastBrushKey = key;
      lastHoverIdx = -1;

      const x0 = xAt(i0);
      const x1 = xAt(i1);
      if (brushRect) {
        brushRect.setAttribute('x', x0.toFixed(1));
        brushRect.setAttribute('width', Math.max(4, x1 - x0).toFixed(1));
        brushRect.style.display = 'block';
      }
      if (crosshair) crosshair.style.display = 'none';
      if (ring) ring.style.display = 'none';

      let sumViews = 0;
      let sumSess = 0;
      for (let i = i0; i <= i1; i++) {
        sumViews += views[i];
        sumSess += sessions[i];
      }
      const countDays = i1 - i0 + 1;
      tooltip.innerHTML = `
        <div style="font-size:11px;font-weight:700;color:var(--os-accent);margin-bottom:5px;">Rango seleccionado (${countDays} días)</div>
        <div style="font-size:11.5px;color:var(--os-text);margin-bottom:6px;text-transform:capitalize;">${esc(fmtDayShortAr(daily[i0].day))} → ${esc(fmtDayShortAr(daily[i1].day))}</div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:3px;">
          <span style="color:var(--os-text-2);">Visitas en rango</span>
          <strong style="color:#c8f31d;">${sumViews}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px;">
          <span style="color:var(--os-text-2);">Sesiones sumadas</span>
          <strong style="color:#60a5fa;">${sumSess}</strong>
        </div>
        <div style="font-size:10.5px;color:var(--os-accent);">Soltá para analizar solo este rango</div>
      `;
      positionTooltipAtSvgX((x0 + x1) / 2);
    }

    function indexFromClientX(clientX) {
      if (!cachedSvgRect || !cachedSvgRect.width) refreshRects();
      const svgX = ((clientX - cachedSvgRect.left) / cachedSvgRect.width) * w;
      if (daily.length === 1) return 0;
      const ratio = Math.max(0, Math.min(1, (svgX - padL) / plotW));
      return Math.round(ratio * (daily.length - 1));
    }

    svg.addEventListener('pointerenter', refreshRects);

    svg.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      refreshRects();
      const idx = indexFromClientX(e.clientX);
      isBrushing = true;
      brushPointerId = e.pointerId;
      brushStartIdx = idx;
      brushEndIdx = idx;
      lastHoverIdx = -1;
      lastBrushKey = '';
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {}
      updateBrushVisual();
    });

    svg.addEventListener('pointermove', (e) => {
      if (isBrushing && e.pointerId !== brushPointerId) return;
      pendingClientX = e.clientX;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (pendingClientX === null) return;
        const idx = indexFromClientX(pendingClientX);
        if (isBrushing) {
          brushEndIdx = idx;
          updateBrushVisual();
        } else {
          showIndex(idx);
        }
      });
    });

    function finishBrush(e) {
      if (!isBrushing || (e && e.pointerId !== brushPointerId)) return;
      isBrushing = false;
      brushPointerId = null;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const i0 = Math.min(brushStartIdx, brushEndIdx);
      const i1 = Math.max(brushStartIdx, brushEndIdx);
      if (brushRect) brushRect.style.display = 'none';

      if (i0 >= 0 && i1 >= 0) {
        if (i1 > i0 && daily[i0]?.day && daily[i1]?.day) {
          selectedDay = null;
          customRange = { start: daily[i0].day, end: daily[i1].day };
          load();
        } else if (daily[i0]?.day) {
          inspectDay(daily[i0].day);
        }
      }
    }

    svg.addEventListener('pointerup', finishBrush);
    svg.addEventListener('pointercancel', () => {
      isBrushing = false;
      brushPointerId = null;
      if (brushRect) brushRect.style.display = 'none';
    });

    svg.addEventListener('pointerleave', (e) => {
      if (!isBrushing && e.pointerType === 'mouse') {
        lastHoverIdx = -1;
        tooltip.classList.remove('visible');
        if (crosshair) crosshair.style.display = 'none';
        if (ring) ring.style.display = 'none';
      }
    });
  }

  async function load(forceRefresh = false, { silent = false } = {}) {
    if (silent && typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const seq = ++loadSeq;
    const queryUrl = customRange
      ? `/api/analytics?start=${encodeURIComponent(customRange.start)}&end=${encodeURIComponent(customRange.end)}`
      : `/api/analytics?days=${days}`;

    const hasCachedAnalytics = !forceRefresh && analyticsCache.has(queryUrl);
    if (!hasRenderedOnce && !hasCachedAnalytics) {
      container.innerHTML = renderSkeleton('stats');
    } else if (!hasCachedAnalytics && !silent) {
      container.style.transition = 'opacity 0.14s ease';
      container.style.opacity = '0.68';
    }

    const reqOpts = silent ? { silent: true, cache: false } : {};
    let d;
    let community;
    try {
      [d, community] = await Promise.all([
        hasCachedAnalytics ? Promise.resolve(analyticsCache.get(queryUrl)) : api(queryUrl, reqOpts),
        !forceRefresh && communityCache
          ? Promise.resolve(communityCache)
          : api('/api/admin/community-stats', reqOpts).catch((err) => {
              if (silent && communityCache) return communityCache;
              throw err;
            }),
      ]);
    } catch {
      container.style.opacity = '1';
      // Keep last known good screen on offline / network failure instead of wiping to zeros
      return;
    }

    if (seq !== loadSeq || !isViewActive(viewToken)) return;
    analyticsCache.set(queryUrl, d);
    communityCache = community;
    container.style.opacity = '1';
    hasRenderedOnce = true;
    const s = d.summary || {};
    const cmp = d.comparison || {};
    const activeDays = Number(d.days || days);
    const communityUsers = community.users || [];
    const communityTotals = community.totals || {};
    const daily = d.daily || [];
    const devices = d.devices || [];
    const referrers = d.referrers || [];
    const topPages = d.topPages || [];
    const topSections = d.topSections || [];
    const recentEvents = d.recentEvents || [];

    const avgDailyViews = daily.length ? (Number(s.pageviews || 0) / daily.length).toFixed(1) : '0';
    const pagesPerSession = s.uniqueSessions > 0 ? (Number(s.pageviews || 0) / s.uniqueSessions).toFixed(1) : '0';
    const totalDevSessions = Math.max(1, devices.reduce((acc, x) => acc + Number(x.sessions || 0), 0));
    const totalRefSessions = Math.max(1, referrers.reduce((acc, x) => acc + Number(x.sessions || 0), 0));
    const topDevice = devices[0] ? `${devices[0].device} (${Math.round((devices[0].sessions / totalDevSessions) * 100)}%)` : 'Sin datos';
    const devColors = { desktop: '#c8f31d', mobile: '#60a5fa', tablet: '#a78bfa' };

    const maxPage = Math.max(1, ...topPages.map((x) => Number(x.views || 0)));
    const maxSec = Math.max(1, ...topSections.map((x) => Number(x.views || 0)));
    const pLbl = periodLabel(activeDays);

    const ignoreOn = localStorage.getItem('agustinst_ignore_analytics') !== '0';

    container.innerHTML = `
      <div style="max-width:1160px;margin:0 auto;">
        ${
          customRange
            ? `<div class="an-range-banner">
                 <span><strong style="color:var(--os-accent);">Rango seleccionado activo:</strong> ${esc(fmtDayShortAr(customRange.start))} (${esc(customRange.start)}) → ${esc(fmtDayShortAr(customRange.end))} (${esc(customRange.end)}) · <strong>${activeDays} días</strong> analizados en todos los bloques</span>
                 <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-clear-range">× Volver a últimos ${days} días</button>
               </div>`
            : ''
        }
        <div class="os-card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;border-color:rgba(200,243,29,0.22);padding:12px 16px;">
          <span style="font-size:12.5px;color:var(--os-text-2);">
            ${ignoreOn ? '<strong style="color:var(--os-accent);">Filtro Admin activo:</strong> tus visitas desde este dispositivo se excluyen para mantener métricas limpias.' : 'Modo pruebas: tus visitas desde este navegador se están contabilizando.'}
          </span>
          <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-toggle-ignore">${ignoreOn ? 'Contarme para pruebas' : 'Volver a excluir'}</button>
        </div>

        <!-- 6 Executive KPIs with Period-over-Period Comparison -->
        <div class="os-grid-3" style="margin-bottom:16px;">
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Visitas totales</span>${renderDeltaBadge(cmp.pageviewsDeltaPct, pLbl)}</div>
            <div class="dash-kpi-num" style="color:var(--os-accent);">${s.pageviews || 0}</div>
            <div class="dash-kpi-sub"><span>Anterior: ${cmp.prevPageviews || 0}</span><strong>${avgDailyViews}/día</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Sesiones únicas</span>${renderDeltaBadge(cmp.sessionsDeltaPct, pLbl)}</div>
            <div class="dash-kpi-num">${s.uniqueSessions || 0}</div>
            <div class="dash-kpi-sub"><span>Anterior: ${cmp.prevSessions || 0}</span><strong>${pagesPerSession} pág/ses</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Tiempo promedio</span>${renderDeltaBadge(cmp.durationDeltaPct, pLbl)}</div>
            <div class="dash-kpi-num">${fmtDur(s.avgDurationSec)}</div>
            <div class="dash-kpi-sub"><span>Anterior: ${fmtDur(cmp.prevAvgDurationSec)}</span><strong>Máx ${fmtDur(s.maxDurationSec)}</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Secciones vistas</span>${renderDeltaBadge(cmp.sectionsDeltaPct, pLbl)}</div>
            <div class="dash-kpi-num">${s.sectionViews || 0}</div>
            <div class="dash-kpi-sub"><span>Anterior: ${cmp.prevSectionViews || 0}</span><strong>${activeDays} días</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Comunidad Blog</span>${icon('users', 14)}</div>
            <div class="dash-kpi-num">${communityTotals.totalUsers || 0}</div>
            <div class="dash-kpi-sub"><span>${communityTotals.totalLogins || 0} ingresos</span><strong>${communityTotals.totalComments || 0} coments</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Dispositivo principal</span>${icon('grid', 14)}</div>
            <div class="dash-kpi-num" style="font-size:21px;text-transform:capitalize;">${esc(topDevice)}</div>
            <div class="dash-kpi-sub"><span>Orígenes detectados</span><strong>${referrers.length}</strong></div>
          </div>
        </div>

        <!-- Interactive SVG Chart with Brush Range Selection & Click-to-Inspect -->
        <div class="os-card" style="margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
            <div>
              <h3 style="margin:0;font-size:15px;">Evolución interactiva de tráfico</h3>
              <span style="font-size:12px;color:var(--os-text-3);">Arrastrá con el cursor o con el dedo sobre el gráfico para seleccionar un rango y analizar solo esa parte · clic en un día para ver detalle</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <button type="button" class="os-chip ${chartMode === 'both' ? 'active' : ''}" data-chart-mode="both">Visitas + Sesiones</button>
              <button type="button" class="os-chip ${chartMode === 'views' ? 'active' : ''}" data-chart-mode="views">Solo Visitas</button>
              <button type="button" class="os-chip ${chartMode === 'sessions' ? 'active' : ''}" data-chart-mode="sessions">Solo Sesiones</button>
            </div>
          </div>
          <div id="an-chart-mount">${buildInteractiveChartMarkup(daily, chartMode)}</div>
          <div id="an-day-inspector" class="an-day-inspector" style="display:none;"></div>
        </div>

        <!-- Detailed Traffic Origins (De dónde ingresaron) -->
        <div class="os-card" style="margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <div>
              <h3 style="margin:0;font-size:15px;">De dónde ingresaron (Orígenes detallados)</h3>
              <span style="font-size:12px;color:var(--os-text-3);">Redes sociales, buscadores, links externos y tráfico directo con página de entrada</span>
            </div>
            <span class="os-pill os-pill--purple">${referrers.length} orígenes</span>
          </div>
          ${
            referrers.length
              ? `<div class="dash-table-wrap">
                   <table class="dash-table">
                     <thead>
                       <tr>
                         <th>Origen</th>
                         <th>Dominio / URL</th>
                         <th>Página de entrada</th>
                         <th>Sesiones</th>
                         <th>Visitas</th>
                         <th>Participación</th>
                         <th>Último ingreso</th>
                       </tr>
                     </thead>
                     <tbody>
                       ${referrers
                         .map((rf) => {
                           const info = classifyReferrer(rf.referrer);
                           const pct = Math.round((Number(rf.sessions || 0) / totalRefSessions) * 100);
                           return `
                           <tr>
                             <td><span class="os-pill ${info.pill}">${esc(info.name)}</span></td>
                             <td style="font-family:var(--font-mono);font-size:11.5px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(info.raw || info.host)}">${esc(info.host)}</td>
                             <td style="font-family:var(--font-mono);font-size:11.5px;color:var(--os-text);">${esc(rf.top_landing || '/')}</td>
                             <td><strong>${rf.sessions}</strong></td>
                             <td>${rf.pageviews || rf.sessions}</td>
                             <td style="min-width:110px;">
                               <div style="display:flex;align-items:center;gap:6px;">
                                 <div class="stat-bar-track" style="flex:1;margin:0;"><div class="stat-bar-fill" style="width:${Math.max(4, pct)}%;background:var(--os-purple);"></div></div>
                                 <span style="font-size:11.5px;color:var(--os-text-3);">${pct}%</span>
                               </div>
                             </td>
                             <td style="white-space:nowrap;color:var(--os-text-3);">${rf.last_seen ? fmtDateTime(rf.last_seen) : '—'}</td>
                           </tr>`;
                         })
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : `<p style="color:var(--os-text-3);font-size:13px;margin:0;">Sin orígenes registrados en este período.</p>`
          }
        </div>

        <!-- Behavior & Devices (clean, without noisy internal nav clicks) -->
        <div class="os-grid-3" style="margin-bottom:16px;">
          <div class="os-card">
            <h3 style="margin:0 0 12px;font-size:14px;">Páginas más visitadas</h3>
            ${topPages.length ? topPages.map((r) => `
              <div style="margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;font-size:12.5px;gap:8px;">
                  <span style="font-family:var(--font-mono);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-text);">${esc(r.path)}</span>
                  <strong>${r.views} <span style="color:var(--os-text-3);font-weight:400;">(${r.sessions} ses.)</span></strong>
                </div>
                <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${Math.round((r.views / maxPage) * 100)}%;"></div></div>
              </div>`).join('') : '<p style="color:var(--os-text-3);font-size:13px;">Sin datos.</p>'}
          </div>

          <div class="os-card">
            <h3 style="margin:0 0 12px;font-size:14px;">Secciones más vistas</h3>
            ${topSections.length ? topSections.map((r) => `
              <div style="margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;font-size:12.5px;gap:8px;">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-text);">${esc(r.target)}</span>
                  <strong>${r.views}</strong>
                </div>
                <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${Math.round((r.views / maxSec) * 100)}%;background:#34d399;"></div></div>
              </div>`).join('') : '<p style="color:var(--os-text-3);font-size:13px;">Sin datos.</p>'}
          </div>

          <div class="os-card">
            <h3 style="margin:0 0 12px;font-size:14px;">Dispositivos</h3>
            ${
              devices.length
                ? `<div class="dash-seg-bar">
                     ${devices
                       .map((dv) => {
                         const pct = Math.max(4, Math.round((Number(dv.sessions || 0) / totalDevSessions) * 100));
                         return `<div style="width:${pct}%;background:${devColors[dv.device] || '#a1a1aa'};" title="${esc(dv.device)}: ${pct}%"></div>`;
                       })
                       .join('')}
                   </div>
                   ${devices
                     .map((dv) => {
                       const pct = Math.round((Number(dv.sessions || 0) / totalDevSessions) * 100);
                       return `<div class="dash-event-row">
                         <span style="display:inline-flex;align-items:center;gap:8px;text-transform:capitalize;color:var(--os-text);">
                           <span style="width:8px;height:8px;border-radius:99px;background:${devColors[dv.device] || '#a1a1aa'};"></span>
                           ${esc(dv.device)}
                         </span>
                         <span><strong>${dv.sessions}</strong> <span style="color:var(--os-text-3);">(${pct}%)</span></span>
                       </div>`;
                     })
                     .join('')}`
                : `<p style="color:var(--os-text-3);font-size:13px;">Sin datos de dispositivos.</p>`
            }
          </div>
        </div>

        <!-- Blog Community Accounts & Engagement -->
        <div class="os-card" style="margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <div>
              <h3 style="margin:0;font-size:15px;">Comunidad &amp; Cuentas del Blog</h3>
              <span style="font-size:12px;color:var(--os-text-3);">Usuarios registrados con Google · ingresos, tiempo estimado en página y actividad</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="os-pill os-pill--accent">${communityTotals.totalUsers || 0} cuentas</span>
              <span class="os-pill os-pill--blue">${communityTotals.totalLogins || 0} ingresos</span>
              <span class="os-pill">${communityTotals.totalComments || 0} comentarios</span>
              <span class="os-pill">${fmtDur(communityTotals.totalTimeSec || 0)} total</span>
            </div>
          </div>
          ${
            communityUsers.length
              ? `<div class="dash-table-wrap">
                   <table class="dash-table">
                     <thead>
                       <tr>
                         <th>Nombre completo</th>
                         <th>Tag / Alias</th>
                         <th>Correo</th>
                         <th>Ingresos</th>
                         <th>Tiempo</th>
                         <th>Avisos</th>
                         <th>Estado</th>
                         <th>Acción</th>
                       </tr>
                     </thead>
                     <tbody>
                       ${communityUsers
                         .map(
                           (u) => `
                         <tr>
                           <td>
                             <div style="display:flex;align-items:center;gap:8px;">
                               ${u.picture ? `<img src="${esc(u.picture)}" style="width:24px;height:24px;border-radius:99px;object-fit:cover;">` : ''}
                               <strong style="color:var(--os-text);">${esc(u.full_name)}</strong>
                               ${u.is_admin ? `<span class="os-pill os-pill--accent" style="font-size:10px;">Admin</span>` : ''}
                             </div>
                           </td>
                           <td><span class="os-pill os-pill--purple">${esc(u.alias_tag || 'Sin alias')}</span></td>
                           <td style="font-family:var(--font-mono);font-size:11.5px;">${esc(u.email)}</td>
                           <td><strong>${u.login_count}</strong></td>
                           <td><strong>${fmtDur(u.total_time_sec)}</strong></td>
                           <td><span class="os-pill ${u.strikes >= 2 ? 'os-pill--danger' : u.strikes === 1 ? 'os-pill--warn' : ''}">${u.strikes || 0}/3</span></td>
                           <td>${u.is_banned ? `<span class="os-pill os-pill--danger">Suspendida</span>` : `<span class="os-pill os-pill--accent">Activa</span>`}</td>
                           <td>
                             ${
                               u.is_admin
                                 ? '<span style="color:var(--os-text-3);font-size:11.5px;">—</span>'
                                 : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                                      <button type="button" class="os-btn os-btn-sm ${u.is_banned ? '' : 'os-btn-danger'}" data-ban-user="${esc(u.id)}" data-next-ban="${u.is_banned ? '0' : '1'}">${u.is_banned ? 'Reactivar' : 'Suspender + IP'}</button>
                                      <button type="button" class="os-btn os-btn-danger os-btn-sm" data-del-user="${esc(u.id)}" data-del-name="${esc(u.full_name || u.email)}">Borrar</button>
                                    </div>`
                             }
                           </td>
                         </tr>`
                         )
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : `<p style="color:var(--os-text-3);font-size:13px;margin:0;">Todavía no hay lectores registrados en el blog.</p>`
          }
        </div>

        <!-- Recent Activity Feed -->
        <div class="os-card">
          <h3 style="margin:0 0 10px;font-size:14.5px;">Actividad reciente en el sitio</h3>
          ${
            recentEvents.length
              ? `<div class="dash-table-wrap">
                   <table class="dash-table">
                     <thead>
                       <tr>
                         <th>Evento</th>
                         <th>Página / Sección</th>
                         <th>De dónde ingresó</th>
                         <th>Dispositivo</th>
                         <th>Fecha</th>
                       </tr>
                     </thead>
                     <tbody>
                       ${recentEvents
                         .map((ev) => {
                           const refInfo = classifyReferrer(ev.referrer);
                           return `
                         <tr>
                           <td><span class="os-pill ${ev.event_type === 'pageview' ? 'os-pill--accent' : ev.event_type === 'section_view' ? 'os-pill--blue' : ''}">${esc(ev.event_type)}</span></td>
                           <td style="color:var(--os-text);font-family:var(--font-mono);font-size:11.5px;">${esc(ev.target || ev.path)}</td>
                           <td>
                             <span class="os-pill ${refInfo.pill}" title="${esc(refInfo.raw || refInfo.host)}">${esc(refInfo.name)}</span>
                           </td>
                           <td style="text-transform:capitalize;">${esc(ev.device || 'desktop')}</td>
                           <td style="white-space:nowrap;color:var(--os-text-3);">${fmtDateTime(ev.created_at)}</td>
                         </tr>`;
                         })
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : `<p style="color:var(--os-text-3);font-size:13px;margin:0;">Sin eventos registrados todavía.</p>`
          }
        </div>
      </div>
    `;

    wireInteractiveChart(daily);

    container.querySelectorAll('[data-chart-mode]').forEach((btn) => {
      btn.onclick = () => {
        chartMode = btn.dataset.chartMode;
        container.querySelectorAll('[data-chart-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        const mount = document.getElementById('an-chart-mount');
        if (mount) {
          mount.innerHTML = buildInteractiveChartMarkup(daily, chartMode);
          wireInteractiveChart(daily);
        }
      };
    });

    if (selectedDay && daily.some((x) => x.day === selectedDay)) {
      inspectDay(selectedDay);
    }

    document.getElementById('btn-clear-range')?.addEventListener('click', () => {
      customRange = null;
      selectedDay = null;
      load();
    });

    document.getElementById('btn-toggle-ignore').onclick = () => {
      localStorage.setItem('agustinst_ignore_analytics', ignoreOn ? '0' : '1');
      load();
    };

    container.querySelectorAll('[data-ban-user]').forEach((btn) => {
      btn.onclick = () => {
        const willBan = btn.dataset.nextBan === '1';
        if (willBan && !confirm('¿Suspender permanentemente esta cuenta y bloquear su IP?')) return;
        withLoading(btn, async () => {
          await api(`/api/admin/blog-users/${encodeURIComponent(btn.dataset.banUser)}/ban`, {
            method: 'POST',
            body: { banned: willBan },
          });
          toast(willBan ? 'Cuenta suspendida e IP bloqueada' : 'Cuenta reactivada');
          communityCache = null;
          invalidateApiCache('/api/admin/community-stats');
          await load(true);
        });
      };
    });

    container.querySelectorAll('[data-del-user]').forEach((btn) => {
      btn.onclick = () => {
        const name = btn.dataset.delName || 'este usuario';
        if (!confirm(`¿Eliminar definitivamente la cuenta de "${name}" junto con todos sus comentarios y likes? Esta acción no se puede deshacer.`)) return;
        withLoading(btn, async () => {
          await api(`/api/admin/blog-users/${encodeURIComponent(btn.dataset.delUser)}`, { method: 'DELETE' });
          communityCache = null;
          invalidateApiCache('/api/admin/community-stats');
          invalidateApiCache('/api/admin/blog-comments');
          toast('Usuario eliminado definitivamente');
          await load(true);
        });
      };
    });
  }

  document.getElementById('an-days').onchange = (e) => {
    days = Number(e.target.value);
    customRange = null;
    selectedDay = null;
    load();
  };
  document.getElementById('an-reset').onclick = () => {
    if (!confirm('¿Reiniciar todas las estadísticas? Esta acción no se puede deshacer.')) return;
    withLoading(document.getElementById('an-reset'), async () => {
      await api('/api/analytics', { method: 'DELETE' });
      analyticsCache.clear();
      dayDetailCache.clear();
      invalidateApiCache('/api/analytics');
      toast('Estadísticas reiniciadas');
      await load(true);
    }, 'Reiniciando…');
  };

  // Real-time 24/7 auto-sync (every 15s when visible & online, zero skeleton flicker)
  const silentSync = () => {
    if (!isViewActive(viewToken)) return;
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    analyticsCache.clear();
    dayDetailCache.clear();
    communityCache = null;
    invalidateApiCache('/api/analytics');
    invalidateApiCache('/api/admin/community-stats');
    load(true, { silent: true }).catch(() => {});
  };
  const pollTimer = setInterval(() => {
    if (!isViewActive(viewToken)) {
      clearInterval(pollTimer);
      return;
    }
    silentSync();
  }, 15000);
  const onVis = () => {
    if (isViewActive(viewToken) && document.visibilityState === 'visible') silentSync();
  };
  document.addEventListener('visibilitychange', onVis);
  registerViewCleanup(() => {
    clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', onVis);
  }, viewToken);

  await load();
}
