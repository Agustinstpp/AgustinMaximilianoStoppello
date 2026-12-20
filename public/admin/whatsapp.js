// Admin OS — WhatsApp Bot Pro (Spectator Monitor, Live Search, Export, Task Integration & Analytics)

import { api, esc, fmtDateTime, renderSkeleton, registerViewCleanup, getViewToken, isViewActive, toast, withLoading, getArgentinaNow } from './api.js';
import { icon } from './icons.js';

let selectedChatKey = null;
let autoRefreshTimer = null;
let livePaused = false;
let chatSearchQuery = '';
let chatTypeFilter = 'all'; // all | direct | group
let msgSearchQuery = '';
let mobileReading = false;
let mobileTab = 'chats'; // chats | send | stats (only active on <= 860px)
let activeMessagesCache = [];
let activeWindowInfo = null;

function syncFullscreenBodyClass() {
  const isMobile = window.matchMedia('(max-width: 860px)').matches;
  const shouldHide = Boolean(isMobile && mobileReading && mobileTab === 'chats');
  document.body.classList.toggle('wa-fullscreen-chat', shouldHide);
}

function renderDeliveryBadge(m) {
  if (m.direction !== 'out') return '';
  const st = String(m.delivery_status || '').toLowerCase();
  if (st === 'read') {
    return `<span style="color:#60a5fa;font-weight:700;" title="Leído">✓✓</span>`;
  }
  if (st === 'delivered') {
    return `<span style="color:#a1a1aa;font-weight:700;" title="Entregado">✓✓</span>`;
  }
  if (st === 'sent' || st === 'accepted') {
    return `<span style="color:#a1a1aa;" title="Aceptado por Meta (${st})">✓</span>`;
  }
  if (st === 'failed') {
    const tip = m.delivery_error || 'Meta no pudo entregar este mensaje';
    return `<span style="color:#f87171;font-weight:700;" title="${esc(tip)}">⚠ No entregado</span>`;
  }
  return '';
}

function normalizeIso(iso) {
  if (!iso) return '';
  return String(iso).includes('T') ? String(iso) : `${String(iso).replace(' ', 'T')}Z`;
}

function formatWaTime(iso) {
  if (!iso) return '';
  try {
    return fmtDateTime(normalizeIso(iso));
  } catch {
    return String(iso);
  }
}

