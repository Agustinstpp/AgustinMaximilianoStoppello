function esc(t) {
      const d = document.createElement('div');
      d.textContent = t || '';
      return d.innerHTML;
    }

    function escAttr(t) {
      return String(t || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    async function loadProjectDetail() {
      const params = new URLSearchParams(window.location.search);
      const id = params.get('id');
      const root = document.getElementById('project-root');

      if (!id) {
        root.innerHTML = '<h2>Proyecto no especificado</h2><p style="margin-top:12px"><a href="/proyect.html" class="btn btn-accent">Ver todos los proyectos</a></p>';
        return;
      }

      try {
        const res = await fetch(`/api/get-project?id=${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error('Proyecto no encontrado');
        const { project } = await res.json();

        document.title = `${project.title} — agustinst.code`;

        const mediaHtml = project.image_url
          ? `<img src="${escAttr(project.image_url)}" alt="${escAttr(project.title)}">`
          : `<span class="detail-placeholder">[CAPTURA DEL PROYECTO]</span>`;

        const techsHtml = (project.technologies || [])
          .map((t) => `<span class="detail-tech">${esc(t)}</span>`)
          .join('');

        let actionsHtml = '';
        if (project.demo_url) {
          actionsHtml += `<a href="${escAttr(project.demo_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-accent">Probar demo en vivo &nearr;</a>`;
        }
        if (project.project_url && !project.project_url.startsWith('/Proyects/')) {
          actionsHtml += `<a href="${escAttr(project.project_url)}" target="_blank" rel="noopener noreferrer" class="btn ${project.demo_url ? 'btn-ghost' : 'btn-accent'}">Visitar proyecto &nearr;</a>`;
        }
        if (project.github_url) {
          actionsHtml += `<a href="${escAttr(project.github_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost">Ver en GitHub &nearr;</a>`;
        }
        actionsHtml += `<a href="/#contacto" class="btn btn-ghost">Consultar por un proyecto similar</a>`;

        const tocHtml = project.content ? window.renderToc(project.content) : '';
        const hasToc = Boolean(tocHtml);
        const caseStudyHtml = project.content
          ? `<div class="detail-case-study prose-layout${hasToc ? ' has-toc' : ''}">
              <div class="prose-main">
                <div class="quote-hint-chip"><span>&#10022;</span> Seleccioná cualquier frase para compartirla como tarjeta</div>
                <article class="prose" id="project-prose">${window.renderMarkdown(project.content)}</article>
              </div>
              ${hasToc ? `<aside class="prose-aside" id="project-toc">${tocHtml}</aside>` : ''}
            </div>`
          : '';

        root.className = '';
        root.innerHTML = `
          <div class="detail-header">
            ${project.category ? `<span class="detail-category">${esc(project.category)}</span>` : ''}
            <h1 class="detail-title">${esc(project.title)}</h1>
            <p class="detail-desc">${esc(project.description)}</p>
          </div>
          <div class="detail-hero-media">${mediaHtml}</div>
          <div class="detail-meta-bar">
            <div class="detail-techs">${techsHtml || '<span class="detail-tech">Proyecto</span>'}</div>
            <div class="detail-actions">${actionsHtml}</div>
          </div>
          ${caseStudyHtml}
          <div id="blog-social-root"></div>
        `;

        if (hasToc && window.initTocScrollSpy) {
          window.initTocScrollSpy(
            document.getElementById('project-toc'),
            document.getElementById('project-prose'),
            window
          );
        }

        const proseEl = document.getElementById('project-prose');
        if (proseEl && window.initQuoteShare) {
          window.initQuoteShare({
            container: proseEl,
            getMeta: () => ({
              title: project.title,
              subtitle: project.category ? `${project.category} · Agustín Stoppello` : 'Proyecto · Agustín Stoppello',
              coverUrl: project.image_url || '',
              url: window.location.href,
              type: 'project',
            }),
          });
        }

        // Load related projects
        const allRes = await fetch('/api/get-projects');
        if (allRes.ok) {
          const { projects } = await allRes.json();
          const others = (projects || []).filter((p) => String(p.id) !== String(project.id)).slice(0, 3);
          if (others.length) {
            document.getElementById('more-projects-section').style.display = '';
            document.getElementById('more-projects-grid').innerHTML = others
              .map((p) => `
                <a class="project-card" href="/proyecto.html?id=${p.id}">
                  <div class="project-thumb">
                    ${p.image_url
                      ? `<img src="${escAttr(p.image_url)}" alt="${escAttr(p.title)}" loading="lazy">`
                      : `<span class="project-thumb-placeholder">[CAPTURA DEL PROYECTO]</span>`}
                  </div>
                  ${p.category ? `<span class="project-category">${esc(p.category)}</span>` : ''}
                  <h3 class="project-title">${esc(p.title)}</h3>
                  <p class="project-desc">${esc(p.description)}</p>
                  <span class="project-link-hint">Ver proyecto &rarr;</span>
                </a>
              `).join('');
          }
        }
        if (window.BlogSocial) {
          window.BlogSocial.loadPost(
            {
              id: project.id,
              title: project.title,
              summary: project.description || '',
              cover_url: project.image_url || '',
              author: 'Agustín Stoppello',
            },
            'project'
          );
        }
      } catch (err) {
        root.innerHTML = `<h2>No se encontró el proyecto</h2><p style="margin:12px 0 24px;color:var(--text-secondary)">${esc(err.message)}</p><a href="/proyect.html" class="btn btn-accent">Ver todos los proyectos</a>`;
      }
    }

    document.addEventListener('DOMContentLoaded', () => {
      const navToggle = document.getElementById('nav-toggle');
      const navLinks = document.getElementById('nav-links');
      if (navToggle && navLinks) {
        navToggle.addEventListener('click', () => {
          const isOpen = navLinks.classList.toggle('open');
          navToggle.setAttribute('aria-expanded', String(isOpen));
          navToggle.innerHTML = isOpen ? '&times;' : '&#9776;';
        });
      }
      loadProjectDetail();
    });

    window.addEventListener('scroll', () => {
      const bar = document.getElementById('reading-progress');
      if (!bar) return;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      bar.style.width = max > 0 ? `${Math.min(100, (window.scrollY / max) * 100)}%` : '0%';
    }, { passive: true });
