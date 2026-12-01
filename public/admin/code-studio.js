// Code Studio Panel (Preview, Files + GitHub Repo Loader, Review/Diff, Console, Plugins, Branch & PR)

import { api, esc, toast } from './api.js';
import { icon } from './icons.js';

export const CODE_SUGGESTIONS = [
  {
    icon: 'eye',
    title: 'Landing interactiva con Preview',
    prompt: 'Creá una landing moderna estilo dark glass para Smart Techs Argentina con hero, tarjetas de servicios interactivas y formulario de contacto funcional en index.html.',
  },
  {
    icon: 'barChart',
    title: 'Dashboard de métricas UI',
    prompt: 'Generá un mini dashboard interactivo en index.html con KPIs, gráfico SVG animado y filtro por período para previsualizar en vivo.',
  },
  {
    icon: 'gitBranch',
    title: 'Revisar y mejorar un archivo de GitHub',
    prompt: 'Analizá el archivo activo que cargué en Code Studio, proponé mejoras de rendimiento y limpieza, y devolvé el archivo actualizado para revisarlo en Review/Diff.',
  },
  {
    icon: 'code',
    title: 'Componente reutilizable HTML/CSS/JS',
    prompt: 'Creá una calculadora de presupuestos interactiva para clientes web con exportación de resumen en index.html, styles.css y app.js.',
  },
];

// Simple Myers-like LCS line diff for Review tab
export function computeLineDiff(oldText, newText) {
  const a = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText || '').replace(/\r\n/g, '\n').split('\n');
  if (oldText === null || oldText === undefined) {
    return b.map((line, i) => ({ type: 'add', line, oldNo: null, newNo: i + 1 }));
  }

  // Cap very large files to avoid O(N*M) slowdown in browser
  if (a.length * b.length > 180000) {
    const out = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] === b[i]) {
        out.push({ type: 'ctx', line: b[i] ?? '', oldNo: i + 1, newNo: i + 1 });
      } else {
        if (i < a.length) out.push({ type: 'del', line: a[i], oldNo: i + 1, newNo: null });
        if (i < b.length) out.push({ type: 'add', line: b[i], oldNo: null, newNo: i + 1 });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', line: a[i], oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', line: a[i], oldNo: i + 1, newNo: null });
      i++;
    } else {
      out.push({ type: 'add', line: b[j], oldNo: null, newNo: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: 'del', line: a[i], oldNo: i + 1, newNo: null });
    i++;
  }
  while (j < n) {
    out.push({ type: 'add', line: b[j], oldNo: null, newNo: j + 1 });
    j++;
  }
  return out;
}

export function buildPreviewSrcdoc(filesMap) {
  const entries = Array.from(filesMap.values());
  const htmlFile =
    filesMap.get('index.html') ||
    entries.find((f) => /\.html?$/i.test(f.path)) ||
    entries.find((f) => /\.svg$/i.test(f.path));

  if (!htmlFile) return null;

  const consoleBridge = `<script>
(function(){
  function send(level, args){
    try {
      var text = Array.prototype.map.call(args, function(a){
        if (typeof a === 'object') { try { return JSON.stringify(a); } catch(e) { return String(a); } }
        return String(a);
      }).join(' ');
      parent.postMessage({ __yvyPreviewLog: true, level: level, text: text }, '*');
    } catch(e){}
  }
  ['log','warn','error','info'].forEach(function(k){
    var orig = console[k];
    console[k] = function(){ send(k, arguments); if (orig) orig.apply(console, arguments); };
  });
  window.addEventListener('error', function(e){
    send('error', [e.message + (e.lineno ? ' (línea ' + e.lineno + ')' : '')]);
  });
})();
<\/script>`;

  if (/\.svg$/i.test(htmlFile.path)) {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#0d0e12;}</style>${consoleBridge}</head><body>${htmlFile.content}</body></html>`;
  }

  let html = String(htmlFile.content || '');
  const cssFiles = entries.filter((f) => /\.css$/i.test(f.path));
  const jsFiles = entries.filter((f) => /\.(m?js)$/i.test(f.path));

  const inlineCss = cssFiles.map((f) => `<style data-file="${f.path}">\n${f.content}\n</style>`).join('\n');
  const inlineJs = jsFiles.map((f) => `<script data-file="${f.path}">\n${f.content}\n<\/script>`).join('\n');

  // Remove relative link/script tags pointing to virtual files we inline
  for (const f of cssFiles) {
    const base = f.path.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp(`<link[^>]+href=["'](?:\\.?\\/)?${base}["'][^>]*>`, 'gi'), '');
  }
  for (const f of jsFiles) {
    const base = f.path.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    html = html.replace(new RegExp(`<script[^>]+src=["'](?:\\.?\\/)?${base}["'][^>]*>\\s*<\\/script>`, 'gi'), '');
  }

  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${consoleBridge}${inlineCss}</head><body>${html}${inlineJs}</body></html>`;
  } else {
    if (/<head[\s>]/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${consoleBridge}\n${inlineCss}`);
    } else {
      html = `${consoleBridge}\n${inlineCss}\n${html}`;
    }
    if (inlineJs) {
      if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `${inlineJs}\n</body>`);
      } else {
        html += `\n${inlineJs}`;
      }
    }
  }

  return html;
}

