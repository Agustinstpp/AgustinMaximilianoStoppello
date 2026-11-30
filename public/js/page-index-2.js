// Mobile nav toggle with hacker decode effect
    const navToggle = document.getElementById('nav-toggle');
    const navLinks = document.getElementById('nav-links');

    if (navToggle && navLinks) {
      const mobileLinks = Array.from(navLinks.querySelectorAll('.nav-link'));
      const navGlyphs = '01<>/{}[]#$%*_+';

      function scrambleNavLinks() {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        mobileLinks.forEach((link) => {
          const target = link.dataset.label || link.textContent.trim();
          link.dataset.label = target;
          let step = 0;
          clearInterval(link._scrambleTimer);
          link._scrambleTimer = setInterval(() => {
            let out = '';
            for (let i = 0; i < target.length; i++) {
              if (i < step || target[i] === ' ') {
                out += target[i];
              } else {
                out += navGlyphs[Math.floor(Math.random() * navGlyphs.length)];
              }
            }
            link.textContent = out;
            step += 0.6;
            if (step >= target.length) {
              clearInterval(link._scrambleTimer);
              link.textContent = target;
            }
          }, 26);
        });
      }

      function closeMobileNav() {
        navLinks.classList.remove('open');
        navToggle.setAttribute('aria-expanded', 'false');
        navToggle.innerHTML = '&#9776;';
      }

      navToggle.addEventListener('click', () => {
        const isOpen = navLinks.classList.toggle('open');
        navToggle.setAttribute('aria-expanded', String(isOpen));
        navToggle.innerHTML = isOpen ? '&times;' : '&#9776;';
        if (isOpen) scrambleNavLinks();
      });

      navLinks.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', closeMobileNav);
      });
    }

    // Interactive Brand Marquee Works
    const BRAND_WORKS = {
      'Club Don Bosco': [
        {
          tag: 'PLATAFORMA WEB · DISEÑO',
          title: 'Plataforma web Club Don Bosco Corrientes',
          description: 'Diseño y desarrollo de la plataforma web del club con gestión institucional, información de disciplinas y experiencia optimizada para socios.'
        }
      ],
      'TCL': [
        {
          tag: 'DISEÑO · CONTENIDO',
          title: '[TÍTULO DEL TRABAJO CON TCL]',
          description: '[COMPLETAR: Describí qué hiciste para TCL, piezas o resultado obtenido.]'
        }
      ],
      'Wampa': [
        {
          tag: 'DISEÑO · MARCA',
          title: '[TÍTULO DEL TRABAJO CON WAMPA]',
          description: '[COMPLETAR: Describí qué hiciste para Wampa y el impacto del trabajo.]'
        }
      ],
      'ZenFit': [
        {
          tag: 'PRODUCTO · UX/UI',
          title: '[TÍTULO DEL TRABAJO CON ZENFIT]',
          description: '[COMPLETAR: Describí qué hiciste para ZenFit.]'
        }
      ],
      'Puma': [
        {
          tag: 'DISEÑO · CONTENIDO',
          title: '[TÍTULO DEL TRABAJO CON PUMA]',
          description: '[COMPLETAR: Describí las piezas o contenido realizado para Puma.]'
        }
      ],
      'Patagonia': [
        {
          tag: 'CONTENIDO · MARCA',
          title: '[TÍTULO DEL TRABAJO CON PATAGONIA]',
          description: '[COMPLETAR: Describí qué hiciste para Patagonia.]'
        }
      ]
    };

    const brandChips = document.querySelectorAll('.brand-chip');
    const brandPanel = document.getElementById('brand-works-panel');
    const brandNameEl = document.getElementById('brand-works-name');
    const brandGridEl = document.getElementById('brand-works-grid');
    const brandCloseBtn = document.getElementById('brand-works-close');
    let activeBrand = null;

    function escapeBrandHtml(text) {
      const div = document.createElement('div');
      div.textContent = text || '';
      return div.innerHTML;
    }

    function setActiveBrand(brand) {
      if (activeBrand === brand) {
        clearActiveBrand();
        return;
      }

      activeBrand = brand;
      brandChips.forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.brand === brand);
      });

      const works = BRAND_WORKS[brand] || [];
      brandNameEl.textContent = brand;
      brandGridEl.innerHTML = works
        .map(
          (w) => `
          <article class="brand-work-item">
            <span class="brand-work-tag">${escapeBrandHtml(w.tag)}</span>
            <h4>${escapeBrandHtml(w.title)}</h4>
            <p>${escapeBrandHtml(w.description)}</p>
            ${w.url ? `<a href="${escapeBrandHtml(w.url)}" target="_blank" rel="noopener noreferrer" class="project-link-hint" style="margin-top:10px;">Ver trabajo &nearr;</a>` : ''}
          </article>`
        )
        .join('');

      brandPanel.classList.add('open');
    }

    // Hydrate BRAND_WORKS dynamically from Cloudflare D1
    fetch('/api/get-brand-works')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data || !Array.isArray(data.works) || data.works.length === 0) return;
        const grouped = {};
        data.works.forEach((w) => {
          if (!grouped[w.brand]) grouped[w.brand] = [];
          grouped[w.brand].push(w);
        });
        Object.keys(grouped).forEach((brand) => {
          BRAND_WORKS[brand] = grouped[brand];
        });
        if (activeBrand) {
          const current = activeBrand;
          activeBrand = null;
          setActiveBrand(current);
        }
      })
      .catch(() => {});

    function clearActiveBrand() {
      activeBrand = null;
      brandChips.forEach((chip) => chip.classList.remove('active'));
      brandPanel.classList.remove('open');
    }

    brandChips.forEach((chip) => {
      chip.addEventListener('click', (e) => {
        if (performance.now() < (window.__suppressBrandClickUntil || 0)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        setActiveBrand(chip.dataset.brand);
      });
    });

    if (brandCloseBtn) {
      brandCloseBtn.addEventListener('click', clearActiveBrand);
    }

    // Touch swipe & pointer drag with inertial momentum for Brands Marquee
    (function initBrandsMarqueeSwipe() {
      const marquee = document.getElementById('brands-marquee');
      const track = document.getElementById('brands-track');
      if (!marquee || !track) return;

      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      marquee.classList.add('is-js-marquee');

      let halfWidth = 0;
      let offset = 0;
      let isDragging = false;
      let activePointerId = null;
      let lastX = 0;
      let lastMoveTime = 0;
      let dragDistance = 0;
      let velocity = 0;
      let isHovered = false;
      let lastFrameTime = performance.now();

      const AUTO_SPEED = prefersReduced ? 0 : -42;

      function measure() {
        const w = track.scrollWidth / 2;
        if (w > 0) halfWidth = w;
      }

      function wrapOffset() {
        if (halfWidth <= 0) return;
        while (offset <= -halfWidth) offset += halfWidth;
        while (offset > 0) offset -= halfWidth;
      }

      function applyTransform() {
        track.style.transform = `translate3d(${offset.toFixed(2)}px, 0, 0)`;
      }

      measure();
      window.addEventListener('resize', measure);
      window.addEventListener('load', measure);

      marquee.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') isHovered = true;
      });
      marquee.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') isHovered = false;
      });

      marquee.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        measure();
        isDragging = true;
        activePointerId = e.pointerId;
        lastX = e.clientX;
        lastMoveTime = performance.now();
        dragDistance = 0;
        velocity = 0;
        marquee.classList.add('is-dragging');
      });

      window.addEventListener('pointermove', (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        const now = performance.now();
        const dx = e.clientX - lastX;
        const dt = Math.max(now - lastMoveTime, 1);
        dragDistance += Math.abs(dx);
        offset += dx;
        wrapOffset();
        applyTransform();

        const instantVel = (dx / dt) * 1000;
        velocity = velocity * 0.45 + instantVel * 0.55;
        lastX = e.clientX;
        lastMoveTime = now;
      });

      function endDrag(e) {
        if (!isDragging || (e && e.pointerId !== activePointerId)) return;
        isDragging = false;
        activePointerId = null;
        marquee.classList.remove('is-dragging');

        if (dragDistance > 6) {
          window.__suppressBrandClickUntil = performance.now() + 220;
          if (performance.now() - lastMoveTime > 90) {
            velocity = 0;
          } else {
            velocity = Math.max(-2400, Math.min(2400, velocity * 1.15));
          }
        } else {
          velocity = 0;
        }
      }

      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);

      marquee.addEventListener(
        'wheel',
        (e) => {
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
          if (!delta) return;
          e.preventDefault();
          measure();
          offset -= delta * 1.2;
          wrapOffset();
          applyTransform();
        },
        { passive: false }
      );

      function tick(now) {
        const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
        lastFrameTime = now;

        if (!isDragging && halfWidth > 0) {
          if (Math.abs(velocity) > 12) {
            offset += velocity * dt;
            velocity *= Math.pow(0.93, dt * 60);
            if (Math.abs(velocity) <= 12) velocity = 0;
          } else if (!isHovered) {
            offset += AUTO_SPEED * dt;
          }
          wrapOffset();
          applyTransform();
        }

        requestAnimationFrame(tick);
      }

      requestAnimationFrame(tick);
    })();

    // Hacker code-typing + decode animation for Hero title
    (function initHeroHackerEffect() {
      const titleEl = document.getElementById('hero-title');
      if (!titleEl) return;

      const fullText = 'Hola, soy Agustín.';
      const accentStart = 10; // "Agustín"
      const accentEnd = 17;
      const glyphs = '01<>/{}[]#$%&*_+=-;:@^~';
      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      function renderFinal() {
        titleEl.innerHTML =
          'Hola, soy <span class="accent">Agustín</span>.<span class="typing-cursor" aria-hidden="true"></span>';
      }

      if (prefersReduced) {
        renderFinal();
        return;
      }

      let isRunning = false;

      function runHackerDecode() {
        if (isRunning) return;
        isRunning = true;

        let revealed = 0;
        let frame = 0;
        const framesPerChar = 3;

        function tick() {
          frame++;
          if (frame % framesPerChar === 0 && revealed < fullText.length) {
            revealed++;
          }

          const scrambleAhead = Math.min(fullText.length, revealed + 3);
          let html = '';

          for (let i = 0; i < scrambleAhead; i++) {
            const ch = fullText[i];
            if (i < revealed) {
              const safeCh = ch === ' ' ? ' ' : ch;
              if (i >= accentStart && i < accentEnd) {
                html += `<span class="accent">${safeCh}</span>`;
              } else {
                html += safeCh;
              }
            } else if (ch === ' ') {
              html += ' ';
            } else {
              const randGlyph = glyphs[Math.floor(Math.random() * glyphs.length)];
              html += `<span class="hacker-glyph">${randGlyph}</span>`;
            }
          }

          html += '<span class="typing-cursor" aria-hidden="true"></span>';
          titleEl.innerHTML = html;

          if (revealed < fullText.length) {
            setTimeout(() => requestAnimationFrame(tick), 28);
          } else {
            renderFinal();
            isRunning = false;
          }
        }

        titleEl.innerHTML = '<span class="typing-cursor" aria-hidden="true"></span>';
        setTimeout(() => requestAnimationFrame(tick), 180);
      }

      runHackerDecode();
      titleEl.style.cursor = 'pointer';
      titleEl.title = 'Click para repetir animación';
      titleEl.addEventListener('click', runHackerDecode);
    })();

    // Trigger manual glitch burst + Matrix code rain overlay on Hero portrait
    (function initHeroPortraitGlitch() {
      const portrait = document.getElementById('hero-portrait');
      if (portrait) {
        portrait.addEventListener('click', () => {
          portrait.classList.remove('glitch-burst');
          void portrait.offsetWidth;
          portrait.classList.add('glitch-burst');
          setTimeout(() => portrait.classList.remove('glitch-burst'), 1100);
        });
      }

      const canvas = document.getElementById('hero-matrix');
      if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ctx = canvas.getContext('2d');
      const w = (canvas.width = 320);
      const h = (canvas.height = 340);
      const fontSize = 12;
      const cols = Math.floor(w / fontSize);
      const drops = Array.from({ length: cols }, () => Math.random() * -24);
      const chars = '01<>/{}[]#$%*=+;:~';

      setInterval(() => {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#c8f31d';
        ctx.font = `600 ${fontSize}px monospace`;
        for (let i = 0; i < drops.length; i++) {
          const ch = chars[Math.floor(Math.random() * chars.length)];
          ctx.fillText(ch, i * fontSize, drops[i] * fontSize);
          if (drops[i] * fontSize > h && Math.random() > 0.94) {
            drops[i] = 0;
          }
          drops[i] += 0.65;
        }
      }, 75);
    })();

    // Native dark event carousels (buttons, dots, and mobile swipe)
    document.querySelectorAll('[data-carousel]').forEach((carousel) => {
      const track = carousel.querySelector('[data-track]');
      const slides = carousel.querySelectorAll('.event-carousel-slide');
      const prevBtn = carousel.querySelector('[data-prev]');
      const nextBtn = carousel.querySelector('[data-next]');
      const counter = carousel.querySelector('[data-counter]');
      const dotsWrap = carousel.querySelector('[data-dots]');
      let index = 0;
      const total = slides.length;

      const dots = Array.from({ length: total }, (_, i) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'event-carousel-dot' + (i === 0 ? ' active' : '');
        dot.setAttribute('aria-label', `Ir a foto ${i + 1}`);
        dot.addEventListener('click', () => goTo(i));
        dotsWrap.appendChild(dot);
        return dot;
      });

      function goTo(nextIndex) {
        carousel.querySelectorAll('video').forEach((v) => v.pause());
        index = (nextIndex + total) % total;
        track.style.transform = `translateX(-${index * 100}%)`;
        if (counter) counter.textContent = `${index + 1} / ${total}`;
        dots.forEach((d, i) => d.classList.toggle('active', i === index));
      }

      prevBtn.addEventListener('click', () => goTo(index - 1));
      nextBtn.addEventListener('click', () => goTo(index + 1));

      let startX = 0;
      carousel.addEventListener('touchstart', (e) => {
        startX = e.touches[0].clientX;
      }, { passive: true });
      carousel.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - startX;
        if (Math.abs(dx) > 40) {
          goTo(dx < 0 ? index + 1 : index - 1);
        }
      }, { passive: true });
    });

    // Spotify music carousel
    document.querySelectorAll('[data-music-carousel]').forEach((wrap) => {
      const track = wrap.querySelector('[data-music-track]');
      const slides = wrap.querySelectorAll('.spotify-carousel-slide');
      const prevBtn = wrap.querySelector('[data-music-prev]');
      const nextBtn = wrap.querySelector('[data-music-next]');
      const counter = wrap.querySelector('[data-music-counter]');
      const dotsWrap = wrap.querySelector('[data-music-dots]');
      let index = 0;
      const total = slides.length;
      if (total < 2) return;

      const dots = Array.from({ length: total }, (_, i) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'spotify-carousel-dot' + (i === 0 ? ' active' : '');
        dot.setAttribute('aria-label', `Ir a canción ${i + 1}`);
        dot.addEventListener('click', () => goTo(i));
        dotsWrap.appendChild(dot);
        return dot;
      });

      function goTo(nextIndex) {
        index = (nextIndex + total) % total;
        track.style.transform = `translateX(-${index * 100}%)`;
        if (counter) counter.textContent = `${index + 1} / ${total}`;
        dots.forEach((d, i) => d.classList.toggle('active', i === index));
      }

      prevBtn.addEventListener('click', () => goTo(index - 1));
      nextBtn.addEventListener('click', () => goTo(index + 1));

      let startX = 0;
      wrap.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
      wrap.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - startX;
        if (Math.abs(dx) > 40) goTo(dx < 0 ? index + 1 : index - 1);
      }, { passive: true });
    });

    // Unified timeline filter (Todo / Experiencia / Educación)
    const tlFilterBtns = document.querySelectorAll('[data-tl-filter]');
    const tlItems = document.querySelectorAll('.timeline-item');
    tlFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.tlFilter;
        tlFilterBtns.forEach((b) => b.classList.toggle('active', b === btn));
        tlItems.forEach((item) => {
          const match = filter === 'all' || item.dataset.tlType === filter;
          item.classList.toggle('hidden', !match);
        });
      });
    });

    // Mobile-only FAQ-style accordion for timeline cards (keeps full view on desktop)
    const mobileTlMq = window.matchMedia('(max-width: 640px)');
    document.querySelectorAll('.timeline-card').forEach((card) => {
      const tagCount = card.querySelectorAll('.timeline-tags .cert-tag').length;
      const hint = document.createElement('div');
      hint.className = 'timeline-expand-hint';
      hint.innerHTML = `<span class="timeline-expand-text">Ver detalles y ${tagCount} aptitudes</span><span class="timeline-expand-icon" aria-hidden="true">+</span>`;
      const desc = card.querySelector('.timeline-desc');
      if (desc) {
        card.insertBefore(hint, desc);
      } else {
        card.appendChild(hint);
      }

      card.addEventListener('click', (e) => {
        if (!mobileTlMq.matches) return;
        if (e.target.closest('a')) return;
        const isOpen = card.classList.toggle('is-open');
        const txt = hint.querySelector('.timeline-expand-text');
        if (txt) {
          txt.textContent = isOpen ? 'Ocultar detalles' : `Ver detalles y ${tagCount} aptitudes`;
        }
      });
    });
