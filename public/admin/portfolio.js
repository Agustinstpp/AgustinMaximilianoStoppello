// Portfolio CMS (Projects, Brand Works, Blog Posts) + Site Analytics

import { api, esc, toast, uploadImageR2, pickImage, fmtDate, fmtDateTime, withLoading, renderSkeleton, invalidateApiCache } from './api.js';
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

function buildAreaChartSvg(daily) {
  if (!daily || !daily.length) {
    return `<p style="color:var(--os-text-3);font-size:13px;margin:10px 0;">Sin datos diarios en este período.</p>`;
  }

  const w = 780;
  const h = 200;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const views = daily.map((d) => Number(d.pageviews || 0));
  const clicks = daily.map((d) => Number(d.clicks || 0));
  const maxVal = Math.max(4, ...views, ...clicks);

  const xAt = (i) => (daily.length === 1 ? padL + plotW / 2 : padL + (i / (daily.length - 1)) * plotW);
  const yAt = (v) => padT + plotH - (v / maxVal) * plotH;

  const viewPts = views.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const clickPts = clicks.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const areaPts = `${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${viewPts} ${xAt(daily.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)}`;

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
      const short = String(d.day || '').slice(5);
      return `<text x="${xAt(i).toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#6c6c75" font-size="10">${esc(short)}</text>`;
    })
    .join('');

  const dots = daily
    .map(
      (d, i) =>
        `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(views[i]).toFixed(1)}" r="3.2" fill="#c8f31d">
           <title>${esc(d.day)}: ${views[i]} visitas · ${clicks[i]} clicks · ${d.sessions || 0} sesiones</title>
         </circle>`
    )
    .join('');

  return `
    <div class="dash-chart-wrap">
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;min-width:460px;height:auto;display:block;">
        <defs>
          <linearGradient id="an-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#c8f31d" stop-opacity="0.32" />
            <stop offset="100%" stop-color="#c8f31d" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${gridLines}
        <polygon points="${areaPts}" fill="url(#an-area-grad)" />
        <polyline points="${clickPts}" fill="none" stroke="#60a5fa" stroke-width="1.8" stroke-dasharray="4 3" stroke-linecap="round" stroke-linejoin="round" />
        <polyline points="${viewPts}" fill="none" stroke="#c8f31d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        ${dots}
        ${xLabels}
      </svg>
    </div>`;
}

