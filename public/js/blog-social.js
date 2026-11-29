// Blog Reader Google-Only Auth, Profile (Name + Alias Tag), Likes, Card Share, Comments & Time Tracking

(function (global) {
  let currentUser = null;
  let currentPost = null;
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

  function esc(t) {
    const d = document.createElement('div');
    d.textContent = t == null ? '' : String(t);
    return d.innerHTML;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('es-AR', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return String(iso);
    }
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

  // ─── Profile Completion Modal (Nombre, Apellido + Alias Tag) ────────────────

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
        <h3 style="margin:0 0 6px;font-size:1.15rem;">Completá tu perfil de lector</h3>
        <p style="margin:0 0 16px;font-size:0.86rem;color:var(--text-secondary);">
          Para comentar y dejar dudas en el blog, ingresá tu nombre completo y el tag de alias que quieras usar.
        </p>
        <form id="bs-profile-form">
          <div class="bs-field">
            <label for="bs-fullname">Nombre y Apellido *</label>
            <input type="text" id="bs-fullname" value="${esc(currentUser?.full_name || '')}" placeholder="Ej: Juan Pérez" required>
          </div>
          <div class="bs-field">
            <label for="bs-alias">Tag de Alias * (cualquiera que prefieras)</label>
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
        ${currentUser.picture ? `<img src="${esc(currentUser.picture)}" alt="">` : ''}
        <span class="bs-user-name">${esc(currentUser.full_name)}</span>
        ${currentUser.alias_tag ? `<span class="bs-alias-pill">${esc(currentUser.alias_tag)}</span>` : ''}
        ${currentUser.is_admin ? `<span class="bs-admin-pill">Admin</span>` : ''}
        <button type="button" class="bs-link-btn" id="bs-edit-profile" title="Editar perfil">Perfil</button>
        <button type="button" class="bs-link-btn" id="bs-top-logout">Salir</button>
      </div>
    `;
    document.getElementById('bs-edit-profile').onclick = () => openProfileModal(false);
    document.getElementById('bs-top-logout').onclick = logout;
  }

  // ─── Post Likes, Share Card & Comments Section ──────────────────────────────

  function renderCommentCard(c, allComments, isReply = false) {
    const replies = allComments.filter((r) => r.parent_id === c.id);
    const kindLabel = KIND_LABELS[c.kind] || 'Comentario';

    return `
      <div class="bs-comment ${isReply ? 'bs-comment--reply' : ''} ${c.author.is_admin ? 'bs-comment--admin' : ''}">
        <div class="bs-comment-head">
          <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;">
            ${c.author.picture ? `<img src="${esc(c.author.picture)}" class="bs-avatar" alt="">` : `<span class="bs-avatar-fallback">${esc((c.author.full_name || 'U')[0])}</span>`}
            <strong>${esc(c.author.full_name)}</strong>
            <span class="bs-alias-pill">${esc(c.author.alias_tag)}</span>
            ${c.author.is_admin ? `<span class="bs-admin-pill">Admin</span>` : ''}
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
          ${
            !isReply
              ? `<button type="button" class="bs-act-btn" data-reply-comment="${c.id}">Responder</button>`
              : ''
          }
          ${
            c.can_delete
              ? `<button type="button" class="bs-act-btn bs-act-danger" data-del-comment="${c.id}">Eliminar</button>`
              : ''
          }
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

    root.innerHTML = `
      <div class="bs-action-strip">
        <button type="button" class="bs-pill-btn ${socialState.likedByMe ? 'is-liked' : ''}" id="bs-post-like-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="${socialState.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          <span>Me gusta (${socialState.likesCount || 0})</span>
        </button>

        <button type="button" class="bs-pill-btn" id="bs-share-card-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          <span>Compartir tarjeta del blog</span>
        </button>

        <button type="button" class="bs-pill-btn" id="bs-copy-link-btn">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          <span>Copiar enlace</span>
        </button>
      </div>

      <section class="bs-comments-box">
        <div class="bs-comments-head">
          <h3>Dudas, consultas y comentarios (${comments.length})</h3>
          <p>Dejá tu consulta, feedback o resaltá cualquier frase del artículo para compartirla.</p>
        </div>

        ${
          !currentUser
            ? `<div class="bs-login-gate">
                 <p>Iniciá sesión con tu cuenta de Google para dejar una duda, dar Me gusta o conversar sobre este artículo.</p>
                 <button type="button" class="btn btn-accent bs-google-btn" id="bs-gate-login">
                   ${googleIconSvg()}
                   <span>Continuar con Google</span>
                 </button>
               </div>`
            : `<form id="bs-comment-form" class="bs-comment-form">
                 <div class="bs-form-top">
                   <div style="display:flex;align-items:center;gap:8px;">
                     ${currentUser.picture ? `<img src="${esc(currentUser.picture)}" class="bs-avatar" alt="">` : ''}
                     <strong style="font-size:0.88rem;">${esc(currentUser.full_name)}</strong>
                     <span class="bs-alias-pill">${esc(currentUser.alias_tag || '')}</span>
                     ${currentUser.is_admin ? `<span class="bs-admin-pill">Admin</span>` : ''}
                   </div>
                   <select id="bs-comment-kind" class="bs-select">
                     <option value="duda">Duda</option>
                     <option value="consulta">Consulta</option>
                     <option value="feedback">Retroalimentación</option>
                     <option value="general" selected>Comentario</option>
                   </select>
                 </div>
                 <textarea id="bs-comment-input" rows="3" placeholder="Escribí tu duda, consulta o aporte sobre este artículo…" required></textarea>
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

    // Bind post like
    document.getElementById('bs-post-like-btn').onclick = async () => {
      if (!currentUser) return startGoogleLogin();
      try {
        const res = await req('/api/blog/post-like', { method: 'POST', body: { post_id: currentPost.id } });
        socialState.likedByMe = res.liked;
        socialState.likesCount = res.likesCount;
        renderSocialSection();
      } catch (err) {
        alert(err.message);
      }
    };

    // Bind Share Branded Card (same Spotify-style card as quote-share!)
    document.getElementById('bs-share-card-btn').onclick = () => {
      if (global.openQuoteShareCard) {
        const quoteText = currentPost.summary || currentPost.title;
        global.openQuoteShareCard(quoteText, {
          title: currentPost.title,
          subtitle: `Blog · ${currentPost.author || 'Agustín Stoppello'}`,
          coverUrl: currentPost.cover_url || '',
          url: window.location.href,
          type: 'blog',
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

    // Bind new comment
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
          body: { post_id: currentPost.id, kind, content },
        });
        await loadPost(currentPost);
      } catch (err) {
        alert(err.message);
        btn.disabled = false;
        btn.textContent = 'Publicar comentario';
      }
    });

    // Bind comment likes, replies, deletes
    root.querySelectorAll('[data-like-comment]').forEach((btn) => {
      btn.onclick = async () => {
        if (!currentUser) return startGoogleLogin();
        const cid = Number(btn.dataset.likeComment);
        try {
          await req('/api/blog/comment-like', { method: 'POST', body: { comment_id: cid } });
          await loadPost(currentPost);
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
            body: { post_id: currentPost.id, parent_id: parentId, kind: 'general', content },
          });
          replyingToId = null;
          await loadPost(currentPost);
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
          await loadPost(currentPost);
        } catch (err) {
          alert(err.message);
        }
      };
    });
  }

  async function loadPost(post) {
    currentPost = post;
    try {
      socialState = await req(`/api/blog/post-social?post_id=${encodeURIComponent(post.id)}`);
    } catch {
      socialState = { likesCount: 0, likedByMe: false, comments: [] };
    }
    renderSocialSection();
  }

  async function init() {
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
