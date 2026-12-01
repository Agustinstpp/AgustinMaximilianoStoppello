// Dual-Account Gmail Client (Gmail-inspired UX in agustinst.code aesthetic)

import { api, esc, toast, withLoading, renderSkeleton, invalidateApiCache, registerViewCleanup, getArgentinaNow } from './api.js';
import { icon } from './icons.js';

const FOLDERS = [
  { key: 'INBOX', label: 'Recibidos' },
  { key: 'STARRED', label: 'Destacados' },
  { key: 'SENT', label: 'Enviados' },
  { key: 'ALL', label: 'Todos' },
  { key: 'TRASH', label: 'Papelera' },
];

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
  const arNow = getArgentinaNow();
  const dIso = d.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
  if (dIso === arNow.dateIso) {
    return d.toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return d.toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: 'short',
  });
}

export async function renderMailView(container, topbarRight, { openModal, onOpenPage }) {
  container.classList.add('os-content--flush');

  topbarRight.innerHTML = `
    <span class="os-live-pill" title="Sincronización automática en tiempo real"><span class="os-live-dot"></span>En vivo</span>
    <div class="os-toolbar-group">
      <button type="button" class="os-icon-action" id="btn-mail-accounts" title="Administrar cuentas de Google">${icon('settings', 15)}</button>
    </div>
    <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-mail-compose">${icon('penTool', 14)} Redactar</button>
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
      title: 'Cuentas de Google conectadas',
      wide: true,
      body: `
        <div style="margin-bottom:16px;">
          ${
            accounts.length
              ? accounts
                  .map(
                    (a) => `
                  <div class="os-list-row" style="margin-bottom:8px;">
                    <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
                      ${a.picture ? `<img src="${esc(a.picture)}" style="width:32px;height:32px;border-radius:99px;flex-shrink:0;">` : icon('mail', 18)}
                      <div style="min-width:0;flex:1;">
                        <div style="font-size:12px;color:var(--os-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.email)}</div>
                        <div style="display:flex;gap:6px;margin-top:4px;align-items:center;">
                          <input type="text" class="os-input" data-rename-input="${esc(a.id)}" value="${esc(a.label)}" placeholder="Nombre (ej: Smartechs)" style="padding:5px 9px;font-size:12.5px;max-width:190px;">
                          <button type="button" class="os-btn os-btn-sm os-btn-pill" data-rename-save="${esc(a.id)}">Renombrar</button>
                        </div>
                      </div>
                    </div>
                    <button type="button" class="os-btn os-btn-danger os-btn-sm os-btn-pill" data-disconnect-acc="${esc(a.id)}">Desconectar</button>
                  </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-2);font-size:13px;">Todavía no conectaste ninguna cuenta de Google.</p>`
          }
        </div>
        <div class="os-card" style="background:var(--os-bg);padding:12px;">
          <label style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:6px;">Conectar nueva cuenta con nombre personalizado</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input type="text" class="os-input" id="modal-new-acc-label" placeholder="Ej: Personal 2, Smartechs, Facultad…" style="flex:1;min-width:180px;">
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="modal-connect-custom" ${googleConfigured ? '' : 'disabled'}>+ Conectar Google</button>
          </div>
        </div>
      `,
      confirmText: 'Cerrar',
      onConfirm: async () => true,
      onOpen: () => {
        document.getElementById('modal-connect-custom')?.addEventListener('click', () => {
          const customLabel = document.getElementById('modal-new-acc-label')?.value.trim() || 'Personal';
          startGoogleConnect(customLabel);
        });
        document.querySelectorAll('[data-rename-save]').forEach((btn) => {
          btn.onclick = () => {
            const id = btn.dataset.renameSave;
            const inp = document.querySelector(`[data-rename-input="${id}"]`);
            const label = (inp?.value || '').trim();
            if (!label) return toast('Ingresá un nombre', 'err');
            withLoading(btn, async () => {
              await api(`/api/google/accounts/${id}`, { method: 'PATCH', body: { label } });
              toast('Nombre actualizado');
              await loadAccounts();
              renderShell();
              openAccountsModal();
            });
          };
        });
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
      title: replyTo ? 'Responder correo' : 'Mensaje nuevo',
      body: `
        <div class="os-field">
          <label>De</label>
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
          <input type="text" class="os-input" id="cmp-subject" value="${esc(defaultSubject)}" placeholder="Asunto">
        </div>
        <div class="os-field">
          <label>Mensaje</label>
          <textarea class="os-textarea" id="cmp-body" rows="8" placeholder="Escribí tu mensaje…"></textarea>
        </div>
      `,
      confirmText: 'Enviar',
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
        toast('Correo enviado');
        loadMessages(false);
        return true;
      },
    });
  }

  const selectedKeys = new Set();
  let lastSelectedIndex = -1;

  function msgKey(accountId, id) {
    return `${accountId}:${id}`;
  }

  function applyLocalMailMutation(items, action) {
    const keySet = new Set(items.map((x) => msgKey(x.account_id || x.accountId, x.id)));

    if (action === 'archive' || action === 'trash' || action === 'spam') {
      messagesCache = messagesCache.filter((m) => !keySet.has(msgKey(m.accountId, m.id)));
      for (const k of keySet) selectedKeys.delete(k);
      if (activeMsg && keySet.has(msgKey(activeMsg.accountId, activeMsg.id))) {
        activeMsg = null;
        const reader = document.getElementById('mail-reader-pane');
        if (reader) {
          reader.innerHTML = `<div style="padding:40px;color:var(--os-text-3);font-size:13.5px;text-align:center;">Seleccioná un correo de la lista para leerlo.</div>`;
        }
      }
    } else if (action === 'star' || action === 'unstar') {
      const nextStar = action === 'star';
      for (const m of messagesCache) {
        if (keySet.has(msgKey(m.accountId, m.id))) m.starred = nextStar;
      }
      if (activeMsg && keySet.has(msgKey(activeMsg.accountId, activeMsg.id))) {
        activeMsg.starred = nextStar;
        const starBtn = document.getElementById('mr-star');
        if (starBtn) {
          starBtn.classList.toggle('is-active', nextStar);
          starBtn.innerHTML = nextStar ? icon('starFilled', 15) : icon('star', 15);
        }
      }
    } else if (action === 'mark_read' || action === 'mark_unread') {
      const nextUnread = action === 'mark_unread';
      for (const m of messagesCache) {
        if (keySet.has(msgKey(m.accountId, m.id))) m.unread = nextUnread;
      }
    }

    renderMessagesList();
  }

  async function quickModify(accountId, id, action, successMsg) {
    const item = { account_id: accountId, id };
    try {
      await api('/api/mail/modify', {
        method: 'POST',
        body: { account_id: accountId, id, action },
      });
      invalidateApiCache('/api/mail');
      applyLocalMailMutation([item], action);
      if (successMsg) toast(successMsg);
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function bulkModify(action, successLabel) {
    const items = [];
    for (const k of selectedKeys) {
      const idx = k.indexOf(':');
      if (idx > 0) items.push({ account_id: k.slice(0, idx), id: k.slice(idx + 1) });
    }
    if (!items.length) return;
    if (action === 'trash' && items.length > 1 && !confirm(`¿Mover ${items.length} correos a la papelera?`)) return;

    const bar = document.getElementById('mail-bulk-bar');
    if (bar) bar.style.opacity = '0.6';
    try {
      await api('/api/mail/modify', {
        method: 'POST',
        body: { items, action },
      });
      invalidateApiCache('/api/mail');
      selectedKeys.clear();
      applyLocalMailMutation(items, action);
      toast(`${items.length} correo${items.length > 1 ? 's' : ''} ${successLabel}`);
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      if (bar) bar.style.opacity = '1';
    }
  }

  function renderBulkBar() {
    const bar = document.getElementById('mail-bulk-bar');
    if (!bar) return;

    // Keep only keys still present in messagesCache
    const validKeys = new Set(messagesCache.map((m) => msgKey(m.accountId, m.id)));
    for (const k of Array.from(selectedKeys)) {
      if (!validKeys.has(k)) selectedKeys.delete(k);
    }

    const total = messagesCache.length;
    const count = selectedKeys.size;
    const allSelected = total > 0 && count === total;
    bar.classList.toggle('has-selection', count > 0);

    bar.innerHTML = `
      <label class="mail-select-all-label">
        <input type="checkbox" class="mail-check" id="mail-select-all" ${allSelected ? 'checked' : ''} ${total === 0 ? 'disabled' : ''}>
        <span>${count > 0 ? `${count} seleccionado${count > 1 ? 's' : ''}` : `Seleccionar (${total})`}</span>
      </label>
      ${
        count > 0
          ? `<div class="mail-bulk-actions">
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="mark_read" title="Marcar como leído">${icon('checkSquare', 13)} Leído</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="mark_unread" title="Marcar como no leído">${icon('mail', 13)} No leído</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="star" title="Destacar">${icon('star', 13)}</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="archive" title="Archivar">${icon('archive', 13)}</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="spam" title="Marcar como Spam">${icon('info', 13)} Spam</button>
               <button type="button" class="os-btn os-btn-danger os-btn-sm" data-bulk-act="trash" title="Mover a papelera">${icon('trash', 13)} Borrar</button>
               <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="mail-bulk-clear" title="Quitar selección">×</button>
             </div>`
          : `<span style="font-size:11.5px;color:var(--os-text-3);">Marcá para acciones en lote</span>`
      }
    `;

    const selAll = document.getElementById('mail-select-all');
    if (selAll) {
      selAll.indeterminate = count > 0 && count < total;
      selAll.onchange = () => {
        if (selAll.checked) {
          messagesCache.forEach((m) => selectedKeys.add(msgKey(m.accountId, m.id)));
        } else {
          selectedKeys.clear();
        }
        renderMessagesList();
      };
    }

    document.getElementById('mail-bulk-clear')?.addEventListener('click', () => {
      selectedKeys.clear();
      renderMessagesList();
    });

    const labels = {
      mark_read: 'marcado(s) como leído',
      mark_unread: 'marcado(s) como no leído',
      star: 'destacado(s)',
      archive: 'archivado(s)',
      spam: 'movido(s) a Spam',
      trash: 'movido(s) a papelera',
    };
    bar.querySelectorAll('[data-bulk-act]').forEach((btn) => {
      btn.onclick = () => bulkModify(btn.dataset.bulkAct, labels[btn.dataset.bulkAct] || 'actualizado(s)');
    });
  }

  function renderMessagesList() {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    renderBulkBar();

    const errorsHtml = mailErrors.length
      ? mailErrors
          .map(
            (er) => `
          <div style="margin:10px;padding:10px 12px;border-radius:10px;background:rgba(255,92,92,0.1);border:1px solid rgba(255,92,92,0.35);font-size:12px;color:#fca5a5;line-height:1.5;word-break:break-word;">
            <strong>${esc(er.label)} (${esc(er.email)}):</strong><br>${esc(er.error)}
          </div>`
          )
          .join('')
      : '';

    if (!messagesCache.length) {
      listEl.innerHTML =
        errorsHtml ||
        `<div style="padding:26px;color:var(--os-text-3);font-size:13px;text-align:center;">No hay correos en esta vista.</div>`;
      return;
    }

    listEl.innerHTML =
      errorsHtml +
      messagesCache
        .map((m, idx) => {
          const k = msgKey(m.accountId, m.id);
          const isSel = selectedKeys.has(k);
          return `
          <div class="mail-row ${m.unread ? 'unread' : ''} ${activeMsg?.id === m.id ? 'active' : ''} ${isSel ? 'is-selected' : ''}" data-mail-id="${esc(m.id)}" data-mail-acc="${esc(m.accountId)}" data-mail-idx="${idx}">
            <input type="checkbox" class="mail-check" data-row-check="${esc(k)}" data-row-idx="${idx}" ${isSel ? 'checked' : ''} aria-label="Seleccionar correo" style="margin-top:4px;">
            <button type="button" class="os-icon-action ${m.starred ? 'is-active' : ''}" data-row-star="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" data-starred="${m.starred ? '1' : '0'}" title="Destacar" style="width:24px;height:24px;margin-top:1px;">
              ${m.starred ? icon('starFilled', 13) : icon('star', 13)}
            </button>
            <div class="mail-row-content">
              <div class="mail-row-top">
                <span class="mail-row-from">${esc(shortSender(m.from))}</span>
                <span style="font-size:11px;color:var(--os-text-3);flex-shrink:0;">${shortDate(m.internalDate)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
                <span class="os-pill ${m.accountLabel === 'Empresa' ? 'os-pill--purple' : 'os-pill--blue'}" style="font-size:10px;padding:1px 6px;">${esc(m.accountLabel)}</span>
                <span class="mail-row-subject">${esc(m.subject)}</span>
              </div>
              <div class="mail-row-snippet">${esc(m.snippet)}</div>
            </div>
            <div class="mail-row-hover-actions">
              <button type="button" class="os-icon-action" data-row-read="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" data-unread="${m.unread ? '1' : '0'}" title="${m.unread ? 'Marcar como leído' : 'Marcar como no leído'}" style="width:26px;height:26px;">${m.unread ? icon('checkSquare', 13) : icon('mail', 13)}</button>
              <button type="button" class="os-icon-action" data-row-archive="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" title="Archivar" style="width:26px;height:26px;">${icon('archive', 13)}</button>
              <button type="button" class="os-icon-action is-danger" data-row-trash="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" title="Mover a papelera" style="width:26px;height:26px;">${icon('trash', 13)}</button>
            </div>
          </div>`;
        })
        .join('') +
      (hasMoreMail
        ? `<div style="padding:12px;text-align:center;">
             <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-mail-load-more" style="width:100%;">Cargar más correos (${messagesCache.length} cargados)</button>
           </div>`
        : `<div style="padding:12px;text-align:center;font-size:11.5px;color:var(--os-text-3);">Fin del historial (${messagesCache.length} correos)</div>`);

    listEl.querySelectorAll('.mail-row').forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest('button, input.mail-check')) return;
        openMessage(row.dataset.mailAcc, row.dataset.mailId);
      };
    });

    listEl.querySelectorAll('[data-row-check]').forEach((cb) => {
      cb.onclick = (e) => {
        e.stopPropagation();
        const key = cb.dataset.rowCheck;
        const idx = Number(cb.dataset.rowIdx);
        if (e.shiftKey && lastSelectedIndex >= 0 && lastSelectedIndex !== idx) {
          const i0 = Math.min(lastSelectedIndex, idx);
          const i1 = Math.max(lastSelectedIndex, idx);
          for (let i = i0; i <= i1; i++) {
            const m = messagesCache[i];
            if (m) {
              const mk = msgKey(m.accountId, m.id);
              if (cb.checked) selectedKeys.add(mk);
              else selectedKeys.delete(mk);
            }
          }
        } else {
          if (cb.checked) selectedKeys.add(key);
          else selectedKeys.delete(key);
        }
        lastSelectedIndex = idx;
        renderMessagesList();
      };
    });

    listEl.querySelectorAll('[data-row-read]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const isUnread = btn.dataset.unread === '1';
        quickModify(
          btn.dataset.rowAcc,
          btn.dataset.rowRead,
          isUnread ? 'mark_read' : 'mark_unread',
          isUnread ? 'Marcado como leído' : 'Marcado como no leído'
        );
      };
    });
    listEl.querySelectorAll('[data-row-star]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        quickModify(btn.dataset.rowAcc, btn.dataset.rowStar, btn.dataset.starred === '1' ? 'unstar' : 'star');
      };
    });
    listEl.querySelectorAll('[data-row-archive]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        quickModify(btn.dataset.rowAcc, btn.dataset.rowArchive, 'archive', 'Correo archivado');
      };
    });
    listEl.querySelectorAll('[data-row-trash]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        quickModify(btn.dataset.rowAcc, btn.dataset.rowTrash, 'trash', 'Movido a la papelera');
      };
    });

    document.getElementById('btn-mail-load-more')?.addEventListener('click', () => loadMessages(true));
  }

  async function loadMessages(append = false, { silent = false } = {}) {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    if (!accounts.length) {
      listEl.innerHTML = `<div style="padding:22px;color:var(--os-text-3);font-size:13px;">Conectá tus cuentas de Google para ver tus correos.</div>`;
      return;
    }

    if (!append && !silent) {
      messagesCache = [];
      selectedKeys.clear();
      nextPageTokens = {};
      hasMoreMail = false;
      mailErrors = [];
      listEl.innerHTML = `<div style="padding:12px;">${renderSkeleton('list')}</div>`;
    } else if (append) {
      const btn = document.getElementById('btn-mail-load-more');
      if (btn) { btn.disabled = true; btn.textContent = 'Cargando más…'; }
    }

    try {
      const qs = new URLSearchParams({
        account_id: selectedAccountId,
        folder: selectedFolder,
        q: searchQuery,
        max: '24',
      });
      if (append && Object.keys(nextPageTokens).length) {
        qs.set('page_tokens', JSON.stringify(nextPageTokens));
      }
      const data = await api(`/api/mail/messages?${qs.toString()}`, silent ? { silent: true, cache: false } : {});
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
      if (!silent) {
        listEl.innerHTML = `<div style="padding:20px;color:#ff8a8a;font-size:13px;">${esc(err.message)}</div>`;
      }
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

      document.querySelectorAll('.mail-row').forEach((r) => {
        const isMe = r.dataset.mailId === message.id;
        r.classList.toggle('active', isMe);
        if (isMe) r.classList.remove('unread');
      });

      document.querySelector('.mail-layout')?.classList.add('mobile-reading');

      reader.innerHTML = `
        <div class="mail-reader-toolbar">
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill mail-mobile-back" id="mr-mobile-back">← Volver</button>
            <div class="os-toolbar-group">
              <button type="button" class="os-icon-action" id="mr-archive" title="Archivar">${icon('archive', 15)}</button>
              <button type="button" class="os-icon-action is-danger" id="mr-trash" title="Mover a papelera">${icon('trash', 15)}</button>
              <button type="button" class="os-icon-action ${message.starred ? 'is-active' : ''}" id="mr-star" title="Destacar">${message.starred ? icon('starFilled', 15) : icon('star', 15)}</button>
              <button type="button" class="os-icon-action" id="mr-unread" title="Marcar como no leído">${icon('mail', 15)}</button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <select class="gtask-filter-select" id="mr-trans-lang" title="Idioma destino" style="padding:5px 8px;font-size:12px;">
              <option value="es" selected>Español</option>
              <option value="en">Inglés</option>
              <option value="pt">Portugués</option>
              <option value="fr">Francés</option>
              <option value="it">Italiano</option>
            </select>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-translate">${icon('globe', 13)} Traducir</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-to-note">${icon('fileText', 13)} Nota</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-to-task">${icon('checkSquare', 13)} Tarea</button>
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="mr-reply">${icon('reply', 13)} Responder</button>
          </div>
        </div>
        <div class="mail-reader-head">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
            <span class="os-pill ${message.accountLabel === 'Empresa' ? 'os-pill--purple' : 'os-pill--blue'}">${esc(message.accountLabel)} · ${esc(message.accountEmail)}</span>
            <span style="font-size:12px;color:var(--os-text-3);">${esc(message.date)}</span>
          </div>
          <h2 id="mr-subject" style="margin:2px 0 8px;font-size:19px;font-weight:700;letter-spacing:-0.02em;">${esc(message.subject)}</h2>
          <div style="font-size:12.5px;color:var(--os-text-2);"><strong>De:</strong> ${esc(message.from)}</div>
          <div style="font-size:12px;color:var(--os-text-3);"><strong>Para:</strong> ${esc(message.to)}</div>
          <div id="mr-translate-banner" style="display:none;margin-top:10px;padding:8px 12px;border-radius:10px;background:rgba(200,243,29,0.1);border:1px solid rgba(200,243,29,0.3);font-size:12px;color:var(--os-text);align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"></div>
        </div>
        <div class="mail-reader-body" id="mail-reader-body"></div>
      `;

      const bodyHost = document.getElementById('mail-reader-body');
      let showingTranslation = false;

      function extractPlainForTranslate() {
        if (message.text && message.text.trim()) return message.text.trim();
        if (message.html) {
          const tmp = document.createElement('div');
          tmp.innerHTML = message.html
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
          return (tmp.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
        }
        return message.snippet || '';
      }

      function renderOriginalBody() {
        showingTranslation = false;
        bodyHost.innerHTML = '';
        const subjEl = document.getElementById('mr-subject');
        if (subjEl) subjEl.textContent = message.subject;
        const banner = document.getElementById('mr-translate-banner');
        if (banner) banner.style.display = 'none';

        if (message.html) {
          const iframe = document.createElement('iframe');
          iframe.className = 'mail-iframe';
          iframe.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
          const hasBase = /<base\s/i.test(message.html);
          iframe.srcdoc = hasBase
            ? message.html
            : `<base target="_blank"><style>body{margin:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.55;color:#111;background:#fff;word-break:break-word;}img{max-width:100%;height:auto;}</style>${message.html}`;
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
      }

      renderOriginalBody();

      document.getElementById('mr-translate').onclick = () => {
        const btn = document.getElementById('mr-translate');
        const targetLang = document.getElementById('mr-trans-lang')?.value || 'es';
        const langNames = { es: 'Español', en: 'Inglés', pt: 'Portugués', fr: 'Francés', it: 'Italiano' };
        withLoading(
          btn,
          async () => {
            try {
              const res = await api('/api/mail/translate', {
                method: 'POST',
                body: {
                  subject: message.subject || '',
                  text: extractPlainForTranslate(),
                  targetLang,
                },
              });
              showingTranslation = true;
              const subjEl = document.getElementById('mr-subject');
              if (subjEl && res.subject) subjEl.textContent = res.subject;
              const banner = document.getElementById('mr-translate-banner');
              if (banner) {
                banner.style.display = 'flex';
                banner.innerHTML = `
                  <span>Traducido automáticamente (${esc((res.detectedLang || 'auto').toUpperCase())} → <strong>${esc(langNames[targetLang] || targetLang)}</strong>)</span>
                  <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="mr-show-orig">Ver original</button>
                `;
                document.getElementById('mr-show-orig').onclick = renderOriginalBody;
              }
              bodyHost.innerHTML = '';
              const pre = document.createElement('div');
              pre.style.cssText =
                'white-space:pre-wrap;font-family:inherit;font-size:14px;line-height:1.7;padding:16px 18px;border-radius:12px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);color:var(--os-text);word-break:break-word;';
              pre.textContent = res.text || '(Sin texto traducible)';
              bodyHost.appendChild(pre);
              toast(`Traducido a ${langNames[targetLang] || targetLang}`);
            } catch (err) {
              toast(err.message || 'Error al traducir', 'err');
            }
          },
          'Traduciendo…'
        );
      };

      document.getElementById('mr-mobile-back')?.addEventListener('click', () => {
        document.querySelector('.mail-layout')?.classList.remove('mobile-reading');
      });
      document.getElementById('mr-reply').onclick = () => openComposeModal(message);
      document.getElementById('mr-star').onclick = () => {
        const nextAction = message.starred ? 'unstar' : 'star';
        message.starred = !message.starred;
        const btn = document.getElementById('mr-star');
        btn.classList.toggle('is-active', message.starred);
        btn.innerHTML = message.starred ? icon('starFilled', 15) : icon('star', 15);
        quickModify(message.accountId, message.id, nextAction);
      };
      document.getElementById('mr-unread').onclick = () =>
        quickModify(message.accountId, message.id, 'mark_unread', 'Marcado como no leído');
      document.getElementById('mr-archive').onclick = () =>
        quickModify(message.accountId, message.id, 'archive', 'Correo archivado');
      document.getElementById('mr-trash').onclick = () =>
        quickModify(message.accountId, message.id, 'trash', 'Movido a la papelera');

      document.getElementById('mr-to-note').onclick = () =>
        withLoading(document.getElementById('mr-to-note'), async () => {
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
          toast('Guardado como nota');
          if (onOpenPage) onOpenPage(page.id);
        }, 'Guardando…');

      document.getElementById('mr-to-task').onclick = () =>
        withLoading(document.getElementById('mr-to-task'), async () => {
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
        }, 'Creando…');
    } catch (err) {
      reader.innerHTML = `<div style="padding:28px;color:#ff8a8a;">${esc(err.message)}</div>`;
    }
  }

  function renderShell() {
    if (!accounts.length) {
      container.classList.remove('os-content--flush');
      container.innerHTML = `
        <div style="max-width:640px;margin:20px auto;">
          <div class="os-card" style="padding:28px;">
            <span class="os-pill os-pill--accent">Gmail + Calendar</span>
            <h2 style="margin:12px 0 8px;font-size:22px;">Conectá tus cuentas de Google</h2>
            <p style="color:var(--os-text-2);margin:0 0 20px;">
              Unificá tu cuenta <strong>Personal</strong> y tu cuenta de <strong>Empresa</strong> para leer, responder y convertir correos en notas o tareas.
            </p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="os-btn os-btn-accent os-btn-pill" id="empty-connect-personal">+ Conectar Google Personal</button>
              <button type="button" class="os-btn os-btn-pill" id="empty-connect-empresa">+ Conectar Google Empresa</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('empty-connect-personal').onclick = () => startGoogleConnect('Personal');
      document.getElementById('empty-connect-empresa').onclick = () => startGoogleConnect('Empresa');
      return;
    }

    container.classList.add('os-content--flush');
    container.innerHTML = `
      <div class="mail-layout">
        <div class="mail-list-pane">
          <div class="mail-list-head">
            <div class="gmail-search-wrap">
              ${icon('search', 14)}
              <input type="search" class="gmail-search-input" id="mail-search-inp" value="${esc(searchQuery)}" placeholder="Buscar en el correo…">
            </div>

            <div class="os-chip-row" id="mail-acc-chips">
              <button type="button" class="os-chip ${selectedAccountId === 'all' ? 'active' : ''}" data-acc-chip="all">Todas (${accounts.length})</button>
              ${accounts
                .map(
                  (a) => `<button type="button" class="os-chip ${selectedAccountId === a.id ? 'active' : ''}" data-acc-chip="${esc(a.id)}">${esc(a.label)}</button>`
                )
                .join('')}
            </div>

            <div class="os-chip-row" id="mail-folder-chips">
              ${FOLDERS.map(
                (f) => `<button type="button" class="os-chip ${selectedFolder === f.key ? 'active' : ''}" data-folder-chip="${f.key}">${f.label}</button>`
              ).join('')}
            </div>
          </div>
          <div id="mail-bulk-bar" class="mail-bulk-bar"></div>
          <div id="mail-list-scroll" class="mail-list-scroll"></div>
        </div>
        <div id="mail-reader-pane" class="mail-reader-pane">
          <div style="padding:44px;color:var(--os-text-3);font-size:13.5px;text-align:center;">Seleccioná un correo de la lista para leerlo o responderlo.</div>
        </div>
      </div>
    `;

    document.querySelectorAll('[data-acc-chip]').forEach((btn) => {
      btn.onclick = () => {
        selectedAccountId = btn.dataset.accChip;
        document.querySelectorAll('[data-acc-chip]').forEach((b) => b.classList.toggle('active', b === btn));
        loadMessages(false);
      };
    });

    document.querySelectorAll('[data-folder-chip]').forEach((btn) => {
      btn.onclick = () => {
        selectedFolder = btn.dataset.folderChip;
        document.querySelectorAll('[data-folder-chip]').forEach((b) => b.classList.toggle('active', b === btn));
        loadMessages(false);
      };
    });

    const searchInp = document.getElementById('mail-search-inp');
    searchInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        searchQuery = searchInp.value.trim();
        loadMessages(false);
      }
    };

    loadMessages(false);
  }

  document.getElementById('btn-mail-accounts').onclick = openAccountsModal;
  document.getElementById('btn-mail-compose').onclick = () => openComposeModal();

  // Real-time 24/7 inbox auto-sync (every 30s when visible & online, in-place without flicker)
  const onExternalMailMod = (e) => {
    const det = e?.detail;
    if (det && Array.isArray(det.items) && det.action) {
      applyLocalMailMutation(det.items, det.action);
    }
  };
  window.addEventListener('agustinst:mail-modified', onExternalMailMod);

  const mailTimer = setInterval(() => {
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    if (!accounts.length) return;
    invalidateApiCache('/api/mail');
    loadMessages(false, { silent: true }).catch(() => {});
  }, 30000);
  registerViewCleanup(() => {
    clearInterval(mailTimer);
    window.removeEventListener('agustinst:mail-modified', onExternalMailMod);
  });

  await loadAccounts();
  renderShell();
}