export async function renderAnalyticsView(container, topbarRight) {
  let days = 30;

  topbarRight.innerHTML = `
    <select class="gtask-filter-select" id="an-days" title="Período de análisis">
      <option value="7">Últimos 7 días</option>
      <option value="30" selected>Últimos 30 días</option>
      <option value="90">Últimos 90 días</option>
      <option value="365">Último año</option>
    </select>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="an-refresh">${icon('refresh', 14)} Actualizar</button>
    <button type="button" class="os-btn os-btn-danger os-btn-sm os-btn-pill" id="an-reset">${icon('trash', 14)} Reiniciar</button>
  `;

  function fmtDur(sec) {
    const s = Number(sec || 0);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  async function load() {
    container.innerHTML = renderSkeleton('stats');
    const [d, community] = await Promise.all([
      api(`/api/analytics?days=${days}`),
      api('/api/admin/community-stats').catch(() => ({ users: [], totals: {} })),
    ]);
    const s = d.summary || {};
    const communityUsers = community.users || [];
    const communityTotals = community.totals || {};
    const daily = d.daily || [];
    const devices = d.devices || [];
    const referrers = d.referrers || [];
    const topPages = d.topPages || [];
    const topSections = d.topSections || [];
    const topClicks = d.topClicks || [];
    const recentEvents = d.recentEvents || [];

    const avgDailyViews = daily.length ? (Number(s.pageviews || 0) / daily.length).toFixed(1) : '0';
    const pagesPerSession = s.uniqueSessions > 0 ? (Number(s.pageviews || 0) / s.uniqueSessions).toFixed(1) : '0';
    const totalDevSessions = Math.max(1, devices.reduce((acc, x) => acc + Number(x.sessions || 0), 0));
    const topDevice = devices[0] ? `${devices[0].device} (${Math.round((devices[0].sessions / totalDevSessions) * 100)}%)` : 'Sin datos';
    const devColors = { desktop: '#c8f31d', mobile: '#60a5fa', tablet: '#a78bfa' };

    const maxPage = Math.max(1, ...topPages.map((x) => Number(x.views || 0)));
    const maxSec = Math.max(1, ...topSections.map((x) => Number(x.views || 0)));
    const maxClick = Math.max(1, ...topClicks.map((x) => Number(x.clicks || 0)));
    const maxRef = Math.max(1, ...referrers.map((x) => Number(x.sessions || 0)));

    const ignoreOn = localStorage.getItem('agustinst_ignore_analytics') !== '0';

    container.innerHTML = `
      <div style="max-width:1160px;margin:0 auto;">
        <div class="os-card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;border-color:rgba(200,243,29,0.22);padding:12px 16px;">
          <span style="font-size:12.5px;color:var(--os-text-2);">
            ${ignoreOn ? '<strong style="color:var(--os-accent);">Filtro Admin activo:</strong> tus visitas desde este dispositivo se excluyen para mantener métricas limpias.' : 'Modo pruebas: tus visitas desde este navegador se están contabilizando.'}
          </span>
          <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-toggle-ignore">${ignoreOn ? 'Contarme para pruebas' : 'Volver a excluir'}</button>
        </div>

        <!-- 6 Executive KPIs -->
        <div class="os-grid-3" style="margin-bottom:16px;">
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Visitas totales</span>${icon('barChart', 14)}</div>
            <div class="dash-kpi-num" style="color:var(--os-accent);">${s.pageviews || 0}</div>
            <div class="dash-kpi-sub"><span>Promedio diario</span><strong>${avgDailyViews}/día</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Sesiones únicas</span>${icon('globe', 14)}</div>
            <div class="dash-kpi-num">${s.uniqueSessions || 0}</div>
            <div class="dash-kpi-sub"><span>Páginas por sesión</span><strong>${pagesPerSession}</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Clicks e interacción</span>${icon('sparkles', 14)}</div>
            <div class="dash-kpi-num">${s.totalClicks || 0}</div>
            <div class="dash-kpi-sub"><span>Clicks por sesión</span><strong>${s.clicksPerSession || 0}</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Tiempo promedio</span>${icon('calendar', 14)}</div>
            <div class="dash-kpi-num">${fmtDur(s.avgDurationSec)}</div>
            <div class="dash-kpi-sub"><span>Sesión máxima</span><strong>${fmtDur(s.maxDurationSec)}</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Secciones vistas</span>${icon('layers', 14)}</div>
            <div class="dash-kpi-num">${s.sectionViews || 0}</div>
            <div class="dash-kpi-sub"><span>Período activo</span><strong>${days} días</strong></div>
          </div>
          <div class="dash-kpi">
            <div class="dash-kpi-top"><span>Dispositivo principal</span>${icon('grid', 14)}</div>
            <div class="dash-kpi-num" style="font-size:21px;text-transform:capitalize;">${esc(topDevice)}</div>
            <div class="dash-kpi-sub"><span>Fuentes detectadas</span><strong>${referrers.length}</strong></div>
          </div>
        </div>

        <!-- Daily SVG Area + Line Chart -->
        <div class="os-card" style="margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
            <div>
              <h3 style="margin:0;font-size:15px;">Evolución diaria de tráfico e interacción</h3>
              <span style="font-size:12px;color:var(--os-text-3);">Últimos ${days} días · pasá el cursor o tocá los puntos para ver el detalle</span>
            </div>
            <div style="display:flex;gap:12px;font-size:12px;color:var(--os-text-2);">
              <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:9px;height:9px;border-radius:99px;background:#c8f31d;"></span>Visitas</span>
              <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:9px;height:9px;border-radius:99px;background:#60a5fa;"></span>Clicks</span>
            </div>
          </div>
          ${buildAreaChartSvg(daily)}
        </div>

        <!-- Audience: Devices & Referrers -->
        <div class="os-grid-2" style="margin-bottom:16px;">
          <div class="os-card">
            <h3 style="margin:0 0 8px;font-size:14.5px;">Dispositivos</h3>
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

          <div class="os-card">
            <h3 style="margin:0 0 12px;font-size:14.5px;">Fuentes de tráfico (Referrers)</h3>
            ${
              referrers.length
                ? referrers
                    .map((rf) => {
                      const pct = Math.round((Number(rf.sessions || 0) / maxRef) * 100);
                      return `<div style="margin-bottom:10px;">
                        <div style="display:flex;justify-content:space-between;font-size:12.5px;">
                          <span style="color:var(--os-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(rf.referrer || 'Directo')}</span>
                          <strong>${rf.sessions} ses.</strong>
                        </div>
                        <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${pct}%;background:var(--os-purple);"></div></div>
                      </div>`;
                    })
                    .join('')
                : `<p style="color:var(--os-text-3);font-size:13px;">Sin datos de referrers.</p>`
            }
          </div>
        </div>

        <!-- Behavior: Top Pages, Top Sections, Top Clicks -->
        <div class="os-grid-3" style="margin-bottom:16px;">
          <div class="os-card">
            <h3 style="margin:0 0 12px;font-size:14px;">Páginas más visitadas</h3>
            ${topPages.length ? topPages.map((r) => `
              <div style="margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;font-size:12.5px;gap:8px;">
                  <span style="font-family:var(--font-mono);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-text);">${esc(r.path)}</span>
                  <strong>${r.views}</strong>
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
            <h3 style="margin:0 0 12px;font-size:14px;">Clicks más frecuentes</h3>
            ${topClicks.length ? topClicks.map((r) => `
              <div style="margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;font-size:12.5px;gap:8px;">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-text);">${esc(r.target)}</span>
                  <strong>${r.clicks}</strong>
                </div>
                <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${Math.round((r.clicks / maxClick) * 100)}%;background:var(--os-blue);"></div></div>
              </div>`).join('') : '<p style="color:var(--os-text-3);font-size:13px;">Sin datos.</p>'}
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
                                 : `<button type="button" class="os-btn os-btn-sm ${u.is_banned ? '' : 'os-btn-danger'}" data-ban-user="${esc(u.id)}" data-next-ban="${u.is_banned ? '0' : '1'}">${u.is_banned ? 'Reactivar' : 'Suspender + IP'}</button>`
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
                         <th>Ruta / Objetivo</th>
                         <th>Dispositivo</th>
                         <th>Origen</th>
                         <th>Fecha</th>
                       </tr>
                     </thead>
                     <tbody>
                       ${recentEvents
                         .map(
                           (ev) => `
                         <tr>
                           <td><span class="os-pill ${ev.event_type === 'click' ? 'os-pill--blue' : ev.event_type === 'pageview' ? 'os-pill--accent' : ''}">${esc(ev.event_type)}</span></td>
                           <td style="color:var(--os-text);">${esc(ev.target || ev.path)}</td>
                           <td style="text-transform:capitalize;">${esc(ev.device || 'desktop')}</td>
                           <td>${esc(ev.referrer || 'Directo')}</td>
                           <td style="white-space:nowrap;color:var(--os-text-3);">${fmtDateTime(ev.created_at)}</td>
                         </tr>`
                         )
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : `<p style="color:var(--os-text-3);font-size:13px;margin:0;">Sin eventos registrados todavía.</p>`
          }
        </div>
      </div>
    `;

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
          await load();
        });
      };
    });
  }

  document.getElementById('an-days').onchange = (e) => {
    days = Number(e.target.value);
    load();
  };
  document.getElementById('an-refresh').onclick = () =>
    withLoading(document.getElementById('an-refresh'), () => {
      invalidateApiCache('/api/analytics');
      invalidateApiCache('/api/admin/community-stats');
      return load();
    }, 'Actualizando…');
  document.getElementById('an-reset').onclick = () => {
    if (!confirm('¿Reiniciar todas las estadísticas? Esta acción no se puede deshacer.')) return;
    withLoading(document.getElementById('an-reset'), async () => {
      await api('/api/analytics', { method: 'DELETE' });
      toast('Estadísticas reiniciadas');
      await load();
    }, 'Reiniciando…');
  };

  await load();
}