export function createCodeStudioState() {
  return {
    tab: 'preview', // 'preview' | 'files' | 'review' | 'console' | 'plugins'
    previewViewport: 'desktop', // 'desktop' | 'mobile'
    files: new Map(), // path -> { path, content, originalContent, fromGithub, repo }
    activeFile: null,
    consoleLogs: [],
    plugins: {
      workspace: true,
      actions: true,
      preview: true,
      github: true,
    },
    github: {
      repos: [],
      reposLoaded: false,
      selectedRepo: '',
      branch: 'main',
      branches: [],
      tree: [],
      treeFilter: '',
      loadingTree: false,
      lastPr: null,
    },
    sandbox: {
      quota: null,
      loaded: false,
      running: false,
      cwd: '/workspace',
      syncBeforeExec: true,
      history: [],
      histIdx: -1,
    },
  };
}

export function addStudioLog(studio, level, text) {
  const time = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  studio.consoleLogs.push({ id: Date.now() + Math.random(), level, text: String(text || ''), time });
  if (studio.consoleLogs.length > 150) studio.consoleLogs.shift();
}

export function getModifiedFiles(studio) {
  return Array.from(studio.files.values()).filter(
    (f) => f.originalContent === null || f.originalContent !== f.content
  );
}

export function applyAiFilesToStudio(studio, generatedFiles) {
  if (!Array.isArray(generatedFiles) || !generatedFiles.length) return 0;
  let hasVisual = false;
  for (const gf of generatedFiles) {
    if (!gf?.path) continue;
    const prev = studio.files.get(gf.path);
    studio.files.set(gf.path, {
      path: gf.path,
      content: String(gf.content || ''),
      originalContent: prev ? prev.originalContent : null,
      fromGithub: prev ? prev.fromGithub : false,
      repo: prev ? prev.repo : studio.github.selectedRepo || '',
    });
    studio.activeFile = gf.path;
    if (/\.(html?|css|svg)$/i.test(gf.path)) hasVisual = true;
    addStudioLog(studio, 'info', `IA actualizó ${gf.path} (${String(gf.content || '').split('\n').length} líneas)`);
  }
  if (hasVisual && studio.plugins.preview) {
    studio.tab = 'preview';
  } else if (studio.tab === 'preview' && !buildPreviewSrcdoc(studio.files)) {
    studio.tab = 'files';
  }
  return generatedFiles.length;
}

