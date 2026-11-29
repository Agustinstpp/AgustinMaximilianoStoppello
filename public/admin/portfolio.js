// Portfolio CMS (Projects, Brand Works, Blog Posts) + Site Analytics

import { api, esc, toast, uploadImageR2, pickImage, fmtDate } from './api.js';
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

export async function renderBrandsView(container, topbarRight, openModal) {
  let cache = [];
  topbarRight.innerHTML = `<button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-new-brand">+ Nuevo trabajo</button>`;

  async function load() {
    const { brand_works } = await api('/api/get-brand-works');
    cache = brand_works || [];
    container.innerHTML = `
      <h2 style="margin:0 0 16px;font-size:19px;">Trabajos por Marca (${cache.length})</h2>
      ${
        cache.length
          ? cache
              .map(
                (b) => `
              <div class="os-list-row">
                <div style="display:flex;align-items:center;gap:14px;">
                  ${b.image_url ? `<img src="${esc(b.image_url)}" style="width:52px;height:38px;object-fit:cover;border-radius:6px;">` : ''}
                  <div>
                    <div style="font-weight:700;">${esc(b.title)} <span class="os-pill">${esc(b.brand)}</span></div>
                    <div style="font-size:12.5px;color:var(--os-text-2);">${esc(b.role || '')} ${b.year ? `· ${esc(b.year)}` : ''}</div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="os-btn os-btn-sm" data-b-edit="${b.id}">Editar</button>
                  <button type="button" class="os-btn os-btn-danger os-btn-sm" data-b-del="${b.id}">Borrar</button>
                </div>
              </div>`
              )
              .join('')
          : `<p style="color:var(--os-text-3);">No hay trabajos de marca.</p>`
      }
    `;

    container.querySelectorAll('[data-b-edit]').forEach((btn) => {
      btn.onclick = () => openBrandForm(cache.find((x) => x.id === Number(btn.dataset.bEdit)));
    });
    container.querySelectorAll('[data-b-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('¿Eliminar este trabajo de marca?')) return;
        await api('/api/delete-brand-work', { method: 'DELETE', body: { id: Number(btn.dataset.bDel) } });
        toast('Trabajo eliminado');
        load();
      };
    });
  }

  function openBrandForm(b = null) {
    openModal({
      title: b ? 'Editar trabajo de marca' : 'Nuevo trabajo de marca',
      body: `
        <div class="os-grid-2">
          <div class="os-field"><label>Marca *</label><input class="os-input" id="bf-brand" value="${esc(b?.brand || '')}" placeholder="Ej: Puma, TCL"></div>
          <div class="os-field"><label>Año</label><input class="os-input" id="bf-year" value="${esc(b?.year || '2025')}"></div>
        </div>
        <div class="os-field"><label>Título *</label><input class="os-input" id="bf-title" value="${esc(b?.title || '')}"></div>
        <div class="os-field"><label>Rol</label><input class="os-input" id="bf-role" value="${esc(b?.role || '')}" placeholder="Diseño UX/UI"></div>
        <div class="os-field"><label>Descripción</label><textarea class="os-textarea" id="bf-desc" rows="3">${esc(b?.description || '')}</textarea></div>
        <div class="os-field">
          <label>Imagen (URL o subir)</label>
          <div style="display:flex;gap:6px;">
            <input class="os-input" id="bf-img" value="${esc(b?.image_url || '')}">
            <button type="button" class="os-btn os-btn-sm" id="bf-upload">${icon('upload', 13)} Subir</button>
          </div>
        </div>
        <div class="os-field"><label>Link externo</label><input class="os-input" id="bf-link" value="${esc(b?.link_url || '')}"></div>
      `,
      confirmText: b ? 'Guardar' : 'Crear',
      onOpen: () => {
        document.getElementById('bf-upload').onclick = () =>
          pickImage(async (file) => {
            const url = await uploadImageR2(file);
            document.getElementById('bf-img').value = url;
            toast('Imagen subida');
          });
      },
      onConfirm: async () => {
        const payload = {
          brand: document.getElementById('bf-brand').value.trim(),
          year: document.getElementById('bf-year').value.trim(),
          title: document.getElementById('bf-title').value.trim(),
          role: document.getElementById('bf-role').value.trim(),
          description: document.getElementById('bf-desc').value.trim(),
          image_url: document.getElementById('bf-img').value.trim(),
          link_url: document.getElementById('bf-link').value.trim(),
        };
        if (!payload.brand || !payload.title) {
          toast('Marca y título son obligatorios', 'err');
          return false;
        }
        if (b) payload.id = b.id;
        await api(b ? '/api/update-brand-work' : '/api/create-brand-work', { method: b ? 'PUT' : 'POST', body: payload });
        toast('Guardado');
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
    const { posts } = await api('/api/get-posts?include_hidden=true');
    cache = posts || [];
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
    `;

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

// ─── Site Analytics ───────────────────────────────────────────────────────────

export async function renderAnalyticsView(container, topbarRight) {
  let days = 30;

  topbarRight.innerHTML = `
    <select class="os-select" id="an-days" style="width:120px;padding:5px 8px;font-size:12px;">
      <option value="7">7 días</option>
      <option value="30" selected>30 días</option>
      <option value="90">90 días</option>
      <option value="365">1 año</option>
    </select>
    <button type="button" class="os-btn os-btn-sm" id="an-refresh">↻ Actualizar</button>
    <button type="button" class="os-btn os-btn-danger os-btn-sm" id="an-reset">Reiniciar</button>
  `;

  function fmtDur(sec) {
    const s = Number(sec || 0);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  async function load() {
    container.innerHTML = `<p style="color:var(--os-text-3);">Cargando estadísticas…</p>`;
    const d = await api(`/api/analytics?days=${days}`);
    const s = d.summary || {};
    const maxDaily = Math.max(1, ...(d.daily || []).map((x) => Number(x.pageviews || 0)));
    const maxSec = Math.max(1, ...(d.topSections || []).map((x) => Number(x.views || 0)));
    const maxClick = Math.max(1, ...(d.topClicks || []).map((x) => Number(x.clicks || 0)));

    const ignoreOn = localStorage.getItem('agustinst_ignore_analytics') !== '0';

    container.innerHTML = `
      <div class="os-card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;border-color:rgba(200,243,29,0.25);">
        <span style="font-size:12.5px;color:var(--os-text-2);">
          ${ignoreOn ? '<strong style="color:var(--os-accent);">Modo Admin activo:</strong> tus visitas desde este navegador no alteran las métricas.' : 'Tus visitas desde este navegador se están contando (modo pruebas).'}
        </span>
        <button type="button" class="os-btn os-btn-sm" id="btn-toggle-ignore">${ignoreOn ? 'Contarme para pruebas' : 'Volver a ignorarme'}</button>
      </div>

      <div class="os-grid-4" style="margin-bottom:16px;">
        <div class="os-card"><div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Visitas</div><div class="stat-kpi-val" style="color:var(--os-accent);">${s.pageviews || 0}</div><div style="font-size:12px;color:var(--os-text-3);">${s.uniqueSessions || 0} sesiones únicas</div></div>
        <div class="os-card"><div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Clicks totales</div><div class="stat-kpi-val">${s.totalClicks || 0}</div><div style="font-size:12px;color:var(--os-text-3);">${s.clicksPerSession || 0} por sesión</div></div>
        <div class="os-card"><div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Tiempo promedio</div><div class="stat-kpi-val">${fmtDur(s.avgDurationSec)}</div><div style="font-size:12px;color:var(--os-text-3);">Máx: ${fmtDur(s.maxDurationSec)}</div></div>
        <div class="os-card"><div style="font-size:11.5px;color:var(--os-text-3);text-transform:uppercase;">Secciones vistas</div><div class="stat-kpi-val">${s.sectionViews || 0}</div><div style="font-size:12px;color:var(--os-text-3);">Últimos ${days} días</div></div>
      </div>

      <div class="os-card" style="margin-bottom:16px;">
        <h3 style="margin:0 0 12px;font-size:14px;">Tráfico diario</h3>
        <div style="display:flex;align-items:flex-end;gap:4px;height:130px;padding-top:10px;">
          ${
            (d.daily || []).length
              ? d.daily
                  .map((day) => {
                    const h = Math.max(4, Math.round((Number(day.pageviews || 0) / maxDaily) * 110));
                    return `<div title="${esc(day.day)}: ${day.pageviews} visitas, ${day.clicks} clicks" style="flex:1;min-width:6px;height:${h}px;background:var(--os-accent);border-radius:4px 4px 0 0;opacity:.85;"></div>`;
                  })
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;">Sin datos diarios en este período.</p>`
          }
        </div>
      </div>

      <div class="os-grid-2">
        <div class="os-card">
          <h3 style="margin:0 0 12px;font-size:14px;">Secciones más vistas</h3>
          ${(d.topSections || []).length ? d.topSections.map((r) => `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:12.5px;"><span>${esc(r.target)}</span><strong>${r.views}</strong></div>
              <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${Math.round((r.views / maxSec) * 100)}%;"></div></div>
            </div>`).join('') : '<p style="color:var(--os-text-3);font-size:13px;">Sin datos.</p>'}
        </div>
        <div class="os-card">
          <h3 style="margin:0 0 12px;font-size:14px;">Clicks más frecuentes</h3>
          ${(d.topClicks || []).length ? d.topClicks.map((r) => `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:12.5px;"><span>${esc(r.target)}</span><strong>${r.clicks}</strong></div>
              <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${Math.round((r.clicks / maxClick) * 100)}%;background:var(--os-blue);"></div></div>
            </div>`).join('') : '<p style="color:var(--os-text-3);font-size:13px;">Sin datos.</p>'}
        </div>
      </div>
    `;

    document.getElementById('btn-toggle-ignore').onclick = () => {
      localStorage.setItem('agustinst_ignore_analytics', ignoreOn ? '0' : '1');
      load();
    };
  }

  document.getElementById('an-days').onchange = (e) => {
    days = Number(e.target.value);
    load();
  };
  document.getElementById('an-refresh').onclick = load;
  document.getElementById('an-reset').onclick = async () => {
    if (!confirm('¿Reiniciar todas las estadísticas? Esta acción no se puede deshacer.')) return;
    await api('/api/analytics', { method: 'DELETE' });
    toast('Estadísticas reiniciadas');
    load();
  };

  await load();
}
