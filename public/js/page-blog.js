const navToggle = document.getElementById('nav-toggle');
    const navLinks = document.getElementById('nav-links');
    if (navToggle && navLinks) {
      navToggle.addEventListener('click', () => {
        const isOpen = navLinks.classList.toggle('open');
        navToggle.setAttribute('aria-expanded', String(isOpen));
        navToggle.innerHTML = isOpen ? '&times;' : '&#9776;';
      });
    }

    let postsCache = [];
    let cleanupReaderSpy = null;
    let activePostId = null;

    function esc(t) {
      const d = document.createElement('div');
      d.textContent = t || '';
      return d.innerHTML;
    }

    function openReader(id, pushUrl = true) {
      const post = postsCache.find((p) => String(p.id) === String(id));
      if (!post) return;
      if (cleanupReaderSpy) {
        cleanupReaderSpy();
        cleanupReaderSpy = null;
      }
      activePostId = post.id;

      const rt = window.readingTime(post.content);
      const dateStr = new Date(post.created_at).toLocaleDateString('es-AR', { year: 'numeric', month: 'long', day: 'numeric' });
      document.title = `${post.title} — Blog · agustinst.code`;
      document.getElementById('reader-meta').textContent = `${post.author || 'Agustín Stoppello'} · ${dateStr} · ${rt.mins} min de lectura`;
      document.getElementById('reader-title').textContent = post.title;
      document.getElementById('reader-tags').innerHTML = (post.tags || []).map((t) => `<span class="cert-tag">${esc(t)}</span>`).join('');

      const coverEl = document.getElementById('reader-cover');
      if (post.cover_url) {
        coverEl.style.display = '';
        coverEl.innerHTML = `<img src="${esc(post.cover_url)}" alt="${esc(post.title)}">`;
      } else {
        coverEl.style.display = 'none';
        coverEl.innerHTML = '';
      }

      document.getElementById('reader-tldr').innerHTML = post.summary
        ? `<div class="prose-tldr"><span class="prose-tldr-label">RESUMEN RÁPIDO</span><p>${esc(post.summary)}</p></div>`
        : '';

      const tocHtml = window.renderToc(post.content);
      const hasToc = Boolean(tocHtml);
      const layout = document.getElementById('reader-layout');
      const tocEl = document.getElementById('reader-toc');
      const bodyEl = document.getElementById('reader-body');
      tocEl.innerHTML = tocHtml;
      bodyEl.innerHTML = window.renderMarkdown(post.content);
      if (layout) layout.classList.toggle('has-toc', hasToc);

      document.getElementById('blog-list-view').style.display = 'none';
      document.getElementById('blog-reader-view').classList.add('open');
      const bar = document.getElementById('reading-progress');
      if (bar) {
        bar.style.display = '';
        bar.style.width = '0%';
      }

      if (pushUrl) {
        const nextUrl = `/blog.html?id=${encodeURIComponent(post.id)}`;
        if (window.location.pathname + window.location.search !== nextUrl) {
          history.pushState({ postId: post.id }, '', nextUrl);
        }
      }

      window.scrollTo({ top: 0, behavior: 'instant' });

      if (hasToc && window.initTocScrollSpy) {
        requestAnimationFrame(() => {
          cleanupReaderSpy = window.initTocScrollSpy(tocEl, bodyEl, window);
        });
      }

      if (window.initQuoteShare) {
        window.initQuoteShare({
          container: bodyEl,
          getMeta: () => ({
            title: post.title,
            subtitle: `Blog · ${post.author || 'Agustín Stoppello'}`,
            coverUrl: post.cover_url || '',
            url: window.location.href,
            type: 'blog',
          }),
        });
      }

      if (window.BlogSocial) {
        window.BlogSocial.loadPost(post);
      }
    }

    function closeReader(pushUrl = true) {
      if (cleanupReaderSpy) {
        cleanupReaderSpy();
        cleanupReaderSpy = null;
      }
      activePostId = null;
      document.title = 'Blog — agustinst.code';
      document.getElementById('blog-reader-view').classList.remove('open');
      document.getElementById('blog-list-view').style.display = '';
      const bar = document.getElementById('reading-progress');
      if (bar) {
        bar.style.display = 'none';
        bar.style.width = '0%';
      }
      if (pushUrl && window.location.search) {
        history.pushState({}, '', '/blog.html');
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    function copyPostLink() {
      const url = window.location.href;
      const btn = document.getElementById('reader-share-btn');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
          if (btn) {
            const orig = btn.textContent;
            btn.textContent = '✓ Link copiado';
            setTimeout(() => { btn.textContent = orig; }, 2000);
          }
        }).catch(() => {});
      }
    }

    window.addEventListener('scroll', () => {
      if (!activePostId) return;
      const bar = document.getElementById('reading-progress');
      if (!bar) return;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      bar.style.width = max > 0 ? `${Math.min(100, (window.scrollY / max) * 100)}%` : '0%';
    }, { passive: true });

    window.addEventListener('popstate', () => {
      const id = new URLSearchParams(window.location.search).get('id');
      if (id) {
        openReader(id, false);
      } else if (activePostId) {
        closeReader(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activePostId) closeReader();
    });

    async function loadBlog() {
      const grid = document.getElementById('blog-grid');
      try {
        const res = await fetch('/api/get-posts');
        const data = await res.json();
        postsCache = data.posts || [];
        if (!postsCache.length) {
          grid.innerHTML = `
            <div class="empty-state-card">
              <span class="empty-state-eyebrow">PRÓXIMAMENTE</span>
              <h3>Próximamente nuevos artículos</h3>
              <p>Estoy redactando nuevas notas sobre desarrollo de software, UX/UI y automatización. ¡Volvé pronto!</p>
            </div>`;
          return;
        }
        grid.innerHTML = postsCache.map((p) => {
          const rt = window.readingTime(p.content);
          const dateStr = new Date(p.created_at).toLocaleDateString('es-AR');
          const excerpt = p.summary || (p.content || '').replace(/[#*`>_[\]()]/g, '').slice(0, 150) + '…';
          const tagsHtml = (p.tags || []).map((t) => `<span class="cert-tag">${esc(t)}</span>`).join('');
          return `
            <article class="blog-card" data-open-post="${p.id}">
              ${p.cover_url ? `<div class="blog-cover"><img src="${esc(p.cover_url)}" alt="${esc(p.title)}" loading="lazy"></div>` : ''}
              <div class="blog-meta">
                <span>${esc(p.author || 'Agustín Stoppello')}</span>
                <span>&middot;</span>
                <span>${dateStr}</span>
                <span>&middot;</span>
                <span>${rt.mins} min</span>
              </div>
              <h2 class="blog-title">${esc(p.title)}</h2>
              <p class="blog-excerpt">${esc(excerpt)}</p>
              ${tagsHtml ? `<div class="cert-tags">${tagsHtml}</div>` : ''}
              <span class="project-link-hint">Leer artículo &rarr;</span>
            </article>
          `;
        }).join('');

        grid.querySelectorAll('[data-open-post]').forEach((card) => {
          card.addEventListener('click', () => openReader(card.dataset.openPost));
        });

        // Open directly if URL has ?id=...
        const initialId = new URLSearchParams(window.location.search).get('id');
        if (initialId) {
          openReader(initialId, false);
        }
      } catch {
        grid.innerHTML = '<p style="color:var(--text-secondary);">No se pudieron cargar los artículos.</p>';
      }
    }

    document.addEventListener('DOMContentLoaded', () => {
      document.querySelectorAll('[data-close-reader]').forEach((btn) => {
        btn.addEventListener('click', () => closeReader());
      });
      document.querySelectorAll('[data-copy-link]').forEach((btn) => {
        btn.addEventListener('click', () => copyPostLink());
      });
      loadBlog();
    });
