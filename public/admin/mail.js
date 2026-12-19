// Mail Workspace Pro — Unified Gmail + Cloudflare (*@smartechs.dev) Executive Mail Suite

import {
  api,
  esc,
  toast,
  withLoading,
  renderSkeleton,
  invalidateApiCache,
  registerViewCleanup,
  getViewToken,
  isViewActive,
  getArgentinaNow,
} from './api.js';
import { icon } from './icons.js';

const CF_ACCOUNT_ID = 'cf-domain';

const FOLDERS = [
  { key: 'INBOX', label: 'Recibidos', icon: 'inbox' },
  { key: 'STARRED', label: 'Destacados', icon: 'star' },
  { key: 'SENT', label: 'Enviados', icon: 'send' },
  { key: 'ALL', label: 'Todos', icon: 'layers' },
  { key: 'TRASH', label: 'Papelera', icon: 'trash' },
];

const AVATAR_PALETTE = [
  { bg: 'rgba(200, 243, 29, 0.16)', fg: '#d4f84a' },
  { bg: 'rgba(96, 165, 250, 0.18)', fg: '#93c5fd' },
  { bg: 'rgba(167, 139, 250, 0.18)', fg: '#c4b5fd' },
  { bg: 'rgba(52, 211, 153, 0.18)', fg: '#6ee7b7' },
  { bg: 'rgba(251, 191, 36, 0.18)', fg: '#fcd34d' },
  { bg: 'rgba(244, 114, 182, 0.18)', fg: '#f9a8d4' },
  { bg: 'rgba(56, 189, 248, 0.18)', fg: '#7dd3fc' },
];

const DEFAULT_SETTINGS = {
  signatureEnabled: true,
  signatureText: '—\nAgustín Stoppello\nCEO & Co-Founder · Smart Techs S.A.S.\nsmartechs.dev',
  cfAliases: ['agustinstoppello', 'administracion', 'secretaria', 'dev', 'diseno', 'atencion', 'soporte', 'ventas', 'noreply'],
  templates: [],
};

const DEFAULT_SAS_SECTORS = [
  { id: 'direccion', local: 'agustinstoppello', label: 'Dirección', displayName: 'Agustín Stoppello · CEO · Smart Techs S.A.S.' },
  { id: 'administracion', local: 'administracion', label: 'Administración', displayName: 'Administración · Smart Techs S.A.S.' },
  { id: 'secretaria', local: 'secretaria', label: 'Secretaría', displayName: 'Secretaría · Smart Techs S.A.S.' },
  { id: 'desarrollo', local: 'dev', label: 'Desarrollo', displayName: 'Ingeniería & Software · Smart Techs S.A.S.' },
  { id: 'diseno', local: 'diseno', label: 'Diseño Gráfico', displayName: 'Diseño & UX/UI · Smart Techs S.A.S.' },
  { id: 'atencion', local: 'atencion', label: 'Atención al Cliente', displayName: 'Atención al Cliente · Smart Techs S.A.S.' },
  { id: 'soporte', local: 'soporte', label: 'Soporte Técnico', displayName: 'Soporte Técnico · Smart Techs S.A.S.' },
  { id: 'ventas', local: 'ventas', label: 'Comercial', displayName: 'Comercial · Smart Techs S.A.S.' },
  { id: 'yvy', local: 'yvy', label: 'Yvy IA', displayName: 'Yvy · Asistente IA de Smart Techs S.A.S.', signature: 'Atentamente,\nSoy Yvy\nAsistente IA de Smart Techs S.A.S.\nsmartechs.dev' },
  { id: 'noreply', local: 'noreply', label: 'No-Reply / MK', displayName: 'Smart Techs S.A.S. · Notificaciones', noReply: true },
];

let accounts = [];
let cfEmailAccount = null;
let mailSettings = { ...DEFAULT_SETTINGS };
let googleConfigured = false;
let redirectUri = '';
let selectedAccountId = 'all';
let selectedSector = '';
let selectedFolder = 'INBOX';
let searchQuery = '';
let filterUnreadOnly = false;
let filterAttachmentsOnly = false;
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

function extractEmailAddr(raw) {
  if (!raw) return '';
  const m = String(raw).match(/<([^>]+)>/);
  return (m ? m[1] : String(raw)).trim();
}

