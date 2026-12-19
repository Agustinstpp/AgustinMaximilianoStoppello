// Gemini-style Yvy IA Chat View (Smart Techs Official AI via yvyspace Worker)

import { api, esc, toast, fmtDateTime, invalidateApiCache, registerViewCleanup, getViewToken, isViewActive } from './api.js';
import { icon } from './icons.js';
import {
  CODE_SUGGESTIONS,
  createCodeStudioState,
  addStudioLog,
  applyAiFilesToStudio,
  renderCodeStudioHtml,
  wireCodeStudioEvents,
} from './code-studio.js';
import {
  createMeetState,
  loadMeetList,
  stopMeetAudioEngine,
  renderMeetWorkspaceHtml,
  wireMeetWorkspaceEvents,
} from './meet-notes.js';
import { openSuperbotModal } from './superbot-panel.js';

const MODELS = [
  { id: '@cf/meta/llama-3.1-8b-instruct-fast', label: 'Yvy Flash', group: 'Yvy · Smart Techs' },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Yvy Pro', group: 'Yvy · Smart Techs' },
  { id: '@cf/qwen/qwen2.5-coder-32b-instruct', label: 'Yvy Code', group: 'Yvy · Smart Techs' },
  { id: '@cf/meta/llama-3.2-11b-vision-instruct', label: 'Yvy Vision', group: 'Yvy · Smart Techs' },
  { id: 'gemini:gemini-2.5-flash', label: 'Gemini 2.5 Flash', group: 'Google Gemini' },
  { id: 'gemini:gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Gratis)', group: 'Google Gemini' },
  { id: 'gemini:gemini-2.5-pro', label: 'Gemini 2.5 Pro', group: 'Google Gemini' },
  { id: 'gemini:gemini-3-flash-preview', label: 'Gemini 3 Flash', group: 'Google Gemini' },
  { id: 'gemini:gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', group: 'Google Gemini' },
];

const SUGGESTIONS = [
  {
    icon: 'sparkles',
    title: 'Resumen ejecutivo del día',
    prompt: 'Haceme un resumen ejecutivo de hoy: tareas urgentes, próximos eventos de agenda, correos importantes y estado de mis finanzas.',
  },
  {
    icon: 'barChart',
    title: 'Auditoría de finanzas',
    prompt: 'Analizá mis ingresos, gastos, tarjetas y vencimientos del mes actual y decime 3 acciones concretas para ahorrar más.',
  },
  {
    icon: 'mail',
    title: 'Redactar correo Smart Techs',
    prompt: 'Ayudame a redactar un correo empresarial profesional para un cliente desde @smartechs.dev.',
  },
  {
    icon: 'calendar',
    title: 'Organizar semana y tareas',
    prompt: 'Revisá mis pendientes de Smart Techs S.A.S. y armame un plan priorizado para esta semana.',
  },
];

const QUICK_CHIPS = [
  { label: 'Finanzas', icon: 'barChart', text: '¿Cómo vienen mis finanzas y gastos este mes?' },
  { label: 'Agenda hoy', icon: 'calendar', text: '¿Qué eventos y vencimientos tengo hoy y esta semana?' },
  { label: 'Correos', icon: 'mail', text: 'Resumime mis últimos correos importantes.' },
  { label: 'Tareas', icon: 'checkSquare', text: '¿Cuáles son mis tareas más urgentes pendientes?' },
  { label: 'Nota rápida', icon: 'fileText', text: 'Creame una nota estructurada en Mis Notas sobre: ' },
];

