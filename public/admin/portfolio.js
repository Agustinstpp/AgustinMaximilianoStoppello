// Portfolio CMS (Projects, Brand Works, Blog Posts) + Site Analytics

import { api, esc, toast, uploadImageR2, pickImage, fmtDate, fmtDateTime, withLoading, renderSkeleton, invalidateApiCache, registerViewCleanup } from './api.js';
import { icon } from './icons.js';

// ─── Projects ─────────────────────────────────────────────────────────────────

export async function renderProjectsView(container, topbarRight, openModal) {
  let cache = [];

  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-proj">+ Nuevo proyecto</button>`;

  async function load() {
    const { projects } = await api('/api/get-projects?include_hidden=true');
    cache = projects || [];
    container.innerHTML = `
      <h2 style="margin:0 0 16px;font-size:19px;">Proyectos (${cache.length})</h2>
      ${
        cache.length
          ? cache
              .map(
                (p) => `
              <div class="os-list-row ${p.is_visible === false ? 'is-hidden' : ''}">
                <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
                  ${p.image_url ? `<img src="${esc(p.image_url)}" style="width:58px;height:42px;object-fit:cover;border-radius:7px;border:1px solid var(--os-border);">` : ''}
                  <div style="min-width:0;">
                    <div style="font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      ${esc(p.title)}
                      ${p.featured ? `<span class="os-pill os-pill--accent">Destacado</span>` : ''}
                      ${p.is_visible === false ? `<span class="os-pill os-pill--warn">Oculto</span>` : ''}
                    </div>
                    <div style="font-size:12.5px;color:var(--os-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:520px;">${esc(p.description)}</div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="os-btn os-btn-sm" data-proj-vis="${p.id}" data-next="${p.is_visible === false ? '1' : '0'}">${p.is_visible === false ? 'Mostrar' : 'Ocultar'}</button>
                  <button type="button" class="os-btn os-btn-sm" data-proj-edit="${p.id}">Editar</button>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" data-proj-del="${p.id}">Borrar</button>
                </div>
              </div>`
              )
              .join('')
          : `<p style="color:var(--os-text-3);">No hay proyectos cargados.</p>`
      }
    `;

    container.querySelectorAll('[data-proj-vis]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/toggle-project-visibility', {
          method: 'PATCH',
          body: { id: Number(b.dataset.projVis), is_visible: b.dataset.next === '1' },
        });
        toast('Visibilidad actualizada');
        load();
      };
    });
    container.querySelectorAll('[data-proj-edit]').forEach((b) => {
      b.onclick = () => openProjectForm(cache.find((x) => x.id === Number(b.dataset.projEdit)));
    });
    container.querySelectorAll('[data-proj-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('¿Eliminar este proyecto?')) return;
        await api('/api/delete-project', { method: 'DELETE', body: { id: Number(b.dataset.projDel) } });
        toast('Proyecto eliminado');
        load();
      };
    });
  }

  function openProjectForm(p = null) {
    openModal({
      title: p ? 'Editar proyecto' : 'Nuevo proyecto',
      wide: true,
      body: `
        <div class="os-grid-2">
          <div class="os-field"><label>Título *</label><input class="os-input" id="pf-title" value="${esc(p?.title || '')}"></div>
          <div class="os-field"><label>Categoría</label><input class="os-input" id="pf-cat" value="${esc(p?.category || '')}" placeholder="UX/UI · Branding"></div>
        </div>
        <div class="os-field"><label>Resumen corto *</label><textarea class="os-textarea" id="pf-desc" rows="2">${esc(p?.description || '')}</textarea></div>
        <div class="os-grid-2">
          <div class="os-field"><label>Tecnologías (coma)</label><input class="os-input" id="pf-tech" value="${esc((p?.technologies || []).join(', '))}"></div>
          <div class="os-field">
            <label>Portada (URL o subir imagen)</label>
            <div style="display:flex;gap:6px;">
              <input class="os-input" id="pf-img" value="${esc(p?.image_url || '')}">
              <button type="button" class="os-btn os-btn-sm" id="pf-upload">${icon('upload', 13)} Subir</button>
            </div>
          </div>
        </div>
        <div class="os-grid-3">
          <div class="os-field"><label>Demo URL</label><input class="os-input" id="pf-demo" value="${esc(p?.demo_url || '')}"></div>
          <div class="os-field"><label>Sitio URL</label><input class="os-input" id="pf-url" value="${esc(p?.project_url || '')}"></div>
          <div class="os-field"><label>GitHub URL</label><input class="os-input" id="pf-gh" value="${esc(p?.github_url || '')}"></div>
        </div>
        <div class="os-field"><label>Caso de estudio (Markdown)</label><textarea class="os-textarea" id="pf-content" rows="7">${esc(p?.content || '')}</textarea></div>
        <div style="display:flex;gap:18px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="pf-feat" ${p?.featured ? 'checked' : ''}> Destacado</label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="pf-vis" ${p ? (p.is_visible !== false ? 'checked' : '') : 'checked'}> Visible en el sitio</label>
        </div>
      `,
      confirmText: p ? 'Guardar cambios' : 'Crear proyecto',
      onOpen: () => {
        document.getElementById('pf-upload').onclick = () =>
          pickImage(async (file) => {
            toast('Subiendo imagen…');
            const url = await uploadImageR2(file);
            document.getElementById('pf-img').value = url;
            toast('Imagen subida');
          });
      },
      onConfirm: async () => {
        const payload = {
          title: document.getElementById('pf-title').value.trim(),
          category: document.getElementById('pf-cat').value.trim(),
          description: document.getElementById('pf-desc').value.trim(),
          technologies: document.getElementById('pf-tech').value,
          image_url: document.getElementById('pf-img').value.trim(),
          demo_url: document.getElementById('pf-demo').value.trim(),
          project_url: document.getElementById('pf-url').value.trim(),
          github_url: document.getElementById('pf-gh').value.trim(),
          content: document.getElementById('pf-content').value.trim(),
          featured: document.getElementById('pf-feat').checked,
          is_visible: document.getElementById('pf-vis').checked,
        };
        if (!payload.title || !payload.description) {
          toast('Título y resumen son obligatorios', 'err');
          return false;
        }
        if (p) payload.id = p.id;
        await api(p ? '/api/update-project' : '/api/create-project', { method: p ? 'PUT' : 'POST', body: payload });
        toast(p ? 'Proyecto actualizado' : 'Proyecto creado');
        load();
        return true;
      },
    });
  }

  document.getElementById('btn-new-proj').onclick = () => openProjectForm();
  await load();
}