export function renderCodeStudioHtml(studio) {
  const modFiles = getModifiedFiles(studio);
  const allFiles = Array.from(studio.files.values());
  const activeObj = studio.activeFile ? studio.files.get(studio.activeFile) : allFiles[0] || null;
  if (activeObj && !studio.activeFile) studio.activeFile = activeObj.path;

  let bodyHtml = '';

  if (studio.tab === 'preview') {
    const srcdoc = buildPreviewSrcdoc(studio.files);
    bodyHtml = `
      <div class="cs-preview-bar">
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="os-btn os-btn-sm ${studio.previewViewport === 'desktop' ? 'os-btn-accent' : 'os-btn-ghost'}" data-cs-vp="desktop" title="Vista escritorio">${icon('monitor', 13)} Escritorio</button>
          <button type="button" class="os-btn os-btn-sm ${studio.previewViewport === 'mobile' ? 'os-btn-accent' : 'os-btn-ghost'}" data-cs-vp="mobile" title="Vista móvil">${icon('smartphone', 13)} Móvil</button>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-reload-preview" title="Recargar preview">${icon('refresh', 13)} Recargar</button>
          ${srcdoc ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-download-html" title="Descargar HTML">${icon('download', 13)} HTML</button>` : ''}
        </div>
      </div>
      <div class="cs-preview-stage ${studio.previewViewport === 'mobile' ? 'is-mobile' : ''}">
        ${
          srcdoc
            ? `<iframe id="cs-preview-frame" class="cs-preview-frame" sandbox="allow-scripts allow-forms allow-modals" title="Preview en vivo"></iframe>`
            : `<div class="cs-empty-state">
                 <div class="cs-empty-icon">${icon('eye', 24)}</div>
                 <strong>Preview en vivo listo</strong>
                 <p>Pedile a la IA una landing, dashboard o componente en el chat, o creá un <code>index.html</code> en la pestaña <strong>Files</strong> para verlo renderizado aquí al instante.</p>
               </div>`
        }
      </div>
    `;
  } else if (studio.tab === 'files') {
    const filteredTree = studio.github.treeFilter
      ? studio.github.tree.filter((f) => f.path.toLowerCase().includes(studio.github.treeFilter.toLowerCase()))
      : studio.github.tree;

    bodyHtml = `
      <div class="cs-files-layout">
        <div class="cs-files-tree">
          <div class="cs-tree-section-head">
            <span>Workspace (${allFiles.length})</span>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-new-file" style="padding:2px 6px;font-size:11px;">${icon('plus', 11)} Nuevo</button>
          </div>
          <div class="cs-file-list">
            ${
              allFiles.length
                ? allFiles
                    .map((f) => {
                      const dirty = f.originalContent === null || f.originalContent !== f.content;
                      return `
                        <button type="button" class="cs-file-item ${studio.activeFile === f.path ? 'active' : ''}" data-cs-file="${esc(f.path)}">
                          <span class="cs-file-name">${icon('fileText', 12)} ${esc(f.path)}</span>
                          ${dirty ? '<span class="cs-dirty-dot" title="Modificado"></span>' : ''}
                        </button>`;
                    })
                    .join('')
                : `<div style="padding:8px;font-size:11.5px;color:var(--os-text-3);">Sin archivos todavía.</div>`
            }
          </div>

          ${
            studio.plugins.github
              ? `<div class="cs-gh-box">
                   <div class="cs-tree-section-head" style="margin-top:6px;">
                     <span>${icon('github', 12)} GitHub Repo</span>
                   </div>
                   <select class="gtask-filter-select" id="cs-gh-repo" style="width:100%;font-size:11.5px;margin-bottom:6px;">
                     <option value="">Conectar repositorio…</option>
                     ${studio.github.repos
                       .map((r) => `<option value="${esc(r.full_name)}" ${studio.github.selectedRepo === r.full_name ? 'selected' : ''}>${esc(r.full_name)}</option>`)
                       .join('')}
                   </select>
                   ${
                     studio.github.selectedRepo
                       ? `<input type="text" class="os-input" id="cs-gh-filter" placeholder="Filtrar archivo…" value="${esc(studio.github.treeFilter)}" style="font-size:11.5px;padding:5px 8px;margin-bottom:6px;">
                          <div class="cs-gh-tree-list">
                            ${
                              studio.github.loadingTree
                                ? `<div style="padding:6px;font-size:11.5px;color:var(--os-text-3);">Cargando archivos…</div>`
                                : filteredTree.slice(0, 60).map(
                                    (tf) => `<button type="button" class="cs-file-item" data-cs-gh-open="${esc(tf.path)}"><span class="cs-file-name">${esc(tf.path)}</span></button>`
                                  ).join('') || `<div style="padding:6px;font-size:11.5px;color:var(--os-text-3);">Sin coincidencias.</div>`
                            }
                          </div>`
                       : ''
                   }
                 </div>`
              : ''
          }
        </div>

        <div class="cs-editor-pane">
          ${
            activeObj
              ? `<div class="cs-editor-head">
                   <span style="font-family:var(--font-mono);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(activeObj.path)}</span>
                   <div style="display:flex;align-items:center;gap:4px;">
                     <span style="font-size:11px;color:var(--os-text-3);">${activeObj.content.split('\n').length} líneas</span>
                     <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-copy-file" style="padding:2px 8px;font-size:11px;">Copiar</button>
                     <button type="button" class="os-icon-action is-danger" id="cs-del-file" title="Cerrar archivo" style="width:24px;height:24px;">×</button>
                   </div>
                 </div>
                 <textarea id="cs-code-editor" class="cs-code-editor" spellcheck="false">${esc(activeObj.content)}</textarea>`
              : `<div class="cs-empty-state">
                   <div class="cs-empty-icon">${icon('code', 24)}</div>
                   <strong>Editor de Archivos</strong>
                   <p>Creá un archivo nuevo, pedile código a la IA o abrí un archivo real desde tu repositorio de GitHub.</p>
                 </div>`
          }
        </div>
      </div>
    `;
  } else if (studio.tab === 'review') {
    bodyHtml = `
      <div class="cs-review-wrap">
        <div class="cs-review-top">
          <div>
            <strong>Revisión de cambios (${modFiles.length} archivo${modFiles.length === 1 ? '' : 's'})</strong>
            <div style="font-size:11.5px;color:var(--os-text-3);">Revisá línea por línea antes de crear una rama alternativa o Pull Request en GitHub.</div>
          </div>
          ${
            modFiles.length && studio.plugins.github
              ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="cs-open-pr-modal">${icon('gitPull', 13)} Crear Rama / PR</button>`
              : ''
          }
        </div>
        ${
          studio.github.lastPr
            ? `<div class="cs-pr-banner">
                 <span>${icon('gitBranch', 14)} Rama <code>${esc(studio.github.lastPr.branch)}</code> subida en <strong>${esc(studio.github.lastPr.repo)}</strong></span>
                 <div style="display:flex;gap:6px;">
                   <a href="${esc(studio.github.lastPr.branchUrl)}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-ghost os-btn-sm">Ver rama ${icon('external', 11)}</a>
                   ${studio.github.lastPr.prUrl ? `<a href="${esc(studio.github.lastPr.prUrl)}" target="_blank" rel="noopener noreferrer" class="os-btn os-btn-accent os-btn-sm">PR #${esc(studio.github.lastPr.prNumber)} ${icon('external', 11)}</a>` : ''}
                 </div>
               </div>`
            : ''
        }
        ${
          modFiles.length
            ? modFiles
                .map((f) => {
                  const diff = computeLineDiff(f.originalContent, f.content);
                  const adds = diff.filter((d) => d.type === 'add').length;
                  const dels = diff.filter((d) => d.type === 'del').length;
                  const visibleLines = diff.slice(0, 260);
                  return `
                    <div class="cs-diff-card">
                      <div class="cs-diff-head">
                        <span style="font-family:var(--font-mono);font-size:12px;">${esc(f.path)} ${f.originalContent === null ? '<span class="os-pill os-pill--accent" style="font-size:10px;margin-left:4px;">Nuevo</span>' : ''}</span>
                        <div style="display:flex;align-items:center;gap:8px;">
                          <span style="color:#4ade80;font-family:var(--font-mono);font-size:11.5px;">+${adds}</span>
                          <span style="color:#fb7185;font-family:var(--font-mono);font-size:11.5px;">-${dels}</span>
                          <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-cs-revert="${esc(f.path)}" style="padding:2px 8px;font-size:11px;">${icon('undo', 11)} Descartar</button>
                        </div>
                      </div>
                      <div class="cs-diff-body">
                        ${visibleLines
                          .map(
                            (d) =>
                              `<div class="cs-diff-line is-${d.type}"><span class="cs-diff-sign">${d.type === 'add' ? '+' : d.type === 'del' ? '-' : ' '}</span><span class="cs-diff-code">${esc(d.line)}</span></div>`
                          )
                          .join('')}
                        ${diff.length > 260 ? `<div style="padding:6px 10px;font-size:11px;color:var(--os-text-3);">… y ${diff.length - 260} líneas más</div>` : ''}
                      </div>
                    </div>`;
                })
                .join('')
            : `<div class="cs-empty-state">
                 <div class="cs-empty-icon">${icon('diff', 24)}</div>
                 <strong>Sin cambios pendientes</strong>
                 <p>Cuando la IA genere o edite archivos (o cuando modifiques un archivo en <strong>Files</strong>), acá vas a ver el diff línea por línea.</p>
               </div>`
        }
      </div>
    `;
  } else if (studio.tab === 'console') {
    const q = studio.sandbox.quota;
    const pctAvail = q ? q.pctAvailable : 100;
    const usedMin = q ? q.usedMinutes : 0;
    const capMin = q ? q.capMinutes : 4200;
    const tone = pctAvail <= 10 ? 'danger' : pctAvail <= 30 ? 'warn' : 'ok';
    const isWarm = Boolean(q?.isWarm);
    const isBlocked = Boolean(q?.blocked);

    bodyHtml = `
      <div class="cs-console-wrap">
        <div class="cs-sandbox-bar">
          <div class="cs-sandbox-bar-top">
            <span style="font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:6px;">
              ${icon('terminal', 13)} Terminal Linux (Sandbox)
              <span class="os-pill ${isWarm ? 'os-pill--accent' : ''}" style="font-size:10px;">${isWarm ? 'Activo · auto-sleep 2m' : 'En reposo · $0'}</span>
            </span>
            <div style="display:flex;align-items:center;gap:4px;">
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-sb-sync" title="Copiar archivos del Studio a /workspace" ${studio.sandbox.running || isBlocked ? 'disabled' : ''}>${icon('upload', 12)} Sync</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-sb-stop" title="Apagar contenedor ahora para ahorrar cuota" ${studio.sandbox.running ? 'disabled' : ''}>Apagar</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-clear-console">Limpiar</button>
            </div>
          </div>
          <div class="cs-sandbox-quota">
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--os-text-2);margin-bottom:4px;">
              <span>Cuota mensual segura (<strong>$0 extra</strong> · tope 70h de 100h Workers Paid)</span>
              <span style="font-family:var(--font-mono);">${usedMin} / ${capMin} min (${pctAvail}% disp.)</span>
            </div>
            <div class="yvy-usage-track">
              <div class="yvy-usage-fill is-${tone}" style="width:${Math.max(2, Math.min(100, pctAvail))}%;"></div>
            </div>
          </div>
          <div class="cs-sandbox-chips">
            <button type="button" class="cs-cmd-chip" data-sb-quick="node -v && npm -v && python3 --version">node / python</button>
            <button type="button" class="cs-cmd-chip" data-sb-quick="ls -la /workspace">ls /workspace</button>
            <button type="button" class="cs-cmd-chip" data-sb-quick="node /workspace/app.js">node app.js</button>
            <label style="margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--os-text-3);cursor:pointer;">
              <input type="checkbox" id="cs-sb-autosync" ${studio.sandbox.syncBeforeExec ? 'checked' : ''} style="accent-color:var(--os-accent);">
              Sync archivos
            </label>
          </div>
        </div>

        <div class="cs-console-body" id="cs-console-body">
          ${
            studio.consoleLogs.length
              ? studio.consoleLogs
                  .map(
                    (l) => `
                  <div class="cs-log-row is-${esc(l.level)}">
                    <span class="cs-log-time">${esc(l.time)}</span>
                    <span class="cs-log-lvl">${esc(l.level.toUpperCase())}</span>
                    <span class="cs-log-msg">${esc(l.text)}</span>
                  </div>`
                  )
                  .join('')
              : `<div style="padding:16px;font-size:12px;color:var(--os-text-3);">Escribí un comando Linux abajo (ej: <code>node -v</code>, <code>python3 -c "print(2+2)"</code>, <code>ls -la</code>). El contenedor <strong>lite</strong> se apaga solo a los 2 minutos y está protegido por un tope mensual de 70h para no superar tus $5 USD.</div>`
          }
        </div>

        <div class="cs-term-input-bar">
          <span class="cs-term-prompt">agustin@sandbox:${esc(studio.sandbox.cwd)}$</span>
          <input type="text" id="cs-term-input" class="cs-term-input" placeholder="${isBlocked ? 'Tope mensual de seguridad alcanzado ($0 extra)' : 'Escribí un comando bash y presioná Enter…'}" ${studio.sandbox.running || isBlocked ? 'disabled' : ''} autocomplete="off" spellcheck="false">
          <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="cs-term-run" ${studio.sandbox.running || isBlocked ? 'disabled' : ''}>
            ${studio.sandbox.running ? 'Corriendo…' : `${icon('play', 12)} Ejecutar`}
          </button>
        </div>
      </div>
    `;
  } else if (studio.tab === 'plugins') {
    const items = [
      {
        key: 'github',
        icon: 'github',
        title: 'GitHub Repos, Ramas y Pull Requests',
        desc: 'Permite abrir archivos reales de tus repos, comparar cambios en Review y subir ramas alternativas con PR.',
      },
      {
        key: 'preview',
        icon: 'eye',
        title: 'Preview HTML/CSS/JS en vivo',
        desc: 'Renderiza automáticamente interfaces, componentes y landings en un sandbox seguro con consola integrada.',
      },
      {
        key: 'workspace',
        icon: 'layers',
        title: 'Contexto en vivo del sistema',
        desc: 'Inyecta tus tareas, issues, calendario, notas, blog y métricas para que Yvy o Gemini respondan con contexto real.',
      },
      {
        key: 'actions',
        icon: 'sparkles',
        title: 'Acciones automáticas en agustinst.code',
        desc: 'Habilita que la IA cree tareas, complete pendientes, agende eventos, guarde notas y borradores del blog.',
      },
    ];
    bodyHtml = `
      <div class="cs-plugins-wrap">
        <div style="margin-bottom:10px;">
          <strong style="font-size:13.5px;">Plugins &amp; Herramientas activas</strong>
          <div style="font-size:12px;color:var(--os-text-3);">Complementá tanto a <strong>Yvy · Smart Techs</strong> como a <strong>Google Gemini</strong> en esta sesión.</div>
        </div>
        <div class="cs-plugins-grid">
          ${items
            .map(
              (p) => `
            <label class="cs-plugin-card ${studio.plugins[p.key] ? 'is-on' : ''}">
              <div class="cs-plugin-icon">${icon(p.icon, 16)}</div>
              <div style="flex:1;min-width:0;">
                <strong>${esc(p.title)}</strong>
                <p>${esc(p.desc)}</p>
              </div>
              <input type="checkbox" data-cs-plugin="${esc(p.key)}" ${studio.plugins[p.key] ? 'checked' : ''} style="accent-color:var(--os-accent);width:17px;height:17px;cursor:pointer;">
            </label>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  return `
    <section class="cs-panel">
      <div class="cs-tabs-bar">
        <div class="cs-tabs">
          <button type="button" class="cs-tab ${studio.tab === 'preview' ? 'active' : ''}" data-cs-tab="preview">${icon('eye', 13)} Preview</button>
          <button type="button" class="cs-tab ${studio.tab === 'files' ? 'active' : ''}" data-cs-tab="files">${icon('folder', 13)} Files ${allFiles.length ? `<span class="cs-tab-badge">${allFiles.length}</span>` : ''}</button>
          <button type="button" class="cs-tab ${studio.tab === 'review' ? 'active' : ''}" data-cs-tab="review">${icon('diff', 13)} Review ${modFiles.length ? `<span class="cs-tab-badge is-accent">${modFiles.length}</span>` : ''}</button>
          <button type="button" class="cs-tab ${studio.tab === 'console' ? 'active' : ''}" data-cs-tab="console">${icon('terminal', 13)} Terminal ${studio.consoleLogs.length ? `<span class="cs-tab-badge">${studio.consoleLogs.length}</span>` : ''}</button>
          <button type="button" class="cs-tab ${studio.tab === 'plugins' ? 'active' : ''}" data-cs-tab="plugins">${icon('puzzle', 13)} Plugins</button>
        </div>
      </div>
      <div class="cs-body">
        ${bodyHtml}
      </div>
    </section>
  `;
}

export function openGithubBranchPrModal(studio, onDone) {
  document.getElementById('cs-pr-modal')?.remove();
  const modFiles = getModifiedFiles(studio);
  if (!modFiles.length) {
    toast('No hay archivos modificados para subir', 'err');
    return;
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').slice(0, 12);
  const defaultBranchName = `ai/studio-${stamp}`;
  const repoOptions = studio.github.repos.length
    ? studio.github.repos
        .map((r) => `<option value="${esc(r.full_name)}" ${studio.github.selectedRepo === r.full_name ? 'selected' : ''}>${esc(r.full_name)}</option>`)
        .join('')
    : `<option value="">Cargando repos…</option>`;

  const backdrop = document.createElement('div');
  backdrop.id = 'cs-pr-modal';
  backdrop.className = 'os-modal-backdrop';
  backdrop.innerHTML = `
    <div class="os-modal" style="max-width:540px;">
      <div class="os-modal-header">
        <h3 style="display:flex;align-items:center;gap:8px;margin:0;">${icon('gitPull', 17)} Subir cambios a rama alternativa en GitHub</h3>
        <button type="button" class="os-icon-action" id="cs-pr-close">×</button>
      </div>
      <div class="os-modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <label>
          <span style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:4px;">Repositorio destino</span>
          <select class="gtask-filter-select" id="cs-pr-repo" style="width:100%;">${repoOptions}</select>
        </label>
        <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:10px;">
          <label>
            <span style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:4px;">Rama base</span>
            <input type="text" class="os-input" id="cs-pr-base" value="${esc(studio.github.branch || 'main')}">
          </label>
          <label>
            <span style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:4px;">Nueva rama alternativa</span>
            <input type="text" class="os-input" id="cs-pr-branch" value="${esc(defaultBranchName)}">
          </label>
        </div>
        <label>
          <span style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:4px;">Mensaje de commit / Título del PR</span>
          <input type="text" class="os-input" id="cs-pr-msg" value="feat: cambios desde Chat IA Code Studio">
        </label>
        <div>
          <span style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:6px;">Archivos a incluir (${modFiles.length})</span>
          <div style="display:flex;flex-direction:column;gap:5px;max-height:140px;overflow-y:auto;padding:8px;border-radius:10px;background:rgba(255,255,255,.03);border:1px solid var(--os-border);">
            ${modFiles
              .map(
                (f) => `
              <label style="display:flex;align-items:center;gap:8px;font-size:12px;font-family:var(--font-mono);cursor:pointer;">
                <input type="checkbox" class="cs-pr-file-cb" value="${esc(f.path)}" checked style="accent-color:var(--os-accent);">
                <span>${esc(f.path)}</span>
              </label>`
              )
              .join('')}
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
          <input type="checkbox" id="cs-pr-open-pr" checked style="accent-color:var(--os-accent);">
          <span>Abrir Pull Request automáticamente contra la rama base</span>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
          <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cs-pr-cancel">Cancelar</button>
          <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="cs-pr-submit">${icon('gitBranch', 13)} Crear rama y subir</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
  document.getElementById('cs-pr-close').onclick = close;
  document.getElementById('cs-pr-cancel').onclick = close;

  document.getElementById('cs-pr-submit').onclick = async () => {
    const btn = document.getElementById('cs-pr-submit');
    const repo = document.getElementById('cs-pr-repo').value;
    const baseBranch = document.getElementById('cs-pr-base').value.trim() || 'main';
    const newBranch = document.getElementById('cs-pr-branch').value.trim();
    const commitMessage = document.getElementById('cs-pr-msg').value.trim();
    const createPr = document.getElementById('cs-pr-open-pr').checked;
    const selectedPaths = Array.from(backdrop.querySelectorAll('.cs-pr-file-cb:checked')).map((el) => el.value);
    const files = selectedPaths
      .map((p) => studio.files.get(p))
      .filter(Boolean)
      .map((f) => ({ path: f.path, content: f.content }));

    if (!repo) { toast('Seleccioná un repositorio', 'err'); return; }
    if (!newBranch) { toast('Escribí el nombre de la nueva rama', 'err'); return; }
    if (!files.length) { toast('Seleccioná al menos un archivo', 'err'); return; }

    btn.disabled = true;
    btn.textContent = 'Subiendo…';
    try {
      const res = await api('/api/github/create-branch-pr', {
        method: 'POST',
        timeoutMs: 30000,
        body: { repo, baseBranch, newBranch, commitMessage, prTitle: commitMessage, createPr, files },
      });
      studio.github.lastPr = res;
      // Mark committed files as clean baseline
      for (const p of res.committedFiles || []) {
        const f = studio.files.get(p);
        if (f) f.originalContent = f.content;
      }
      addStudioLog(
        studio,
        'info',
        `GitHub: rama "${res.branch}" creada en ${res.repo} (${(res.committedFiles || []).length} archivo(s))${res.prNumber ? ` · PR #${res.prNumber}` : ''}`
      );
      toast(res.prNumber ? `Rama creada y PR #${res.prNumber} abierto` : `Rama "${res.branch}" creada con éxito`);
      close();
      if (onDone) onDone();
    } catch (err) {
      toast(err.message || 'Error subiendo rama a GitHub', 'err');
      addStudioLog(studio, 'error', `GitHub PR error: ${err.message}`);
      btn.disabled = false;
      btn.innerHTML = `${icon('gitBranch', 13)} Crear rama y subir`;
    }
  };
}