function chatMarkdownToNotionBlocks(md) {
  const lines = String(md || '').split(/\r?\n/);
  const blocks = [];
  let inCode = false;
  let codeBuf = [];
  const mkId = () => Math.random().toString(36).slice(2, 10);

  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      if (inCode) {
        blocks.push({ id: mkId(), type: 'code', content: codeBuf.join('\n') });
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
    if (/^###\s+/.test(line)) blocks.push({ id: mkId(), type: 'h3', content: line.replace(/^###\s+/, '') });
    else if (/^##\s+/.test(line)) blocks.push({ id: mkId(), type: 'h2', content: line.replace(/^##\s+/, '') });
    else if (/^#\s+/.test(line)) blocks.push({ id: mkId(), type: 'h1', content: line.replace(/^#\s+/, '') });
    else if (/^[-*]\s+\[( |x|X)\]\s+/.test(line)) {
      blocks.push({
        id: mkId(),
        type: 'todo',
        checked: /^[-*]\s+\[[xX]\]/.test(line),
        content: line.replace(/^[-*]\s+\[( |x|X)\]\s+/, ''),
      });
    } else if (/^[-*•]\s+/.test(line)) blocks.push({ id: mkId(), type: 'bullet', content: line.replace(/^[-*•]\s+/, '') });
    else if (/^\d+\.\s+/.test(line)) blocks.push({ id: mkId(), type: 'numbered', content: line.replace(/^\d+\.\s+/, '') });
    else if (/^>\s+/.test(line)) blocks.push({ id: mkId(), type: 'quote', content: line.replace(/^>\s+/, '') });
    else blocks.push({ id: mkId(), type: 'paragraph', content: line.replace(/\*\*([^*]+)\*\*/g, '$1') });
  }
  return blocks.length ? blocks : [{ id: mkId(), type: 'paragraph', content: String(md || '').slice(0, 6000) }];
}

function renderChatMarkdown(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';

  const codeBlocks = [];
  const placeholderText = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cleanCode = code.replace(/\n$/, '');
    codeBlocks.push(
      `<div class="yvy-code-block">
         <div class="yvy-code-head">
           <span>${esc(lang || 'código')}</span>
           <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-copy-code="${idx}" style="padding:2px 8px;font-size:11px;">Copiar</button>
         </div>
         <pre><code>${esc(cleanCode)}</code></pre>
       </div>`
    );
    return `@@YVYCODE_${idx}@@`;
  });

  const formatInline = (s) => {
    let out = esc(s);
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return out;
  };

  const lines = placeholderText.split('\n');
  const html = [];
  let inUl = false;
  let inOl = false;
  let tableBuf = [];

  const flushTable = () => {
    if (tableBuf.length < 2) {
      for (const r of tableBuf) html.push(`<p>${formatInline(r)}</p>`);
      tableBuf = [];
      return;
    }
    const splitRow = (r) =>
      r
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
    const headerCells = splitRow(tableBuf[0]);
    const isSep = /^[\s|:-]+$/.test(tableBuf[1]);
    const bodyRows = (isSep ? tableBuf.slice(2) : tableBuf.slice(1)).map(splitRow);
    html.push(
      `<table><thead><tr>${headerCells.map((c) => `<th>${formatInline(c)}</th>`).join('')}</tr></thead><tbody>${bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    );
    tableBuf = [];
  };

  const closeLists = () => {
    if (tableBuf.length) flushTable();
    if (inUl) { html.push('</ul>'); inUl = false; }
    if (inOl) { html.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\|.+\|$/.test(trimmed)) {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (inOl) { html.push('</ol>'); inOl = false; }
      tableBuf.push(trimmed);
      continue;
    }
    if (tableBuf.length) flushTable();
    const cb = trimmed.match(/^@@YVYCODE_(\d+)@@$/);
    if (cb) {
      closeLists();
      html.push(codeBlocks[Number(cb[1])]);
      continue;
    }
    if (!trimmed) { closeLists(); continue; }
    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      closeLists();
      html.push('<hr style="border:none;border-top:1px solid var(--os-border);margin:12px 0;">');
      continue;
    }
    const h = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      closeLists();
      html.push(`<h${h[1].length}>${formatInline(h[2])}</h${h[1].length}>`);
      continue;
    }
    const bq = trimmed.match(/^>\s?(.*)$/);
    if (bq) {
      closeLists();
      html.push(`<blockquote>${formatInline(bq[1])}</blockquote>`);
      continue;
    }
    const ul = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ul) {
      if (inOl) { html.push('</ol>'); inOl = false; }
      if (!inUl) { html.push('<ul>'); inUl = true; }
      html.push(`<li>${formatInline(ul[1])}</li>`);
      continue;
    }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (!inOl) { html.push('<ol>'); inOl = true; }
      html.push(`<li>${formatInline(ol[1])}</li>`);
      continue;
    }
    closeLists();
    html.push(`<p>${formatInline(trimmed)}</p>`);
  }
  closeLists();
  return { html: `<div class="ghi-md yvy-md">${html.join('')}</div>`, codeBlocks };
}

export async function renderYvyChatView(container, topbarRight, { onOpenPage, onNavigate } = {}) {
  const viewToken = getViewToken();
  container.classList.add('os-content--flush');

  let chats = [];
  let activeChatId = null;
  let messages = [];
  let selectedModel = MODELS[0].id;
  let pendingAttachment = null; // { name, type, data }
  let isSending = false;
  let isListening = false;
  let isTranscribing = false;
  let recognition = null;
  let dictationRecorder = null;
  let dictationStream = null;
  let dictationChunks = [];
  let dictationCancelFlag = false;
  let dictationTimer = null;
  let dictationSeconds = 0;
  let dictationAudioCtx = null;
  let dictationRaf = null;
  let currentTtsAudio = null;
  let currentTtsUrl = null;
  let selectedVoiceSpeaker = localStorage.getItem('yvy_voice_speaker') || 'antonia';

  // Hands-free Voice Conversation ("Hablar con Yvy") state
  const voiceCall = {
    open: false,
    phase: 'idle', // idle | listening | transcribing | thinking | speaking | paused
    paused: false,
    stream: null,
    recorder: null,
    chunks: [],
    audioCtx: null,
    analyser: null,
    raf: null,
    lastUserTranscript: '',
    lastAiReply: '',
    lastActions: [],
    discardNext: false,
  };

  let mobileHistoryOpen = false;
  let chatSearchQuery = '';
  let usageData = null;
  let chatMode = 'chat'; // 'chat' | 'code' | 'meet'
  let selectedBotId = localStorage.getItem('yvy_active_bot') || 'yvy';
  let superBots = [];
  let mobileCodePane = 'chat'; // 'chat' | 'studio'
  const studio = createCodeStudioState();
  const meetState = createMeetState();

  if (window.__yvyPreviewLogHandler) {
    window.removeEventListener('message', window.__yvyPreviewLogHandler);
  }
  window.__yvyPreviewLogHandler = (ev) => {
    if (ev?.data?.__yvyPreviewLog) {
      addStudioLog(studio, ev.data.level || 'log', ev.data.text || '');
      if (chatMode === 'code' && studio.tab === 'console') {
        const body = container.querySelector('.cs-console-body');
        if (body) render();
      }
    }
  };
  window.addEventListener('message', window.__yvyPreviewLogHandler);

  const fmtTokens = (n) => {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2).replace(/\.00$/, '')}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(v);
  };

  const getModelLabel = (id) => MODELS.find((m) => m.id === id)?.label || String(id || '').replace(/^gemini:/, '');

  const getActiveProviderKey = () => (selectedModel.startsWith('gemini:') ? 'gemini' : 'yvy');

  const getBarTone = (pctAvailable) => {
    if (pctAvailable <= 10) return 'danger';
    if (pctAvailable <= 30) return 'warn';
    return 'ok';
  };

  function renderUsageStripHtml() {
    const provKey = getActiveProviderKey();
    const provLabel = provKey === 'gemini' ? 'Google Gemini' : 'Yvy · Smart Techs';
    const st = usageData?.[provKey];
    const limit = st?.limit || (provKey === 'gemini' ? 1000000 : 250000);
    const remaining = st ? st.remainingToday : limit;
    const used = st ? st.usedToday : 0;
    const pctAvail = st ? st.pctAvailable : 100;
    const tone = getBarTone(pctAvail);
    return `
      <div class="yvy-usage-strip" id="yvy-usage-strip" role="button" tabindex="0" title="Abrir Vista de uso detallada">
        <div class="yvy-usage-strip-top">
          <span class="yvy-usage-strip-label">${icon('sparkles', 12)} <strong>Vista de uso</strong> · ${esc(provLabel)}</span>
          <span class="yvy-usage-strip-nums"><strong>${esc(fmtTokens(remaining))}</strong> disp. (${esc(pctAvail)}%) · <span style="opacity:.75;">${esc(fmtTokens(used))} / ${esc(fmtTokens(limit))}</span></span>
        </div>
        <div class="yvy-usage-track">
          <div class="yvy-usage-fill is-${tone}" style="width:${Math.max(2, Math.min(100, pctAvail))}%;"></div>
        </div>
      </div>
    `;
  }

  function renderSidebarUsageHtml() {
    const yvy = usageData?.yvy || { remainingToday: 250000, limit: 250000, usedToday: 0, pctAvailable: 100 };
    const gem = usageData?.gemini || { remainingToday: 1000000, limit: 1000000, usedToday: 0, pctAvailable: 100 };
    return `
      <div class="yvy-side-usage" id="yvy-side-usage" role="button" tabindex="0" title="Abrir Vista de uso detallada">
        <div class="yvy-side-usage-head">
          <span>Vista de uso</span>
          <span style="color:var(--os-accent);font-weight:600;">Ver detalle →</span>
        </div>
        <div class="yvy-side-usage-row">
          <div class="yvy-side-usage-meta"><span>Yvy</span><span>${esc(fmtTokens(yvy.remainingToday))} disp.</span></div>
          <div class="yvy-usage-track"><div class="yvy-usage-fill is-${getBarTone(yvy.pctAvailable)}" style="width:${Math.max(2, Math.min(100, yvy.pctAvailable))}%;"></div></div>
        </div>
        <div class="yvy-side-usage-row">
          <div class="yvy-side-usage-meta"><span>Gemini</span><span>${esc(fmtTokens(gem.remainingToday))} disp.</span></div>
          <div class="yvy-usage-track"><div class="yvy-usage-fill is-${getBarTone(gem.pctAvailable)}" style="width:${Math.max(2, Math.min(100, gem.pctAvailable))}%;"></div></div>
        </div>
      </div>
    `;
  }

  function openUsageModal() {
    document.getElementById('yvy-usage-modal')?.remove();
    const yvy = usageData?.yvy || { limit: 250000, usedToday: 0, remainingToday: 250000, pctUsed: 0, pctAvailable: 100, requestsToday: 0, used30d: 0 };
    const gem = usageData?.gemini || { limit: 1000000, usedToday: 0, remainingToday: 1000000, pctUsed: 0, pctAvailable: 100, requestsToday: 0, used30d: 0 };
    const byModel = usageData?.byModel || [];

    const renderProvCard = (title, badge, st) => `
      <div class="yvy-usage-card">
        <div class="yvy-usage-card-head">
          <strong>${esc(title)}</strong>
          <span class="os-pill ${st.pctAvailable <= 10 ? 'os-pill--danger' : st.pctAvailable <= 30 ? 'os-pill--warn' : 'os-pill--accent'}">${esc(st.pctAvailable)}% disponible</span>
        </div>
        <div class="yvy-usage-track yvy-usage-track--lg" style="margin:10px 0;">
          <div class="yvy-usage-fill is-${getBarTone(st.pctAvailable)}" style="width:${Math.max(2, Math.min(100, st.pctAvailable))}%;"></div>
        </div>
        <div class="yvy-usage-stats-grid">
          <div><small>Disponibles hoy</small><strong>${esc(fmtTokens(st.remainingToday))}</strong></div>
          <div><small>Usados hoy</small><strong>${esc(fmtTokens(st.usedToday))}</strong></div>
          <div><small>Límite diario</small><strong>${esc(fmtTokens(st.limit))}</strong></div>
          <div><small>Consultas hoy</small><strong>${esc(st.requestsToday || 0)}</strong></div>
        </div>
        <div style="margin-top:8px;font-size:11.5px;color:var(--os-text-3);">
          ${esc(badge)} · Acumulado 30 días: <strong style="color:var(--os-text-2);">${esc(fmtTokens(st.used30d || 0))} tokens</strong>
        </div>
      </div>
    `;

    const backdrop = document.createElement('div');
    backdrop.id = 'yvy-usage-modal';
    backdrop.className = 'os-modal-backdrop';
    backdrop.innerHTML = `
      <div class="os-modal" style="max-width:640px;">
        <div class="os-modal-header">
          <h3 style="display:flex;align-items:center;gap:8px;margin:0;">${icon('sparkles', 17)} Vista de uso · Tokens disponibles</h3>
          <button type="button" class="os-icon-action" id="yvy-usage-close">×</button>
        </div>
        <div class="os-modal-body" style="display:flex;flex-direction:column;gap:14px;">
          <div class="yvy-usage-cards-grid">
            ${renderProvCard('Yvy · Smart Techs', 'Worker yvyspace', yvy)}
            ${renderProvCard('Google Gemini', 'API Google AI Studio', gem)}
          </div>

          <div class="yvy-usage-card">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--os-text-3);margin-bottom:8px;">Consumo por motor</div>
            ${
              byModel.length
                ? `<div class="yvy-usage-table">
                     <div class="yvy-usage-tr is-head"><span>Motor</span><span>Hoy</span><span>Consultas</span><span>30 días</span></div>
                     ${byModel
                       .map(
                         (r) => `
                       <div class="yvy-usage-tr">
                         <span><strong>${esc(getModelLabel(r.model))}</strong></span>
                         <span>${esc(fmtTokens(r.tokens_today))}</span>
                         <span>${esc(r.requests_today)}</span>
                         <span>${esc(fmtTokens(r.tokens_30d))}</span>
                       </div>`
                       )
                       .join('')}
                   </div>`
                : `<div style="font-size:12.5px;color:var(--os-text-3);">Todavía no hay consumo registrado. Enviá un mensaje para empezar a medir tus tokens.</div>`
            }
          </div>

          <div class="yvy-usage-card">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--os-text-3);margin-bottom:8px;">Ajustar límite diario de tokens</div>
            <div class="yvy-usage-budget-row">
              <label style="flex:1;">
                <span style="display:block;font-size:11.5px;color:var(--os-text-2);margin-bottom:4px;">Yvy · Smart Techs (tokens/día)</span>
                <input type="number" class="os-input" id="yvy-budget-yvy" min="10000" step="10000" value="${esc(yvy.limit)}">
              </label>
              <label style="flex:1;">
                <span style="display:block;font-size:11.5px;color:var(--os-text-2);margin-bottom:4px;">Google Gemini (tokens/día)</span>
                <input type="number" class="os-input" id="yvy-budget-gemini" min="10000" step="50000" value="${esc(gem.limit)}">
              </label>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap;">
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-usage-reset-today">Reiniciar contador de hoy</button>
              <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-usage-save-budgets">Guardar límites</button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    const close = () => backdrop.remove();
    backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
    document.getElementById('yvy-usage-close').onclick = close;

    document.getElementById('yvy-usage-save-budgets').onclick = async () => {
      const yvyDailyTokens = Number(document.getElementById('yvy-budget-yvy').value);
      const geminiDailyTokens = Number(document.getElementById('yvy-budget-gemini').value);
      try {
        const res = await api('/api/yvy/usage/budgets', {
          method: 'PUT',
          body: { yvyDailyTokens, geminiDailyTokens },
        });
        usageData = res;
        toast('Límites de tokens actualizados');
        close();
        render();
      } catch (err) {
        toast(err.message || 'No se pudieron guardar los límites', 'err');
      }
    };

    document.getElementById('yvy-usage-reset-today').onclick = async () => {
      if (!confirm('¿Reiniciar el contador de tokens usados hoy a 0?')) return;
      try {
        const res = await api('/api/yvy/usage/budgets', {
          method: 'PUT',
          body: { resetToday: true },
        });
        usageData = res;
        toast('Contador de hoy reiniciado');
        close();
        render();
      } catch (err) {
        toast(err.message || 'No se pudo reiniciar', 'err');
      }
    };
  }

  topbarRight.innerHTML = `
    <button type="button" class="os-btn os-btn-sm os-btn-pill yvy-mobile-hist-btn" id="yvy-toggle-hist">${icon('list', 14)} Historial</button>
    <div class="yvy-mode-switch" role="tablist" aria-label="Modo de Chat IA">
      <button type="button" class="yvy-mode-btn active" data-yvy-mode="chat" title="Chat normal">${icon('messageSquare', 13)} <span>Chat</span></button>
      <button type="button" class="yvy-mode-btn" data-yvy-mode="code" title="Modo Código (Preview, Files, Review y GitHub)">${icon('code', 13)} <span>Código</span></button>
      <button type="button" class="yvy-mode-btn" data-yvy-mode="meet" title="Notas de reunión presencial con IA">${icon('mic', 13)} <span>Reunión</span></button>
    </div>
    <select class="gtask-filter-select" id="yvy-bot-select" title="Bot activo (SuperBot)">
      <option value="yvy">🤖 Yvy (Principal)</option>
      <option value="dev">⚙️ Yvy Dev</option>
      <option value="researcher">🔎 Yvy Researcher</option>
      <option value="finance">💳 Yvy Finanzas</option>
      <option value="inbox">📥 Yvy Inbox</option>
    </select>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="yvy-open-superbot" title="Equipo de Bots, Memoria USER.md, Rutinas y GitHub @Yvy">${icon('sparkles', 13)} SuperBot</button>
    <select class="gtask-filter-select" id="yvy-model-select" title="Motor de IA">
      <optgroup label="Yvy · Smart Techs">
        ${MODELS.filter((m) => m.group === 'Yvy · Smart Techs')
          .map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`)
          .join('')}
      </optgroup>
      <optgroup label="Google Gemini">
        ${MODELS.filter((m) => m.group === 'Google Gemini')
          .map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`)
          .join('')}
      </optgroup>
    </select>
    <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-new-chat-top">${icon('plus', 14)} Nuevo chat</button>
  `;

  function syncBotSelectUi(botsList = superBots) {
    const sel = document.getElementById('yvy-bot-select');
    if (!sel) return;
    if (Array.isArray(botsList) && botsList.length) {
      superBots = botsList;
      sel.innerHTML = botsList
        .map((b) => `<option value="${esc(b.id)}">${esc(b.name)} · ${esc(b.role)}</option>`)
        .join('');
    }
    if ([...sel.options].some((o) => o.value === selectedBotId)) {
      sel.value = selectedBotId;
    } else {
      selectedBotId = sel.options[0]?.value || 'yvy';
      sel.value = selectedBotId;
    }
  }

  document.getElementById('yvy-bot-select')?.addEventListener('change', (e) => {
    selectedBotId = e.target.value || 'yvy';
    localStorage.setItem('yvy_active_bot', selectedBotId);
    const botObj = superBots.find((b) => b.id === selectedBotId);
    if (botObj?.model && MODELS.some((m) => m.id === botObj.model)) {
      selectedModel = botObj.model;
      const mSel = document.getElementById('yvy-model-select');
      if (mSel) mSel.value = selectedModel;
    }
    toast(`Bot activo: ${botObj?.name || selectedBotId}`);
  });

  document.getElementById('yvy-open-superbot')?.addEventListener('click', () => {
    openSuperbotModal({
      activeBotId: selectedBotId,
      onSelectBot: (bid, botObj) => {
        selectedBotId = bid;
        localStorage.setItem('yvy_active_bot', bid);
        syncBotSelectUi();
        if (botObj?.model && MODELS.some((m) => m.id === botObj.model)) {
          selectedModel = botObj.model;
          const mSel = document.getElementById('yvy-model-select');
          if (mSel) mSel.value = selectedModel;
        }
      },
      onBotsChanged: (list) => syncBotSelectUi(list),
    });
  });

  api('/api/yvy/bots', { silent: true })
    .then((r) => {
      if (r?.bots?.length) syncBotSelectUi(r.bots);
    })
    .catch(() => {});

  function stopCurrentAudio() {
    if (currentTtsAudio) {
      try {
        currentTtsAudio.pause();
        currentTtsAudio.src = '';
      } catch {
        // ignore
      }
      currentTtsAudio = null;
    }
    if (currentTtsUrl) {
      try {
        URL.revokeObjectURL(currentTtsUrl);
      } catch {
        // ignore
      }
      currentTtsUrl = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  function speakWithBrowserFallback(text) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) {
        resolve();
        return;
      }
      window.speechSynthesis.cancel();
      const clean = String(text || '')
        .replace(/```[\s\S]*?```/g, ' bloque de código. ')
        .replace(/[#*_`~>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) {
        resolve();
        return;
      }
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'es-AR';
      utter.rate = 1.04;
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }

  async function speakText(text, { silentToast = false } = {}) {
    stopCurrentAudio();
    const clean = String(text || '').trim();
    if (!clean) return;
    if (!silentToast) toast('Generando voz de Yvy…');

    // Try Cloudflare Workers AI neural Spanish TTS (Deepgram Aura-2-ES) first
    try {
      const res = await fetch('/api/yvy/tts', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, speaker: selectedVoiceSpeaker }),
      });
      if (res.ok && (res.headers.get('Content-Type') || '').includes('audio')) {
        const blob = await res.blob();
        if (blob && blob.size > 100) {
          const url = URL.createObjectURL(blob);
          currentTtsUrl = url;
          const audio = new Audio(url);
          currentTtsAudio = audio;
          await new Promise((resolve) => {
            audio.onended = () => resolve();
            audio.onerror = () => resolve();
            audio.play().catch(() => resolve());
          });
          if (currentTtsAudio === audio) {
            currentTtsAudio = null;
          }
          if (currentTtsUrl === url) {
            URL.revokeObjectURL(url);
            currentTtsUrl = null;
          }
          return;
        }
      }
    } catch {
      // fall through to browser speechSynthesis
    }

    await speakWithBrowserFallback(clean);
  }

  async function loadChats() {
    const [chatRes, usageRes] = await Promise.all([
      api('/api/yvy/chats', { cache: false }).catch(() => ({ chats: [] })),
      api('/api/yvy/usage', { cache: false }).catch(() => null),
    ]);
    chats = chatRes.chats || [];
    if (usageRes) usageData = usageRes;
  }

  async function openChat(id) {
    activeChatId = id;
    mobileHistoryOpen = false;
    if (!id) {
      messages = [];
      render();
      return;
    }
    try {
      const res = await api(`/api/yvy/chats/${encodeURIComponent(id)}`, { cache: false });
      messages = res.messages || [];
      if (res.chat?.model) {
        selectedModel = res.chat.model;
        const sel = document.getElementById('yvy-model-select');
        if (sel) sel.value = selectedModel;
      }
      render();
      scrollToBottom();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      const scroller = document.getElementById('yvy-messages-scroll');
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
  }

  async function handleSend(prefillText = null, { voiceMode = false } = {}) {
    if (isSending) return null;
    const inp = document.getElementById('yvy-input');
    const text = (prefillText !== null ? prefillText : inp?.value || '').trim();
    if (!text && !pendingAttachment) return null;

    isSending = true;
    const attToSend = pendingAttachment;
    pendingAttachment = null;
    if (inp && prefillText === null) {
      inp.value = '';
      inp.style.height = 'auto';
    }

    // Create chat on first message if none active
    if (!activeChatId) {
      try {
        const created = await api('/api/yvy/chats', {
          method: 'POST',
          body: { title: 'Nuevo chat', model: selectedModel },
        });
        activeChatId = created.chat.id;
        chats.unshift(created.chat);
      } catch (err) {
        isSending = false;
        toast(err.message, 'err');
        return null;
      }
    }

    // Optimistic user bubble
    messages.push({
      id: `tmp-${Date.now()}`,
      role: 'user',
      content: text || (attToSend?.type === 'image' ? 'Analizá esta imagen.' : `Archivo adjunto: ${attToSend?.name}`),
      attachment_name: attToSend?.name || null,
      attachment_type: attToSend?.type || null,
      attachment_url: attToSend?.type === 'image' ? attToSend.data : null,
      created_at: new Date().toISOString(),
    });
    render();
    scrollToBottom();

    let resultPayload = null;
    try {
      const workspaceFilesPayload =
        chatMode === 'code'
          ? Array.from(studio.files.values()).map((f) => ({ path: f.path, content: f.content }))
          : [];
      const res = await api(`/api/yvy/chats/${encodeURIComponent(activeChatId)}/send`, {
        method: 'POST',
        timeoutMs: 60000,
        body: {
          content: text,
          model: selectedModel,
          botId: selectedBotId,
          mode: chatMode,
          voiceMode,
          plugins: studio.plugins,
          ...(chatMode === 'code'
            ? {
                workspaceFiles: workspaceFilesPayload,
                activeFile: studio.activeFile || '',
                repoContext: studio.github.selectedRepo
                  ? { repo: studio.github.selectedRepo, branch: studio.github.branch }
                  : null,
              }
            : {}),
          ...(attToSend ? { attachment: attToSend } : {}),
        },
      });

      // Replace optimistic message & append AI reply
      messages = messages.filter((m) => !String(m.id).startsWith('tmp-'));
      if (res.userMessage) messages.push(res.userMessage);
      if (res.assistantMessage) {
        if (Array.isArray(res.executedActions) && res.executedActions.length) {
          res.assistantMessage._actions = res.executedActions;
          invalidateApiCache();
          toast(`Yvy ejecutó ${res.executedActions.length} acción(es) en tu sistema`);
        }
        messages.push(res.assistantMessage);
        resultPayload = {
          assistantText: res.assistantMessage.content || '',
          actions: Array.isArray(res.executedActions) ? res.executedActions : [],
        };
      }

      if (Array.isArray(res.generatedFiles) && res.generatedFiles.length) {
        const count = applyAiFilesToStudio(studio, res.generatedFiles);
        if (chatMode !== 'code') {
          chatMode = 'code';
          topbarRight.querySelectorAll('[data-yvy-mode]').forEach((b) => b.classList.toggle('active', b.dataset.yvyMode === 'code'));
        }
        mobileCodePane = 'studio';
        toast(`Code Studio actualizó ${count} archivo(s)`);
      }

      if (res.usage) usageData = res.usage;

      const chatItem = chats.find((c) => c.id === activeChatId);
      if (chatItem && res.chatTitle) {
        chatItem.title = res.chatTitle;
        chatItem.updated_at = new Date().toISOString();
      }
      invalidateApiCache('/api/yvy/chats');
    } catch (err) {
      toast(err.message || 'Error conectando con Yvy', 'err');
      messages.push({
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: `No pude obtener respuesta en este momento (${err.message || 'error de red'}). Intentá nuevamente.`,
        created_at: new Date().toISOString(),
      });
    } finally {
      isSending = false;
      render();
      scrollToBottom();
    }
    return resultPayload;
  }

  function pickBestAudioMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    for (const m of candidates) {
      if (MediaRecorder.isTypeSupported?.(m)) return m;
    }
    return '';
  }

  async function transcribeBlobWithWhisper(blob) {
    const fd = new FormData();
    const ext = (blob.type || '').includes('mp4') ? 'm4a' : (blob.type || '').includes('ogg') ? 'ogg' : 'webm';
    fd.append('audio', blob, `voice.${ext}`);
    fd.append('language', 'es');
    const res = await api('/api/yvy/transcribe', {
      method: 'POST',
      body: fd,
      timeoutMs: 35000,
    });
    return String(res?.text || '').trim();
  }

  function fmtRecTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateDictationBar() {
    const bar = document.getElementById('yvy-dictation-bar');
    const micBtn = document.getElementById('yvy-btn-mic');
    if (micBtn) micBtn.classList.toggle('is-recording', isListening);
    if (!bar) return;

    if (!isListening && !isTranscribing) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    bar.style.display = 'flex';
    if (isTranscribing) {
      bar.innerHTML = `
        <div class="yvy-rec-pill is-transcribing">
          <span class="os-spinner" style="width:13px;height:13px;border-width:2px;"></span>
          <span>Transcribiendo dictado con Whisper…</span>
        </div>`;
      return;
    }
    bar.innerHTML = `
      <div class="yvy-rec-pill">
        <span class="yvy-rec-dot"></span>
        <span>Dictando</span>
        <strong id="yvy-rec-clock">${fmtRecTime(dictationSeconds)}</strong>
        <div class="yvy-rec-bars" id="yvy-rec-bars">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
        <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-rec-cancel" style="padding:2px 8px;font-size:11px;">Cancelar</button>
        <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-rec-done" style="padding:3px 10px;font-size:11.5px;">Listo</button>
      </div>`;
    document.getElementById('yvy-rec-cancel')?.addEventListener('click', () => stopDictation(true));
    document.getElementById('yvy-rec-done')?.addEventListener('click', () => stopDictation(false));
  }

  function cleanupDictationMedia() {
    clearInterval(dictationTimer);
    dictationTimer = null;
    if (dictationRaf) {
      cancelAnimationFrame(dictationRaf);
      dictationRaf = null;
    }
    if (dictationAudioCtx) {
      dictationAudioCtx.close().catch(() => {});
      dictationAudioCtx = null;
    }
    if (dictationStream) {
      dictationStream.getTracks().forEach((t) => t.stop());
      dictationStream = null;
    }
    dictationRecorder = null;
  }

  function stopDictation(cancel = false) {
    dictationCancelFlag = cancel;
    if (dictationRecorder && dictationRecorder.state !== 'inactive') {
      try {
        dictationRecorder.stop();
      } catch {
        cleanupDictationMedia();
        isListening = false;
        updateDictationBar();
      }
      return;
    }
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      recognition = null;
    }
    cleanupDictationMedia();
    isListening = false;
    updateDictationBar();
  }

  function startLegacySpeechDictation() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      toast('Tu navegador no soporta micrófono ni dictado de voz.', 'err');
      return;
    }
    recognition = new SpeechRec();
    recognition.lang = 'es-AR';
    recognition.interimResults = true;
    recognition.continuous = true;
    const inp = document.getElementById('yvy-input');
    const baseText = inp ? inp.value : '';

    recognition.onstart = () => {
      isListening = true;
      dictationSeconds = 0;
      dictationTimer = setInterval(() => {
        dictationSeconds++;
        const clk = document.getElementById('yvy-rec-clock');
        if (clk) clk.textContent = fmtRecTime(dictationSeconds);
      }, 1000);
      updateDictationBar();
    };
    recognition.onresult = (e) => {
      let transcript = '';
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      if (inp) {
        inp.value = (baseText ? `${baseText} ` : '') + transcript;
        inp.style.height = 'auto';
        inp.style.height = `${Math.min(180, inp.scrollHeight)}px`;
      }
    };
    recognition.onerror = () => {
      isListening = false;
      clearInterval(dictationTimer);
      updateDictationBar();
    };
    recognition.onend = () => {
      isListening = false;
      clearInterval(dictationTimer);
      updateDictationBar();
    };
    recognition.start();
  }

  async function toggleVoiceInput() {
    if (isTranscribing) return;
    if (isListening) {
      stopDictation(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      startLegacySpeechDictation();
      return;
    }

    try {
      dictationStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickBestAudioMime();
      dictationChunks = [];
      dictationCancelFlag = false;
      dictationSeconds = 0;

      dictationRecorder = mimeType
        ? new MediaRecorder(dictationStream, { mimeType })
        : new MediaRecorder(dictationStream);

      dictationRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) dictationChunks.push(ev.data);
      };

      dictationRecorder.onstop = async () => {
        const wasCancelled = dictationCancelFlag;
        const chunks = dictationChunks.slice();
        const finalMime = dictationRecorder?.mimeType || mimeType || 'audio/webm';
        cleanupDictationMedia();
        isListening = false;

        if (wasCancelled || !chunks.length) {
          updateDictationBar();
          if (wasCancelled) toast('Dictado cancelado');
          return;
        }

        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size < 600) {
          updateDictationBar();
          toast('No se detectó audio suficiente', 'err');
          return;
        }

        isTranscribing = true;
        updateDictationBar();
        try {
          const text = await transcribeBlobWithWhisper(blob);
          if (text) {
            const inp = document.getElementById('yvy-input');
            if (inp) {
              const cur = inp.value.trim();
              inp.value = cur ? `${cur} ${text}` : text;
              inp.style.height = 'auto';
              inp.style.height = `${Math.min(180, inp.scrollHeight)}px`;
              inp.focus();
            }
            toast('Dictado transcripto listo para enviar');
          } else {
            toast('No pude entender el audio. Probá hablar un poco más cerca.', 'err');
          }
        } catch (err) {
          toast(err.message || 'Error transcribiendo audio', 'err');
        } finally {
          isTranscribing = false;
          updateDictationBar();
        }
      };

      // Live audio level visualizer
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          dictationAudioCtx = new AudioCtx();
          const src = dictationAudioCtx.createMediaStreamSource(dictationStream);
          const analyser = dictationAudioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);
          const tickBars = () => {
            if (!isListening) return;
            analyser.getByteFrequencyData(dataArr);
            let sum = 0;
            for (let i = 0; i < 24; i++) sum += dataArr[i];
            const lvl = Math.min(1, sum / (24 * 140));
            const bars = document.querySelectorAll('#yvy-rec-bars span');
            bars.forEach((b, idx) => {
              const factor = idx === 2 ? 1 : idx === 1 || idx === 3 ? 0.78 : 0.55;
              const h = Math.max(4, Math.round(4 + lvl * 16 * factor));
              b.style.height = `${h}px`;
            });
            dictationRaf = requestAnimationFrame(tickBars);
          };
          dictationRaf = requestAnimationFrame(tickBars);
        }
      } catch {
        // visualizer optional
      }

      isListening = true;
      dictationRecorder.start(250);
      dictationTimer = setInterval(() => {
        dictationSeconds++;
        const clk = document.getElementById('yvy-rec-clock');
        if (clk) clk.textContent = fmtRecTime(dictationSeconds);
        // Auto-stop at 2 minutes so payload stays fast
        if (dictationSeconds >= 120) stopDictation(false);
      }, 1000);
      updateDictationBar();
    } catch (err) {
      cleanupDictationMedia();
      isListening = false;
      updateDictationBar();
      toast(
        err?.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Habilitalo en el navegador.'
          : 'No se pudo acceder al micrófono.',
        'err'
      );
    }
  }

  // ─── Hands-Free Verbal Conversation Mode ("Hablar con Yvy") ────────────────

  function renderVoiceCallOverlay() {
    let overlay = document.getElementById('yvy-voice-call-overlay');
    if (!voiceCall.open) {
      overlay?.remove();
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'yvy-voice-call-overlay';
      overlay.className = 'yvy-vc-backdrop';
      document.body.appendChild(overlay);
    }

    const phaseLabel =
      voiceCall.phase === 'listening'
        ? 'Escuchando… hablá con naturalidad'
        : voiceCall.phase === 'transcribing'
          ? 'Entendiendo tu voz…'
          : voiceCall.phase === 'thinking'
            ? 'Yvy está pensando…'
            : voiceCall.phase === 'speaking'
              ? 'Yvy está respondiendo…'
              : voiceCall.phase === 'paused'
                ? 'En pausa · tocá Reanudar para hablar'
                : 'Conectando micrófono…';

    overlay.innerHTML = `
      <div class="yvy-vc-card">
        <div class="yvy-vc-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="yvy-vc-live-dot ${voiceCall.phase === 'paused' ? 'is-paused' : ''}"></span>
            <strong>Conversación verbal con Yvy</strong>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <select class="gtask-filter-select" id="yvy-vc-speaker" title="Voz de Yvy" style="font-size:11.5px;padding:4px 8px;">
              <option value="antonia" ${selectedVoiceSpeaker === 'antonia' ? 'selected' : ''}>Voz: Antonia (Arg)</option>
              <option value="selena" ${selectedVoiceSpeaker === 'selena' ? 'selected' : ''}>Voz: Selena (Latam)</option>
              <option value="celeste" ${selectedVoiceSpeaker === 'celeste' ? 'selected' : ''}>Voz: Celeste</option>
              <option value="diana" ${selectedVoiceSpeaker === 'diana' ? 'selected' : ''}>Voz: Diana</option>
              <option value="alvaro" ${selectedVoiceSpeaker === 'alvaro' ? 'selected' : ''}>Voz: Álvaro</option>
              <option value="nestor" ${selectedVoiceSpeaker === 'nestor' ? 'selected' : ''}>Voz: Néstor</option>
            </select>
            <button type="button" class="os-icon-action" id="yvy-vc-close" title="Cerrar modo voz">×</button>
          </div>
        </div>

        <div class="yvy-vc-stage">
          <button type="button" class="yvy-vc-orb is-${esc(voiceCall.phase)}" id="yvy-vc-orb" title="${voiceCall.phase === 'listening' ? 'Tocá para enviar ahora' : voiceCall.phase === 'speaking' ? 'Tocá para interrumpir y hablar' : 'Estado de voz'}">
            <span class="yvy-vc-orb-ring"></span>
            <span class="yvy-vc-orb-core">${icon(voiceCall.phase === 'speaking' ? 'volume' : 'mic', 32)}</span>
          </button>
          <div class="yvy-vc-status">${esc(phaseLabel)}</div>
          <div class="yvy-vc-hint">
            ${
              voiceCall.phase === 'listening'
                ? 'Se envía automáticamente al hacer una pausa, o tocá el orbe para enviar ya.'
                : voiceCall.phase === 'speaking'
                  ? 'Tocá el orbe si querés interrumpirla y hablar.'
                  : 'Podés pedirle agendar/modificar eventos, crear tareas o charlar normalmente.'
            }
          </div>
        </div>

        <div class="yvy-vc-transcript">
          ${
            voiceCall.lastUserTranscript
              ? `<div class="yvy-vc-line is-user"><span>Vos:</span> ${esc(voiceCall.lastUserTranscript)}</div>`
              : ''
          }
          ${
            voiceCall.lastAiReply
              ? `<div class="yvy-vc-line is-ai"><span>Yvy:</span> ${esc(voiceCall.lastAiReply.slice(0, 420))}${voiceCall.lastAiReply.length > 420 ? '…' : ''}</div>`
              : ''
          }
          ${
            voiceCall.lastActions.length
              ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                   ${voiceCall.lastActions.map((a) => `<span class="os-pill os-pill--accent">✓ ${esc(a.label)}</span>`).join('')}
                 </div>`
              : ''
          }
        </div>

        <div class="yvy-vc-controls">
          <button type="button" class="os-btn os-btn-ghost os-btn-pill" id="yvy-vc-pause">
            ${voiceCall.paused ? 'Reanudar' : 'Pausar'}
          </button>
          ${
            voiceCall.phase === 'listening'
              ? `<button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-vc-send-now">${icon('send', 14)} Enviar ahora</button>`
              : voiceCall.phase === 'speaking'
                ? `<button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-vc-interrupt">${icon('mic', 14)} Interrumpir</button>`
                : ''
          }
          <button type="button" class="os-btn os-btn-danger os-btn-pill" id="yvy-vc-hangup">Terminar</button>
        </div>
      </div>
    `;

    document.getElementById('yvy-vc-speaker')?.addEventListener('change', (e) => {
      selectedVoiceSpeaker = e.target.value;
      localStorage.setItem('yvy_voice_speaker', selectedVoiceSpeaker);
    });
    document.getElementById('yvy-vc-close')?.addEventListener('click', closeVoiceCall);
    document.getElementById('yvy-vc-hangup')?.addEventListener('click', closeVoiceCall);
    document.getElementById('yvy-vc-pause')?.addEventListener('click', toggleVoiceCallPause);
    document.getElementById('yvy-vc-send-now')?.addEventListener('click', () => finishVoiceCallRecording(false));
    document.getElementById('yvy-vc-interrupt')?.addEventListener('click', interruptYvyAndListen);
    document.getElementById('yvy-vc-orb')?.addEventListener('click', () => {
      if (voiceCall.phase === 'listening') finishVoiceCallRecording(false);
      else if (voiceCall.phase === 'speaking') interruptYvyAndListen();
      else if (voiceCall.paused) toggleVoiceCallPause();
    });
  }

  function stopVoiceCallVad() {
    if (voiceCall.raf) {
      cancelAnimationFrame(voiceCall.raf);
      voiceCall.raf = null;
    }
  }

  function finishVoiceCallRecording(discard = false) {
    voiceCall.discardNext = discard;
    stopVoiceCallVad();
    if (voiceCall.recorder && voiceCall.recorder.state !== 'inactive') {
      try {
        voiceCall.recorder.stop();
      } catch {
        // ignore
      }
    }
  }

  function interruptYvyAndListen() {
    stopCurrentAudio();
    if (!voiceCall.open || voiceCall.paused) return;
    startVoiceCallListeningTurn();
  }

  function toggleVoiceCallPause() {
    voiceCall.paused = !voiceCall.paused;
    if (voiceCall.paused) {
      stopCurrentAudio();
      finishVoiceCallRecording(true);
      voiceCall.phase = 'paused';
      renderVoiceCallOverlay();
    } else {
      startVoiceCallListeningTurn();
    }
  }

  function closeVoiceCall() {
    voiceCall.open = false;
    voiceCall.paused = false;
    voiceCall.phase = 'idle';
    voiceCall.discardNext = true;
    stopCurrentAudio();
    stopVoiceCallVad();
    if (voiceCall.recorder && voiceCall.recorder.state !== 'inactive') {
      try {
        voiceCall.recorder.stop();
      } catch {
        // ignore
      }
    }
    voiceCall.recorder = null;
    if (voiceCall.audioCtx) {
      voiceCall.audioCtx.close().catch(() => {});
      voiceCall.audioCtx = null;
      voiceCall.analyser = null;
    }
    if (voiceCall.stream) {
      voiceCall.stream.getTracks().forEach((t) => t.stop());
      voiceCall.stream = null;
    }
    renderVoiceCallOverlay();
  }

  function startVoiceCallListeningTurn() {
    if (!voiceCall.open || voiceCall.paused || !voiceCall.stream) return;
    stopCurrentAudio();
    stopVoiceCallVad();

    const mimeType = pickBestAudioMime();
    voiceCall.chunks = [];
    voiceCall.discardNext = false;
    voiceCall.phase = 'listening';
    renderVoiceCallOverlay();

    const rec = mimeType ? new MediaRecorder(voiceCall.stream, { mimeType }) : new MediaRecorder(voiceCall.stream);
    voiceCall.recorder = rec;

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) voiceCall.chunks.push(ev.data);
    };

    rec.onstop = async () => {
      stopVoiceCallVad();
      if (!voiceCall.open || voiceCall.paused || voiceCall.discardNext) return;
      const blob = new Blob(voiceCall.chunks, { type: rec.mimeType || mimeType || 'audio/webm' });
      if (blob.size < 700) {
        // Too short / silence — keep listening
        startVoiceCallListeningTurn();
        return;
      }

      voiceCall.phase = 'transcribing';
      renderVoiceCallOverlay();

      let transcript = '';
      try {
        transcript = await transcribeBlobWithWhisper(blob);
      } catch (err) {
        toast(err.message || 'Error transcribiendo tu voz', 'err');
      }

      if (!voiceCall.open || voiceCall.paused) return;
      if (!transcript || transcript.length < 2) {
        startVoiceCallListeningTurn();
        return;
      }

      voiceCall.lastUserTranscript = transcript;
      voiceCall.phase = 'thinking';
      renderVoiceCallOverlay();

      const replyData = await handleSend(transcript, { voiceMode: true });
      if (!voiceCall.open || voiceCall.paused) return;

      const replyText = replyData?.assistantText || '';
      voiceCall.lastAiReply = replyText;
      voiceCall.lastActions = replyData?.actions || [];

      if (replyText && !replyText.startsWith('⚠️')) {
        voiceCall.phase = 'speaking';
        renderVoiceCallOverlay();
        await speakText(replyText, { silentToast: true });
      }

      if (voiceCall.open && !voiceCall.paused) {
        startVoiceCallListeningTurn();
      }
    };

    rec.start(250);

    // Automatic silence detection (VAD) + reactive orb animation
    if (voiceCall.analyser) {
      const data = new Uint8Array(voiceCall.analyser.fftSize);
      const startedAt = Date.now();
      let spokeAt = 0;
      let silenceSince = 0;

      const monitor = () => {
        if (!voiceCall.open || voiceCall.phase !== 'listening') return;
        voiceCall.analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const orb = document.getElementById('yvy-vc-orb');
        if (orb) {
          const scale = 1 + Math.min(0.22, rms * 1.4);
          orb.style.transform = `scale(${scale.toFixed(3)})`;
        }

        const now = Date.now();
        if (rms > 0.028) {
          spokeAt = now;
          silenceSince = 0;
        } else if (spokeAt > 0) {
          if (!silenceSince) silenceSince = now;
          // 1.6s of silence after speech -> auto send!
          if (now - silenceSince >= 1600 && now - startedAt >= 1200) {
            finishVoiceCallRecording(false);
            return;
          }
        }
        // Safety max 30s per verbal turn
        if (now - startedAt >= 30000) {
          finishVoiceCallRecording(false);
          return;
        }
        voiceCall.raf = requestAnimationFrame(monitor);
      };
      voiceCall.raf = requestAnimationFrame(monitor);
    }
  }

  async function openVoiceCallModal() {
    if (isListening) stopDictation(true);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Tu navegador no soporta grabación de audio para Modo Voz.', 'err');
      return;
    }

    voiceCall.open = true;
    voiceCall.paused = false;
    voiceCall.phase = 'idle';
    renderVoiceCallOverlay();

    try {
      voiceCall.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        voiceCall.audioCtx = new AudioCtx();
        const src = voiceCall.audioCtx.createMediaStreamSource(voiceCall.stream);
        voiceCall.analyser = voiceCall.audioCtx.createAnalyser();
        voiceCall.analyser.fftSize = 512;
        src.connect(voiceCall.analyser);
      }
      startVoiceCallListeningTurn();
    } catch (err) {
      closeVoiceCall();
      toast(
        err?.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado. Habilitalo para hablar con Yvy.'
          : 'No se pudo iniciar el micrófono.',
        'err'
      );
    }
  }

  registerViewCleanup(() => {
    stopDictation(true);
    closeVoiceCall();
    stopCurrentAudio();
    meetState.stopIntent = 'cleanup';
    stopMeetAudioEngine(meetState);
  });

  function fmtFileSize(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return b ? `${b} B` : '';
  }

  function loadFileIntoAttachment(file, sourceLabel = '') {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      toast('El archivo supera el límite de 6 MB', 'err');
      return;
    }
    const isImg = Boolean(file.type && file.type.startsWith('image/'));
    const isBinary =
      isImg ||
      file.type === 'application/pdf' ||
      /\.(pdf|png|jpe?g|webp|gif|bmp|avif|zip|docx?|xlsx?)$/i.test(file.name || '');

    let safeName = file.name || '';
    if (!safeName || safeName === 'image.png') {
      const ext = isImg ? (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg') : 'bin';
      const stamp = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/:/g, '');
      safeName = isImg ? `imagen-${stamp}.${ext}` : `archivo-${stamp}.${ext}`;
    }

    const reader = new FileReader();
    reader.onload = () => {
      pendingAttachment = {
        name: safeName,
        type: isImg ? 'image' : file.type || 'text/plain',
        size: file.size || 0,
        data: reader.result,
      };
      renderAttachmentBar();
    updateDictationBar();
      if (sourceLabel) {
        toast(`${sourceLabel}: ${safeName}`);
      }
    };
    if (isBinary) reader.readAsDataURL(file);
    else reader.readAsText(file);
  }

  function pickAttachment() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '*/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) loadFileIntoAttachment(file);
    };
    input.click();
  }

  function openImageLightbox(src, title) {
    document.getElementById('yvy-img-lightbox')?.remove();
    const box = document.createElement('div');
    box.id = 'yvy-img-lightbox';
    box.className = 'os-modal-backdrop';
    box.innerHTML = `
      <div class="yvy-lightbox-card">
        <div class="yvy-lightbox-head">
          <span>${esc(title || 'Imagen')}</span>
          <button type="button" class="os-icon-action" id="yvy-lb-close">×</button>
        </div>
        <img src="${esc(src)}" alt="${esc(title || 'Imagen')}" class="yvy-lightbox-img">
      </div>
    `;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.onclick = (e) => { if (e.target === box) close(); };
    document.getElementById('yvy-lb-close').onclick = close;
  }

  function renderAttachmentBar() {
    const el = document.getElementById('yvy-att-bar');
    if (!el) return;
    if (!pendingAttachment) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.style.display = 'flex';
    const isImg = pendingAttachment.type === 'image' && typeof pendingAttachment.data === 'string' && pendingAttachment.data.startsWith('data:image/');
    const sizeTxt = fmtFileSize(pendingAttachment.size);
    el.innerHTML = `
      <div class="yvy-att-mini-card">
        ${
          isImg
            ? `<img src="${esc(pendingAttachment.data)}" alt="${esc(pendingAttachment.name)}" class="yvy-att-thumb" id="yvy-att-zoom">`
            : `<div class="yvy-att-file-icon">${icon('fileText', 18)}</div>`
        }
        <div class="yvy-att-meta">
          <strong>${esc(pendingAttachment.name)}</strong>
          <span>${isImg ? 'Imagen' : 'Archivo'}${sizeTxt ? ` · ${esc(sizeTxt)}` : ''}</span>
        </div>
        <button type="button" class="os-icon-action" id="yvy-att-remove" title="Quitar adjunto" style="width:24px;height:24px;">×</button>
      </div>
    `;
    document.getElementById('yvy-att-remove').onclick = () => {
      pendingAttachment = null;
      renderAttachmentBar();
    updateDictationBar();
    };
    const zoomEl = document.getElementById('yvy-att-zoom');
    if (zoomEl) zoomEl.onclick = () => openImageLightbox(pendingAttachment.data, pendingAttachment.name);
  }

  function render() {
    if (!isViewActive(viewToken)) return;
    if (chatMode === 'meet') {
      container.innerHTML = renderMeetWorkspaceHtml(meetState, {
        selectedModel,
        renderMarkdown: renderChatMarkdown,
      });
      if (mobileHistoryOpen) {
        container.querySelector('.yvy-layout')?.classList.add('history-open');
      }
      wireMeetWorkspaceEvents(container, meetState, {
        selectedModel,
        render,
        onOpenPage,
        onUsageUpdate: (u) => {
          usageData = u;
        },
      });
      return;
    }

    const isGemini = getActiveProviderKey() === 'gemini';
    const activeBrandName = isGemini ? 'Gemini' : 'Yvy';
    const activeBrandBadge = isGemini ? 'Google Gemini' : 'Smart Techs IA';

    const renderedMsgs = messages.map((m, idx) => {
      if (m.role === 'user') {
        const hasImgCard = Boolean(m.attachment_url && (m.attachment_type === 'image' || /^(\/media\/|data:image\/)/.test(String(m.attachment_url))));
        return `
          <div class="yvy-msg yvy-msg--user">
            <div class="yvy-bubble-user">
              ${
                hasImgCard
                  ? `<button type="button" class="yvy-msg-img-card" data-yvy-zoom-src="${esc(m.attachment_url)}" data-yvy-zoom-title="${esc(m.attachment_name || 'Imagen')}" title="Ver imagen completa">
                       <img src="${esc(m.attachment_url)}" alt="${esc(m.attachment_name || 'Imagen')}" loading="lazy">
                       <span class="yvy-msg-img-cap">${icon('image', 11)} ${esc(m.attachment_name || 'Imagen')}</span>
                     </button>`
                  : m.attachment_name
                    ? `<div class="yvy-msg-file-card">${icon('paperclip', 12)} <span>${esc(m.attachment_name)}</span></div>`
                    : ''
              }
              <div style="white-space:pre-wrap;">${esc(m.content)}</div>
            </div>
          </div>`;
      }
      const md = renderChatMarkdown(m.content);
      return `
        <div class="yvy-msg yvy-msg--ai" data-msg-idx="${idx}">
          <div class="yvy-ai-avatar" title="${esc(activeBrandName)} · ${esc(activeBrandBadge)}">${icon('sparkles', 15)}</div>
          <div class="yvy-ai-body">
            <div class="yvy-ai-meta">
              <strong>${esc(activeBrandName)}</strong>
              <span class="os-pill" style="font-size:10px;">${esc(activeBrandBadge)}</span>
              <span style="font-size:11px;color:var(--os-text-3);">${m.created_at ? fmtDateTime(m.created_at) : ''}</span>
            </div>
            ${md.html}
            ${
              Array.isArray(m._actions) && m._actions.length
                ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                     ${m._actions
                       .map(
                         (a) =>
                           `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" data-yvy-go-view="${esc(a.view)}" data-yvy-go-page="${esc(a.pageId || '')}">✓ ${esc(a.label)} →</button>`
                       )
                       .join('')}
                   </div>`
                : ''
            }
            <div class="yvy-ai-actions">
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-yvy-copy="${idx}">Copiar</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-yvy-speak="${idx}">${icon('volume', 13)} Escuchar</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-yvy-note="${idx}">${icon('fileText', 13)} Guardar en Notas</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-yvy-task="${idx}">${icon('checkSquare', 13)} Tarea</button>
              ${idx === messages.length - 1 ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" data-yvy-regen="${idx}">${icon('refresh', 13)} Regenerar</button>` : ''}
            </div>
          </div>
        </div>`;
    });

    const activeSuggestions = chatMode === 'code' ? CODE_SUGGESTIONS : SUGGESTIONS;

    const filteredChats = chatSearchQuery
      ? chats.filter((c) => String(c.title || '').toLowerCase().includes(chatSearchQuery.toLowerCase()))
      : chats;
    const activeChatObj = chats.find((c) => c.id === activeChatId) || null;

    container.innerHTML = `
      <div class="yvy-layout ${mobileHistoryOpen ? 'history-open' : ''} ${chatMode === 'code' ? 'is-code-mode' : ''} ${chatMode === 'code' && mobileCodePane === 'studio' ? 'mobile-studio-active' : ''}">
        <aside class="yvy-sidebar">
          <button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-new-chat-side" style="width:100%;margin-bottom:10px;">
            ${icon('plus', 14)} Nuevo chat
          </button>
          <div class="yvy-side-search-wrap">
            <span class="yvy-side-search-ico">${icon('search', 12)}</span>
            <input type="search" class="yvy-side-search" id="yvy-side-search" value="${esc(chatSearchQuery)}" placeholder="Buscar chat…">
          </div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--os-text-3);margin:4px 6px 8px;">Conversaciones (${filteredChats.length})</div>
          <div class="yvy-chat-list">
            ${
              filteredChats.length
                ? filteredChats
                    .map(
                      (c) => `
                    <div class="yvy-chat-item ${c.id === activeChatId ? 'active' : ''}" data-yvy-open="${esc(c.id)}">
                      <span class="yvy-chat-item-title">${esc(c.title)}</span>
                      <button type="button" class="os-icon-action is-danger yvy-chat-del" data-yvy-del="${esc(c.id)}" title="Borrar chat" style="width:22px;height:22px;">×</button>
                    </div>`
                    )
                    .join('')
                : `<div style="padding:10px 8px;font-size:12px;color:var(--os-text-3);">${chatSearchQuery ? 'Sin coincidencias.' : 'Empezá tu primer chat.'}</div>`
            }
          </div>
          ${renderSidebarUsageHtml()}
        </aside>

        ${
          chatMode === 'code'
            ? `<div class="cs-mobile-pane-bar">
                 <button type="button" class="os-btn os-btn-sm ${mobileCodePane === 'chat' ? 'os-btn-accent' : 'os-btn-ghost'}" data-cs-mobile-pane="chat">${icon('messageSquare', 13)} Chat</button>
                 <button type="button" class="os-btn os-btn-sm ${mobileCodePane === 'studio' ? 'os-btn-accent' : 'os-btn-ghost'}" data-cs-mobile-pane="studio">${icon('code', 13)} Code Studio (${studio.files.size})</button>
               </div>`
            : ''
        }

        <section class="yvy-main">
          ${
            messages.length
              ? `<div class="yvy-thread-topbar">
                   <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                     <span class="yvy-thread-title">${esc(activeChatObj?.title || 'Conversación actual')}</span>
                     <span class="os-pill" style="font-size:10px;">${esc(getModelLabel(selectedModel))}</span>
                   </div>
                   <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="yvy-export-chat" title="Exportar conversación en Markdown">${icon('download', 13)} .md</button>
                 </div>`
              : ''
          }
          <div id="yvy-messages-scroll" class="yvy-messages-scroll">
            ${
              messages.length
                ? `<div class="yvy-thread">
                     ${renderedMsgs.join('')}
                     ${
                       isSending
                         ? `<div class="yvy-msg yvy-msg--ai">
                              <div class="yvy-ai-avatar">${icon('sparkles', 15)}</div>
                              <div class="yvy-ai-body">
                                <div class="yvy-typing"><span></span><span></span><span></span><small style="margin-left:6px;color:var(--os-text-3);">${esc(activeBrandName)} está pensando…</small></div>
                              </div>
                            </div>`
                         : ''
                     }
                   </div>`
                : `<div class="yvy-welcome">
                     <div class="yvy-welcome-orb">${icon(chatMode === 'code' ? 'code' : 'sparkles', 28)}</div>
                     <h1 class="yvy-welcome-title">${isGemini ? 'Hola <span>Agustín</span>' : 'Hola, <span>Agustín</span>'}</h1>
                     <p class="yvy-welcome-sub">${
                       chatMode === 'code'
                         ? 'Modo <strong>Code Studio</strong> activo: generá interfaces con Preview en vivo, editá archivos reales de GitHub, revisá cambios en Review/Diff y abrí ramas alternativas.'
                         : isGemini
                           ? '¿En qué te puedo ayudar hoy? Preguntame lo que necesites, adjuntá archivos o hablame con el micrófono.'
                           : 'Soy <strong>Yvy</strong>, la IA oficial de Smart Techs. Preguntame lo que necesites, adjuntá archivos o hablame con el micrófono.'
                     }</p>
                     <div class="yvy-suggestions">
                       ${activeSuggestions.map(
                         (s, idx) => `
                         <button type="button" class="yvy-suggestion-card" data-yvy-sugg="${idx}">
                           <span class="yvy-suggestion-icon">${icon(s.icon, 16)}</span>
                           <strong>${esc(s.title)}</strong>
                           <span>${esc(s.prompt)}</span>
                         </button>`
                       ).join('')}
                     </div>
                   </div>`
            }
          </div>

          <div class="yvy-composer-wrap">
            ${
              chatMode === 'chat'
                ? `<div class="yvy-quick-prompts">
                     ${QUICK_CHIPS.map(
                       (q, i) => `<button type="button" class="yvy-quick-pill" data-yvy-quick="${i}">${icon(q.icon, 11)} ${esc(q.label)}</button>`
                     ).join('')}
                   </div>`
                : ''
            }
            <div class="yvy-composer">
              <div id="yvy-dictation-bar" style="display:none;align-items:center;gap:6px;padding:0 4px 8px;"></div>
              <div id="yvy-att-bar" style="display:none;align-items:center;gap:6px;padding:0 4px 8px;"></div>
              <textarea id="yvy-input" class="yvy-textarea" rows="1" placeholder="${
                chatMode === 'code'
                  ? 'Pedí código, una interfaz con preview o cambios sobre un archivo… (Enter para enviar)'
                  : isGemini
                    ? 'Escribí o dictá tu consulta… (Enter para enviar · Alt+V para dictar)'
                    : 'Preguntale o hablale a Yvy… (Enter para enviar · Alt+V para dictar)'
              }"></textarea>
              <div class="yvy-composer-bar">
                <div style="display:flex;align-items:center;gap:6px;">
                  <button type="button" class="os-icon-action" id="yvy-btn-attach" title="Adjuntar imagen, PDF o código">${icon('paperclip', 16)}</button>
                  <button type="button" class="os-icon-action ${isListening ? 'is-recording' : ''}" id="yvy-btn-mic" title="Dictado de voz con Whisper (Alt+V)">${icon('mic', 16)}</button>
                  <button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill yvy-voice-call-btn" id="yvy-btn-voice-call" title="Conversación verbal manos libres con Yvy">
                    ${icon('volume', 14)} <span>Hablar</span>
                  </button>
                  <button type="button" class="os-btn os-btn-ghost os-btn-sm os-btn-pill yvy-voice-call-btn" id="yvy-btn-open-meet" title="Tomar notas de una reunión presencial con IA">
                    ${icon('mic', 14)} <span>Reunión</span>
                  </button>
                </div>
                <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="yvy-btn-send" ${isSending ? 'disabled' : ''}>
                  ${icon('send', 14)} Enviar
                </button>
              </div>
            </div>
          </div>
        </section>

        ${chatMode === 'code' ? renderCodeStudioHtml(studio) : ''}
      </div>
    `;

    renderAttachmentBar();
    updateDictationBar();

    // Wire events
    document.getElementById('yvy-new-chat-side').onclick = () => openChat(null);
    const sideSearchEl = document.getElementById('yvy-side-search');
    if (sideSearchEl) {
      sideSearchEl.oninput = () => {
        chatSearchQuery = sideSearchEl.value;
        const pos = sideSearchEl.selectionStart;
        render();
        const nextInp = document.getElementById('yvy-side-search');
        if (nextInp) {
          nextInp.focus();
          if (typeof pos === 'number') nextInp.setSelectionRange(pos, pos);
        }
      };
    }
    document.getElementById('yvy-export-chat')?.addEventListener('click', () => {
      if (!messages.length) return;
      const title = activeChatObj?.title || 'Conversación Yvy IA';
      const md = `# ${title}\n\n${messages
        .map((m) => `### ${m.role === 'user' ? 'Agustín' : 'Yvy IA'}\n\n${m.content}`)
        .join('\n\n---\n\n')}`;
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Conversación exportada en .md');
    });
    container.querySelectorAll('[data-yvy-quick]').forEach((btn) => {
      btn.onclick = () => {
        const q = QUICK_CHIPS[Number(btn.dataset.yvyQuick)];
        if (!q) return;
        if (q.text.endsWith(': ')) {
          const inpEl = document.getElementById('yvy-input');
          if (inpEl) {
            inpEl.value = q.text;
            inpEl.focus();
          }
        } else {
          handleSend(q.text);
        }
      };
    });
    container.querySelectorAll('[data-yvy-open]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-yvy-del]')) return;
        openChat(el.dataset.yvyOpen);
      };
    });
    container.querySelectorAll('[data-yvy-del]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const id = btn.dataset.yvyDel;
        if (!confirm('¿Eliminar esta conversación?')) return;
        await api(`/api/yvy/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
        chats = chats.filter((c) => c.id !== id);
        if (activeChatId === id) {
          activeChatId = null;
          messages = [];
        }
        render();
        toast('Chat eliminado');
      };
    });

    container.querySelectorAll('[data-yvy-sugg]').forEach((btn) => {
      btn.onclick = () => {
        const list = chatMode === 'code' ? CODE_SUGGESTIONS : SUGGESTIONS;
        const s = list[Number(btn.dataset.yvySugg)];
        if (s) handleSend(s.prompt);
      };
    });

    container.querySelectorAll('[data-yvy-copy]').forEach((btn) => {
      btn.onclick = async () => {
        const m = messages[Number(btn.dataset.yvyCopy)];
        if (m) {
          await navigator.clipboard.writeText(m.content);
          toast('Respuesta copiada');
        }
      };
    });

    container.querySelectorAll('[data-yvy-speak]').forEach((btn) => {
      btn.onclick = () => {
        const m = messages[Number(btn.dataset.yvySpeak)];
        if (m) speakText(m.content);
      };
    });

    container.querySelectorAll('[data-yvy-note]').forEach((btn) => {
      btn.onclick = async () => {
        const m = messages[Number(btn.dataset.yvyNote)];
        if (!m) return;
        const { page } = await api('/api/workspace/pages', {
          method: 'POST',
          body: {
            title: `Yvy IA · ${chats.find((c) => c.id === activeChatId)?.title || 'Nota'}`,
            icon: 'sparkles',
            tags: ['Yvy IA'],
            blocks: chatMarkdownToNotionBlocks(m.content),
          },
        });
        toast('Guardado como bloques estructurados en Mis Notas');
        if (onOpenPage && page?.id) onOpenPage(page.id);
      };
    });

    container.querySelectorAll('[data-yvy-task]').forEach((btn) => {
      btn.onclick = async () => {
        const m = messages[Number(btn.dataset.yvyTask)];
        if (!m) return;
        const firstLine = String(m.content || '')
          .split(/\r?\n/)
          .map((l) => l.replace(/^[#>*•\-\d.\s]+/, '').trim())
          .find((l) => l.length > 4) || 'Revisar respuesta de Yvy IA';
        await api('/api/todos', {
          method: 'POST',
          body: {
            task: firstLine.slice(0, 140),
            priority: 'medium',
            category: 'Yvy IA',
            notes: String(m.content || '').slice(0, 600),
          },
        });
        toast('Tarea creada en tu Tablero');
      };
    });

    container.querySelectorAll('[data-yvy-regen]').forEach((btn) => {
      btn.onclick = () => {
        if (isSending) return;
        const lastUser = [...messages].reverse().find((x) => x.role === 'user');
        if (lastUser?.content) handleSend(lastUser.content);
      };
    });

    container.querySelectorAll('[data-yvy-go-view]').forEach((btn) => {
      btn.onclick = () => {
        if (onNavigate) onNavigate(btn.dataset.yvyGoView, btn.dataset.yvyGoPage || null);
      };
    });

    container.querySelectorAll('[data-copy-code]').forEach((btn) => {
      btn.onclick = async () => {
        const codeEl = btn.closest('.yvy-code-block')?.querySelector('code');
        if (codeEl) {
          await navigator.clipboard.writeText(codeEl.textContent || '');
          toast('Código copiado');
        }
      };
    });

    const inp = document.getElementById('yvy-input');
    if (inp) {
      inp.oninput = () => {
        inp.style.height = 'auto';
        inp.style.height = `${Math.min(180, inp.scrollHeight)}px`;
      };
      inp.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          handleSend();
        }
      };
      inp.onpaste = (e) => {
        const dt = e.clipboardData;
        if (!dt) return;
        const files = [];
        if (dt.files && dt.files.length) {
          for (const f of dt.files) files.push(f);
        } else if (dt.items && dt.items.length) {
          for (const item of dt.items) {
            if (item.kind === 'file') {
              const f = item.getAsFile();
              if (f) files.push(f);
            }
          }
        }
        if (files.length) {
          e.preventDefault();
          loadFileIntoAttachment(files[0], files[0].type?.startsWith('image/') ? 'Imagen pegada' : 'Archivo pegado');
        }
      };
    }

    const composerEl = container.querySelector('.yvy-composer');
    if (composerEl) {
      composerEl.ondragover = (e) => {
        e.preventDefault();
        composerEl.classList.add('is-dragover');
      };
      composerEl.ondragleave = () => composerEl.classList.remove('is-dragover');
      composerEl.ondrop = (e) => {
        e.preventDefault();
        composerEl.classList.remove('is-dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) loadFileIntoAttachment(file, file.type?.startsWith('image/') ? 'Imagen adjuntada' : 'Archivo adjuntado');
      };
    }

    container.querySelectorAll('[data-yvy-zoom-src]').forEach((btn) => {
      btn.onclick = () => openImageLightbox(btn.dataset.yvyZoomSrc, btn.dataset.yvyZoomTitle);
    });

    document.getElementById('yvy-btn-send').onclick = () => handleSend();
    document.getElementById('yvy-btn-attach').onclick = pickAttachment;
    document.getElementById('yvy-btn-mic').onclick = toggleVoiceInput;
    document.getElementById('yvy-btn-voice-call')?.addEventListener('click', openVoiceCallModal);
    document.getElementById('yvy-btn-open-meet')?.addEventListener('click', () => switchYvyMode('meet'));
    const sideUsage = document.getElementById('yvy-side-usage');
    if (sideUsage) sideUsage.onclick = openUsageModal;

    container.querySelectorAll('[data-cs-mobile-pane]').forEach((btn) => {
      btn.onclick = () => {
        mobileCodePane = btn.dataset.csMobilePane;
        render();
      };
    });

    if (chatMode === 'code') {
      wireCodeStudioEvents(container, studio, render);
    }
  }

  async function switchYvyMode(nextMode) {
    const next = nextMode === 'code' ? 'code' : nextMode === 'meet' ? 'meet' : 'chat';
    if (chatMode === next) return;
    chatMode = next;
    topbarRight.querySelectorAll('[data-yvy-mode]').forEach((b) => b.classList.toggle('active', b.dataset.yvyMode === chatMode));
    if (chatMode === 'meet' && !meetState.loaded) {
      await loadMeetList(meetState);
    }
    render();
  }

  document.getElementById('yvy-new-chat-top').onclick = () => {
    if (chatMode === 'meet') {
      if (meetState.isRecording) {
        toast('Pausá o finalizá la reunión en curso antes de iniciar otra.', 'err');
        return;
      }
      meetState.activeMeeting = null;
      meetState.askHistory = [];
      render();
      return;
    }
    openChat(null);
  };
  document.getElementById('yvy-toggle-hist').onclick = () => {
    mobileHistoryOpen = !mobileHistoryOpen;
    document.querySelector('.yvy-layout')?.classList.toggle('history-open', mobileHistoryOpen);
  };
  topbarRight.querySelectorAll('[data-yvy-mode]').forEach((btn) => {
    btn.onclick = () => switchYvyMode(btn.dataset.yvyMode);
  });
  document.getElementById('yvy-model-select').onchange = (e) => {
    selectedModel = e.target.value;
    render();
  };

  const onVoiceHotkey = (e) => {
    if (!isViewActive(viewToken)) return;
    if (e.altKey && (e.key === 'v' || e.key === 'V')) {
      e.preventDefault();
      toggleVoiceInput();
    }
  };
  window.addEventListener('keydown', onVoiceHotkey);
  registerViewCleanup(() => {
    window.removeEventListener('keydown', onVoiceHotkey);
    if (window.__yvyPreviewLogHandler) {
      window.removeEventListener('message', window.__yvyPreviewLogHandler);
      window.__yvyPreviewLogHandler = null;
    }
    try {
      stopMeetAudioEngine(meetState);
    } catch {}
  }, viewToken);

  await loadChats();
  if (!isViewActive(viewToken)) return;
  render();
}