function formatWaClock(iso) {
  if (!iso) return '';
  try {
    return new Date(normalizeIso(iso)).toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function formatWaDayLabel(iso) {
  if (!iso) return '';
  try {
    const d = new Date(normalizeIso(iso));
    const dKey = d.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
    const today = getArgentinaNow().dateIso;
    if (dKey === today) return 'Hoy';
    const yest = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
    });
    if (dKey === yest) return 'Ayer';
    return d.toLocaleDateString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function initialsFrom(name) {
  const clean = String(name || '').replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function formatWaBubbleText(raw) {
  let html = esc(raw || '');
  html = html.replace(/\n/g, '<br>');
  html = html.replace(/\*([^*\n<]+)\*/g, '<strong>$1</strong>');
  html = html.replace(
    /`([^`\n<]+)`/g,
    '<code style="background:rgba(255,255,255,0.08);padding:1px 5px;border-radius:5px;font-family:JetBrains Mono,monospace;font-size:12px;">$1</code>'
  );
  return html;
}

function intentBadgeColor(intent) {
  switch (intent) {
    case 'pr_review':
      return '#25d366';
    case 'issues':
      return '#60a5fa';
    case 'codigo_archivos':
      return '#c084fc';
    case 'cuota':
      return '#fbbf24';
    case 'fuera_de_alcance':
    case 'otro_repo':
      return '#f87171';
    default:
      return '#94a3b8';
  }
}

export async function renderWhatsAppMonitorView(container, topbarRight) {
  const viewToken = getViewToken();
  container.innerHTML = renderSkeleton('stats');

  function renderTopbar() {
    if (!isViewActive(viewToken)) return;
    topbarRight.innerHTML = `
      <button type="button" class="os-live-pill" id="btn-wa-toggle-live" style="cursor:pointer;border-color:${livePaused ? 'rgba(251,191,36,0.35)' : 'rgba(37,211,102,0.35)'};background:${livePaused ? 'rgba(251,191,36,0.1)' : 'rgba(37,211,102,0.1)'};color:${livePaused ? '#fcd34d' : '#4ade80'};" title="Clic para pausar o reanudar actualización automática cada 8s">
        <span class="os-live-dot" style="background:${livePaused ? '#fbbf24' : '#25d366'};box-shadow:0 0 8px ${livePaused ? '#fbbf24' : '#25d366'};"></span>
        <span>${livePaused ? 'En pausa' : 'Espectador en vivo'}</span>
      </button>
      <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-wa-refresh" style="display:inline-flex;align-items:center;gap:6px;">
        ${icon('refresh', 13)}
        <span>Actualizar</span>
      </button>
      <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-wa-focus-send" style="display:inline-flex;align-items:center;gap:6px;">
        ${icon('send', 13)}
        <span>Enviar WhatsApp</span>
      </button>
    `;
    document.getElementById('btn-wa-toggle-live')?.addEventListener('click', () => {
      livePaused = !livePaused;
      renderTopbar();
      toast(livePaused ? 'Auto-actualización pausada' : 'Monitor en vivo reanudado');
    });
    document.getElementById('btn-wa-refresh')?.addEventListener('click', () => refreshAll({ silent: false }));
    document.getElementById('btn-wa-focus-send')?.addEventListener('click', () => {
      if (window.matchMedia('(max-width: 860px)').matches) {
        mobileTab = 'send';
        mobileReading = false;
        renderLayout(currentOverview);
        setTimeout(() => document.getElementById('wa-send-phone')?.focus(), 60);
        return;
      }
      const card = document.getElementById('wa-direct-send-card');
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('wa-send-phone')?.focus();
    });
  }

  renderTopbar();

  let currentOverview = null;
  let isFetching = false;

  function renderMessagesListOnly(chatMeta) {
    if (!isViewActive(viewToken)) return;
    const bodyEl = document.getElementById('wa-chat-messages');
    if (!bodyEl) return;

    const q = msgSearchQuery.trim().toLowerCase();
    const msgs = q
      ? activeMessagesCache.filter((m) => String(m.body || '').toLowerCase().includes(q))
      : activeMessagesCache;

    if (!msgs.length) {
      bodyEl.innerHTML = `<div style="padding:32px;text-align:center;color:var(--os-text-3);font-size:13px;">${q ? 'No hay mensajes que coincidan con tu búsqueda.' : 'Todavía no hay mensajes registrados en este chat.'}</div>`;
      return;
    }

    const wasNearBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 120;
    let lastDay = '';
    const htmlParts = [];

    msgs.forEach((m, idx) => {
      const dayLbl = formatWaDayLabel(m.created_at);
      if (dayLbl && dayLbl !== lastDay) {
        lastDay = dayLbl;
        htmlParts.push(`<div class="wa-day-sep"><span>${esc(dayLbl)}</span></div>`);
      }
      const isOut = m.direction === 'out';
      htmlParts.push(`
        <div class="wa-bubble-wrap ${isOut ? 'is-out' : 'is-in'}">
          <div class="wa-bubble">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;font-size:11px;color:var(--os-text-3);">
              <strong style="display:inline-flex;align-items:center;gap:5px;color:${isOut ? '#86efac' : '#e2e8f0'};">
                ${isOut ? `${icon('sparkles', 12)} Yvy Bot` : esc(m.sender_name || m.phone)}
              </strong>
              <span style="display:inline-flex;align-items:center;gap:4px;">${esc(formatWaClock(m.created_at))} ${renderDeliveryBadge(m)}</span>
            </div>
            <div style="font-size:13px;line-height:1.5;color:var(--os-text-1);word-break:break-word;">${formatWaBubbleText(m.body)}</div>
            ${isOut && m.delivery_status === 'failed' ? `<div style="margin-top:6px;font-size:11px;color:#fca5a5;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.3);border-radius:8px;padding:4px 8px;">⚠ Meta rechazó la entrega: ${esc(m.delivery_error || 'Ventana de 24h cerrada o número inválido')}</div>` : ''}
            <div class="wa-bubble-actions">
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-wa-copy-msg="${idx}" style="padding:1px 7px;font-size:10.5px;">Copiar</button>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-wa-task-msg="${idx}" style="padding:1px 7px;font-size:10.5px;">${icon('checkSquare', 11)} Tarea</button>
            </div>
          </div>
        </div>
      `);
    });

    bodyEl.innerHTML = htmlParts.join('');

    bodyEl.querySelectorAll('[data-wa-copy-msg]').forEach((btn) => {
      btn.onclick = () => {
        const m = msgs[Number(btn.dataset.waCopyMsg)];
        if (m) navigator.clipboard?.writeText(m.body || '').then(() => toast('Mensaje copiado'));
      };
    });
    bodyEl.querySelectorAll('[data-wa-task-msg]').forEach((btn) => {
      btn.onclick = async () => {
        const m = msgs[Number(btn.dataset.waTaskMsg)];
        if (!m) return;
        await api('/api/todos', {
          method: 'POST',
          body: {
            task: `WhatsApp (${chatMeta?.sender_name || m.phone}): ${String(m.body || '').slice(0, 100)}`,
            priority: 'medium',
            category: 'WhatsApp Bot',
            notes: `Teléfono: +${m.phone}\nFecha: ${formatWaTime(m.created_at)}\n\n${String(m.body || '').slice(0, 500)}`,
          },
        });
        toast('Tarea creada en tu Tablero');
      };
    });

    if (wasNearBottom || !bodyEl.dataset.initialized) {
      bodyEl.scrollTop = bodyEl.scrollHeight;
      bodyEl.dataset.initialized = '1';
    }
  }

  async function loadMessages(chatKey) {
    const bodyEl = document.getElementById('wa-chat-messages');
    const headEl = document.getElementById('wa-chat-head');
    if (!bodyEl || !headEl) return;

    const chatMeta = (currentOverview?.chats || []).find((c) => c.chat_key === chatKey);
    if (!chatKey || !chatMeta) {
      headEl.innerHTML = '<div style="color:var(--os-text-3);font-size:13px;">Seleccioná una conversación para verla en modo espectador</div>';
      bodyEl.innerHTML = '<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13px;">Sin conversación seleccionada.</div>';
      return;
    }

    headEl.innerHTML = `
      <div class="wa-head-main">
        <button type="button" class="os-btn os-btn-sm os-btn-pill wa-mobile-back" id="btn-wa-mobile-back" aria-label="Volver a chats">←</button>
        <div class="wa-avatar">${esc(initialsFrom(chatMeta.sender_name))}</div>
        <div class="wa-head-meta">
          <div class="wa-head-title">
            <span class="wa-head-name">${esc(chatMeta.sender_name)}</span>
            <span class="wa-head-badge">${chatMeta.is_group ? 'Grupo' : '1 a 1'}</span>
          </div>
          <div class="wa-head-sub">
            <button type="button" class="mail-copy-email wa-copy-phone" id="btn-wa-copy-phone" title="Copiar teléfono">+${esc(chatMeta.phone)}</button>
            <span class="wa-head-count">${chatMeta.total_messages} msg</span>
          </div>
        </div>
      </div>
      <div class="wa-head-tools">
        <input type="search" class="os-input wa-msg-search" id="wa-msg-search" value="${esc(msgSearchQuery)}" placeholder="Buscar en chat…">
        <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-wa-export-chat" title="Exportar conversación en Markdown">${icon('download', 13)} <span class="wa-export-label">.md</span></button>
      </div>
    `;

    document.getElementById('btn-wa-mobile-back')?.addEventListener('click', () => {
      mobileReading = false;
      syncFullscreenBodyClass();
      document.getElementById('wa-spectator-grid')?.classList.remove('mobile-reading');
    });
    document.getElementById('btn-wa-copy-phone')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(`+${chatMeta.phone}`).then(() => toast(`Copiado: +${chatMeta.phone}`));
    });
    document.getElementById('wa-msg-search')?.addEventListener('input', (e) => {
      msgSearchQuery = e.target.value;
      renderMessagesListOnly(chatMeta);
    });
    document.getElementById('btn-wa-export-chat')?.addEventListener('click', () => {
      if (!activeMessagesCache.length) return toast('No hay mensajes para exportar', 'err');
      const md = `# WhatsApp Bot · ${chatMeta.sender_name} (+${chatMeta.phone})\n\n${activeMessagesCache
        .map((m) => `**[${formatWaTime(m.created_at)}] ${m.direction === 'out' ? 'Yvy Bot' : m.sender_name || m.phone}:**\n${m.body}`)
        .join('\n\n---\n\n')}`;
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `whatsapp-${String(chatMeta.sender_name || chatMeta.phone).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Chat exportado en .md');
    });

    try {
      const data = await api(`/api/admin/whatsapp/messages?chat_key=${encodeURIComponent(chatKey)}&limit=150`, {
        cache: false,
        silent: true,
      });
      if (!isViewActive(viewToken)) return;
      activeMessagesCache = data?.messages || [];
      activeWindowInfo = data?.window || null;
      renderMessagesListOnly(chatMeta);
    } catch (err) {
      if (!isViewActive(viewToken)) return;
      bodyEl.innerHTML = `<div style="padding:24px;color:#f87171;font-size:13px;">Error cargando mensajes: ${esc(err.message)}</div>`;
    }

    const replyHost = document.getElementById('wa-inline-reply-bar');
    if (replyHost) {
      if (chatMeta.is_group) {
        replyHost.innerHTML = `<div style="font-size:11.5px;color:var(--os-text-3);padding:4px 2px;">Chat grupal · Modo espectador</div>`;
      } else {
        const windowBanner =
          activeWindowInfo && !activeWindowInfo.windowOpen
            ? `<div style="font-size:11px;color:#fcd34d;background:rgba(251,191,36,0.12);border:1px solid rgba(251,191,36,0.28);border-radius:9px;padding:5px 9px;margin-bottom:7px;line-height:1.35;">
                 ⏳ Ventana de 24 h de Meta cerrada${activeWindowInfo.hoursSinceLastIn != null ? ` (último msg hace ${activeWindowInfo.hoursSinceLastIn} h)` : ''}. Para que llegue texto libre, la persona debe escribir primero al bot.
               </div>`
            : '';
        replyHost.innerHTML = `
          ${windowBanner}
          <div style="display:flex;align-items:center;gap:8px;width:100%;">
            <input type="text" class="os-input" id="wa-inline-reply-inp" placeholder="Mensaje…" style="flex:1;min-width:0;padding:8px 11px;font-size:13px;">
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-wa-inline-send">${icon('send', 13)} Enviar</button>
          </div>
        `;
        const inp = document.getElementById('wa-inline-reply-inp');
        const sendBtn = document.getElementById('btn-wa-inline-send');
        const doInlineSend = () => {
          const text = inp?.value.trim();
          if (!text) return;
          withLoading(
            sendBtn,
            async () => {
              try {
                const res = await api('/api/admin/whatsapp/send', {
                  method: 'POST',
                  body: { phone: chatMeta.phone, chatKey: chatMeta.chat_key, message: text },
                });
                inp.value = '';
                if (res?.warning) {
                  toast(res.warning, 'err');
                } else {
                  toast(`Enviado a ${chatMeta.sender_name}`);
                }
                await refreshAll({ silent: true });
              } catch (err) {
                toast(err?.message || 'No se pudo enviar el mensaje por WhatsApp', 'err');
              }
            },
            'Enviando…'
          );
        };
        sendBtn.onclick = doInlineSend;
        inp.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            doInlineSend();
          }
        };
      }
    }
  }

  function renderLayout(data) {
    if (!isViewActive(viewToken)) return;
    const quota = data?.quota || { monthKey: '-', used: 0, limit: 1000, remaining: 1000 };
    const totals = data?.totals || { totalIn: 0, totalOut: 0, uniqueUsers: 0, todayIn: 0 };
    const topSenders = data?.topSenders || [];
    const topIntents = data?.topIntents || [];
    const topQueries = data?.topQueries || [];
    const allChats = data?.chats || [];

    const q = chatSearchQuery.trim().toLowerCase();
    const chats = allChats.filter((c) => {
      if (chatTypeFilter === 'direct' && c.is_group) return false;
      if (chatTypeFilter === 'group' && !c.is_group) return false;
      if (q) {
        const hay = `${c.sender_name} ${c.phone} ${c.last_message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const pct = quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 1000) / 10) : 0;
    const barColor = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#25d366';
    const topPerson = topSenders[0] || null;
    const maxIntentCount = Math.max(1, ...topIntents.map((x) => x.count));

    if (!selectedChatKey && allChats.length) {
      selectedChatKey = allChats[0].chat_key;
    }

    container.innerHTML = `
      <div class="wa-shell" data-wa-mobile-tab="${esc(mobileTab)}">
        <div class="wa-mobile-tabs" role="tablist" aria-label="Secciones de WhatsApp">
          <button type="button" class="wa-mobile-tab ${mobileTab === 'chats' ? 'active' : ''}" data-wa-mtab="chats">
            ${icon('messageSquare', 14)}<span>Chats (${allChats.length})</span>
          </button>
          <button type="button" class="wa-mobile-tab ${mobileTab === 'send' ? 'active' : ''}" data-wa-mtab="send">
            ${icon('send', 14)}<span>Nuevo</span>
          </button>
          <button type="button" class="wa-mobile-tab ${mobileTab === 'stats' ? 'active' : ''}" data-wa-mtab="stats">
            ${icon('barChart', 14)}<span>Resumen</span>
          </button>
        </div>

        <div class="wa-header-block" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
          <div>
            <h2 style="margin:0;font-size:21px;font-weight:800;display:flex;align-items:center;gap:9px;">
              ${icon('messageSquare', 20)}
              <span>WhatsApp Bot — Monitor &amp; Analíticas</span>
            </h2>
            <div style="font-size:12.5px;color:var(--os-text-3);margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${icon('github', 13)}
              <span>Repositorio exclusivo: <strong style="color:var(--os-text-1);">${esc(data?.repo || 'Smart-Techs-Arg/PeakSocial')}</strong> · Modo espectador (solo lectura) · Renovación mensual</span>
            </div>
          </div>
        </div>

        <div class="os-grid-4 wa-kpi-block">
          <div class="os-card" style="padding:16px;">
            <div style="font-size:12px;color:var(--os-text-3);margin-bottom:6px;display:flex;align-items:center;gap:6px;">
              ${icon('barChart', 13)}
              <span>Cuota mensual (${esc(quota.monthKey)})</span>
            </div>
            <div style="font-size:22px;font-weight:800;display:flex;align-items:baseline;gap:6px;">
              <span>${quota.remaining}</span>
              <span style="font-size:12px;font-weight:500;color:var(--os-text-3);">de ${quota.limit}</span>
            </div>
            <div style="height:6px;border-radius:99px;background:rgba(255,255,255,0.08);margin-top:10px;overflow:hidden;">
              <div style="height:100%;width:${pct}%;background:${barColor};border-radius:99px;transition:width .3s;"></div>
            </div>
            <div style="font-size:11.5px;color:var(--os-text-3);margin-top:6px;">Usados: <strong style="color:var(--os-text-1);">${quota.used}</strong> (${pct}%)</div>
          </div>

          <div class="os-card" style="padding:16px;">
            <div style="font-size:12px;color:var(--os-text-3);margin-bottom:6px;display:flex;align-items:center;gap:6px;">
              ${icon('messageSquare', 13)}
              <span>Mensajes recibidos</span>
            </div>
            <div style="font-size:24px;font-weight:800;">${totals.totalIn}</div>
            <div style="font-size:12px;color:var(--os-text-3);margin-top:6px;">Hoy: <strong style="color:#4ade80;">${totals.todayIn}</strong> · Respuestas: ${totals.totalOut}</div>
          </div>

          <div class="os-card" style="padding:16px;">
            <div style="font-size:12px;color:var(--os-text-3);margin-bottom:6px;display:flex;align-items:center;gap:6px;">
              ${icon('users', 13)}
              <span>Personas activas</span>
            </div>
            <div style="font-size:24px;font-weight:800;">${totals.uniqueUsers}</div>
            <div style="font-size:12px;color:var(--os-text-3);margin-top:6px;">Chats registrados: ${allChats.length}</div>
          </div>

          <div class="os-card" style="padding:16px;">
            <div style="font-size:12px;color:var(--os-text-3);margin-bottom:6px;display:flex;align-items:center;gap:6px;">
              ${icon('star', 13)}
              <span>Usuario más activo</span>
            </div>
            ${
              topPerson
                ? `<div style="font-size:18px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(topPerson.sender_name)}</div>
                   <div style="font-size:12px;color:var(--os-text-3);margin-top:6px;"><strong style="color:var(--os-text-1);">${topPerson.messages_count}</strong> mensajes · ${topPerson.pr_checks} checks PR</div>`
                : `<div style="font-size:15px;color:var(--os-text-3);margin-top:8px;">Sin datos todavía</div>`
            }
          </div>
        </div>

        <div class="os-card wa-send-block" id="wa-direct-send-card" style="padding:16px 18px;border-color:rgba(37,211,102,0.28);background:linear-gradient(135deg, rgba(37,211,102,0.06), rgba(16,16,22,0.92));">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <strong style="font-size:14.5px;display:inline-flex;align-items:center;gap:7px;color:#4ade80;">
              ${icon('send', 15)} Enviar mensaje por WhatsApp con Yvy
            </strong>
            <span style="font-size:11.5px;color:var(--os-text-3);">Formato internacional sin + ni espacios (ej: 5493794141551)</span>
          </div>
          <div style="display:grid;grid-template-columns:minmax(180px, 240px) minmax(0, 1fr) auto;gap:8px;align-items:start;" class="wa-direct-form">
            <div>
              <input type="tel" class="os-input" id="wa-send-phone" list="wa-known-phones" placeholder="Ej: 5493794141551" style="font-family:JetBrains Mono,monospace;font-size:13px;">
              <datalist id="wa-known-phones">
                ${allChats.filter((c) => !c.is_group).map((c) => `<option value="${esc(c.phone)}">${esc(c.sender_name)}</option>`).join('')}
              </datalist>
            </div>
            <textarea class="os-textarea" id="wa-send-text" rows="1" placeholder="Escribí el mensaje que Yvy va a enviar por WhatsApp… (Ctrl+Enter para enviar)" style="min-height:38px;resize:vertical;"></textarea>
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-wa-send-direct" style="height:38px;padding:0 16px;font-weight:600;">
              ${icon('send', 14)} Enviar
            </button>
          </div>
        </div>

        <div class="os-card wa-chats-card" style="padding:0;overflow:hidden;">
          <div class="wa-spectator-grid ${mobileReading ? 'mobile-reading' : ''}" id="wa-spectator-grid">
            <div class="wa-chats-pane">
              <div class="wa-chats-toolbar">
                <div style="display:flex;align-items:center;justify-content:space-between;font-weight:700;font-size:13px;">
                  <span style="display:inline-flex;align-items:center;gap:6px;">${icon('inbox', 14)} Chats (${chats.length})</span>
                  <span style="font-size:11px;color:var(--os-text-3);font-weight:500;">${livePaused ? 'Pausado' : 'En vivo · 8s'}</span>
                </div>
                <input type="search" class="os-input" id="wa-chat-search" value="${esc(chatSearchQuery)}" placeholder="Buscar persona o teléfono…" style="padding:6px 10px;font-size:12px;">
                <div class="os-chip-row">
                  <button type="button" class="os-chip ${chatTypeFilter === 'all' ? 'active' : ''}" data-wa-type="all" style="font-size:11px;padding:2px 8px;">Todos</button>
                  <button type="button" class="os-chip ${chatTypeFilter === 'direct' ? 'active' : ''}" data-wa-type="direct" style="font-size:11px;padding:2px 8px;">1 a 1</button>
                  <button type="button" class="os-chip ${chatTypeFilter === 'group' ? 'active' : ''}" data-wa-type="group" style="font-size:11px;padding:2px 8px;">Grupos</button>
                </div>
              </div>
              <div style="overflow-y:auto;flex:1;" id="wa-chats-list">
                ${
                  chats.length
                    ? chats
                        .map((c) => {
                          const active = c.chat_key === selectedChatKey;
                          return `
                            <button type="button" class="wa-chat-row ${active ? 'active' : ''}" data-wa-chat="${esc(c.chat_key)}">
                              <div class="wa-avatar">${esc(initialsFrom(c.sender_name))}</div>
                              <div style="min-width:0;flex:1;">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:2px;">
                                  <strong style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.sender_name)}</strong>
                                  <span style="font-size:10.5px;color:var(--os-text-3);flex-shrink:0;">${c.in_messages} msg</span>
                                </div>
                                <div style="font-size:12px;color:var(--os-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:4px;">
                                  ${c.last_direction === 'out' ? icon('sparkles', 11) : ''}
                                  <span style="overflow:hidden;text-overflow:ellipsis;">${esc((c.last_message || '').slice(0, 65))}</span>
                                </div>
                                <div style="font-size:10.5px;color:var(--os-text-3);opacity:.75;margin-top:2px;">+${esc(c.phone)} · ${esc(formatWaTime(c.last_at))}</div>
                              </div>
                            </button>
                          `;
                        })
                        .join('')
                    : `<div style="padding:28px 16px;text-align:center;color:var(--os-text-3);font-size:12.5px;">${chatSearchQuery ? 'Sin chats que coincidan.' : 'Todavía no hay mensajes registrados.'}</div>`
                }
              </div>
            </div>

            <div class="wa-messages-pane">
              <div id="wa-chat-head" class="wa-chat-head"></div>
              <div id="wa-chat-messages" style="flex:1;overflow-y:auto;padding:14px 16px;"></div>
              <div id="wa-inline-reply-bar" class="wa-reply-bar"></div>
            </div>
          </div>
        </div>

        <div class="os-grid-2 wa-stats-block">
          <div style="display:flex;flex-direction:column;gap:18px;">
            <div class="os-card" style="padding:16px;">
              <h3 style="margin:0 0 12px;font-size:15px;font-weight:700;display:flex;align-items:center;gap:7px;">
                ${icon('barChart', 15)}
                <span>Pedidos y temas más consultados</span>
              </h3>
              ${
                topIntents.length
                  ? topIntents
                      .map((it) => {
                        const w = Math.max(6, Math.round((it.count / maxIntentCount) * 100));
                        const col = intentBadgeColor(it.intent_category);
                        return `
                          <div style="margin-bottom:10px;">
                            <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px;">
                              <span>${esc(it.label)}</span>
                              <strong>${it.count}</strong>
                            </div>
                            <div style="height:7px;border-radius:99px;background:rgba(255,255,255,0.07);overflow:hidden;">
                              <div style="height:100%;width:${w}%;background:${col};border-radius:99px;"></div>
                            </div>
                          </div>
                        `;
                      })
                      .join('')
                  : '<div style="color:var(--os-text-3);font-size:13px;">Aún no hay suficientes consultas registradas.</div>'
              }
            </div>

            <div class="os-card" style="padding:16px;">
              <h3 style="margin:0 0 12px;font-size:15px;font-weight:700;display:flex;align-items:center;gap:7px;">
                ${icon('users', 15)}
                <span>Ranking de personas (clic para abrir chat)</span>
              </h3>
              ${
                topSenders.length
                  ? `<div style="display:flex;flex-direction:column;gap:8px;">
                      ${topSenders
                        .map(
                          (s, idx) => `
                          <button type="button" class="wa-rank-row" data-wa-rank-phone="${esc(s.phone)}">
                            <div style="min-width:0;">
                              <div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                <span style="color:var(--os-text-3);margin-right:6px;">#${idx + 1}</span>${esc(s.sender_name)}
                              </div>
                              <div style="font-size:11.5px;color:var(--os-text-3);font-family:JetBrains Mono,monospace;">+${esc(s.phone)} · ${s.pr_checks} checks PR</div>
                            </div>
                            <div style="font-weight:800;font-size:14px;color:#4ade80;flex-shrink:0;">${s.messages_count} msg</div>
                          </button>
                        `
                        )
                        .join('')}
                    </div>`
                  : '<div style="color:var(--os-text-3);font-size:13px;">Sin participantes registrados aún.</div>'
              }
            </div>
          </div>

          <div class="os-card" style="padding:16px;">
            <h3 style="margin:0 0 12px;font-size:15px;font-weight:700;display:flex;align-items:center;gap:7px;">
              ${icon('terminal', 15)}
              <span>Consultas y comandos más repetidos</span>
            </h3>
            ${
              topQueries.length
                ? `<div style="display:flex;flex-direction:column;gap:8px;">
                    ${topQueries
                      .map(
                        (qItem) => `
                        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.06);">
                          <div style="min-width:0;flex:1;">
                            <div style="font-size:13px;color:var(--os-text-1);word-break:break-word;">${esc(qItem.query.slice(0, 140))}</div>
                            <div style="font-size:11px;color:${intentBadgeColor(qItem.intent_category)};margin-top:3px;">${esc(qItem.label)} · último: ${esc(formatWaTime(qItem.last_at))}</div>
                          </div>
                          <span style="font-size:12px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(255,255,255,0.09);flex-shrink:0;">×${qItem.count}</span>
                        </div>
                      `
                      )
                      .join('')}
                  </div>`
                : '<div style="color:var(--os-text-3);font-size:13px;">Aún no hay consultas registradas.</div>'
            }
          </div>
        </div>
      </div>
    `;

    // Direct send form wiring
    const directPhoneInp = document.getElementById('wa-send-phone');
    const directTextInp = document.getElementById('wa-send-text');
    const directBtn = document.getElementById('btn-wa-send-direct');
    const doDirectSend = () => {
      const phone = directPhoneInp?.value.trim();
      const message = directTextInp?.value.trim();
      if (!phone || !message) return toast('Completá el número de celular y el mensaje', 'err');
      withLoading(
        directBtn,
        async () => {
          try {
            const res = await api('/api/admin/whatsapp/send', {
              method: 'POST',
              body: { phone, message },
            });
            directTextInp.value = '';
            if (res?.chatKey) {
              selectedChatKey = res.chatKey;
              mobileTab = 'chats';
              mobileReading = true;
            }
            if (res?.warning) {
              toast(res.warning, 'err');
            } else {
              toast(`Mensaje enviado por WhatsApp a +${res?.phone || phone}`);
            }
            await refreshAll({ silent: true });
          } catch (err) {
            toast(err?.message || 'No se pudo enviar el mensaje por WhatsApp', 'err');
          }
        },
        'Enviando…'
      );
    };
    if (directBtn) directBtn.onclick = doDirectSend;
    directTextInp?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        doDirectSend();
      }
    });

    // Wire events
    const searchEl = document.getElementById('wa-chat-search');
    if (searchEl) {
      searchEl.oninput = () => {
        chatSearchQuery = searchEl.value;
        const pos = searchEl.selectionStart;
        renderLayout(currentOverview);
        const nextInp = document.getElementById('wa-chat-search');
        if (nextInp) {
          nextInp.focus();
          if (typeof pos === 'number') nextInp.setSelectionRange(pos, pos);
        }
      };
    }

    container.querySelectorAll('[data-wa-mtab]').forEach((btn) => {
      btn.onclick = () => {
        mobileTab = btn.dataset.waMtab;
        mobileReading = false;
        renderLayout(currentOverview);
      };
    });

    container.querySelectorAll('[data-wa-type]').forEach((btn) => {
      btn.onclick = () => {
        chatTypeFilter = btn.dataset.waType;
        renderLayout(currentOverview);
      };
    });

    container.querySelectorAll('[data-wa-chat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedChatKey = btn.dataset.waChat;
        msgSearchQuery = '';
        mobileReading = true;
        renderLayout(currentOverview);
      });
    });

    container.querySelectorAll('[data-wa-rank-phone]').forEach((btn) => {
      btn.onclick = () => {
        const phone = btn.dataset.waRankPhone;
        const found = (currentOverview?.chats || []).find((c) => c.phone === phone);
        if (found) {
          selectedChatKey = found.chat_key;
          msgSearchQuery = '';
          mobileTab = 'chats';
          mobileReading = true;
          renderLayout(currentOverview);
          document.getElementById('wa-spectator-grid')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      };
    });

    if (selectedChatKey) {
      loadMessages(selectedChatKey);
    }
    syncFullscreenBodyClass();
  }

  async function refreshAll({ silent = false } = {}) {
    if (!isViewActive(viewToken) || isFetching) return;
    if (silent && livePaused) return;
    if (silent && ['wa-chat-search', 'wa-msg-search', 'wa-send-phone', 'wa-send-text', 'wa-inline-reply-inp'].includes(document.activeElement?.id)) return;
    isFetching = true;
    try {
      const data = await api('/api/admin/whatsapp/overview', { cache: false, silent });
      if (!isViewActive(viewToken)) return;
      currentOverview = data;
      renderLayout(data);
    } catch (err) {
      if (!silent && isViewActive(viewToken)) toast(err.message || 'No se pudo cargar el monitor de WhatsApp', 'err');
    } finally {
      isFetching = false;
    }
  }

  clearInterval(autoRefreshTimer);
  autoRefreshTimer = null;

  registerViewCleanup(() => {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
    document.body.classList.remove('wa-fullscreen-chat');
  }, viewToken);

  await refreshAll({ silent: false });

  if (!isViewActive(viewToken)) return;
  autoRefreshTimer = setInterval(() => {
    if (!isViewActive(viewToken)) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
      return;
    }
    if (document.visibilityState === 'visible') {
      refreshAll({ silent: true });
    }
  }, 8000);
}
