// Blog & Project Community: Google-Only Auth, Anonymous Hacker Avatar, Alias-Only Public Display,
// Likes, Branded Card Share, Threaded Comments & Time Tracking

(function (global) {
  let currentUser = null;
  let currentPost = null;
  let currentTargetType = 'post'; // 'post' | 'project'
  let socialState = { likesCount: 0, likedByMe: false, comments: [] };
  let replyingToId = null;
  let heartbeatTimer = null;
  let lastTickMs = Date.now();

  const KIND_LABELS = {
    duda: 'Duda',
    consulta: 'Consulta',
    feedback: 'Feedback',
    general: 'Comentario',
  };

  function injectStyles() {
    if (document.getElementById('blog-social-styles')) return;
    const style = document.createElement('style');
    style.id = 'blog-social-styles';
    style.textContent = `
      @keyframes bs-scan {
        0% { transform: translateY(-100%); opacity: 0.15; }
        50% { opacity: 0.75; }
        100% { transform: translateY(220%); opacity: 0.15; }
      }
      @keyframes bs-glitch {
        0%, 88%, 100% { transform: translate(0, 0); opacity: 1; }
        91% { transform: translate(-1px, 0.5px); opacity: 0.82; }
        94% { transform: translate(1px, -0.5px); opacity: 0.92; }
        97% { transform: translate(0, 0); opacity: 1; }
      }
      .bs-hacker-avatar {
        width: 28px;
        height: 28px;
        border-radius: 999px;
        background: radial-gradient(circle at 50% 35%, #162112 0%, #090b09 75%);
        border: 1px solid rgba(200, 243, 29, 0.45);
        box-shadow: inset 0 0 8px rgba(200, 243, 29, 0.18);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        position: relative;
        overflow: hidden;
        flex-shrink: 0;
        color: #c8f31d;
      }
      .bs-hacker-avatar::after {
        content: '';
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        height: 8px;
        background: linear-gradient(180deg, transparent, rgba(200, 243, 29, 0.42), transparent);
        animation: bs-scan 2.1s linear infinite;
        pointer-events: none;
      }
      .bs-hacker-avatar svg {
        position: relative;
        z-index: 1;
        animation: bs-glitch 3.4s steps(2, end) infinite;
      }
      .bs-avatar {
        width: 28px;
        height: 28px;
        border-radius: 99px;
        object-fit: cover;
        border: 1px solid rgba(200, 243, 29, 0.4);
        flex-shrink: 0;
      }
      .bs-google-btn { display: inline-flex; align-items: center; gap: 9px; border-radius: 999px; }
      .bs-user-pill {
        display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap;
        padding: 6px 12px; border-radius: 999px; background: var(--surface, #141418);
        border: 1px solid var(--border, rgba(255,255,255,0.1)); font-size: 0.84rem;
      }
      .bs-alias-name { font-weight: 700; color: var(--text, #fff); font-size: 0.92rem; letter-spacing: -0.01em; }
      .bs-alias-pill {
        font-size: 0.75rem; color: #c4b5fd; background: rgba(167, 139, 250, 0.14);
        padding: 2px 8px; border-radius: 99px; font-weight: 600;
      }
      .bs-admin-realname {
        font-size: 0.74rem; color: var(--text-muted, #888); background: rgba(255,255,255,0.06);
        padding: 2px 7px; border-radius: 99px;
      }
      .bs-admin-pill {
        font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em;
        color: #0a0a0a; background: var(--accent, #c8f31d); padding: 2px 8px; border-radius: 99px; font-weight: 800;
      }
      .bs-kind-pill {
        font-size: 0.7rem; padding: 2px 8px; border-radius: 99px;
        background: rgba(255,255,255,0.08); color: var(--text-secondary, #aaa); font-weight: 600;
      }
      .bs-kind--duda { background: rgba(96, 165, 250, 0.16); color: #93c5fd; }
      .bs-kind--consulta { background: rgba(251, 191, 36, 0.16); color: #fcd34d; }
      .bs-kind--feedback { background: rgba(52, 211, 153, 0.16); color: #6ee7b7; }
      .bs-link-btn { background: none; border: none; color: var(--text-muted, #888); font-size: 0.78rem; cursor: pointer; padding: 2px 5px; }
      .bs-link-btn:hover { color: var(--accent, #c8f31d); }
      .bs-action-strip {
        max-width: 74ch; margin-top: 38px; padding-top: 22px; border-top: 1px solid var(--border, rgba(255,255,255,0.1));
        display: flex; align-items: center; flex-wrap: wrap; gap: 10px;
      }
      .bs-pill-btn {
        display: inline-flex; align-items: center; gap: 7px; padding: 8px 16px; border-radius: 999px;
        background: var(--surface, #141418); border: 1px solid var(--border, rgba(255,255,255,0.1));
        color: var(--text-secondary, #aaa); font-family: inherit; font-size: 0.85rem; font-weight: 600;
        cursor: pointer; transition: all 0.18s ease;
      }
      .bs-pill-btn:hover { border-color: var(--border-hover, rgba(255,255,255,0.22)); color: var(--text, #fff); }
      .bs-pill-btn.is-liked { border-color: rgba(200, 243, 29, 0.45); background: rgba(200, 243, 29, 0.12); color: var(--accent, #c8f31d); }
      .bs-comments-box {
        max-width: 74ch; margin-top: 26px; padding: 24px; background: var(--surface, #141418);
        border: 1px solid var(--border, rgba(255,255,255,0.1)); border-radius: 14px;
      }
      .bs-comments-head h3 { margin: 0 0 4px; font-size: 1.15rem; }
      .bs-comments-head p { margin: 0 0 18px; font-size: 0.86rem; color: var(--text-secondary, #aaa); }
      .bs-login-gate {
        padding: 20px; border-radius: 10px; background: rgba(255,255,255,0.03);
        border: 1px dashed var(--border, rgba(255,255,255,0.12)); text-align: center;
      }
      .bs-login-gate p { margin: 0 0 14px; font-size: 0.9rem; color: var(--text-secondary, #aaa); }
      .bs-comment-form { margin-bottom: 20px; padding-bottom: 18px; border-bottom: 1px solid var(--border, rgba(255,255,255,0.1)); }
      .bs-form-top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
      .bs-select, .bs-comment-form textarea, .bs-reply-form textarea, .bs-field input {
        background: var(--bg, #0a0a0a); border: 1px solid var(--border, rgba(255,255,255,0.12));
        border-radius: 8px; color: var(--text, #fff); font-family: inherit; font-size: 0.92rem; padding: 9px 12px; outline: none;
      }
      .bs-comment-form textarea, .bs-reply-form textarea, .bs-field input { width: 100%; box-sizing: border-box; }
      .bs-comment-form textarea:focus, .bs-reply-form textarea:focus, .bs-field input:focus { border-color: var(--accent, #c8f31d); }
      .bs-comments-list { display: flex; flex-direction: column; gap: 12px; margin-top: 14px; }
      .bs-comment {
        padding: 14px 16px; border-radius: 10px; background: rgba(255,255,255,0.025);
        border: 1px solid var(--border, rgba(255,255,255,0.08));
      }
      .bs-comment--admin { border-color: rgba(200, 243, 29, 0.34); background: rgba(200, 243, 29, 0.045); }
      .bs-comment--reply { margin-top: 10px; }
      .bs-replies { margin-left: 18px; padding-left: 14px; border-left: 2px solid var(--border, rgba(255,255,255,0.1)); margin-top: 10px; }
      .bs-comment-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
      .bs-comment-body { font-size: 0.94rem; line-height: 1.62; color: var(--text-secondary, #ccc); white-space: pre-wrap; word-break: break-word; }
      .bs-comment-actions { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
      .bs-act-btn {
        display: inline-flex; align-items: center; gap: 5px; background: transparent;
        border: 1px solid var(--border, rgba(255,255,255,0.1)); border-radius: 99px; padding: 4px 10px;
        color: var(--text-muted, #888); font-size: 0.78rem; cursor: pointer;
      }
      .bs-act-btn:hover { color: var(--text, #fff); border-color: rgba(255,255,255,0.22); }
      .bs-act-btn.is-liked { color: var(--accent, #c8f31d); border-color: rgba(200, 243, 29, 0.45); background: rgba(200, 243, 29, 0.1); }
      .bs-act-danger:hover { color: #ff8a8a; border-color: rgba(255, 92, 92, 0.45); }
      .bs-reply-form { margin-top: 12px; }
      .bs-modal-backdrop {
        position: fixed; inset: 0; background: rgba(0,0,0,0.74); backdrop-filter: blur(4px);
        display: none; align-items: center; justify-content: center; padding: 18px; z-index: 300;
      }
      .bs-modal-backdrop.open { display: flex; }
      .bs-modal {
        width: 100%; max-width: 420px; background: var(--surface, #141418);
        border: 1px solid rgba(255,255,255,0.16); border-radius: 14px; padding: 24px;
      }
      .bs-field { margin-bottom: 12px; }
      .bs-field label { display: block; font-size: 0.8rem; color: var(--text-secondary, #aaa); margin-bottom: 5px; }
    `;
    document.head.appendChild(style);
  }

  function esc(t) {
    const d = document.createElement('div');
    d.textContent = t == null ? '' : String(t);
    return d.innerHTML;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    try {
      const s = String(iso).trim();
      const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? new Date(s.replace(' ', 'T') + 'Z') : new Date(s);
      return d.toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      return String(iso);
    }
  }

  function hackerAvatarHtml() {
    return `<span class="bs-hacker-avatar" title="Usuario anónimo">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m5 15 4-4-4-4"/>
        <path d="M12 17h7"/>
      </svg>
    </span>`;
  }

  async function req(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...opts,
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  function googleIconSvg() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.35 11.1H12v2.9h5.35c-.23 1.48-1.66 4.35-5.35 4.35-3.22 0-5.85-2.67-5.85-5.95s2.63-5.95 5.85-5.95c1.83 0 3.06.78 3.76 1.45l2.56-2.48C16.68 3.88 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.2 0 8.65-3.65 8.65-8.8 0-.59-.07-1.04-.15-1.1z"/></svg>`;
  }

  async function startGoogleLogin() {
    try {
      const returnTo = window.location.pathname + window.location.search;
      const { url } = await req(`/api/blog/auth-url?return_to=${encodeURIComponent(returnTo)}`);
      window.location.href = url;
    } catch (err) {
      alert(err.message || 'No se pudo iniciar sesión con Google.');
    }
  }

  async function logout() {
    await req('/api/blog/logout', { method: 'POST' }).catch(() => {});
    currentUser = null;
    renderAuthBar();
    if (currentPost) renderSocialSection();
  }

  // ─── Time-on-page Heartbeat ─────────────────────────────────────────────────

  function sendHeartbeat(useBeacon = false) {
    if (!currentUser) return;
    const now = Date.now();
    const elapsedSec = Math.min(120, Math.round((now - lastTickMs) / 1000));
    lastTickMs = now;
    if (elapsedSec < 3) return;

    const payload = JSON.stringify({ seconds: elapsedSec });
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/blog/heartbeat', new Blob([payload], { type: 'application/json' }));
    } else {
      fetch('/api/blog/heartbeat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }).catch(() => {});
    }
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    lastTickMs = Date.now();
    heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'visible') sendHeartbeat(false);
    }, 25000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') sendHeartbeat(true);
      else lastTickMs = Date.now();
    });
    window.addEventListener('pagehide', () => sendHeartbeat(true));
  }

  // ─── Profile Completion Modal ───────────────────────────────────────────────

  function openProfileModal(force = false) {
    let modal = document.getElementById('blog-profile-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'blog-profile-modal';
      modal.className = 'bs-modal-backdrop';
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="bs-modal">
        <h3 style="margin:0 0 6px;font-size:1.15rem;">Completá tu perfil</h3>
        <p style="margin:0 0 16px;font-size:0.86rem;color:var(--text-secondary);">
          En público solo se mostrará tu <strong>Tag de Alias</strong> con un avatar anónimo. Tu nombre real queda privado.
        </p>
        <form id="bs-profile-form">
          <div class="bs-field">
            <label for="bs-fullname">Nombre y Apellido * (privado)</label>
            <input type="text" id="bs-fullname" value="${esc(currentUser?.full_name || '')}" placeholder="Ej: Juan Pérez" required>
          </div>
          <div class="bs-field">
            <label for="bs-alias">Tag de Alias * (visible en comentarios)</label>
            <input type="text" id="bs-alias" value="${esc((currentUser?.alias_tag || '').replace(/^@/, ''))}" placeholder="Ej: juan_dev" required>
          </div>
          <div id="bs-profile-err" style="color:#ff8a8a;font-size:0.82rem;min-height:18px;margin-bottom:10px;"></div>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            ${!force ? `<button type="button" class="btn btn-ghost btn-sm" id="bs-profile-cancel">Cancelar</button>` : ''}
            <button type="submit" class="btn btn-accent btn-sm" id="bs-profile-save">Guardar perfil</button>
          </div>
        </form>
      </div>
    `;
    modal.classList.add('open');

    document.getElementById('bs-profile-cancel')?.addEventListener('click', () => modal.classList.remove('open'));
    document.getElementById('bs-profile-form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('bs-profile-save');
      const errEl = document.getElementById('bs-profile-err');
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        const res = await req('/api/blog/profile', {
          method: 'POST',
          body: {
            full_name: document.getElementById('bs-fullname').value.trim(),
            alias_tag: document.getElementById('bs-alias').value.trim(),
          },
        });
        currentUser = res.user;
        modal.classList.remove('open');
        renderAuthBar();
        if (currentPost) renderSocialSection();
      } catch (err) {
        errEl.textContent = err.message;
        btn.disabled = false;
        btn.textContent = 'Guardar perfil';
      }
    };
  }

  // ─── Top Blog Auth Bar ──────────────────────────────────────────────────────

  function renderAuthBar() {
    const bar = document.getElementById('blog-auth-bar');
    if (!bar) return;

    if (!currentUser) {
      bar.innerHTML = `
        <button type="button" class="btn btn-ghost btn-sm bs-google-btn" id="bs-top-login">
          ${googleIconSvg()}
          <span>Iniciar sesión con Google</span>
        </button>
      `;
      document.getElementById('bs-top-login').onclick = startGoogleLogin;
      return;
    }

    bar.innerHTML = `
      <div class="bs-user-pill">
        ${currentUser.is_admin && currentUser.picture ? `<img src="${esc(currentUser.picture)}" class="bs-avatar" alt="">` : hackerAvatarHtml()}
        <span class="bs-alias-pill">${esc(currentUser.alias_tag || '@anonimo')}</span>
        ${currentUser.is_admin ? `<span class="bs-admin-pill">Admin</span>` : ''}
        ${currentUser.is_admin ? `<button type="button" class="bs-link-btn" id="bs-edit-profile" title="Editar perfil">Perfil</button>` : ''}
        <button type="button" class="bs-link-btn" id="bs-top-logout">Salir</button>
      </div>
    `;
    document.getElementById('bs-edit-profile')?.addEventListener('click', () => openProfileModal(false));
    document.getElementById('bs-top-logout').onclick = logout;
  }

  // ─── Comments & Likes UI ────────────────────────────────────────────────────

  function renderCommentCard(c, allComments, isReply = false) {
    const replies = allComments.filter((r) => r.parent_id === c.id);
    const kindLabel = KIND_LABELS[c.kind] || 'Comentario';
    const isAdminAuthor = Boolean(c.author.is_admin);

    const avatarHtml =
      isAdminAuthor && c.author.picture
        ? `<img src="${esc(c.author.picture)}" class="bs-avatar" alt="">`
        : hackerAvatarHtml();

    // Guests show ONLY alias publicly; Admin viewer also sees real_name privately
    const identityHtml = isAdminAuthor
      ? `<strong class="bs-alias-name">${esc(c.author.full_name || 'Agustín Stoppello')}</strong>
         <span class="bs-admin-pill">Admin</span>`
      : `<span class="bs-alias-name">${esc(c.author.alias_tag || '@anonimo')}</span>
         ${c.author.real_name ? `<span class="bs-admin-realname" title="Visible solo para el Administrador">${esc(c.author.real_name)}</span>` : ''}`;

    return `
      <div class="bs-comment ${isReply ? 'bs-comment--reply' : ''} ${isAdminAuthor ? 'bs-comment--admin' : ''}">
        <div class="bs-comment-head">
          <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;">
            ${avatarHtml}
            ${identityHtml}
            ${!isReply && c.kind !== 'general' ? `<span class="bs-kind-pill bs-kind--${esc(c.kind)}">${esc(kindLabel)}</span>` : ''}
          </div>
          <span style="font-size:0.75rem;color:var(--text-muted);">${fmtDate(c.created_at)}</span>
        </div>
        <div class="bs-comment-body">${esc(c.content)}</div>
        <div class="bs-comment-actions">
          <button type="button" class="bs-act-btn ${c.liked_by_me ? 'is-liked' : ''}" data-like-comment="${c.id}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="${c.liked_by_me ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span>${c.likes_count || 0}</span>
          </button>
          ${!isReply ? `<button type="button" class="bs-act-btn" data-reply-comment="${c.id}">Responder</button>` : ''}
          ${c.can_delete ? `<button type="button" class="bs-act-btn bs-act-danger" data-del-comment="${c.id}">Eliminar</button>` : ''}
        </div>
        ${
          replyingToId === c.id
            ? `<form class="bs-reply-form" data-submit-reply="${c.id}">
                 <textarea rows="2" placeholder="${currentUser?.is_admin ? 'Responder como Administrador…' : 'Escribí tu respuesta…'}" required></textarea>
                 <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
                   <button type="button" class="btn btn-ghost btn-sm" id="bs-cancel-reply">Cancelar</button>
                   <button type="submit" class="btn btn-accent btn-sm">Publicar respuesta</button>
                 </div>
               </form>`
            : ''
        }
        ${replies.length ? `<div class="bs-replies">${replies.map((r) => renderCommentCard(r, allComments, true)).join('')}</div>` : ''}
      </div>
    `;
  }

  function renderSocialSection() {
    const root = document.getElementById('blog-social-root');
    if (!root || !currentPost) return;

    const comments = socialState.comments || [];
    const roots = comments.filter((c) => !c.parent_id);
    const isProject = currentTargetType === 'project';

    root.innerHTML = `
      <div class="bs-action-strip">
        <button type="button" class="bs-pill-btn ${socialState.likedByMe ? 'is-liked' : ''}" id="bs-post-like-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="${socialState.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          <span>Me gusta (${socialState.likesCount || 0})</span>
        </button>

        <button type="button" class="bs-pill-btn" id="bs-share-card-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          <span>Compartir tarjeta ${isProject ? 'del proyecto' : 'del blog'}</span>
        </button>

        <button type="button" class="bs-pill-btn" id="bs-copy-link-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          <span>Copiar enlace</span>
        </button>
      </div>

      <section class="bs-comments-box">
        <div class="bs-comments-head">
          <h3>Dudas, consultas y comentarios (${comments.length})</h3>
          <p>${isProject ? 'Dejá tu consulta, feedback o impresión sobre este trabajo.' : 'Dejá tu consulta, feedback o resaltá cualquier frase del artículo para compartirla.'}</p>
        </div>

        ${
          !currentUser
            ? `<div class="bs-login-gate">
                 <p>Iniciá sesión con tu cuenta de Google para comentar con tu alias anónimo o dar Me gusta.</p>
                 <button type="button" class="btn btn-accent bs-google-btn" id="bs-gate-login">
                   ${googleIconSvg()}
                   <span>Continuar con Google</span>
                 </button>
               </div>`
            : `<form id="bs-comment-form" class="bs-comment-form">
                 <div class="bs-form-top">
                   <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                     ${currentUser.is_admin && currentUser.picture ? `<img src="${esc(currentUser.picture)}" class="bs-avatar" alt="">` : hackerAvatarHtml()}
                     <span class="bs-alias-pill">${esc(currentUser.alias_tag || '@anonimo')}</span>
                     ${currentUser.is_admin ? `<span class="bs-admin-pill">Admin</span>` : ''}
                     <button type="button" class="bs-act-btn" id="bs-inline-logout" title="Cerrar sesión">Cerrar sesión</button>
                   </div>
                   <select id="bs-comment-kind" class="bs-select">
                     <option value="duda">Duda</option>
                     <option value="consulta">Consulta</option>
                     <option value="feedback">Retroalimentación</option>
                     <option value="general" selected>Comentario</option>
                   </select>
                 </div>
                 <textarea id="bs-comment-input" rows="3" placeholder="Escribí tu duda, consulta o aporte (sin teléfonos ni correos)…" required></textarea>
                 <div style="display:flex;justify-content:flex-end;margin-top:10px;">
                   <button type="submit" class="btn btn-accent btn-sm" id="bs-comment-submit">Publicar comentario</button>
                 </div>
               </form>`
        }

        <div class="bs-comments-list">
          ${
            roots.length
              ? roots.map((c) => renderCommentCard(c, comments, false)).join('')
              : `<p style="color:var(--text-muted);font-size:0.9rem;margin:12px 0 0;">Sé el primero en dejar una duda o comentario.</p>`
          }
        </div>
      </section>
    `;

    document.getElementById('bs-post-like-btn').onclick = async () => {
      if (!currentUser) return startGoogleLogin();
      try {
        const res = await req('/api/blog/post-like', {
          method: 'POST',
          body: { post_id: currentPost.id, type: currentTargetType },
        });
        socialState.likedByMe = res.liked;
        socialState.likesCount = res.likesCount;
        renderSocialSection();
      } catch (err) {
        alert(err.message);
      }
    };

    document.getElementById('bs-share-card-btn').onclick = () => {
      if (global.openQuoteShareCard) {
        const quoteText = currentPost.summary || currentPost.title;
        global.openQuoteShareCard(quoteText, {
          title: currentPost.title,
          subtitle: isProject ? 'Proyecto · Agustín Stoppello' : `Blog · ${currentPost.author || 'Agustín Stoppello'}`,
          coverUrl: currentPost.cover_url || '',
          url: window.location.href,
          type: currentTargetType,
        });
      }
    };

    document.getElementById('bs-copy-link-btn').onclick = () => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(window.location.href).then(() => {
          const btn = document.getElementById('bs-copy-link-btn');
          if (btn) btn.querySelector('span').textContent = 'Enlace copiado';
        });
      }
    };

    document.getElementById('bs-gate-login')?.addEventListener('click', startGoogleLogin);
    document.getElementById('bs-inline-logout')?.addEventListener('click', logout);

    document.getElementById('bs-comment-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentUser?.needs_profile && !currentUser.is_admin) {
        openProfileModal(true);
        return;
      }
      const btn = document.getElementById('bs-comment-submit');
      const content = document.getElementById('bs-comment-input').value.trim();
      const kind = document.getElementById('bs-comment-kind').value;
      if (!content) return;
      btn.disabled = true;
      btn.textContent = 'Publicando…';
      try {
        await req('/api/blog/comments', {
          method: 'POST',
          body: { post_id: currentPost.id, type: currentTargetType, kind, content },
        });
        await loadPost(currentPost, currentTargetType);
      } catch (err) {
        alert(err.message);
        btn.disabled = false;
        btn.textContent = 'Publicar comentario';
      }
    });

    root.querySelectorAll('[data-like-comment]').forEach((btn) => {
      btn.onclick = async () => {
        if (!currentUser) return startGoogleLogin();
        try {
          await req('/api/blog/comment-like', { method: 'POST', body: { comment_id: Number(btn.dataset.likeComment) } });
          await loadPost(currentPost, currentTargetType);
        } catch (err) {
          alert(err.message);
        }
      };
    });

    root.querySelectorAll('[data-reply-comment]').forEach((btn) => {
      btn.onclick = () => {
        if (!currentUser) return startGoogleLogin();
        replyingToId = Number(btn.dataset.replyComment);
        renderSocialSection();
      };
    });

    document.getElementById('bs-cancel-reply')?.addEventListener('click', () => {
      replyingToId = null;
      renderSocialSection();
    });

    root.querySelectorAll('[data-submit-reply]').forEach((form) => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const parentId = Number(form.dataset.submitReply);
        const content = form.querySelector('textarea').value.trim();
        if (!content) return;
        const sub = form.querySelector('button[type="submit"]');
        sub.disabled = true;
        sub.textContent = 'Publicando…';
        try {
          await req('/api/blog/comments', {
            method: 'POST',
            body: { post_id: currentPost.id, type: currentTargetType, parent_id: parentId, kind: 'general', content },
          });
          replyingToId = null;
          await loadPost(currentPost, currentTargetType);
        } catch (err) {
          alert(err.message);
          sub.disabled = false;
        }
      };
    });

    root.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('¿Eliminar este comentario?')) return;
        try {
          await req(`/api/blog/comments/${btn.dataset.delComment}`, { method: 'DELETE' });
          await loadPost(currentPost, currentTargetType);
        } catch (err) {
          alert(err.message);
        }
      };
    });
  }

  async function loadPost(post, targetType = 'post') {
    injectStyles();
    currentPost = post;
    currentTargetType = targetType === 'project' ? 'project' : 'post';
    try {
      socialState = await req(
        `/api/blog/post-social?post_id=${encodeURIComponent(post.id)}&type=${encodeURIComponent(currentTargetType)}`
      );
    } catch {
      socialState = { likesCount: 0, likedByMe: false, comments: [] };
    }
    renderSocialSection();
  }

  async function init() {
    injectStyles();
    try {
      const data = await req('/api/blog/me');
      currentUser = data.user || null;
    } catch {
      currentUser = null;
    }
    renderAuthBar();
    if (currentUser) {
      startHeartbeat();
      if (currentUser.needs_profile && !currentUser.is_admin) {
        openProfileModal(true);
      }
    }
    if (currentPost) renderSocialSection();
  }

  global.BlogSocial = { init, loadPost };
  document.addEventListener('DOMContentLoaded', init);
})(window);