function initialsFrom(nameOrEmail) {
  const clean = shortSender(nameOrEmail).replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function avatarStyle(seed) {
  let hash = 0;
  const s = String(seed || 'x');
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  const pick = AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  return `background:${pick.bg};color:${pick.fg};`;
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

function appendSignatureIfNeeded(bodyText, includeSig, customSig = null) {
  const cleanBody = String(bodyText || '').trimEnd();
  const sig = String(customSig ?? mailSettings.signatureText ?? '').trim();
  if (!includeSig || !sig) return cleanBody;
  if (cleanBody.includes(sig) || /Soy Yvy/i.test(cleanBody)) return cleanBody;
  return `${cleanBody}\n\n${sig}`;
}

function getFilteredMessages() {
  return messagesCache.filter((m) => {
    if (filterUnreadOnly && !m.unread) return false;
    if (filterAttachmentsOnly && !(m.attachments && m.attachments.length)) return false;
    return true;
  });
}

export async function renderMailView(container, topbarRight, { openModal, onOpenPage }) {
  const viewToken = getViewToken();
  container.classList.add('os-content--flush');

  topbarRight.innerHTML = `
    <div class="os-toolbar-group">
      <button type="button" class="os-icon-action" id="btn-mail-refresh" title="Actualizar correos">${icon('refresh', 15)}</button>
      <button type="button" class="os-icon-action" id="btn-mail-settings" title="Firma, alias y plantillas">${icon('penTool', 15)}</button>
      <button type="button" class="os-icon-action" id="btn-mail-accounts" title="Administrar cuentas de correo">${icon('settings', 15)}</button>
    </div>
    <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-mail-compose">${icon('plus', 14)} Redactar</button>
  `;

  async function loadAccountsAndSettings() {
    const [accData, setData] = await Promise.all([
      api('/api/google/accounts'),
      api('/api/mail/settings').catch(() => ({ settings: DEFAULT_SETTINGS })),
    ]);
    accounts = accData.accounts || [];
    cfEmailAccount = accData.cloudflareEmail || null;
    googleConfigured = Boolean(accData.configured);
    redirectUri = accData.redirectUri || `${window.location.origin}/api/google/callback`;
    mailSettings = { ...DEFAULT_SETTINGS, ...(setData?.settings || {}) };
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

  function openSettingsModal() {
    let workingTemplates = (mailSettings.templates || []).map((t) => ({ ...t }));

    function renderTemplateRows() {
      const host = document.getElementById('ms-tpl-list');
      if (!host) return;
      if (!workingTemplates.length) {
        host.innerHTML = `<div style="font-size:12px;color:var(--os-text-3);padding:8px 0;">Todavía no hay plantillas guardadas.</div>`;
        return;
      }
      host.innerHTML = workingTemplates
        .map(
          (t, i) => `
          <div class="os-list-row" style="margin-bottom:6px;align-items:flex-start;">
            <div style="flex:1;min-width:0;">
              <div style="font-size:13px;font-weight:600;color:var(--os-text);">${esc(t.name)}</div>
              <div style="font-size:11.5px;color:var(--os-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.subject || '(Sin asunto)')}</div>
            </div>
            <button type="button" class="os-btn os-btn-danger os-btn-sm" data-del-tpl="${i}">Quitar</button>
          </div>`
        )
        .join('');
      host.querySelectorAll('[data-del-tpl]').forEach((btn) => {
        btn.onclick = () => {
          workingTemplates.splice(Number(btn.dataset.delTpl), 1);
          renderTemplateRows();
        };
      });
    }

    openModal({
      title: 'Workspace Mail · Firma, alias y plantillas',
      wide: true,
      body: `
        <div class="os-field">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" class="mail-check" id="ms-sig-enabled" ${mailSettings.signatureEnabled ? 'checked' : ''}>
            <span>Insertar firma automáticamente al redactar / responder</span>
          </label>
        </div>
        <div class="os-field">
          <label>Firma profesional</label>
          <textarea class="os-textarea" id="ms-sig-text" rows="4" placeholder="Tu firma de correo…">${esc(mailSettings.signatureText || '')}</textarea>
        </div>
        <div class="os-field">
          <label>Alias rápidos para @${esc(cfEmailAccount?.domain || 'smartechs.dev')} (separados por coma)</label>
          <input type="text" class="os-input" id="ms-cf-aliases" value="${esc((mailSettings.cfAliases || []).join(', '))}" placeholder="agustinstoppello, agustin, hola, contacto, ventas, soporte">
        </div>
        <div style="border-top:1px solid var(--os-border);padding-top:12px;margin-top:12px;">
          <label style="display:block;font-size:12px;font-weight:600;color:var(--os-text-2);margin-bottom:8px;">Plantillas rápidas de respuesta</label>
          <div id="ms-tpl-list"></div>
          <div class="os-card" style="background:var(--os-bg);padding:10px;margin-top:8px;">
            <div style="font-size:11.5px;font-weight:600;color:var(--os-text-2);margin-bottom:6px;">+ Nueva plantilla</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px;">
              <input type="text" class="os-input" id="ms-new-tpl-name" placeholder="Nombre (ej: Seguimiento cliente)">
              <input type="text" class="os-input" id="ms-new-tpl-subj" placeholder="Asunto sugerido">
            </div>
            <textarea class="os-textarea" id="ms-new-tpl-body" rows="3" placeholder="Texto de la plantilla…"></textarea>
            <div style="margin-top:6px;text-align:right;">
              <button type="button" class="os-btn os-btn-sm os-btn-pill" id="ms-add-tpl-btn">+ Agregar plantilla</button>
            </div>
          </div>
        </div>
      `,
      confirmText: 'Guardar configuración',
      onOpen: () => {
        renderTemplateRows();
        document.getElementById('ms-add-tpl-btn')?.addEventListener('click', () => {
          const name = document.getElementById('ms-new-tpl-name')?.value.trim();
          const subject = document.getElementById('ms-new-tpl-subj')?.value.trim();
          const body = document.getElementById('ms-new-tpl-body')?.value.trim();
          if (!name || !body) return toast('Completá nombre y cuerpo de la plantilla', 'err');
          workingTemplates.push({ id: `tpl-${Date.now()}`, name, subject: subject || '', body });
          document.getElementById('ms-new-tpl-name').value = '';
          document.getElementById('ms-new-tpl-subj').value = '';
          document.getElementById('ms-new-tpl-body').value = '';
          renderTemplateRows();
        });
      },
      onConfirm: async () => {
        const signatureEnabled = Boolean(document.getElementById('ms-sig-enabled')?.checked);
        const signatureText = document.getElementById('ms-sig-text')?.value || '';
        const cfAliases = (document.getElementById('ms-cf-aliases')?.value || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const res = await api('/api/mail/settings', {
          method: 'PUT',
          body: { signatureEnabled, signatureText, cfAliases, templates: workingTemplates },
        });
        mailSettings = { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
        invalidateApiCache('/api/mail/settings');
        toast('Configuración de correo guardada');
        return true;
      },
    });
  }

  function openAccountsModal() {
    openModal({
      title: 'Cuentas de correo',
      wide: true,
      body: `
        ${
          cfEmailAccount
            ? `
          <div style="margin-bottom:16px;">
            <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);margin-bottom:8px;">Cloudflare Email Service (Dominio propio)</div>
            <div class="os-list-row" style="margin-bottom:8px;">
              <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:10px;background:rgba(200,243,29,0.14);color:var(--os-accent);flex-shrink:0;">${icon('mail', 16)}</span>
                <div style="min-width:0;flex:1;">
                  <div style="font-size:13px;font-weight:600;color:var(--os-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">*@${esc(cfEmailAccount.domain)}</div>
                  <div style="display:flex;gap:6px;margin-top:3px;align-items:center;flex-wrap:wrap;">
                    <span class="os-pill ${cfEmailAccount.configured ? 'os-pill--accent' : ''}" style="font-size:10.5px;">${cfEmailAccount.configured ? 'Activo · Envío y recepción' : 'Binding no detectado'}</span>
                    <span style="font-size:11.5px;color:var(--os-text-3);">Catch-all empresarial en *@${esc(cfEmailAccount.domain)}</span>
                  </div>
                </div>
              </div>
              ${
                cfEmailAccount.configured
                  ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="modal-compose-cf">Redactar</button>`
                  : ''
              }
            </div>
          </div>`
            : ''
        }
        <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);margin-bottom:8px;">Cuentas de Google (Gmail)</div>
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
          <label style="display:block;font-size:12px;color:var(--os-text-2);margin-bottom:6px;">Conectar nueva cuenta de Google</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input type="text" class="os-input" id="modal-new-acc-label" placeholder="Ej: Personal, Smartechs, Facultad…" style="flex:1;min-width:180px;">
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="modal-connect-custom" ${googleConfigured ? '' : 'disabled'}>+ Conectar Google</button>
          </div>
        </div>
      `,
      confirmText: 'Cerrar',
      onConfirm: async () => true,
      onOpen: () => {
        document.getElementById('modal-compose-cf')?.addEventListener('click', () => {
          openComposeModal({ preferredAccountId: CF_ACCOUNT_ID });
        });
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
              await loadAccountsAndSettings();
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
            await loadAccountsAndSettings();
            renderShell();
            openAccountsModal();
          };
        });
      },
    });
  }

  const DRAFT_STORAGE_KEY = 'agustinst_mail_draft_v1';
  const EMAIL_CHIP_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

  function sanitizeComposerHtml(rawHtml) {
    const tmp = document.createElement('div');
    tmp.innerHTML = String(rawHtml || '');
    tmp.querySelectorAll('script, style, iframe, object, embed').forEach((el) => el.remove());
    tmp.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (/^on/i.test(attr.name) || (attr.name === 'href' && /^\s*javascript:/i.test(attr.value))) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return tmp.innerHTML;
  }

  function plainTextToEditorHtml(plain) {
    if (!plain) return '';
    return esc(plain).replace(/\r?\n/g, '<br>');
  }

  function getSasSectors() {
    return Array.isArray(cfEmailAccount?.sectors) && cfEmailAccount.sectors.length
      ? cfEmailAccount.sectors
      : DEFAULT_SAS_SECTORS;
  }

  function isNoReplyLocal(localPart) {
    const clean = String(localPart || '').trim().toLowerCase();
    return clean === 'noreply' || clean === 'no-reply';
  }

  function buildBrandedEmailHtml({ bodyHtml, signatureText, includeSig, branded, senderName, senderEmail, isNoReply = false, domain = 'smartechs.dev' }) {
    const cleanBody = sanitizeComposerHtml(bodyHtml) || '<p></p>';
    const hasInlineYvySig = /Soy Yvy/i.test(cleanBody);
    const sigLines = includeSig && !hasInlineYvySig && signatureText?.trim()
      ? signatureText
          .trim()
          .split(/\r?\n/)
          .map((line) => esc(line))
          .join('<br>')
      : '';

    const sigBlock = sigLines
      ? `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;line-height:1.6;color:#4b5563;">${sigLines}</div>`
      : '';

    const noReplyBlock = isNoReply
      ? `<div style="margin-top:18px;padding:10px 14px;border-radius:8px;background:#fefce8;border:1px solid #fde047;font-size:12px;line-height:1.5;color:#854d0e;">Este mensaje fue enviado desde una casilla automática sin monitoreo. Por favor no respondas a este correo; para consultas escribí a <a href="mailto:atencion@${esc(domain)}" style="color:#713f12;font-weight:600;">atencion@${esc(domain)}</a> o <a href="mailto:soporte@${esc(domain)}" style="color:#713f12;font-weight:600;">soporte@${esc(domain)}</a>.</div>`
      : '';

    if (!branded) {
      return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14.5px;line-height:1.65;color:#111827;">${cleanBody}${sigBlock}${noReplyBlock}</div>`;
    }

    const fromBrand = esc(senderName || 'Smart Techs S.A.S.');
    const fromAddr = esc(senderEmail || `agustinstoppello@${domain}`);
    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px 12px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e5e7eb;box-shadow:0 4px 18px rgba(0,0,0,0.04);">
    <tr>
      <td style="height:4px;background:#c8f31d;font-size:0;line-height:0;">&nbsp;</td>
    </tr>
    <tr>
      <td style="padding:20px 28px 14px;border-bottom:1px solid #f1f5f9;">
        <div style="font-size:13.5px;font-weight:700;letter-spacing:-0.01em;color:#0f172a;">${fromBrand}</div>
        <div style="font-size:11.5px;color:#64748b;margin-top:2px;">${fromAddr}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px 26px;font-size:14.5px;line-height:1.7;color:#1f2937;">
        ${cleanBody}
        ${sigBlock}
        ${noReplyBlock}
      </td>
    </tr>
    <tr>
      <td style="padding:14px 28px;background:#f8fafc;border-top:1px solid #f1f5f9;font-size:11.5px;color:#94a3b8;">
        <strong style="color:#475569;">Smart Techs S.A.S.</strong> · Desarrollo de Software &amp; Diseño Digital · <a href="https://smartechs.dev" style="color:#475569;text-decoration:none;">smartechs.dev</a>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  function openComposeModal({ replyTo = null, forwardMsg = null, preferredAccountId = null, initialBody = '' } = {}) {
    const hasCf = Boolean(cfEmailAccount?.configured);
    if (!accounts.length && !hasCf) {
      toast('Conectá primero una cuenta de correo para enviar mensajes', 'err');
      openAccountsModal();
      return;
    }

    // Remove any existing composer instance cleanly
    document.getElementById('mail-composer-backdrop')?.remove();

    const isFreshNew = !replyTo && !forwardMsg && !initialBody;
    let savedDraft = null;
    if (isFreshNew) {
      try {
        savedDraft = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) || 'null');
      } catch {
        savedDraft = null;
      }
    }

    const baseMsg = replyTo || forwardMsg;
    const defaultAccId =
      preferredAccountId ||
      savedDraft?.account_id ||
      baseMsg?.accountId ||
      (selectedAccountId !== 'all' ? selectedAccountId : null) ||
      (hasCf ? CF_ACCOUNT_ID : accounts[0]?.id || '');

    const defaultTo = replyTo
      ? replyTo.accountId === CF_ACCOUNT_ID && replyTo.direction !== 'inbound'
        ? replyTo.to || ''
        : replyTo.replyTo || replyTo.from || ''
      : savedDraft?.to || '';

    const defaultSubject = replyTo
      ? replyTo.subject.toLowerCase().startsWith('re:')
        ? replyTo.subject
        : `Re: ${replyTo.subject}`
      : forwardMsg
        ? forwardMsg.subject.toLowerCase().startsWith('fwd:')
          ? forwardMsg.subject
          : `Fwd: ${forwardMsg.subject}`
        : savedDraft?.subject || '';

    const forwardQuote = forwardMsg
      ? `\n\n---------- Mensaje reenviado ----------\nDe: ${forwardMsg.from}\nFecha: ${forwardMsg.date}\nAsunto: ${forwardMsg.subject}\nPara: ${forwardMsg.to}\n\n${(forwardMsg.text || forwardMsg.snippet || '').slice(0, 3500)}`
      : '';

    const sectors = getSasSectors();
    const cfDomain = cfEmailAccount?.domain || 'smartechs.dev';
    const replyAliasLocal =
      baseMsg?.accountId === CF_ACCOUNT_ID && baseMsg?.accountEmail?.includes('@')
        ? baseMsg.accountEmail.split('@')[0]
        : '';
    const defaultLocal =
      replyAliasLocal ||
      selectedSector ||
      savedDraft?.fromLocalPart ||
      cfEmailAccount?.defaultLocalPart ||
      'agustinstoppello';
    const matchedSector = sectors.find((s) => s.local === defaultLocal);
    const defaultCfName =
      savedDraft?.fromName || matchedSector?.displayName || cfEmailAccount?.name || 'Agustín Stoppello · Smart Techs S.A.S.';
    const isCfInitial = defaultAccId === CF_ACCOUNT_ID;
    const templates = mailSettings.templates || [];
    const composerTitle = replyTo ? 'Responder correo' : forwardMsg ? 'Reenviar correo' : 'Mensaje nuevo';

    const backdrop = document.createElement('div');
    backdrop.id = 'mail-composer-backdrop';
    backdrop.className = 'mail-composer-backdrop';
    backdrop.innerHTML = `
      <div class="mail-composer" id="mail-composer-win" role="dialog" aria-modal="true" aria-label="${esc(composerTitle)}">
        <div class="mail-composer-head" id="cmp-head-bar">
          <div class="mail-composer-title-wrap">
            <span style="color:var(--os-accent);display:inline-flex;">${icon('penTool', 15)}</span>
            <span class="mail-composer-title" id="cmp-win-title">${esc(composerTitle)}</span>
            <span class="mail-composer-draft-pill" id="cmp-draft-status">${savedDraft ? 'Borrador recuperado' : 'Nuevo'}</span>
          </div>

          <div class="mail-composer-tabs">
            <button type="button" class="mail-composer-tab active" data-cmp-tab="editor">Editor</button>
            <button type="button" class="mail-composer-tab" data-cmp-tab="preview">Vista previa</button>
          </div>

          <div class="mail-composer-win-btns">
            <button type="button" class="mail-composer-win-btn" id="cmp-min-btn" title="Minimizar">—</button>
            <button type="button" class="mail-composer-win-btn" id="cmp-max-btn" title="Expandir / Restaurar">⤢</button>
            <button type="button" class="mail-composer-win-btn" id="cmp-close-btn" title="Cerrar">×</button>
          </div>
        </div>

        <div class="mail-composer-body-wrap">
          <div class="mail-composer-fields">
            <div class="mail-composer-row">
              <span class="mail-composer-row-label">De</span>
              <div class="mail-composer-row-main">
                <select class="mail-composer-select-bare" id="cmp-acc">
                  ${
                    hasCf
                      ? `<option value="${CF_ACCOUNT_ID}" ${defaultAccId === CF_ACCOUNT_ID ? 'selected' : ''}>Smartechs · *@${esc(cfDomain)}</option>`
                      : ''
                  }
                  ${accounts
                    .map(
                      (a) =>
                        `<option value="${esc(a.id)}" ${a.id === defaultAccId ? 'selected' : ''}>${esc(a.label)} — ${esc(a.email)}</option>`
                    )
                    .join('')}
                </select>
                ${
                  hasCf
                    ? `<button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cmp-toggle-cf-opts" style="display:${isCfInitial ? 'inline-flex' : 'none'};font-size:11.5px;padding:3px 9px;">
                         <span id="cmp-cf-badge-addr" style="font-family:monospace;color:var(--os-accent);">${esc(defaultLocal)}@${esc(cfDomain)}</span> ▾
                       </button>`
                    : ''
                }
                <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cmp-toggle-cc" style="margin-left:auto;font-size:11.5px;padding:3px 9px;">CC / CCO</button>
              </div>
            </div>

            ${
              hasCf
                ? `<div class="mail-composer-cf-inline" id="cmp-cf-fields" style="display:${isCfInitial ? 'flex' : 'none'};">
                     <div class="mail-sector-grid">
                       ${sectors
                         .map(
                           (s) =>
                             `<button type="button" class="mail-sector-chip ${s.local === defaultLocal ? 'active' : ''} ${s.noReply ? 'is-noreply' : ''}" data-cf-sector="${esc(s.local)}" data-cf-sector-name="${esc(s.displayName)}" title="${esc(s.local)}@${esc(cfDomain)}">${esc(s.label)}</button>`
                         )
                         .join('')}
                     </div>
                     <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;width:100%;margin-top:4px;">
                       <input type="text" class="os-input" id="cmp-cf-local" value="${esc(defaultLocal)}" placeholder="agustinstoppello" style="width:155px;padding:4px 8px;font-size:12px;">
                       <span style="font-size:12px;color:var(--os-text-2);font-family:monospace;">@${esc(cfDomain)}</span>
                       <input type="text" class="os-input" id="cmp-cf-name" value="${esc(defaultCfName)}" placeholder="Nombre visible del sector" style="flex:1;min-width:190px;padding:4px 8px;font-size:12px;">
                       <input type="email" class="os-input" id="cmp-cf-replyto" value="${esc(savedDraft?.replyTo || '')}" placeholder="Responder a (opcional)" style="flex:1;min-width:170px;padding:4px 8px;font-size:12px;">
                     </div>
                     <div class="mail-noreply-notice" id="cmp-noreply-banner" style="display:${isNoReplyLocal(defaultLocal) ? 'block' : 'none'};">
                       <strong>Modo No-Reply (Sin respuesta):</strong> agrega aviso automático en el pie y rechaza respuestas entrantes a <code>noreply@${esc(cfDomain)}</code> indicando escribir a <code>atencion@${esc(cfDomain)}</code> o <code>soporte@${esc(cfDomain)}</code>.
                     </div>
                   </div>`
                : ''
            }

            <div class="mail-composer-row">
              <span class="mail-composer-row-label">Para</span>
              <div class="mail-chip-input-wrap" id="cmp-to-wrap">
                <input type="text" class="mail-chip-text-input" id="cmp-to-input" placeholder="Escribí un correo y presioná Enter…">
              </div>
            </div>

            <div class="mail-composer-row" id="cmp-cc-row" style="display:none;">
              <span class="mail-composer-row-label">CC</span>
              <div class="mail-chip-input-wrap" id="cmp-cc-wrap">
                <input type="text" class="mail-chip-text-input" id="cmp-cc-input" placeholder="Copia (Enter para agregar)…">
              </div>
            </div>

            <div class="mail-composer-row" id="cmp-bcc-row" style="display:none;">
              <span class="mail-composer-row-label">CCO</span>
              <div class="mail-chip-input-wrap" id="cmp-bcc-wrap">
                <input type="text" class="mail-chip-text-input" id="cmp-bcc-input" placeholder="Copia oculta (Enter para agregar)…">
              </div>
            </div>

            <div class="mail-composer-row">
              <span class="mail-composer-row-label">Asunto</span>
              <div class="mail-composer-row-main">
                <input type="text" class="mail-composer-subject-input" id="cmp-subject" value="${esc(defaultSubject)}" placeholder="Asunto del mensaje">
              </div>
            </div>
          </div>

          <div class="mail-composer-ai-bar" id="cmp-ai-bar">
            <span style="color:var(--os-accent);display:inline-flex;">${icon('sparkles', 14)}</span>
            <input type="text" class="os-input" id="cmp-ai-prompt" placeholder="Decile a Yvy qué querés escribir (ej: enviar propuesta de rediseño y proponer reunión el jueves)…" style="flex:1;min-width:200px;padding:6px 10px;font-size:12.5px;">
            <select class="gtask-filter-select" id="cmp-ai-tone" style="padding:5px 8px;font-size:12px;">
              <option value="profesional">Profesional</option>
              <option value="comercial">Comercial</option>
              <option value="breve">Breve</option>
              <option value="cercano">Cercano</option>
            </select>
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="cmp-ai-gen-btn">Generar</button>
          </div>

          <div class="mail-composer-fmt-bar" id="cmp-fmt-bar">
            <div class="mail-fmt-group">
              <button type="button" class="mail-fmt-btn" data-fmt="bold" title="Negrita (Ctrl+B)"><strong>B</strong></button>
              <button type="button" class="mail-fmt-btn" data-fmt="italic" title="Cursiva (Ctrl+I)"><em>I</em></button>
              <button type="button" class="mail-fmt-btn" data-fmt="underline" title="Subrayado (Ctrl+U)"><u>U</u></button>
              <span class="mail-fmt-sep"></span>
              <button type="button" class="mail-fmt-btn" data-fmt="insertUnorderedList" title="Lista con viñetas">${icon('list', 13)}</button>
              <button type="button" class="mail-fmt-btn" data-fmt="insertOrderedList" title="Lista numerada">${icon('listOrdered', 13)}</button>
              <button type="button" class="mail-fmt-btn" data-fmt="formatBlock:BLOCKQUOTE" title="Cita">${icon('quote', 13)}</button>
              <button type="button" class="mail-fmt-btn" id="cmp-fmt-link" title="Insertar enlace">${icon('external', 13)}</button>
              <button type="button" class="mail-fmt-btn" data-fmt="removeFormat" title="Limpiar formato" style="font-size:11px;">Tx</button>
            </div>
            <div class="mail-fmt-group" style="gap:6px;">
              ${
                templates.length
                  ? `<select class="gtask-filter-select" id="cmp-tpl-select" style="padding:4px 8px;font-size:11.5px;">
                       <option value="">Plantilla…</option>
                       ${templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}
                     </select>`
                  : ''
              }
              <button type="button" class="os-btn os-btn-sm os-btn-pill" id="cmp-ai-toggle" style="font-size:11.5px;padding:4px 10px;">${icon('sparkles', 12)} Redactar con Yvy</button>
              <button type="button" class="os-btn os-btn-sm os-btn-pill" id="cmp-ai-polish" style="font-size:11.5px;padding:4px 10px;">Mejorar</button>
            </div>
          </div>

          <div class="mail-composer-editor-wrap" id="cmp-editor-wrap">
            <div class="mail-composer-editor" id="cmp-editor" contenteditable="true" data-placeholder="Escribí tu mensaje acá… Podés arrastrar archivos para adjuntarlos o usar ✨ Redactar con Yvy."></div>
          </div>

          <div class="mail-composer-preview-wrap" id="cmp-preview-wrap">
            <div style="font-size:11.5px;color:var(--os-text-3);margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
              <span>Vista previa exacta del correo HTML que recibirá el destinatario</span>
              <span id="cmp-preview-meta" style="color:var(--os-text-2);"></span>
            </div>
            <iframe class="mail-composer-preview-frame" id="cmp-preview-frame" sandbox="allow-same-origin"></iframe>
          </div>

          <div class="mail-composer-att-bar" id="cmp-att-bar" style="display:none;"></div>
        </div>

        <div class="mail-composer-foot">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <input type="file" id="cmp-file-input" multiple style="display:none;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="cmp-attach-btn" title="Adjuntar archivos (máx. 6 MB c/u)">${icon('paperclip', 13)} Adjuntar</button>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--os-text-2);cursor:pointer;" title="Envuelve el correo con diseño ejecutivo Smart Techs">
              <input type="checkbox" class="mail-check" id="cmp-branded" checked>
              <span>Estilo Smart Techs</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--os-text-2);cursor:pointer;">
              <input type="checkbox" class="mail-check" id="cmp-include-sig" ${mailSettings.signatureEnabled ? 'checked' : ''}>
              <span>Firma</span>
            </label>
            <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="cmp-discard-btn" title="Descartar borrador" style="color:#ff9494;">${icon('trash', 13)}</button>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <span id="cmp-word-count" style="font-size:11.5px;color:var(--os-text-3);">0 palabras</span>
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="cmp-send-btn" style="padding:8px 18px;font-weight:600;">
              ${icon('send', 14)} Enviar <span style="opacity:0.7;font-size:11px;margin-left:4px;">Ctrl+↵</span>
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const winEl = document.getElementById('mail-composer-win');
    const editorEl = document.getElementById('cmp-editor');
    const editorWrap = document.getElementById('cmp-editor-wrap');
    const previewWrap = document.getElementById('cmp-preview-wrap');
    const previewFrame = document.getElementById('cmp-preview-frame');
    const attBar = document.getElementById('cmp-att-bar');
    const draftStatusEl = document.getElementById('cmp-draft-status');
    const wordCountEl = document.getElementById('cmp-word-count');

    // Initial body content
    if (initialBody) {
      editorEl.innerHTML = plainTextToEditorHtml(initialBody);
    } else if (forwardQuote) {
      editorEl.innerHTML = plainTextToEditorHtml(forwardQuote);
    } else if (savedDraft?.html) {
      editorEl.innerHTML = sanitizeComposerHtml(savedDraft.html);
    }

    // Recipient chips controller
    function createChipField(wrapId, inputId, initialStr = '') {
      const wrap = document.getElementById(wrapId);
      const input = document.getElementById(inputId);
      const items = [];

      const render = () => {
        wrap.querySelectorAll('.mail-rcpt-chip').forEach((n) => n.remove());
        items.forEach((val, idx) => {
          const emailOnly = extractEmailAddr(val);
          const isValid = EMAIL_CHIP_RE.test(emailOnly);
          const chip = document.createElement('span');
          chip.className = `mail-rcpt-chip ${isValid ? '' : 'is-invalid'}`;
          chip.innerHTML = `<span>${esc(val)}</span><button type="button" aria-label="Quitar">×</button>`;
          chip.querySelector('button').onclick = () => {
            items.splice(idx, 1);
            render();
            scheduleDraftSave();
          };
          wrap.insertBefore(chip, input);
        });
      };

      const addMany = (raw) => {
        const parts = String(raw || '')
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const p of parts) {
          if (!items.includes(p)) items.push(p);
        }
        render();
      };

      const commitInput = () => {
        if (input.value.trim()) {
          addMany(input.value);
          input.value = '';
          scheduleDraftSave();
        }
      };

      wrap.addEventListener('click', () => input.focus());
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
          if (input.value.trim()) {
            e.preventDefault();
            commitInput();
          }
        } else if (e.key === 'Backspace' && !input.value && items.length) {
          items.pop();
          render();
          scheduleDraftSave();
        }
      });
      input.addEventListener('blur', commitInput);
      input.addEventListener('paste', (e) => {
        const txt = e.clipboardData?.getData('text') || '';
        if (/[,;\n]/.test(txt)) {
          e.preventDefault();
          addMany(txt);
          scheduleDraftSave();
        }
      });

      if (initialStr) addMany(initialStr);

      return {
        getAll: () => {
          commitInput();
          return [...items];
        },
        getString: () => {
          commitInput();
          return items.join(', ');
        },
        hasInvalid: () => {
          commitInput();
          return items.some((v) => !EMAIL_CHIP_RE.test(extractEmailAddr(v)));
        },
      };
    }

    const toField = createChipField('cmp-to-wrap', 'cmp-to-input', defaultTo);
    const ccField = createChipField('cmp-cc-wrap', 'cmp-cc-input', savedDraft?.cc || '');
    const bccField = createChipField('cmp-bcc-wrap', 'cmp-bcc-input', savedDraft?.bcc || '');

    if (savedDraft?.cc || savedDraft?.bcc) {
      document.getElementById('cmp-cc-row').style.display = 'flex';
      document.getElementById('cmp-bcc-row').style.display = 'flex';
    }

    // Attachments controller
    const attachments = [];
    function renderAttachments() {
      if (!attachments.length) {
        attBar.style.display = 'none';
        attBar.innerHTML = '';
        return;
      }
      attBar.style.display = 'flex';
      attBar.innerHTML = attachments
        .map(
          (a, i) => `
          <span class="mail-composer-att-chip">
            ${icon('paperclip', 12)}
            <span>${esc(a.filename)}</span>
            <span style="color:var(--os-text-3);font-size:11px;">(${Math.max(1, Math.round(a.size / 1024))} KB)</span>
            <button type="button" data-rm-att="${i}" title="Quitar adjunto">×</button>
          </span>`
        )
        .join('');
      attBar.querySelectorAll('[data-rm-att]').forEach((btn) => {
        btn.onclick = () => {
          attachments.splice(Number(btn.dataset.rmAtt), 1);
          renderAttachments();
          refreshLivePreview();
        };
      });
      refreshLivePreview();
    }

    async function addFiles(fileList) {
      const files = Array.from(fileList || []);
      for (const file of files) {
        if (attachments.length >= 6) {
          toast('Máximo 6 archivos adjuntos por correo', 'err');
          break;
        }
        if (file.size > 6 * 1024 * 1024) {
          toast(`"${file.name}" supera el límite de 6 MB`, 'err');
          continue;
        }
        const b64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]+;base64,/, ''));
          reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
          reader.readAsDataURL(file);
        });
        attachments.push({
          filename: file.name,
          type: file.type || 'application/octet-stream',
          size: file.size,
          content: b64,
        });
      }
      renderAttachments();
    }

    const fileInput = document.getElementById('cmp-file-input');
    document.getElementById('cmp-attach-btn').onclick = () => fileInput?.click();
    fileInput.onchange = () => {
      if (fileInput.files?.length) addFiles(fileInput.files);
      fileInput.value = '';
    };

    // Drag & drop files into editor
    editorWrap.addEventListener('dragover', (e) => {
      e.preventDefault();
      editorWrap.classList.add('is-dragover');
    });
    editorWrap.addEventListener('dragleave', () => editorWrap.classList.remove('is-dragover'));
    editorWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      editorWrap.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
    });

    // Helper: get sender info & HTML
    function getSenderInfo() {
      const accId = document.getElementById('cmp-acc').value;
      if (accId === CF_ACCOUNT_ID) {
        const local = (document.getElementById('cmp-cf-local')?.value || defaultLocal).trim() || defaultLocal;
        const name = (document.getElementById('cmp-cf-name')?.value || defaultCfName).trim();
        return { accId, email: `${local}@${cfDomain}`, name, local };
      }
      const gAcc = accounts.find((a) => a.id === accId);
      return { accId, email: gAcc?.email || '', name: gAcc?.name || gAcc?.label || 'Agustín Stoppello', local: '' };
    }

    function getEffectiveSignature(sender) {
      if (sender.accId === CF_ACCOUNT_ID) {
        const sec = sectors.find((s) => s.local === String(sender.local || '').toLowerCase());
        if (sec?.signature) return sec.signature;
      }
      return mailSettings.signatureText;
    }

    function refreshLivePreview() {
      if (!previewWrap.classList.contains('is-open')) return;
      const sender = getSenderInfo();
      const branded = Boolean(document.getElementById('cmp-branded')?.checked);
      const includeSig = Boolean(document.getElementById('cmp-include-sig')?.checked);
      const noReply = sender.accId === CF_ACCOUNT_ID && isNoReplyLocal(sender.local);
      const html = buildBrandedEmailHtml({
        bodyHtml: editorEl.innerHTML,
        signatureText: getEffectiveSignature(sender),
        includeSig,
        branded,
        senderName: sender.name,
        senderEmail: sender.email,
        isNoReply: noReply,
        domain: cfDomain,
      });
      previewFrame.srcdoc = html;
      const metaEl = document.getElementById('cmp-preview-meta');
      if (metaEl) {
        metaEl.textContent = `${sender.email}${noReply ? ' (Sin respuesta)' : ''} · ${attachments.length} adjunto(s)`;
      }
    }

    function updateWordCount() {
      const txt = (editorEl.innerText || '').trim();
      const words = txt ? txt.split(/\s+/).filter(Boolean).length : 0;
      if (wordCountEl) wordCountEl.textContent = `${words} palabra${words === 1 ? '' : 's'}`;
    }
    updateWordCount();

    // Auto-save draft (for fresh messages)
    let draftTimer = null;
    function scheduleDraftSave() {
      updateWordCount();
      refreshLivePreview();
      if (!isFreshNew) return;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        try {
          const payload = {
            account_id: document.getElementById('cmp-acc')?.value || '',
            fromLocalPart: document.getElementById('cmp-cf-local')?.value || '',
            fromName: document.getElementById('cmp-cf-name')?.value || '',
            replyTo: document.getElementById('cmp-cf-replyto')?.value || '',
            to: toField.getString(),
            cc: ccField.getString(),
            bcc: bccField.getString(),
            subject: document.getElementById('cmp-subject')?.value || '',
            html: editorEl.innerHTML,
          };
          localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
          if (draftStatusEl) draftStatusEl.textContent = 'Borrador guardado';
        } catch {
          // ignore quota errors
        }
      }, 450);
    }

    editorEl.addEventListener('input', scheduleDraftSave);
    document.getElementById('cmp-subject')?.addEventListener('input', scheduleDraftSave);

    // Account & Cloudflare alias UI sync
    const accSel = document.getElementById('cmp-acc');
    const cfBox = document.getElementById('cmp-cf-fields');
    const cfToggleBtn = document.getElementById('cmp-toggle-cf-opts');
    const cfBadgeAddr = document.getElementById('cmp-cf-badge-addr');
    const cfLocalInp = document.getElementById('cmp-cf-local');
    const cfNameInp = document.getElementById('cmp-cf-name');
    const noReplyBanner = document.getElementById('cmp-noreply-banner');

    const syncCfBadge = () => {
      const curLocal = (cfLocalInp?.value || defaultLocal).trim().toLowerCase();
      if (cfBadgeAddr) {
        cfBadgeAddr.textContent = `${curLocal}@${cfDomain}`;
      }
      if (noReplyBanner) {
        noReplyBanner.style.display = isNoReplyLocal(curLocal) ? 'block' : 'none';
      }
      backdrop.querySelectorAll('[data-cf-sector]').forEach((b) => {
        b.classList.toggle('active', b.dataset.cfSector === curLocal);
      });
      refreshLivePreview();
    };
    cfLocalInp?.addEventListener('input', () => {
      syncCfBadge();
      scheduleDraftSave();
    });
    cfNameInp?.addEventListener('input', () => {
      refreshLivePreview();
      scheduleDraftSave();
    });
    document.getElementById('cmp-branded')?.addEventListener('change', refreshLivePreview);
    document.getElementById('cmp-include-sig')?.addEventListener('change', refreshLivePreview);

    accSel?.addEventListener('change', () => {
      const isCf = accSel.value === CF_ACCOUNT_ID;
      if (cfBox) cfBox.style.display = isCf ? 'flex' : 'none';
      if (cfToggleBtn) cfToggleBtn.style.display = isCf ? 'inline-flex' : 'none';
      refreshLivePreview();
      scheduleDraftSave();
    });

    cfToggleBtn?.addEventListener('click', () => {
      if (cfBox) cfBox.style.display = cfBox.style.display === 'none' ? 'flex' : 'none';
    });

    backdrop.querySelectorAll('[data-cf-sector]').forEach((btn) => {
      btn.onclick = () => {
        if (cfLocalInp) cfLocalInp.value = btn.dataset.cfSector;
        if (cfNameInp && btn.dataset.cfSectorName) cfNameInp.value = btn.dataset.cfSectorName;
        syncCfBadge();
        scheduleDraftSave();
      };
    });

    document.getElementById('cmp-toggle-cc')?.addEventListener('click', () => {
      const ccRow = document.getElementById('cmp-cc-row');
      const bccRow = document.getElementById('cmp-bcc-row');
      const show = ccRow.style.display === 'none';
      ccRow.style.display = show ? 'flex' : 'none';
      bccRow.style.display = show ? 'flex' : 'none';
      if (show) document.getElementById('cmp-cc-input')?.focus();
    });

    // Formatting toolbar
    backdrop.querySelectorAll('[data-fmt]').forEach((btn) => {
      btn.onclick = () => {
        editorEl.focus();
        const spec = btn.dataset.fmt;
        if (spec.includes(':')) {
          const [cmd, val] = spec.split(':');
          document.execCommand(cmd, false, val);
        } else {
          document.execCommand(spec, false, null);
        }
        scheduleDraftSave();
      };
    });

    document.getElementById('cmp-fmt-link')?.addEventListener('click', () => {
      const url = prompt('Ingresá la URL del enlace (https://…):', 'https://');
      if (!url || !/^https?:\/\//i.test(url.trim())) return;
      editorEl.focus();
      document.execCommand('createLink', false, url.trim());
      scheduleDraftSave();
    });

    // Templates
    document.getElementById('cmp-tpl-select')?.addEventListener('change', (e) => {
      const tpl = templates.find((t) => t.id === e.target.value);
      if (!tpl) return;
      const subjEl = document.getElementById('cmp-subject');
      if (subjEl && !subjEl.value.trim() && tpl.subject) subjEl.value = tpl.subject;
      const tplHtml = plainTextToEditorHtml(tpl.body);
      editorEl.innerHTML = editorEl.innerText.trim() ? `${tplHtml}<br><br>${editorEl.innerHTML}` : tplHtml;
      e.target.value = '';
      scheduleDraftSave();
    });

    // Yvy IA Compose & Polish
    const aiBar = document.getElementById('cmp-ai-bar');
    document.getElementById('cmp-ai-toggle')?.addEventListener('click', () => {
      aiBar.classList.toggle('is-open');
      if (aiBar.classList.contains('is-open')) document.getElementById('cmp-ai-prompt')?.focus();
    });

    const runAiCompose = () => {
      const btn = document.getElementById('cmp-ai-gen-btn');
      const promptVal = document.getElementById('cmp-ai-prompt')?.value.trim();
      const tone = document.getElementById('cmp-ai-tone')?.value || 'profesional';
      if (!promptVal) return toast('Contale a Yvy qué querés redactar', 'err');
      withLoading(
        btn,
        async () => {
          const subjEl = document.getElementById('cmp-subject');
          const res = await api('/api/mail/ai', {
            method: 'POST',
            timeoutMs: 35000,
            body: { mode: 'compose', tone, instructions: promptVal, subject: subjEl?.value || '' },
          });
          if (res?.subject && subjEl && !subjEl.value.trim()) subjEl.value = res.subject;
          if (res?.text) {
            editorEl.innerHTML = plainTextToEditorHtml(res.text);
            aiBar.classList.remove('is-open');
            scheduleDraftSave();
            toast('Correo redactado con Yvy');
          }
        },
        'Generando…'
      );
    };
    document.getElementById('cmp-ai-gen-btn')?.addEventListener('click', runAiCompose);
    document.getElementById('cmp-ai-prompt')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runAiCompose();
      }
    });

    document.getElementById('cmp-ai-polish')?.addEventListener('click', () => {
      const btn = document.getElementById('cmp-ai-polish');
      const plain = (editorEl.innerText || '').trim();
      if (!plain) return toast('Escribí primero un borrador para mejorarlo', 'err');
      withLoading(
        btn,
        async () => {
          const res = await api('/api/mail/ai', {
            method: 'POST',
            timeoutMs: 35000,
            body: {
              mode: 'polish',
              tone: document.getElementById('cmp-ai-tone')?.value || 'profesional',
              subject: document.getElementById('cmp-subject')?.value || '',
              text: plain,
            },
          });
          if (res?.text) {
            editorEl.innerHTML = plainTextToEditorHtml(res.text);
            scheduleDraftSave();
            toast('Borrador mejorado con Yvy');
          }
        },
        'Mejorando…'
      );
    });

    // Editor / Preview tabs
    backdrop.querySelectorAll('[data-cmp-tab]').forEach((tabBtn) => {
      tabBtn.onclick = () => {
        const mode = tabBtn.dataset.cmpTab;
        backdrop.querySelectorAll('[data-cmp-tab]').forEach((b) => b.classList.toggle('active', b === tabBtn));
        if (mode === 'preview') {
          editorWrap.style.display = 'none';
          document.getElementById('cmp-fmt-bar').style.display = 'none';
          previewWrap.classList.add('is-open');
          refreshLivePreview();
        } else {
          previewWrap.classList.remove('is-open');
          editorWrap.style.display = 'block';
          document.getElementById('cmp-fmt-bar').style.display = 'flex';
        }
      };
    });

    // Window controls (Minimize / Maximize / Close / Discard)
    const closeComposer = () => {
      clearTimeout(draftTimer);
      backdrop.remove();
    };

    document.getElementById('cmp-min-btn').onclick = (e) => {
      e.stopPropagation();
      backdrop.classList.toggle('is-minimized');
    };
    document.getElementById('cmp-head-bar').onclick = (e) => {
      if (backdrop.classList.contains('is-minimized') && !e.target.closest('button')) {
        backdrop.classList.remove('is-minimized');
      }
    };
    document.getElementById('cmp-max-btn').onclick = (e) => {
      e.stopPropagation();
      backdrop.classList.remove('is-minimized');
      winEl.classList.toggle('is-maximized');
    };
    document.getElementById('cmp-close-btn').onclick = (e) => {
      e.stopPropagation();
      closeComposer();
    };
    document.getElementById('cmp-discard-btn').onclick = () => {
      if (editorEl.innerText.trim() && !confirm('¿Descartar este borrador?')) return;
      if (isFreshNew) localStorage.removeItem(DRAFT_STORAGE_KEY);
      closeComposer();
      toast('Borrador descartado');
    };

    // Send logic
    const doSend = () => {
      const sendBtn = document.getElementById('cmp-send-btn');
      const toStr = toField.getString();
      const ccStr = ccField.getString();
      const bccStr = bccField.getString();
      const subject = document.getElementById('cmp-subject').value.trim();
      const plainRaw = (editorEl.innerText || '').trim();

      if (!toStr) return toast('Agregá al menos un destinatario en "Para"', 'err');
      if (toField.hasInvalid() || ccField.hasInvalid() || bccField.hasInvalid()) {
        return toast('Revisá las direcciones marcadas en rojo', 'err');
      }
      if (!subject) return toast('El asunto es obligatorio', 'err');
      if (!plainRaw && !attachments.length) return toast('Escribí un mensaje o adjuntá un archivo', 'err');

      const sender = getSenderInfo();
      const includeSig = Boolean(document.getElementById('cmp-include-sig')?.checked);
      const branded = Boolean(document.getElementById('cmp-branded')?.checked);
      const noReply = sender.accId === CF_ACCOUNT_ID && isNoReplyLocal(sender.local);
      const effSig = getEffectiveSignature(sender);
      let finalText = appendSignatureIfNeeded(plainRaw, includeSig, effSig);
      if (noReply) {
        finalText += `\n\n[No responder a este correo automático. Consultas: atencion@${cfDomain} / soporte@${cfDomain}]`;
      }
      const finalHtml = buildBrandedEmailHtml({
        bodyHtml: editorEl.innerHTML,
        signatureText: effSig,
        includeSig,
        branded,
        senderName: sender.name,
        senderEmail: sender.email,
        isNoReply: noReply,
        domain: cfDomain,
      });

      const payload = {
        account_id: sender.accId,
        to: toStr,
        ...(ccStr ? { cc: ccStr } : {}),
        ...(bccStr ? { bcc: bccStr } : {}),
        subject,
        text: finalText,
        html: finalHtml,
        ...(attachments.length ? { attachments } : {}),
        threadId: sender.accId === CF_ACCOUNT_ID ? null : replyTo?.threadId || null,
        inReplyTo: replyTo?.messageIdHeader || null,
      };
      if (sender.accId === CF_ACCOUNT_ID) {
        payload.fromLocalPart = sender.local;
        payload.fromName = sender.name;
        const rt = (document.getElementById('cmp-cf-replyto')?.value || '').trim();
        if (rt) payload.replyTo = rt;
      }

      withLoading(
        sendBtn,
        async () => {
          const res = await api('/api/mail/send', { method: 'POST', timeoutMs: 45000, body: payload });
          if (isFreshNew) localStorage.removeItem(DRAFT_STORAGE_KEY);
          invalidateApiCache('/api/mail');
          closeComposer();
          toast(sender.accId === CF_ACCOUNT_ID && res?.from ? `Enviado desde ${res.from}` : 'Correo enviado');
          loadMessages(false);
        },
        'Enviando…'
      );
    };

    document.getElementById('cmp-send-btn').onclick = doSend;
    winEl.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        doSend();
      } else if (e.key === 'Escape' && !backdrop.classList.contains('is-minimized')) {
        backdrop.classList.add('is-minimized');
      }
    });

    // Focus appropriate field
    if (!defaultTo) document.getElementById('cmp-to-input')?.focus();
    else if (!defaultSubject) document.getElementById('cmp-subject')?.focus();
    else editorEl.focus();
  }

  function openScheduleFromMailModal(message) {
    const arNow = getArgentinaNow();
    const tomorrow = new Date(Date.now() + 86400000);
    const defaultDate = tomorrow.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }) || arNow.dateIso;

    openModal({
      title: 'Agendar evento desde correo',
      body: `
        <div class="os-field">
          <label>Título del evento *</label>
          <input type="text" class="os-input" id="mcal-title" value="${esc(message.subject || 'Reunión')}">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div class="os-field">
            <label>Fecha *</label>
            <input type="date" class="os-input" id="mcal-date" value="${esc(defaultDate)}">
          </div>
          <div class="os-field">
            <label>Hora (Argentina)</label>
            <input type="time" class="os-input" id="mcal-time" value="10:00">
          </div>
        </div>
        <div class="os-field">
          <label>Notas / Contexto</label>
          <textarea class="os-textarea" id="mcal-desc" rows="4">Correo de: ${esc(message.from)}&#10;Asunto: ${esc(message.subject)}&#10;&#10;${esc((message.snippet || '').slice(0, 400))}</textarea>
        </div>
      `,
      confirmText: 'Crear en Calendario',
      onConfirm: async () => {
        const title = document.getElementById('mcal-title')?.value.trim();
        const date = document.getElementById('mcal-date')?.value;
        const time = document.getElementById('mcal-time')?.value || '10:00';
        const description = document.getElementById('mcal-desc')?.value.trim() || '';
        if (!title || !date) {
          toast('Título y fecha son obligatorios', 'err');
          return false;
        }
        const startAt = `${date}T${time}:00-03:00`;
        const endDate = new Date(new Date(startAt).getTime() + 60 * 60000);
        await api('/api/calendar/events', {
          method: 'POST',
          body: {
            title,
            description,
            start_at: startAt,
            end_at: endDate.toISOString(),
            all_day: false,
            color: '#c8f31d',
          },
        });
        invalidateApiCache('/api/calendar');
        toast('Evento agendado en tu Calendario');
        return true;
      },
    });
  }

  const selectedKeys = new Set();
  let lastSelectedIndex = -1;

  function msgKey(accountId, id) {
    return `${accountId}:${id}`;
  }

  function renderEmptyReader() {
    const reader = document.getElementById('mail-reader-pane');
    if (!reader) return;
    const unreadInView = messagesCache.filter((m) => m.unread).length;
    reader.innerHTML = `
      <div class="mail-empty-stage">
        <div class="mail-empty-icon">${icon('mail', 26)}</div>
        <div>
          <h3 style="margin:0 0 6px;font-size:17px;font-weight:700;color:var(--os-text);">Workspace Mail</h3>
          <p style="margin:0;font-size:13px;color:var(--os-text-3);max-width:380px;line-height:1.5;">
            Seleccioná un correo para leerlo, resumirlo con Yvy IA o convertirlo en tarea, nota o evento de calendario.
            ${unreadInView ? `<br><strong style="color:var(--os-accent);">${unreadInView} sin leer</strong> en esta vista.` : ''}
          </p>
        </div>
        <div class="mail-shortcuts-grid">
          <div class="mail-shortcut-pill"><span>Redactar</span><kbd>C</kbd></div>
          <div class="mail-shortcut-pill"><span>Buscar</span><kbd>/</kbd></div>
          <div class="mail-shortcut-pill"><span>Navegar</span><kbd>J / K</kbd></div>
          <div class="mail-shortcut-pill"><span>Responder</span><kbd>R</kbd></div>
          <div class="mail-shortcut-pill"><span>Archivar</span><kbd>E</kbd></div>
          <div class="mail-shortcut-pill"><span>Destacar</span><kbd>S</kbd></div>
        </div>
      </div>
    `;
  }

  function applyLocalMailMutation(items, action) {
    const keySet = new Set(items.map((x) => msgKey(x.account_id || x.accountId, x.id)));

    if (action === 'archive' || action === 'trash' || action === 'untrash' || action === 'spam') {
      messagesCache = messagesCache.filter((m) => !keySet.has(msgKey(m.accountId, m.id)));
      for (const k of keySet) selectedKeys.delete(k);
      if (activeMsg && keySet.has(msgKey(activeMsg.accountId, activeMsg.id))) {
        activeMsg = null;
        renderEmptyReader();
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

    updateRailBadges();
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
      await api('/api/mail/modify', { method: 'POST', body: { items, action } });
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

  function updateRailBadges() {
    const unreadBadge = document.getElementById('rail-inbox-unread');
    if (unreadBadge && selectedFolder === 'INBOX') {
      const cnt = messagesCache.filter((m) => m.unread).length;
      unreadBadge.textContent = cnt > 0 ? String(cnt) : '';
      unreadBadge.style.display = cnt > 0 ? 'inline-block' : 'none';
    }
  }

  function renderBulkBar() {
    const bar = document.getElementById('mail-bulk-bar');
    if (!bar) return;

    const visible = getFilteredMessages();
    const validKeys = new Set(visible.map((m) => msgKey(m.accountId, m.id)));
    for (const k of Array.from(selectedKeys)) {
      if (!validKeys.has(k)) selectedKeys.delete(k);
    }

    const total = visible.length;
    const count = selectedKeys.size;
    const allSelected = total > 0 && count === total;
    bar.classList.toggle('has-selection', count > 0);

    bar.innerHTML = `
      <label class="mail-select-all-label">
        <input type="checkbox" class="mail-check" id="mail-select-all" ${allSelected ? 'checked' : ''} ${total === 0 ? 'disabled' : ''}>
        <span>${count > 0 ? `${count} seleccionado${count > 1 ? 's' : ''}` : `${total} correo${total === 1 ? '' : 's'}`}</span>
      </label>
      ${
        count > 0
          ? `<div class="mail-bulk-actions">
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="mark_read" title="Marcar como leído">${icon('checkSquare', 13)}</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="mark_unread" title="Marcar como no leído">${icon('mail', 13)}</button>
               <button type="button" class="os-btn os-btn-sm" data-bulk-act="star" title="Destacar">${icon('star', 13)}</button>
               ${
                 selectedFolder === 'TRASH'
                   ? `<button type="button" class="os-btn os-btn-accent os-btn-sm" data-bulk-act="untrash" title="Restaurar">${icon('undo', 13)} Restaurar</button>`
                   : `<button type="button" class="os-btn os-btn-sm" data-bulk-act="archive" title="Archivar">${icon('archive', 13)}</button>
                      <button type="button" class="os-btn os-btn-sm" data-bulk-act="spam" title="Spam">${icon('info', 13)}</button>
                      <button type="button" class="os-btn os-btn-danger os-btn-sm" data-bulk-act="trash" title="Papelera">${icon('trash', 13)}</button>`
               }
               <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="mail-bulk-clear" title="Quitar selección">×</button>
             </div>`
          : `<div style="display:flex;align-items:center;gap:6px;">
               <button type="button" class="os-chip ${filterUnreadOnly ? 'active' : ''}" id="btn-filter-unread" style="font-size:11px;padding:2px 8px;">No leídos</button>
             </div>`
      }
    `;

    const selAll = document.getElementById('mail-select-all');
    if (selAll) {
      selAll.indeterminate = count > 0 && count < total;
      selAll.onchange = () => {
        if (selAll.checked) {
          visible.forEach((m) => selectedKeys.add(msgKey(m.accountId, m.id)));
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

    document.getElementById('btn-filter-unread')?.addEventListener('click', () => {
      filterUnreadOnly = !filterUnreadOnly;
      renderMessagesList();
    });

    const labels = {
      mark_read: 'marcado(s) como leído',
      mark_unread: 'marcado(s) como no leído',
      star: 'destacado(s)',
      archive: 'archivado(s)',
      spam: 'movido(s) a Spam',
      trash: 'movido(s) a papelera',
      untrash: 'restaurado(s)',
    };
    bar.querySelectorAll('[data-bulk-act]').forEach((btn) => {
      btn.onclick = () => bulkModify(btn.dataset.bulkAct, labels[btn.dataset.bulkAct] || 'actualizado(s)');
    });
  }

  function renderMessagesList() {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    renderBulkBar();
    const visible = getFilteredMessages();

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

    if (!visible.length) {
      listEl.innerHTML =
        errorsHtml ||
        `<div style="padding:32px 20px;color:var(--os-text-3);font-size:13px;text-align:center;">
          ${filterUnreadOnly ? 'No tenés correos sin leer en esta vista.' : 'No hay correos en esta vista.'}
        </div>`;
      return;
    }

    listEl.innerHTML =
      errorsHtml +
      visible
        .map((m, idx) => {
          const k = msgKey(m.accountId, m.id);
          const isSel = selectedKeys.has(k);
          const displayParty = selectedFolder === 'SENT' ? `Para: ${shortSender(m.to)}` : shortSender(m.from);
          const pillClass =
            m.accountId === CF_ACCOUNT_ID
              ? 'os-pill--accent'
              : m.accountLabel === 'Empresa'
                ? 'os-pill--purple'
                : 'os-pill--blue';
          return `
          <div class="mail-row ${m.unread ? 'unread' : ''} ${activeMsg?.id === m.id ? 'active' : ''} ${isSel ? 'is-selected' : ''}" data-mail-id="${esc(m.id)}" data-mail-acc="${esc(m.accountId)}" data-mail-idx="${idx}">
            <div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding-top:2px;">
              <input type="checkbox" class="mail-check" data-row-check="${esc(k)}" data-row-idx="${idx}" ${isSel ? 'checked' : ''} aria-label="Seleccionar correo">
              <button type="button" class="os-icon-action ${m.starred ? 'is-active' : ''}" data-row-star="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" data-starred="${m.starred ? '1' : '0'}" title="Destacar" style="width:22px;height:22px;">
                ${m.starred ? icon('starFilled', 12) : icon('star', 12)}
              </button>
            </div>
            <div class="mail-avatar" style="${avatarStyle(displayParty)}">${esc(initialsFrom(displayParty))}</div>
            <div class="mail-row-content">
              <div class="mail-row-top">
                <span class="mail-row-from" style="display:inline-flex;align-items:center;gap:6px;">
                  ${m.unread ? '<span class="mail-unread-dot"></span>' : ''}
                  <span>${esc(displayParty)}</span>
                </span>
                <span style="font-size:11px;color:var(--os-text-3);flex-shrink:0;">${shortDate(m.internalDate)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
                <span class="os-pill ${pillClass}" style="font-size:10px;padding:1px 6px;">${esc(m.accountLabel)}</span>
                <span class="mail-row-subject">${esc(m.subject)}</span>
              </div>
              <div class="mail-row-snippet">${esc(m.snippet)}</div>
            </div>
            <div class="mail-row-hover-actions">
              <button type="button" class="os-icon-action" data-row-read="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" data-unread="${m.unread ? '1' : '0'}" title="${m.unread ? 'Marcar como leído' : 'Marcar como no leído'}" style="width:26px;height:26px;">${m.unread ? icon('checkSquare', 13) : icon('mail', 13)}</button>
              ${
                selectedFolder === 'TRASH'
                  ? `<button type="button" class="os-icon-action" data-row-untrash="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" title="Restaurar" style="width:26px;height:26px;">${icon('undo', 13)}</button>`
                  : `<button type="button" class="os-icon-action" data-row-archive="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" title="Archivar" style="width:26px;height:26px;">${icon('archive', 13)}</button>
                     <button type="button" class="os-icon-action is-danger" data-row-trash="${esc(m.id)}" data-row-acc="${esc(m.accountId)}" title="Papelera" style="width:26px;height:26px;">${icon('trash', 13)}</button>`
              }
            </div>
          </div>`;
        })
        .join('') +
      (hasMoreMail
        ? `<div style="padding:12px;text-align:center;">
             <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-mail-load-more" style="width:100%;">Cargar más correos (${messagesCache.length} cargados)</button>
           </div>`
        : `<div style="padding:12px;text-align:center;font-size:11.5px;color:var(--os-text-3);">Fin del historial (${visible.length} correos)</div>`);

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
            const m = visible[i];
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
    listEl.querySelectorAll('[data-row-untrash]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        quickModify(btn.dataset.rowAcc, btn.dataset.rowUntrash, 'untrash', 'Correo restaurado');
      };
    });

    document.getElementById('btn-mail-load-more')?.addEventListener('click', () => loadMessages(true));
  }

  async function loadMessages(append = false, { silent = false } = {}) {
    const listEl = document.getElementById('mail-list-scroll');
    if (!listEl) return;

    if (!accounts.length && !cfEmailAccount?.configured) {
      listEl.innerHTML = `<div style="padding:22px;color:var(--os-text-3);font-size:13px;">Conectá tus cuentas de correo para empezar.</div>`;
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
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Cargando más…';
      }
    }

    try {
      const qs = new URLSearchParams({
        account_id: selectedAccountId,
        folder: selectedFolder,
        q: searchQuery,
        max: '24',
      });
      if (selectedSector) {
        qs.set('sector', selectedSector);
      }
      if (append && Object.keys(nextPageTokens).length) {
        qs.set('page_tokens', JSON.stringify(nextPageTokens));
      }
      const data = await api(`/api/mail/messages?${qs.toString()}`, silent ? { silent: true, cache: false } : {});
      if (!isViewActive(viewToken)) return;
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

      updateRailBadges();
      renderMessagesList();
    } catch (err) {
      if (!silent && isViewActive(viewToken)) {
        listEl.innerHTML = `<div style="padding:20px;color:#ff8a8a;font-size:13px;">${esc(err.message)}</div>`;
      }
    }
  }

  async function openMessage(accountId, messageId) {
    if (!isViewActive(viewToken)) return;
    const reader = document.getElementById('mail-reader-pane');
    if (!reader) return;
    reader.innerHTML = `<div style="padding:28px;color:var(--os-text-3);">Cargando mensaje…</div>`;

    try {
      const { message } = await api(
        `/api/mail/message?account_id=${encodeURIComponent(accountId)}&id=${encodeURIComponent(messageId)}`
      );
      if (!isViewActive(viewToken)) return;
      activeMsg = message;

      // Update cached unread state immediately
      for (const m of messagesCache) {
        if (m.accountId === message.accountId && m.id === message.id) m.unread = false;
      }
      updateRailBadges();

      document.querySelectorAll('.mail-row').forEach((r) => {
        const isMe = r.dataset.mailId === message.id;
        r.classList.toggle('active', isMe);
        if (isMe) {
          r.classList.remove('unread');
          r.querySelector('.mail-unread-dot')?.remove();
        }
      });

      document.querySelector('.mail-layout')?.classList.add('mobile-reading');

      const senderName = shortSender(message.from);
      const senderAddr = extractEmailAddr(message.from);
      const pillClass =
        message.accountId === CF_ACCOUNT_ID
          ? 'os-pill--accent'
          : message.accountLabel === 'Empresa'
            ? 'os-pill--purple'
            : 'os-pill--blue';
      const replyTarget =
        message.accountId === CF_ACCOUNT_ID && message.direction !== 'inbound'
          ? message.to || ''
          : message.replyTo || message.from || '';

      reader.innerHTML = `
        <div class="mail-reader-toolbar">
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill mail-mobile-back" id="mr-mobile-back">← Volver</button>
            <div class="os-toolbar-group">
              ${
                selectedFolder === 'TRASH'
                  ? `<button type="button" class="os-icon-action" id="mr-untrash" title="Restaurar">${icon('undo', 15)}</button>`
                  : `<button type="button" class="os-icon-action" id="mr-archive" title="Archivar (E)">${icon('archive', 15)}</button>
                     <button type="button" class="os-icon-action is-danger" id="mr-trash" title="Mover a papelera">${icon('trash', 15)}</button>`
              }
              <button type="button" class="os-icon-action ${message.starred ? 'is-active' : ''}" id="mr-star" title="Destacar (S)">${message.starred ? icon('starFilled', 15) : icon('star', 15)}</button>
              <button type="button" class="os-icon-action" id="mr-unread" title="Marcar como no leído">${icon('mail', 15)}</button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-forward">${icon('send', 13)} Reenviar</button>
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="mr-reply">${icon('reply', 13)} Responder</button>
          </div>
        </div>
        <div class="mail-reader-head">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span class="os-pill ${pillClass}">${esc(message.accountLabel)} · ${esc(message.accountEmail)}</span>
            <span style="font-size:12px;color:var(--os-text-3);">${esc(message.date)}</span>
          </div>
          <h2 id="mr-subject" style="margin:8px 0 4px;font-size:19px;font-weight:700;letter-spacing:-0.02em;line-height:1.3;">${esc(message.subject)}</h2>
          <div class="mail-reader-sender-row">
            <div class="mail-reader-sender-info">
              <div class="mail-avatar mail-avatar--lg" style="${avatarStyle(senderName)}">${esc(initialsFrom(senderName))}</div>
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:13.5px;color:var(--os-text);">${esc(senderName)}</strong>
                  ${senderAddr ? `<button type="button" class="mail-copy-email" id="mr-copy-email" title="Copiar dirección">${esc(senderAddr)}</button>` : ''}
                </div>
                <div style="font-size:12px;color:var(--os-text-3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  <strong>Para:</strong> ${esc(message.to)}${message.cc ? ` · <strong>CC:</strong> ${esc(message.cc)}` : ''}
                </div>
              </div>
            </div>
          </div>

          <div class="mail-ws-bar">
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-ai-summary">${icon('sparkles', 13)} Resumir con Yvy</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-ai-reply">${icon('messageSquare', 13)} Borrador IA</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-to-calendar">${icon('calendar', 13)} Agendar</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-to-task">${icon('checkSquare', 13)} Tarea</button>
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-to-note">${icon('fileText', 13)} Nota</button>
            <div style="display:inline-flex;align-items:center;gap:4px;margin-left:auto;">
              <select class="gtask-filter-select" id="mr-trans-lang" title="Idioma destino" style="padding:4px 8px;font-size:11.5px;">
                <option value="es" selected>ES</option>
                <option value="en">EN</option>
                <option value="pt">PT</option>
                <option value="fr">FR</option>
                <option value="it">IT</option>
              </select>
              <button type="button" class="os-btn os-btn-sm os-btn-pill" id="mr-translate">${icon('globe', 13)} Traducir</button>
            </div>
          </div>

          <div id="mr-ai-summary-host"></div>
          <div id="mr-translate-banner" style="display:none;margin-top:10px;padding:8px 12px;border-radius:10px;background:rgba(200,243,29,0.1);border:1px solid rgba(200,243,29,0.3);font-size:12px;color:var(--os-text);align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;"></div>
        </div>
        <div class="mail-reader-body" id="mail-reader-body"></div>
        <div class="mail-quick-reply" id="mail-quick-reply">
          <button type="button" class="mail-quick-reply-trigger" id="qr-expand-btn">
            <span>${icon('reply', 14)} Responder rápido a <strong>${esc(shortSender(replyTarget))}</strong>…</span>
            <span style="font-size:11px;opacity:0.75;">Ctrl + Enter</span>
          </button>
        </div>
      `;

      const bodyHost = document.getElementById('mail-reader-body');

      function extractPlainText() {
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
          pre.style.cssText =
            'white-space:pre-wrap;font-family:inherit;font-size:14px;line-height:1.65;margin:0;color:var(--os-text);word-break:break-word;';
          pre.textContent = message.text || message.snippet || '(Correo sin contenido de texto)';
          bodyHost.appendChild(pre);
        }

        if (message.attachments && message.attachments.length) {
          const attBox = document.createElement('div');
          attBox.style.cssText = 'margin-top:14px;display:flex;flex-wrap:wrap;gap:8px;';
          attBox.innerHTML = message.attachments
            .map(
              (a) =>
                `<span class="os-pill">${icon('paperclip', 12)} ${esc(a.filename)} (${Math.max(1, Math.round((a.size || 0) / 1024))} KB)</span>`
            )
            .join('');
          bodyHost.appendChild(attBox);
        }
      }

      function expandQuickReply(prefillText = '') {
        const dock = document.getElementById('mail-quick-reply');
        if (!dock) return;
        const cfAlias =
          message.accountId === CF_ACCOUNT_ID && message.accountEmail?.includes('@')
            ? message.accountEmail.split('@')[0]
            : cfEmailAccount?.defaultLocalPart || 'agustinstoppello';

        dock.innerHTML = `
          <div class="mail-quick-reply-box">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--os-text-3);">
              <span>Respondiendo a <strong style="color:var(--os-text-2);">${esc(replyTarget)}</strong> desde <strong style="color:var(--os-accent);">${esc(message.accountEmail)}</strong></span>
              <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="qr-open-full" style="padding:2px 8px;font-size:11px;">Abrir completo</button>
            </div>
            <textarea id="qr-textarea" placeholder="Escribí tu respuesta… (Ctrl + Enter para enviar)">${esc(prefillText)}</textarea>
            <div class="mail-quick-reply-foot">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <select class="gtask-filter-select" id="qr-ai-tone" style="padding:4px 8px;font-size:11.5px;">
                  <option value="profesional">Tono: Profesional</option>
                  <option value="breve">Tono: Breve</option>
                  <option value="cercano">Tono: Cercano</option>
                  <option value="comercial">Tono: Comercial</option>
                </select>
                <button type="button" class="os-btn os-btn-sm os-btn-pill" id="qr-ai-draft">${icon('sparkles', 13)} Sugerir con Yvy</button>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="qr-cancel">Cancelar</button>
                <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="qr-send">${icon('send', 13)} Enviar</button>
              </div>
            </div>
          </div>
        `;

        const ta = document.getElementById('qr-textarea');
        ta?.focus();

        const doSend = () => {
          const btn = document.getElementById('qr-send');
          const raw = ta?.value.trim();
          if (!raw) return toast('Escribí un mensaje antes de enviar', 'err');
          const subj = message.subject.toLowerCase().startsWith('re:') ? message.subject : `Re: ${message.subject}`;
          const finalText = appendSignatureIfNeeded(raw, mailSettings.signatureEnabled);
          withLoading(
            btn,
            async () => {
              const payload = {
                account_id: message.accountId,
                to: replyTarget,
                subject: subj,
                text: finalText,
                threadId: message.accountId === CF_ACCOUNT_ID ? null : message.threadId || null,
                inReplyTo: message.messageIdHeader || null,
              };
              if (message.accountId === CF_ACCOUNT_ID) {
                payload.fromLocalPart = cfAlias;
                payload.fromName = cfEmailAccount?.name || 'Agustín Stoppello';
              }
              await api('/api/mail/send', { method: 'POST', body: payload });
              invalidateApiCache('/api/mail');
              toast('Respuesta enviada');
              dock.innerHTML = `
                <button type="button" class="mail-quick-reply-trigger" id="qr-expand-btn">
                  <span>${icon('reply', 14)} Responder rápido a <strong>${esc(shortSender(replyTarget))}</strong>…</span>
                  <span style="font-size:11px;opacity:0.75;">Ctrl + Enter</span>
                </button>`;
              document.getElementById('qr-expand-btn')?.addEventListener('click', () => expandQuickReply(''));
            },
            'Enviando…'
          );
        };

        ta?.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            doSend();
          }
        });
        document.getElementById('qr-send')?.addEventListener('click', doSend);
        document.getElementById('qr-cancel')?.addEventListener('click', () => {
          dock.innerHTML = `
            <button type="button" class="mail-quick-reply-trigger" id="qr-expand-btn">
              <span>${icon('reply', 14)} Responder rápido a <strong>${esc(shortSender(replyTarget))}</strong>…</span>
              <span style="font-size:11px;opacity:0.75;">Ctrl + Enter</span>
            </button>`;
          document.getElementById('qr-expand-btn')?.addEventListener('click', () => expandQuickReply(''));
        });
        document.getElementById('qr-open-full')?.addEventListener('click', () => {
          openComposeModal({ replyTo: message, initialBody: ta?.value || '' });
        });
        document.getElementById('qr-ai-draft')?.addEventListener('click', () => {
          const btn = document.getElementById('qr-ai-draft');
          const tone = document.getElementById('qr-ai-tone')?.value || 'profesional';
          withLoading(
            btn,
            async () => {
              const res = await api('/api/mail/ai', {
                method: 'POST',
                timeoutMs: 35000,
                body: {
                  mode: 'draft_reply',
                  tone,
                  from: message.from,
                  subject: message.subject,
                  text: extractPlainText(),
                },
              });
              if (res?.text && ta) {
                ta.value = res.text;
                toast('Borrador generado con Yvy');
              }
            },
            'Redactando…'
          );
        });
      }

      renderOriginalBody();

      document.getElementById('qr-expand-btn')?.addEventListener('click', () => expandQuickReply(''));

      document.getElementById('mr-copy-email')?.addEventListener('click', () => {
        navigator.clipboard?.writeText(senderAddr).then(() => toast(`Copiado: ${senderAddr}`));
      });

      document.getElementById('mr-ai-summary')?.addEventListener('click', () => {
        const btn = document.getElementById('mr-ai-summary');
        const host = document.getElementById('mr-ai-summary-host');
        withLoading(
          btn,
          async () => {
            const res = await api('/api/mail/ai', {
              method: 'POST',
              timeoutMs: 35000,
              body: {
                mode: 'summarize',
                from: message.from,
                subject: message.subject,
                text: extractPlainText(),
              },
            });
            if (host && res?.text) {
              host.innerHTML = `
                <div class="mail-ai-card">
                  <div class="mail-ai-card-head">
                    <span>${icon('sparkles', 13)} Resumen ejecutivo · ${esc(res.poweredBy || 'Yvy IA')}</span>
                    <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="mr-ai-sum-close" style="padding:1px 6px;">×</button>
                  </div>
                  <div style="white-space:pre-wrap;">${esc(res.text)}</div>
                </div>`;
              document.getElementById('mr-ai-sum-close')?.addEventListener('click', () => {
                host.innerHTML = '';
              });
            }
          },
          'Resumiendo…'
        );
      });

      document.getElementById('mr-ai-reply')?.addEventListener('click', () => {
        const btn = document.getElementById('mr-ai-reply');
        withLoading(
          btn,
          async () => {
            const res = await api('/api/mail/ai', {
              method: 'POST',
              timeoutMs: 35000,
              body: {
                mode: 'draft_reply',
                tone: 'profesional',
                from: message.from,
                subject: message.subject,
                text: extractPlainText(),
              },
            });
            expandQuickReply(res?.text || '');
            toast('Borrador listo en Respuesta rápida');
          },
          'Generando…'
        );
      });

      document.getElementById('mr-translate')?.addEventListener('click', () => {
        const btn = document.getElementById('mr-translate');
        const targetLang = document.getElementById('mr-trans-lang')?.value || 'es';
        const langNames = { es: 'Español', en: 'Inglés', pt: 'Portugués', fr: 'Francés', it: 'Italiano' };
        withLoading(
          btn,
          async () => {
            try {
              const res = await api('/api/mail/translate', {
                method: 'POST',
                timeoutMs: 35000,
                body: {
                  subject: message.subject || '',
                  text: extractPlainText(),
                  targetLang,
                },
              });
              const subjEl = document.getElementById('mr-subject');
              if (subjEl && res.subject) subjEl.textContent = res.subject;
              const banner = document.getElementById('mr-translate-banner');
              if (banner) {
                banner.style.display = 'flex';
                banner.innerHTML = `
                  <span>${esc(res.poweredBy || 'Yvy · Smart Techs IA')} · Traducido a <strong>${esc(langNames[targetLang] || targetLang)}</strong></span>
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
      });

      document.getElementById('mr-mobile-back')?.addEventListener('click', () => {
        document.querySelector('.mail-layout')?.classList.remove('mobile-reading');
      });
      document.getElementById('mr-reply').onclick = () => openComposeModal({ replyTo: message });
      document.getElementById('mr-forward').onclick = () => openComposeModal({ forwardMsg: message });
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
      document.getElementById('mr-archive')?.addEventListener('click', () =>
        quickModify(message.accountId, message.id, 'archive', 'Correo archivado')
      );
      document.getElementById('mr-trash')?.addEventListener('click', () =>
        quickModify(message.accountId, message.id, 'trash', 'Movido a la papelera')
      );
      document.getElementById('mr-untrash')?.addEventListener('click', () =>
        quickModify(message.accountId, message.id, 'untrash', 'Correo restaurado')
      );
      document.getElementById('mr-to-calendar').onclick = () => openScheduleFromMailModal(message);

      document.getElementById('mr-to-note').onclick = () =>
        withLoading(
          document.getElementById('mr-to-note'),
          async () => {
            const plain = extractPlainText().slice(0, 4000);
            const { page } = await api('/api/workspace/pages', {
              method: 'POST',
              body: {
                title: `Mail: ${message.subject}`,
                icon: 'mail',
                tags: ['Correo', message.accountLabel],
                blocks: [
                  { id: 'm1', type: 'callout', icon: 'info', content: `De: ${message.from} | Para: ${message.to} | Fecha: ${message.date}` },
                  { id: 'm2', type: 'paragraph', content: plain },
                ],
              },
            });
            toast('Guardado como nota en Workspace');
            if (onOpenPage) onOpenPage(page.id);
          },
          'Guardando…'
        );

      document.getElementById('mr-to-task').onclick = () =>
        withLoading(
          document.getElementById('mr-to-task'),
          async () => {
            await api('/api/todos', {
              method: 'POST',
              body: {
                task: `Responder / revisar: ${message.subject}`,
                priority: 'high',
                category: message.accountLabel,
                notes: `De: ${message.from}\nCuenta: ${message.accountEmail}`,
              },
            });
            toast('Tarea creada en tu tablero');
          },
          'Creando…'
        );
    } catch (err) {
      reader.innerHTML = `<div style="padding:28px;color:#ff8a8a;">${esc(err.message)}</div>`;
    }
  }

  function setFolder(folderKey) {
    selectedFolder = folderKey;
    document.querySelectorAll('[data-folder-chip], [data-rail-folder]').forEach((b) => {
      const k = b.dataset.folderChip || b.dataset.railFolder;
      b.classList.toggle('active', k === selectedFolder);
    });
    loadMessages(false);
  }

  function setAccount(accKey) {
    selectedAccountId = accKey;
    selectedSector = '';
    document.querySelectorAll('[data-acc-chip], [data-rail-acc]').forEach((b) => {
      const k = b.dataset.accChip || b.dataset.railAcc;
      b.classList.toggle('active', k === selectedAccountId);
    });
    document.querySelectorAll('[data-rail-sector], [data-sector-chip]').forEach((b) => {
      b.classList.remove('active');
    });
    loadMessages(false);
  }

  function setSector(sectorLocal) {
    if (selectedSector === sectorLocal) {
      selectedSector = '';
    } else {
      selectedAccountId = CF_ACCOUNT_ID;
      selectedSector = sectorLocal;
    }
    document.querySelectorAll('[data-acc-chip], [data-rail-acc]').forEach((b) => {
      const k = b.dataset.accChip || b.dataset.railAcc;
      b.classList.toggle('active', k === selectedAccountId && !selectedSector);
    });
    document.querySelectorAll('[data-rail-sector], [data-sector-chip]').forEach((b) => {
      const k = b.dataset.railSector || b.dataset.sectorChip;
      b.classList.toggle('active', k === selectedSector);
    });
    loadMessages(false);
  }

  function renderShell() {
    if (!isViewActive(viewToken)) return;
    const hasCf = Boolean(cfEmailAccount?.configured);
    if (!accounts.length && !hasCf) {
      container.classList.remove('os-content--flush');
      container.innerHTML = `
        <div style="max-width:640px;margin:20px auto;">
          <div class="os-card" style="padding:28px;">
            <span class="os-pill os-pill--accent">Workspace Mail</span>
            <h2 style="margin:12px 0 8px;font-size:22px;">Conectá tus cuentas de correo</h2>
            <p style="color:var(--os-text-2);margin:0 0 20px;">
              Unificá tus cuentas de Google y tu dominio propio para leer, responder con IA y convertir correos en notas, tareas o eventos.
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

    const totalAccounts = accounts.length + (hasCf ? 1 : 0);

    container.classList.add('os-content--flush');
    container.innerHTML = `
      <div class="mail-layout mail-layout--pro">
        <aside class="mail-rail">
          <button type="button" class="os-btn os-btn-accent os-btn-pill mail-rail-compose" id="rail-compose-btn">
            ${icon('penTool', 14)} Redactar correo
          </button>

          <div class="mail-rail-section">
            <div class="mail-rail-label">Carpetas</div>
            ${FOLDERS.map(
              (f) => `
              <button type="button" class="mail-rail-item ${selectedFolder === f.key ? 'active' : ''}" data-rail-folder="${f.key}">
                <span class="mail-rail-item-left">
                  ${icon(f.icon, 14)}
                  <span class="mail-rail-item-text">${f.label}</span>
                </span>
                ${f.key === 'INBOX' ? `<span class="mail-rail-badge" id="rail-inbox-unread" style="display:none;"></span>` : ''}
              </button>`
            ).join('')}
          </div>

          <div class="mail-rail-section">
            <div class="mail-rail-label">Buzones (${totalAccounts})</div>
            <button type="button" class="mail-rail-item ${selectedAccountId === 'all' ? 'active' : ''}" data-rail-acc="all">
              <span class="mail-rail-item-left">
                <span class="mail-account-dot mail-account-dot--all"></span>
                <span class="mail-rail-item-text">Todas las cuentas</span>
              </span>
            </button>
            ${
              hasCf
                ? `<button type="button" class="mail-rail-item ${selectedAccountId === CF_ACCOUNT_ID ? 'active' : ''}" data-rail-acc="${CF_ACCOUNT_ID}" title="Dominio empresarial *@${esc(cfEmailAccount.domain)}">
                     <span class="mail-rail-item-left">
                       <span class="mail-account-dot mail-account-dot--cf"></span>
                       <span class="mail-rail-item-text">${esc(cfEmailAccount.domain)}</span>
                     </span>
                   </button>`
                : ''
            }
            ${accounts
              .map(
                (a) => `
                <button type="button" class="mail-rail-item ${selectedAccountId === a.id ? 'active' : ''}" data-rail-acc="${esc(a.id)}" title="${esc(a.email)}">
                  <span class="mail-rail-item-left">
                    <span class="mail-account-dot mail-account-dot--google"></span>
                    <span class="mail-rail-item-text">${esc(a.label)}</span>
                  </span>
                </button>`
              )
              .join('')}
          </div>

          ${
            hasCf
              ? `<div class="mail-rail-section">
                   <div class="mail-rail-label">Sectores S.A.S.</div>
                   ${getSasSectors()
                     .map(
                       (s) => `
                       <button type="button" class="mail-rail-item ${selectedSector === s.local ? 'active' : ''}" data-rail-sector="${esc(s.local)}" title="${esc(s.local)}@${esc(cfEmailAccount.domain)}">
                         <span class="mail-rail-item-left">
                           <span class="mail-account-dot ${s.noReply ? '' : 'mail-account-dot--cf'}" style="${s.noReply ? 'background:#fbbf24;' : 'opacity:0.75;'}"></span>
                           <span class="mail-rail-item-text">${esc(s.label)}</span>
                         </span>
                         <span class="mail-rail-sector-addr">${esc(s.local)}@</span>
                       </button>`
                     )
                     .join('')}
                 </div>`
              : ''
          }

          <div class="mail-rail-footer">
            <button type="button" class="mail-rail-item" id="rail-settings-btn">
              <span class="mail-rail-item-left">${icon('sparkles', 14)} <span class="mail-rail-item-text">Firma y plantillas</span></span>
            </button>
            <button type="button" class="mail-rail-item" id="rail-accounts-btn">
              <span class="mail-rail-item-left">${icon('settings', 14)} <span class="mail-rail-item-text">Cuentas</span></span>
            </button>
          </div>
        </aside>

        <div class="mail-list-pane">
          <div class="mail-list-head">
            <div class="gmail-search-wrap">
              ${icon('search', 14)}
              <input type="search" class="gmail-search-input" id="mail-search-inp" value="${esc(searchQuery)}" placeholder="Buscar por asunto, remitente… ( / )">
              ${searchQuery ? `<button type="button" class="mail-search-clear" id="mail-search-clear" title="Limpiar búsqueda">×</button>` : ''}
            </div>

            <div class="mail-mobile-filters">
              <div class="os-chip-row" id="mail-acc-chips">
                <button type="button" class="os-chip ${selectedAccountId === 'all' ? 'active' : ''}" data-acc-chip="all">Todas (${totalAccounts})</button>
                ${
                  hasCf
                    ? `<button type="button" class="os-chip ${selectedAccountId === CF_ACCOUNT_ID ? 'active' : ''}" data-acc-chip="${CF_ACCOUNT_ID}">${esc(cfEmailAccount.domain)}</button>`
                    : ''
                }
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
              ${
                hasCf
                  ? `<div class="os-chip-row" id="mail-sector-chips">
                       ${getSasSectors()
                         .map(
                           (s) =>
                             `<button type="button" class="os-chip ${selectedSector === s.local ? 'active' : ''}" data-sector-chip="${esc(s.local)}">${esc(s.label)}</button>`
                         )
                         .join('')}
                     </div>`
                  : ''
              }
            </div>
          </div>
          <div id="mail-bulk-bar" class="mail-bulk-bar"></div>
          <div id="mail-list-scroll" class="mail-list-scroll"></div>
        </div>

        <div id="mail-reader-pane" class="mail-reader-pane"></div>
      </div>
    `;

    renderEmptyReader();

    document.getElementById('rail-compose-btn')?.addEventListener('click', () => openComposeModal());
    document.getElementById('rail-settings-btn')?.addEventListener('click', openSettingsModal);
    document.getElementById('rail-accounts-btn')?.addEventListener('click', openAccountsModal);

    document.querySelectorAll('[data-rail-folder], [data-folder-chip]').forEach((btn) => {
      btn.onclick = () => setFolder(btn.dataset.railFolder || btn.dataset.folderChip);
    });
    document.querySelectorAll('[data-rail-acc], [data-acc-chip]').forEach((btn) => {
      btn.onclick = () => setAccount(btn.dataset.railAcc || btn.dataset.accChip);
    });
    document.querySelectorAll('[data-rail-sector], [data-sector-chip]').forEach((btn) => {
      btn.onclick = () => setSector(btn.dataset.railSector || btn.dataset.sectorChip);
    });

    const searchInp = document.getElementById('mail-search-inp');
    searchInp.onkeydown = (e) => {
      if (e.key === 'Enter') {
        searchQuery = searchInp.value.trim();
        renderShell();
      }
    };
    document.getElementById('mail-search-clear')?.addEventListener('click', () => {
      searchQuery = '';
      renderShell();
    });

    loadMessages(false);
  }

  document.getElementById('btn-mail-refresh').onclick = () => {
    invalidateApiCache('/api/mail');
    loadMessages(false);
    toast('Bandeja actualizada');
  };
  document.getElementById('btn-mail-settings').onclick = openSettingsModal;
  document.getElementById('btn-mail-accounts').onclick = openAccountsModal;
  document.getElementById('btn-mail-compose').onclick = () => openComposeModal();

  // Keyboard shortcuts for executive speed
  const onMailKeydown = (e) => {
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    const composer = document.getElementById('mail-composer-backdrop');
    if (composer && !composer.classList.contains('is-minimized')) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.toLowerCase();
    if (key === 'c') {
      e.preventDefault();
      openComposeModal();
    } else if (e.key === '/') {
      e.preventDefault();
      document.getElementById('mail-search-inp')?.focus();
    } else if (key === 'j' || key === 'k') {
      const visible = getFilteredMessages();
      if (!visible.length) return;
      e.preventDefault();
      const curIdx = activeMsg ? visible.findIndex((m) => m.id === activeMsg.id) : -1;
      const nextIdx = key === 'j' ? Math.min(visible.length - 1, curIdx + 1) : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
      const target = visible[nextIdx];
      if (target) openMessage(target.accountId, target.id);
    } else if (key === 'r' && activeMsg) {
      e.preventDefault();
      openComposeModal({ replyTo: activeMsg });
    } else if (key === 'e' && activeMsg && selectedFolder !== 'TRASH') {
      e.preventDefault();
      quickModify(activeMsg.accountId, activeMsg.id, 'archive', 'Correo archivado');
    } else if (key === 's' && activeMsg) {
      e.preventDefault();
      quickModify(activeMsg.accountId, activeMsg.id, activeMsg.starred ? 'unstar' : 'star');
    }
  };
  window.addEventListener('keydown', onMailKeydown);

  // Real-time 24/7 inbox auto-sync
  const onExternalMailMod = (e) => {
    if (!isViewActive(viewToken)) return;
    const det = e?.detail;
    if (det && Array.isArray(det.items) && det.action) {
      applyLocalMailMutation(det.items, det.action);
    }
  };
  window.addEventListener('agustinst:mail-modified', onExternalMailMod);

  const mailTimer = setInterval(() => {
    if (!isViewActive(viewToken)) {
      clearInterval(mailTimer);
      return;
    }
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (document.getElementById('os-modal-backdrop')?.classList.contains('open')) return;
    if (!accounts.length && !cfEmailAccount?.configured) return;
    invalidateApiCache('/api/mail');
    loadMessages(false, { silent: true }).catch(() => {});
  }, 30000);

  registerViewCleanup(() => {
    clearInterval(mailTimer);
    document.getElementById('mail-composer-backdrop')?.remove();
    window.removeEventListener('keydown', onMailKeydown);
    window.removeEventListener('agustinst:mail-modified', onExternalMailMod);
  }, viewToken);

  await loadAccountsAndSettings();
  if (!isViewActive(viewToken)) return;
  renderShell();
}