export function wireCodeStudioEvents(container, studio, onRerender) {
  // Hydrate iframe srcdoc safely without HTML-escaping issues
  const frame = container.querySelector('#cs-preview-frame');
  if (frame) {
    const srcdoc = buildPreviewSrcdoc(studio.files);
    if (srcdoc) frame.srcdoc = srcdoc;
  }

  container.querySelectorAll('[data-cs-tab]').forEach((btn) => {
    btn.onclick = async () => {
      studio.tab = btn.dataset.csTab;
      if ((studio.tab === 'files' || studio.tab === 'review') && studio.plugins.github && !studio.github.reposLoaded) {
        studio.github.reposLoaded = true;
        const r = await api('/api/github/repos').catch(() => ({ repos: [] }));
        studio.github.repos = r.repos || [];
      }
      if (studio.tab === 'console' && !studio.sandbox.loaded) {
        studio.sandbox.loaded = true;
        const st = await api('/api/sandbox/status', { cache: false }).catch(() => null);
        if (st?.quota) studio.sandbox.quota = st.quota;
      }
      onRerender();
    };
  });

  container.querySelectorAll('[data-cs-vp]').forEach((btn) => {
    btn.onclick = () => {
      studio.previewViewport = btn.dataset.csVp;
      onRerender();
    };
  });

  const reloadBtn = container.querySelector('#cs-reload-preview');
  if (reloadBtn) {
    reloadBtn.onclick = () => {
      const f = container.querySelector('#cs-preview-frame');
      const srcdoc = buildPreviewSrcdoc(studio.files);
      if (f && srcdoc) f.srcdoc = srcdoc;
      toast('Preview recargado');
    };
  }

  const dlBtn = container.querySelector('#cs-download-html');
  if (dlBtn) {
    dlBtn.onclick = () => {
      const srcdoc = buildPreviewSrcdoc(studio.files);
      if (!srcdoc) return;
      const blob = new Blob([srcdoc], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'code-studio-preview.html';
      a.click();
      URL.revokeObjectURL(url);
    };
  }

  container.querySelectorAll('[data-cs-file]').forEach((btn) => {
    btn.onclick = () => {
      studio.activeFile = btn.dataset.csFile;
      onRerender();
    };
  });

  const newFileBtn = container.querySelector('#cs-new-file');
  if (newFileBtn) {
    newFileBtn.onclick = () => {
      const name = prompt('Nombre del archivo (ej: index.html, styles.css, app.js):', 'index.html');
      if (!name || !name.trim()) return;
      const clean = name.trim().replace(/^\/+/, '');
      if (!studio.files.has(clean)) {
        studio.files.set(clean, { path: clean, content: '', originalContent: null, fromGithub: false, repo: studio.github.selectedRepo || '' });
        addStudioLog(studio, 'info', `Archivo creado: ${clean}`);
      }
      studio.activeFile = clean;
      onRerender();
    };
  }

  const editor = container.querySelector('#cs-code-editor');
  if (editor && studio.activeFile) {
    editor.oninput = () => {
      const f = studio.files.get(studio.activeFile);
      if (f) f.content = editor.value;
    };
  }

  const copyBtn = container.querySelector('#cs-copy-file');
  if (copyBtn && studio.activeFile) {
    copyBtn.onclick = async () => {
      const f = studio.files.get(studio.activeFile);
      if (f) {
        await navigator.clipboard.writeText(f.content);
        toast(`Copiado: ${f.path}`);
      }
    };
  }

  const delBtn = container.querySelector('#cs-del-file');
  if (delBtn && studio.activeFile) {
    delBtn.onclick = () => {
      studio.files.delete(studio.activeFile);
      const next = Array.from(studio.files.keys())[0] || null;
      studio.activeFile = next;
      onRerender();
    };
  }

  const ghRepoSel = container.querySelector('#cs-gh-repo');
  if (ghRepoSel) {
    ghRepoSel.onchange = async () => {
      studio.github.selectedRepo = ghRepoSel.value;
      studio.github.tree = [];
      studio.github.treeFilter = '';
      if (!studio.github.selectedRepo) {
        onRerender();
        return;
      }
      studio.github.loadingTree = true;
      onRerender();
      try {
        const res = await api(`/api/github/repo-tree?repo=${encodeURIComponent(studio.github.selectedRepo)}`);
        studio.github.branch = res.branch || res.defaultBranch || 'main';
        studio.github.branches = res.branches || [];
        studio.github.tree = res.files || [];
        addStudioLog(studio, 'info', `Repo conectado: ${studio.github.selectedRepo} (${studio.github.branch}, ${studio.github.tree.length} archivos)`);
      } catch (err) {
        toast(err.message || 'No se pudo cargar el árbol del repo', 'err');
      } finally {
        studio.github.loadingTree = false;
        onRerender();
      }
    };
  }

  const ghFilter = container.querySelector('#cs-gh-filter');
  if (ghFilter) {
    ghFilter.oninput = () => {
      studio.github.treeFilter = ghFilter.value;
      onRerender();
      const el = container.querySelector('#cs-gh-filter');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  container.querySelectorAll('[data-cs-gh-open]').forEach((btn) => {
    btn.onclick = async () => {
      const path = btn.dataset.csGhOpen;
      if (!studio.github.selectedRepo || !path) return;
      try {
        toast(`Cargando ${path}…`);
        const res = await api(
          `/api/github/file?repo=${encodeURIComponent(studio.github.selectedRepo)}&path=${encodeURIComponent(path)}&ref=${encodeURIComponent(studio.github.branch)}`
        );
        studio.files.set(res.path, {
          path: res.path,
          content: res.content,
          originalContent: res.content,
          fromGithub: true,
          repo: studio.github.selectedRepo,
        });
        studio.activeFile = res.path;
        addStudioLog(studio, 'info', `GitHub: abierto ${res.path} (${studio.github.selectedRepo}@${studio.github.branch})`);
        onRerender();
      } catch (err) {
        toast(err.message || 'No se pudo abrir el archivo', 'err');
      }
    };
  });

  container.querySelectorAll('[data-cs-revert]').forEach((btn) => {
    btn.onclick = () => {
      const p = btn.dataset.csRevert;
      const f = studio.files.get(p);
      if (!f) return;
      if (f.originalContent === null) {
        studio.files.delete(p);
        if (studio.activeFile === p) studio.activeFile = Array.from(studio.files.keys())[0] || null;
      } else {
        f.content = f.originalContent;
      }
      addStudioLog(studio, 'warn', `Cambios descartados en ${p}`);
      onRerender();
    };
  });

  const prBtn = container.querySelector('#cs-open-pr-modal');
  if (prBtn) {
    prBtn.onclick = async () => {
      if (!studio.github.reposLoaded) {
        studio.github.reposLoaded = true;
        const r = await api('/api/github/repos').catch(() => ({ repos: [] }));
        studio.github.repos = r.repos || [];
      }
      openGithubBranchPrModal(studio, onRerender);
    };
  }

  const clearLogBtn = container.querySelector('#cs-clear-console');
  if (clearLogBtn) {
    clearLogBtn.onclick = () => {
      studio.consoleLogs = [];
      onRerender();
    };
  }

  const runSandboxCmd = async (cmdText) => {
    const cmd = String(cmdText || '').trim();
    if (!cmd || studio.sandbox.running) return;
    studio.sandbox.running = true;
    studio.sandbox.history.unshift(cmd);
    if (studio.sandbox.history.length > 40) studio.sandbox.history.pop();
    studio.sandbox.histIdx = -1;
    addStudioLog(studio, 'cmd', `$ ${cmd}`);
    onRerender();

    try {
      const filesPayload = studio.sandbox.syncBeforeExec
        ? Array.from(studio.files.values()).map((f) => ({ path: f.path, content: f.content }))
        : [];
      const res = await api('/api/sandbox/exec', {
        method: 'POST',
        timeoutMs: 60000,
        body: { command: cmd, cwd: studio.sandbox.cwd, files: filesPayload },
      });
      if (res.quota) studio.sandbox.quota = res.quota;
      if (res.stdout) addStudioLog(studio, 'log', res.stdout.trimEnd());
      if (res.stderr) addStudioLog(studio, 'error', res.stderr.trimEnd());
      addStudioLog(
        studio,
        res.exitCode === 0 ? 'info' : 'warn',
        `exit ${res.exitCode} (${res.durationMs || 0} ms)`
      );
    } catch (err) {
      addStudioLog(studio, 'error', err.message || 'Error en Sandbox');
      toast(err.message || 'Error ejecutando comando', 'err');
    } finally {
      studio.sandbox.running = false;
      onRerender();
      const box = container.querySelector('#cs-console-body');
      if (box) box.scrollTop = box.scrollHeight;
      container.querySelector('#cs-term-input')?.focus();
    }
  };

  const termInput = container.querySelector('#cs-term-input');
  const termRunBtn = container.querySelector('#cs-term-run');
  if (termInput && termRunBtn) {
    termRunBtn.onclick = () => runSandboxCmd(termInput.value);
    termInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSandboxCmd(termInput.value);
      } else if (e.key === 'ArrowUp' && studio.sandbox.history.length) {
        e.preventDefault();
        studio.sandbox.histIdx = Math.min(studio.sandbox.history.length - 1, studio.sandbox.histIdx + 1);
        termInput.value = studio.sandbox.history[studio.sandbox.histIdx] || '';
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        studio.sandbox.histIdx = Math.max(-1, studio.sandbox.histIdx - 1);
        termInput.value = studio.sandbox.histIdx === -1 ? '' : studio.sandbox.history[studio.sandbox.histIdx] || '';
      }
    };
  }

  container.querySelectorAll('[data-sb-quick]').forEach((btn) => {
    btn.onclick = () => runSandboxCmd(btn.dataset.sbQuick);
  });

  const autoSyncCb = container.querySelector('#cs-sb-autosync');
  if (autoSyncCb) {
    autoSyncCb.onchange = () => {
      studio.sandbox.syncBeforeExec = autoSyncCb.checked;
    };
  }

  const syncBtn = container.querySelector('#cs-sb-sync');
  if (syncBtn) {
    syncBtn.onclick = async () => {
      const filesPayload = Array.from(studio.files.values()).map((f) => ({ path: f.path, content: f.content }));
      if (!filesPayload.length) { toast('No hay archivos en Code Studio para sincronizar', 'err'); return; }
      studio.sandbox.running = true;
      onRerender();
      try {
        const res = await api('/api/sandbox/sync-files', { method: 'POST', timeoutMs: 45000, body: { files: filesPayload } });
        if (res.quota) studio.sandbox.quota = res.quota;
        addStudioLog(studio, 'info', `Sincronizados ${(res.synced || []).length} archivo(s) en /workspace`);
        toast(`Sincronizados ${(res.synced || []).length} archivo(s) en Sandbox`);
      } catch (err) {
        toast(err.message || 'Error al sincronizar', 'err');
        addStudioLog(studio, 'error', err.message || 'Error al sincronizar');
      } finally {
        studio.sandbox.running = false;
        onRerender();
      }
    };
  }

  const stopBtn = container.querySelector('#cs-sb-stop');
  if (stopBtn) {
    stopBtn.onclick = async () => {
      try {
        const res = await api('/api/sandbox/stop', { method: 'POST' });
        if (res.quota) studio.sandbox.quota = res.quota;
        addStudioLog(studio, 'info', 'Contenedor Sandbox apagado (consumo: $0).');
        toast('Sandbox apagado');
        onRerender();
      } catch (err) {
        toast(err.message || 'No se pudo apagar el Sandbox', 'err');
      }
    };
  }

  container.querySelectorAll('[data-cs-plugin]').forEach((cb) => {
    cb.onchange = () => {
      studio.plugins[cb.dataset.csPlugin] = cb.checked;
      onRerender();
    };
  });
}
