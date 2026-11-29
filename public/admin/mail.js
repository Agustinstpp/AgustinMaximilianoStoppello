// Dual-Account Gmail Client (Personal + Empresa) + Convert Email to Note / Task / Calendar Event

import { api, esc, toast } from './api.js';
import { icon } from './icons.js';

let accounts = [];
let googleConfigured = false;
let redirectUri = '';
let selectedAccountId = 'all';
let selectedFolder = 'INBOX';
let searchQuery = '';
let messagesCache = [];
let nextPageTokens = {};
let hasMoreMail = false;
let mailErrors = [];
let activeMsg = null;

function shortSender(from) {
  if (!from) return 'Desconocido';
  const m = from.match(/^"?([^"<]+)"?\s*</);
  return m ? m[1].trim() : from.replace(/<.*>/, '').trim();
}

function shortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
}

export async function renderMailView(container, topbarRight, { openModal, onOpenPage }) {
  container.classList.add('os-content--flush');

  topbarRight.innerHTML = `
    <button type="button" class="os-btn os-btn-sm" id="btn-mail-accounts">${icon('settings', 14)} Cuentas Google</button>
    <button type="button" class="os-btn os-btn-sm" id="btn-mail-refresh">${icon('refresh', 14)} Actualizar</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm" id="btn-mail-compose">${icon('penTool', 14)} Redactar</button>
  `;

  async function loadAccounts() {
    const data = await api('/api/google/accounts');
    accounts = data.accounts || [];
    googleConfigured = Boolean(data.configured);
    redirectUri = data.redirectUri || `${window.location.origin}/api/google/callback`;
  }

  async function startGoogleConnect(label) {
    try {
      const { url } = await api(`/api/google/auth-url?label=${encodeURIComponent(label)}`);
      window.location.href = url;
    } catch (err) {
      toast(err.message, 'err');
      openAccountsModal();
    }
  }

  function openAccountsModal() {
    openModal({
      title: 'Cuentas de Google conectadas (Gmail + Calendar)',
      wide: true,
      body: `
        <div style="margin-bottom:16px;">
          ${
            accounts.length
              ? accounts
                  .map(
                    (a) => `
                  <div class="os-list-row" style="margin-bottom:8px;">
                    <div style="display:flex;align-items:center;gap:10px;">
                      ${a.picture ? `<img src="${esc(a.picture)}" style="width:32px;height:32px;border-radius:99px;">` : icon('mail', 18)}
                      <div>
                        <div style="font-weight:600;">${esc(a.name || a.email)} <span class="os-pill ${a.label === 'Empresa' ? 'os-pill--purple' : 'os-pill--blue'}">${esc(a.label)}</span></div>
                        <div style="font-size:12px;color:var(--os-text-3);">${esc(a.email)}</div>
                      </div>
                    </div>
                    <button type="button" class="os-btn os-btn-danger os-btn-sm" data-disconnect-acc="${esc(a.id)}">Desconectar</button>
                  </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-2);font-size:13px;">Todavía no conectaste ninguna cuenta de Google.</p>`
          }
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px;">
          <button type="button" class="os-btn os-btn-accent" id="modal-connect-personal" ${googleConfigured ? '' : 'disabled'}>+ Conectar Google Personal (@gmail.com)</button>
          <button type="button" class="os-btn" id="modal-connect-empresa" ${googleConfigured ? '' : 'disabled'}>+ Conectar Google Empresa (@gmail.com)</button>
        </div>

        <div class="os-card" style="background:var(--os-bg);font-size:12.5px;color:var(--os-text-2);line-height:1.6;">
          <div style="font-weight:700;color:var(--os-text);margin-bottom:8px;">
            ${googleConfigured ? 'Credenciales OAuth configuradas' : 'Cómo activar Google OAuth (solo se hace 1 vez, gratis)'}
          </div>
          <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;">
            <li>Entrá a <strong>Google Cloud Console</strong> → creá un proyecto → activá <strong>Gmail API</strong> y <strong>Google Calendar API</strong>.</li>
            <li>En <strong>OAuth consent screen</strong> elegí <em>External</em> y agregá tus dos correos <code>@gmail.com</code> en <strong>Test users</strong>.</li>
            <li>En <strong>Credentials → Create OAuth Client ID (Web application)</strong> agregá este Redirect URI exacto:<br>
              <code style="color:var(--os-accent);word-break:break-all;">${esc(redirectUri)}</code>
            </li>
            <li>Cargá las variables secretas del servidor:<br>
              <code>npx wrangler secret put GOOGLE_CLIENT_ID</code><br>
              <code>npx wrangler secret put GOOGLE_CLIENT_SECRET</code>
            </li>
          </ol>
        </div>
      `,
      confirmText: 'Cerrar',
      onConfirm: async () => true,
      onOpen: () => {
        document.getElementById('modal-connect-personal')?.addEventListener('click', () => startGoogleConnect('Personal'));
        document.getElementById('modal-connect-empresa')?.addEventListener('click', () => startGoogleConnect('Empresa'));
        document.querySelectorAll('[data-disconnect-acc]').forEach((btn) => {
          btn.onclick = async () => {
            if (!confirm('¿Desconectar esta cuenta de Google?')) return;
            await api(`/api/google/accounts/${btn.dataset.disconnectAcc}`, { method: 'DELETE' });
            toast('Cuenta desconectada');
            await loadAccounts();
            renderShell();
            openAccountsModal();
          };
        });
      },
    });
  }

  function openComposeModal(replyTo = null) {
    if (!accounts.length) {
      toast('Conectá primero una cuenta de Google para enviar correos', 'err');
      openAccountsModal();
      return;
    }
    const defaultAccId = replyTo?.accountId || accounts[0].id;
    const defaultTo = replyTo ? replyTo.from : '';
    const defaultSubject = replyTo
      ? replyTo.subject.toLowerCase().startsWith('re:') ? replyTo.subject : `Re: ${replyTo.subject}`
      : '';

    openModal({
      title: replyTo ? 'Responder correo' : 'Nuevo correo',
      body: `
        <div class="os-field">
          <label>Enviar desde</label>
          <select class="os-select" id="cmp-acc">
            ${accounts
              .map(
                (a) => `<option value="${esc(a.id)}" ${a.id === defaultAccId ? 'selected' : ''}>${esc(a.label)} — ${esc(a.email)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="os-field">
          <label>Para *</label>
          <input type="text" class="os-input" id="cmp-to" value="${esc(defaultTo)}" placeholder="destinatario@gmail.com">
        </div>
        <div class="os-field">
          <label>Asunto *</label>
          <input type="text" class="os-input" id="cmp-subject" value="${esc(defaultSubject)}" placeholder="Asunto del correo">
        </div>
        <div class="os-field">
          <label>Mensaje</label>
          <textarea class="os-textarea" id="cmp-body" rows="8" placeholder="Escribí tu mensaje…"></textarea>
        </div>
      `,
      confirmText: 'Enviar correo',
      onConfirm: async () => {
        const account_id = document.getElementById('cmp-acc').value;
        const to = document.getElementById('cmp-to').value.trim();
        const subject = document.getElementById('cmp-subject').value.trim();
        const text = document.getElementById('cmp-body').value;
        if (!to || !subject) {
          toast('Destinatario y asunto son obligatorios', 'err');
          return false;
        }
        await api('/api/mail/send', {
          method: 'POST',
          body: {
            account_id,
            to,
            subject,
            text,
            threadId: replyTo?.threadId || null,
            inReplyTo: replyTo?.messageIdHeader || null,
          },
        });
        toast('¡Correo enviado!');
        loadMessages();
        return true;
      },
    });
  }

  function renderMessagesList() {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    const errorsHtml = mailErrors.length
      ? mailErrors
          .map(
            (er) => `
          <div style="margin:10px;padding:10px 12px;border-radius:8px;background:rgba(255,92,92,0.1);border:1px solid rgba(255,92,92,0.35);font-size:12px;color:#fca5a5;line-height:1.5;">
            <strong>${esc(er.label)} (${esc(er.email)}):</strong><br>${esc(er.error)}
          </div>`
          )
          .join('')
      : '';

    if (!messagesCache.length) {
      listEl.innerHTML =
        errorsHtml ||
        `<div style="padding:22px;color:var(--os-text-3);font-size:13px;">No hay correos en esta vista.</div>`;
      return;
    }

    listEl.innerHTML =
      errorsHtml +
      messagesCache
        .map(
          (m) => `
          <div class="mail-row ${m.unread ? 'unread' : ''} ${activeMsg?.id === m.id ? 'active' : ''}" data-mail-id="${esc(m.id)}" data-mail-acc="${esc(m.accountId)}">
            <div class="mail-row-top">
              <span class="mail-row-from">${m.starred ? '★ ' : ''}${esc(shortSender(m.from))}</span>
              <span style="font-size:11px;color:var(--os-text-3);flex-shrink:0;">${shortDate(m.internalDate)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
              <span class="os-pill ${m.accountLabel === 'Empresa' ? 'os-pill--purple' : 'os-pill--blue'}" style="font-size:10px;padding:1px 6px;">${esc(m.accountLabel)}</span>
              <span class="mail-row-subject">${esc(m.subject)}</span>
            </div>
            <div class="mail-row-snippet">${esc(m.snippet)}</div>
          </div>`
        )
        .join('') +
      (hasMoreMail
        ? `<div style="padding:12px;text-align:center;">
             <button type="button" class="os-btn os-btn-sm" id="btn-mail-load-more" style="width:100%;">Cargar más correos (${messagesCache.length} cargados)</button>
           </div>`
        : `<div style="padding:12px;text-align:center;font-size:11.5px;color:var(--os-text-3);">Fin del historial (${messagesCache.length} correos)</div>`);

    listEl.querySelectorAll('.mail-row').forEach((row) => {
      row.onclick = () => openMessage(row.dataset.mailAcc, row.dataset.mailId);
    });

    document.getElementById('btn-mail-load-more')?.addEventListener('click', () => loadMessages(true));
  }

  async function loadMessages(append = false) {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    if (!accounts.length) {
      listEl.innerHTML = `<div style="padding:22px;color:var(--os-text-3);font-size:13px;">Conectá tu Gmail Personal y/o Empresa para ver tus correos acá.</div>`;
      return;
    }

    if (!append) {
      messagesCache = [];
      nextPageTokens = {};
      hasMoreMail = false;
      mailErrors = [];
      listEl.innerHTML = `<div style="padding:20px;color:var(--os-text-3);font-size:13px;">Cargando correos…</div>`;
    } else {
      const btn = document.getElementById('btn-mail-load-more');
      if (btn) { btn.disabled = true; btn.textContent = 'Cargando más…'; }
    }

    try {
      const qs = new URLSearchParams({
        account_id: selectedAccountId,
        folder: selectedFolder,
        q: searchQuery,
        max: '30',
      });
      if (append && Object.keys(nextPageTokens).length) {
        qs.set('page_tokens', JSON.stringify(nextPageTokens));
      }
      const data = await api(`/api/mail/messages?${qs.toString()}`);
      mailErrors = data.errors || [];
      nextPageTokens = data.nextPageTokens || {};
      hasMoreMail = Boolean(data.hasMore);

      const incoming = data.messages || [];
      if (append) {
        const seen = new Set(messagesCache.map((m) => `${m.accountId}:${m.id}`));
        for (const m of incoming) {
          if (!seen.has(`${m.accountId}:${m.id}`)) messagesCache.push(m);
        }
        messagesCache.sort((a, b) => b.internalDate - a.internalDate);
      } else {
        messagesCache = incoming;
      }

      renderMessagesList();
    } catch (err) {
      listEl.innerHTML = `<div style="padding:20px;color:#ff8a8a;font-size:13px;">${esc(err.message)}</div>`;
    }
  }

  async function openMessage(accountId, messageId) {
    const reader = document.getElementById('mail-reader-pane');
    if (!reader) return;
    reader.innerHTML = `<div style="padding:28px;color:var(--os-text-3);">Cargando mensaje…</div>`;

    try {
      const { message } = await api(
        `/api/mail/message?account_id=${encodeURIComponent(accountId)}&id=${encodeURIComponent(messageId)}`
      );
      activeMsg = message;

      // Update list highlight
      document.querySelectorAll('.mail-row').forEach((r) => {
        const isMe = r.dataset.mailId === message.id;
        r.classList.toggle('active', isMe);
        if (isMe) r.classList.remove('unread');
      });

      reader.innerHTML = `
        <div class="mail-reader-head">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <span class="os-pill ${message.accountLabel === 'Empresa' ? 'os-pill--purple' : 'os-pill--blue'}" style="margin-bottom:6px;">${esc(message.accountLabel)} · ${esc(message.accountEmail)}</span>
              <h2 style="margin:4px 0 6px;font-size:18px;font-weight:700;">${esc(message.subject)}</h2>
              <div style="font-size:12.5px;color:var(--os-text-2);"><strong>De:</strong> ${esc(message.from)}</div>
              <div style="font-size:12px;color:var(--os-text-3);"><strong>Para:</strong> ${esc(message.to)} &middot; ${esc(message.date)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="os-btn os-btn-accent os-btn-sm" id="mr-reply">${icon('reply', 13)} Responder</button>
              <button type="button" class="os-btn os-btn-sm" id="mr-to-note" title="Guardar como página de notas">${icon('fileText', 13)} A Nota</button>
              <button type="button" class="os-btn os-btn-sm" id="mr-to-task" title="Crear tarea desde este correo">${icon('checkSquare', 13)} A Tarea</button>
              <button type="button" class="os-btn os-btn-sm" id="mr-star">${message.starred ? icon('starFilled', 13) : icon('star', 13)}</button>
              <button type="button" class="os-btn os-btn-sm" id="mr-archive">${icon('archive', 13)} Archivar</button>
              <button type="button" class="os-btn os-btn-danger os-btn-sm" id="mr-trash">${icon('trash', 13)}</button>
            </div>
          </div>
        </div>
        <div class="mail-reader-body" id="mail-reader-body"></div>
      `;

      const bodyHost = document.getElementById('mail-reader-body');
      if (message.html) {
        const iframe = document.createElement('iframe');
        iframe.className = 'mail-iframe';
        iframe.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
        const hasBase = /<base\s/i.test(message.html);
        const docHtml = hasBase
          ? message.html
          : `<base target="_blank"><style>body{margin:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.55;color:#111;background:#fff;word-break:break-word;}img{max-width:100%;height:auto;}</style>${message.html}`;
        iframe.srcdoc = docHtml;
        bodyHost.appendChild(iframe);
      } else {
        const pre = document.createElement('pre');
        pre.style.cssText = 'white-space:pre-wrap;font-family:inherit;font-size:14px;line-height:1.65;margin:0;color:var(--os-text);word-break:break-word;';
        pre.textContent = message.text || message.snippet || '(Correo sin contenido de texto)';
        bodyHost.appendChild(pre);
      }

      if (message.attachments && message.attachments.length) {
        const attBox = document.createElement('div');
        attBox.style.cssText = 'margin-top:14px;display:flex;flex-wrap:wrap;gap:8px;';
        attBox.innerHTML = message.attachments
          .map(
            (a) => `<span class="os-pill">${esc(a.filename)} (${Math.max(1, Math.round((a.size || 0) / 1024))} KB)</span>`
          )
          .join('');
        bodyHost.appendChild(attBox);
      }

      document.getElementById('mr-reply').onclick = () => openComposeModal(message);

      document.getElementById('mr-to-note').onclick = async () => {
        const plain = (message.text || message.snippet || '').slice(0, 4000);
        const { page } = await api('/api/workspace/pages', {
          method: 'POST',
          body: {
            title: `Mail: ${message.subject}`,
            icon: 'mail',
            tags: ['Correo', message.accountLabel],
            blocks: [
              { id: 'm1', type: 'callout', icon: 'info', content: `De: ${message.from} | Fecha: ${message.date}` },
              { id: 'm2', type: 'paragraph', content: plain },
            ],
          },
        });
        toast('Correo guardado como Nota en tu Workspace');
        if (onOpenPage) onOpenPage(page.id);
      };

      document.getElementById('mr-to-task').onclick = async () => {
        await api('/api/todos', {
          method: 'POST',
          body: {
            task: `Responder / revisar: ${message.subject}`,
            priority: 'high',
            category: message.accountLabel,
            notes: `De: ${message.from}`,
          },
        });
        toast('Tarea creada en tu tablero');
      };

      document.getElementById('mr-star').onclick = async () => {
        await api('/api/mail/modify', {
          method: 'POST',
          body: { account_id: message.accountId, id: message.id, action: message.starred ? 'unstar' : 'star' },
        });
        toast(message.starred ? 'Destacado quitado' : 'Correo destacado');
        loadMessages();
      };

      document.getElementById('mr-archive').onclick = async () => {
        await api('/api/mail/modify', {
          method: 'POST',
          body: { account_id: message.accountId, id: message.id, action: 'archive' },
        });
        toast('Correo archivado');
        activeMsg = null;
        reader.innerHTML = `<div style="padding:36px;color:var(--os-text-3);">Seleccioná un correo para leerlo.</div>`;
        loadMessages();
      };

      document.getElementById('mr-trash').onclick = async () => {
        await api('/api/mail/modify', {
          method: 'POST',
          body: { account_id: message.accountId, id: message.id, action: 'trash' },
        });
        toast('Movido a la papelera');
        activeMsg = null;
        reader.innerHTML = `<div style="padding:36px;color:var(--os-text-3);">Seleccioná un correo para leerlo.</div>`;
        loadMessages();
      };
    } catch (err) {
      reader.innerHTML = `<div style="padding:28px;color:#ff8a8a;">${esc(err.message)}</div>`;
    }
  }

  function renderShell() {
    if (!accounts.length) {
      container.classList.remove('os-content--flush');
      container.innerHTML = `
        <div style="max-width:680px;margin:20px auto;">
          <div class="os-card" style="padding:28px;">
            <span class="os-pill os-pill--accent">Gmail + Google Calendar</span>
            <h2 style="margin:12px 0 8px;font-size:22px;">Conectá tus dos cuentas de Google</h2>
            <p style="color:var(--os-text-2);margin:0 0 20px;">
              Podés conectar tu <strong>Gmail Personal</strong> y tu <strong>Gmail de Empresa</strong> en simultáneo para ver ambos correos en una sola bandeja unificada, responder, convertir mails en notas/tareas y sincronizar ambos calendarios.
            </p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px;">
              <button type="button" class="os-btn os-btn-accent" id="empty-connect-personal">+ Conectar Google Personal</button>
              <button type="button" class="os-btn" id="empty-connect-empresa">+ Conectar Google Empresa</button>
              <button type="button" class="os-btn os-btn-ghost" id="empty-setup-guide">Ver guía de configuración OAuth</button>
            </div>
            ${
              !googleConfigured
                ? `<div style="padding:12px 14px;border-radius:8px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.3);font-size:12.5px;color:#fcd34d;">
                     Falta cargar <code>GOOGLE_CLIENT_ID</code> y <code>GOOGLE_CLIENT_SECRET</code>. Hacé clic en <strong>Ver guía de configuración OAuth</strong> para ver los pasos.
                   </div>`
                : ''
            }
          </div>
        </div>
      `;
      document.getElementById('empty-connect-personal').onclick = () => startGoogleConnect('Personal');
      document.getElementById('empty-connect-empresa').onclick = () => startGoogleConnect('Empresa');
      document.getElementById('empty-setup-guide').onclick = openAccountsModal;
      return;
    }

    container.classList.add('os-content--flush');
    container.innerHTML = `
      <div class="mail-layout">
        <div class="mail-list-pane">
          <div class="mail-list-head">
            <div style="display:flex;gap:6px;">
              <select class="os-select" id="mail-acc-filter" style="padding:6px 8px;font-size:12px;">
                <option value="all" ${selectedAccountId === 'all' ? 'selected' : ''}>Todas las cuentas (${accounts.length})</option>
                ${accounts
                  .map(
                    (a) => `<option value="${esc(a.id)}" ${selectedAccountId === a.id ? 'selected' : ''}>${esc(a.label)} — ${esc(a.email)}</option>`
                  )
                  .join('')}
              </select>
              <select class="os-select" id="mail-folder-filter" style="padding:6px 8px;font-size:12px;width:128px;">
                <option value="INBOX" ${selectedFolder === 'INBOX' ? 'selected' : ''}>Recibidos</option>
                <option value="ALL" ${selectedFolder === 'ALL' ? 'selected' : ''}>Todos</option>
                <option value="STARRED" ${selectedFolder === 'STARRED' ? 'selected' : ''}>Destacados</option>
                <option value="SENT" ${selectedFolder === 'SENT' ? 'selected' : ''}>Enviados</option>
                <option value="TRASH" ${selectedFolder === 'TRASH' ? 'selected' : ''}>Papelera</option>
              </select>
            </div>
            <input type="search" class="os-input" id="mail-search-inp" value="${esc(searchQuery)}" placeholder="Buscar correos (ej: factura, cliente)…" style="padding:7px 10px;font-size:12.5px;">
          </div>
          <div id="mail-list-scroll" class="mail-list-scroll"></div>
        </div>
        <div id="mail-reader-pane" class="mail-reader-pane">
          <div style="padding:40px;color:var(--os-text-3);font-size:13.5px;">Seleccioná un correo de la lista para leerlo, responderlo o convertirlo en nota/tarea.</div>
        </div>
      </div>
    `;

    document.getElementById('mail-acc-filter').onchange = (e) => {
      selectedAccountId = e.target.value;
      loadMessages();
    };
    document.getElementById('mail-folder-filter').onchange = (e) => {
      selectedFolder = e.target.value;
      loadMessages();
    };
    const searchInp = document.getElementById('mail-search-inp');
    searchInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        searchQuery = searchInp.value.trim();
        loadMessages();
      }
    };

    loadMessages();
  }

  document.getElementById('btn-mail-accounts').onclick = openAccountsModal;
  document.getElementById('btn-mail-refresh').onclick = loadMessages;
  document.getElementById('btn-mail-compose').onclick = () => openComposeModal();

  await loadAccounts();
  renderShell();
}
