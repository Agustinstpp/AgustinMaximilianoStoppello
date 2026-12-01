// Gemini-style Yvy IA Chat View (Smart Techs Official AI via yvyspace Worker)

import { api, esc, toast, fmtDateTime, invalidateApiCache } from './api.js';
import { icon } from './icons.js';
import {
  CODE_SUGGESTIONS,
  createCodeStudioState,
  addStudioLog,
  applyAiFilesToStudio,
  renderCodeStudioHtml,
  wireCodeStudioEvents,
} from './code-studio.js';

const MODELS = [
  { id: '@cf/meta/llama-3.1-8b-instruct-fast', label: 'Yvy Flash', group: 'Yvy · Smart Techs' },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Yvy Pro', group: 'Yvy · Smart Techs' },
  { id: '@cf/qwen/qwen2.5-coder-32b-instruct', label: 'Yvy Code', group: 'Yvy · Smart Techs' },
  { id: '@cf/meta/llama-3.2-11b-vision-instruct', label: 'Yvy Vision', group: 'Yvy · Smart Techs' },
  { id: 'gemini:gemini-2.5-flash', label: 'Gemini 2.5 Flash', group: 'Google Gemini' },
  { id: 'gemini:gemini-2.5-pro', label: 'Gemini 2.5 Pro', group: 'Google Gemini' },
  { id: 'gemini:gemini-3-flash-preview', label: 'Gemini 3 Flash', group: 'Google Gemini' },
  { id: 'gemini:gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', group: 'Google Gemini' },
];