// ─── Brand Works ──────────────────────────────────────────────────────────────

const KNOWN_BRANDS = ['Club Don Bosco', 'TCL', 'Wampa', 'ZenFit', 'Puma', 'Patagonia'];

export async function renderBrandsView(container, topbarRight, openModal) {
  let cache = [];
  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-brand">+ Nuevo trabajo</button>`;

  async function load() {
    const res = await api('/api/get-brand-works');
    cache = res.works || res.brand_works || [];
    container.innerHTML = `
      <h2 style="margin:0 0 6px;font-size:19px;">Trabajos por Marca (${cache.length})</h2>
      <p style="margin:0 0 16px;font-size:12.5px;color:var(--os-text-3);">Estos trabajos aparecen al hacer clic en cada logo de <strong>Marcas con las que trabajé</strong> en la página inicial.</p>
      ${
        cache.length
          ? cache
              .map(
                (b) => `
              <div class="os-list-row">
                <div style="min-width:0;flex:1;">
                  <div style="font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="os-pill os-pill--accent">${esc(b.brand)}</span>
                    <span>${esc(b.title)}</span>
                    ${b.tag ? `<span class="os-pill">${esc(b.tag)}</span>` : ''}
                  </div>
                  <div style="font-size:12.5px;color:var(--os-text-2);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:600px;">${esc(b.description || '')}</div>
                  ${b.url ? `<div style="font-size:11.5px;color:var(--os-text-3);margin-top:2px;">${esc(b.url)}</div>` : ''}
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <button type="button" class="os-btn os-btn-sm" data-b-edit="${b.id}">Editar</button>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" data-b-del="${b.id}">Borrar</button>
                </div>
              </div>`
              )
              .join('')
          : `<p style="color:var(--os-text-3);">No hay trabajos de marca cargados.</p>`
      }
    `;

    container.querySelectorAll('[data-b-edit]').forEach((btn) => {
      btn.onclick = () => openBrandForm(cache.find((x) => x.id === Number(btn.dataset.bEdit)));
    });
    container.querySelectorAll('[data-b-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('¿Eliminar este trabajo de marca?')) return;
        await api('/api/delete-brand-work', { method: 'DELETE', body: { id: Number(btn.dataset.bDel) } });
        invalidateApiCache('/api/get-brand-works');
        toast('Trabajo eliminado');
        load();
      };
    });
  }

  function openBrandForm(b = null) {
    const brandOptions = Array.from(new Set([...KNOWN_BRANDS, ...(b?.brand ? [b.brand] : [])]));
    openModal({
      title: b ? 'Editar trabajo de marca' : 'Nuevo trabajo de marca',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Marca *</label>
            <select class="os-input" id="bf-brand">
              ${brandOptions.map((name) => `<option value="${esc(name)}" ${b?.brand === name ? 'selected' : ''}>${esc(name)}</option>`).join('')}
            </select>
          </div>
          <div class="os-field"><label>Etiqueta / Rol</label><input class="os-input" id="bf-tag" value="${esc(b?.tag || 'DISEÑO · DESARROLLO')}" placeholder="Ej: DISEÑO · CONTENIDO"></div>
        </div>
        <div class="os-field"><label>Título *</label><input class="os-input" id="bf-title" value="${esc(b?.title || '')}" placeholder="Ej: Plataforma web institucional"></div>
        <div class="os-field"><label>Descripción *</label><textarea class="os-textarea" id="bf-desc" rows="3" placeholder="Describí el trabajo realizado y el resultado…">${esc(b?.description || '')}</textarea></div>
        <div class="os-field"><label>Link externo (opcional)</label><input class="os-input" id="bf-link" value="${esc(b?.url || '')}" placeholder="https://…"></div>
      `,
      confirmText: b ? 'Guardar cambios' : 'Crear trabajo',
      onConfirm: async () => {
        const payload = {
          brand: document.getElementById('bf-brand').value.trim(),
          tag: document.getElementById('bf-tag').value.trim() || 'DISEÑO · DESARROLLO',
          title: document.getElementById('bf-title').value.trim(),
          description: document.getElementById('bf-desc').value.trim(),
          url: document.getElementById('bf-link').value.trim() || null,
        };
        if (!payload.brand || !payload.title || !payload.description) {
          toast('Marca, título y descripción son obligatorios', 'err');
          return false;
        }
        if (b) payload.id = b.id;
        await api(b ? '/api/update-brand-work' : '/api/create-brand-work', { method: b ? 'PUT' : 'POST', body: payload });
        invalidateApiCache('/api/get-brand-works');
        toast(b ? 'Trabajo actualizado' : 'Trabajo creado');
        load();
        return true;
      },
    });
  }

  document.getElementById('btn-new-brand').onclick = () => openBrandForm();
  await load();
}

// ─── Blog Posts ───────────────────────────────────────────────────────────────

export async function renderPostsView(container, topbarRight, openModal) {
  let cache = [];
  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-post">+ Nuevo artículo</button>`;

  async function load() {
    const [{ posts }, commData] = await Promise.all([
      api('/api/get-posts?include_hidden=true'),
      api('/api/admin/blog-comments').catch(() => ({ comments: [] })),
    ]);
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
    <span class="os-live-pill" title="Sincronización automática en tiempo real"><span class="os-live-dot"></span>En vivo</span>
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

    if (seq !== loadSeq) return;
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
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    analyticsCache.clear();
    dayDetailCache.clear();
    communityCache = null;
    invalidateApiCache('/api/analytics');
    invalidateApiCache('/api/admin/community-stats');
    load(true, { silent: true }).catch(() => {});
  };
  const pollTimer = setInterval(silentSync, 15000);
  const onVis = () => {
    if (document.visibilityState === 'visible') silentSync();
  };
  document.addEventListener('visibilitychange', onVis);
  registerViewCleanup(() => {
    clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', onVis);
  });

  await load();
}