const SUGGESTIONS = [
  {
    icon: 'checkSquare',
    title: 'Resumir mis tareas y agenda',
    prompt: 'Haceme un resumen de mis tareas e issues más urgentes, próximos eventos de agenda y últimos comentarios de lectores en mi blog.',
  },
  {
    icon: 'penTool',
    title: 'Crear borrador para el Blog',
    prompt: 'Redactá un artículo interesante para mi blog agustinst.code sobre automatización y desarrollo moderno, y guardalo como borrador en el Blog.',
  },
  {
    icon: 'calendar',
    title: 'Crear tarea o agendar evento',
    prompt: 'Creame una tarea de prioridad alta para revisar los pendientes de Smart Techs esta semana.',
  },
  {
    icon: 'code',
    title: 'Asistencia en código o correos',
    prompt: 'Ayudame a redactar un correo profesional para un cliente o analizar un bloque de código que te voy a pasar.',
  },
];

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

  const closeLists = () => {
    if (inUl) { html.push('</ul>'); inUl = false; }
    if (inOl) { html.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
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
  container.classList.add('os-content--flush');

  let chats = [];
  let activeChatId = null;
  let messages = [];
  let selectedModel = MODELS[0].id;
  let pendingAttachment = null; // { name, type, data }
  let isSending = false;
  let isListening = false;
  let recognition = null;
  let mobileHistoryOpen = false;
  let usageData = null;
  let chatMode = 'chat'; // 'chat' | 'code'
  let mobileCodePane = 'chat'; // 'chat' | 'studio'
  const studio = createCodeStudioState();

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
    </div>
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

  function speakText(text) {
    if (!('speechSynthesis' in window)) {
      toast('Tu navegador no soporta lectura en voz alta', 'err');
      return;
    }
    window.speechSynthesis.cancel();
    const clean = String(text || '').replace(/```[\s\S]*?```/g, ' bloque de código ').replace(/[#*_`]/g, '');
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'es-AR';
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
    toast('Leyendo respuesta…');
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

  async function handleSend(prefillText = null) {
    if (isSending) return;
    const inp = document.getElementById('yvy-input');
    const text = (prefillText !== null ? prefillText : inp?.value || '').trim();
    if (!text && !pendingAttachment) return;

    isSending = true;
    const attToSend = pendingAttachment;
    pendingAttachment = null;
    if (inp) {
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
        return;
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
          mode: chatMode,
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
  }

  function toggleVoiceInput() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      toast('Tu navegador no soporta dictado por voz', 'err');
      return;
    }
    if (isListening && recognition) {
      recognition.stop();
      return;
    }
    recognition = new SpeechRec();
    recognition.lang = 'es-AR';
    recognition.interimResults = true;
    recognition.continuous = false;

    const inp = document.getElementById('yvy-input');
    const baseText = inp ? inp.value : '';

    recognition.onstart = () => {
      isListening = true;
      document.getElementById('yvy-btn-mic')?.classList.add('is-recording');
      toast('Escuchando… hablá ahora');
    };
    recognition.onresult = (e) => {
      let transcript = '';
      for (let i = 0; i < e.results.length; i++) {
        transcript += e.results[i][0].transcript;
      }
      if (inp) {
        inp.value = (baseText ? `${baseText} ` : '') + transcript;
        inp.style.height = 'auto';
        inp.style.height = `${Math.min(180, inp.scrollHeight)}px`;
      }
    };
    recognition.onerror = () => {
      isListening = false;
      document.getElementById('yvy-btn-mic')?.classList.remove('is-recording');
    };
    recognition.onend = () => {
      isListening = false;
      document.getElementById('yvy-btn-mic')?.classList.remove('is-recording');
    };
    recognition.start();
  }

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
    };
    const zoomEl = document.getElementById('yvy-att-zoom');
    if (zoomEl) zoomEl.onclick = () => openImageLightbox(pendingAttachment.data, pendingAttachment.name);
  }

  function render() {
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
            </div>
          </div>
        </div>`;
    });

    const activeSuggestions = chatMode === 'code' ? CODE_SUGGESTIONS : SUGGESTIONS;

    container.innerHTML = `
      <div class="yvy-layout ${mobileHistoryOpen ? 'history-open' : ''} ${chatMode === 'code' ? 'is-code-mode' : ''} ${chatMode === 'code' && mobileCodePane === 'studio' ? 'mobile-studio-active' : ''}">
        <aside class="yvy-sidebar">
          <button type="button" class="os-btn os-btn-accent os-btn-pill" id="yvy-new-chat-side" style="width:100%;margin-bottom:12px;">
            ${icon('plus', 14)} Nuevo chat
          </button>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--os-text-3);margin:4px 6px 8px;">Conversaciones (${chats.length})</div>
          <div class="yvy-chat-list">
            ${
              chats.length
                ? chats
                    .map(
                      (c) => `
                    <div class="yvy-chat-item ${c.id === activeChatId ? 'active' : ''}" data-yvy-open="${esc(c.id)}">
                      <span class="yvy-chat-item-title">${esc(c.title)}</span>
                      <button type="button" class="os-icon-action is-danger yvy-chat-del" data-yvy-del="${esc(c.id)}" title="Borrar chat" style="width:22px;height:22px;">×</button>
                    </div>`
                    )
                    .join('')
                : `<div style="padding:10px 8px;font-size:12px;color:var(--os-text-3);">Empezá tu primer chat.</div>`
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
            <div class="yvy-composer">
              <div id="yvy-att-bar" style="display:none;align-items:center;gap:6px;padding:0 4px 8px;"></div>
              <textarea id="yvy-input" class="yvy-textarea" rows="1" placeholder="${
                chatMode === 'code'
                  ? 'Pedí código, una interfaz con preview o cambios sobre un archivo… (Enter para enviar)'
                  : isGemini
                    ? 'Escribí tu consulta… (Enter para enviar)'
                    : 'Preguntale a Yvy lo que quieras… (Enter para enviar)'
              }"></textarea>
              <div class="yvy-composer-bar">
                <div style="display:flex;align-items:center;gap:4px;">
                  <button type="button" class="os-icon-action" id="yvy-btn-attach" title="Adjuntar imagen, PDF o código">${icon('paperclip', 16)}</button>
                  <button type="button" class="os-icon-action ${isListening ? 'is-recording' : ''}" id="yvy-btn-mic" title="Hablar por micrófono (es-AR)">${icon('mic', 16)}</button>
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

    // Wire events
    document.getElementById('yvy-new-chat-side').onclick = () => openChat(null);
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
            blocks: [{ id: 'y1', type: 'paragraph', content: m.content.slice(0, 6000) }],
          },
        });
        toast('Guardado en Mis Notas');
        if (onOpenPage && page?.id) onOpenPage(page.id);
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

  document.getElementById('yvy-new-chat-top').onclick = () => openChat(null);
  document.getElementById('yvy-toggle-hist').onclick = () => {
    mobileHistoryOpen = !mobileHistoryOpen;
    document.querySelector('.yvy-layout')?.classList.toggle('history-open', mobileHistoryOpen);
  };
  topbarRight.querySelectorAll('[data-yvy-mode]').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.yvyMode === 'code' ? 'code' : 'chat';
      if (chatMode === next) return;
      chatMode = next;
      topbarRight.querySelectorAll('[data-yvy-mode]').forEach((b) => b.classList.toggle('active', b.dataset.yvyMode === chatMode));
      render();
    };
  });
  document.getElementById('yvy-model-select').onchange = (e) => {
    selectedModel = e.target.value;
    render();
  };

  await loadChats();
  render();
}
