const navToggle = document.getElementById('nav-toggle');
    const navLinks = document.getElementById('nav-links');
    if (navToggle && navLinks) {
      navToggle.addEventListener('click', () => {
        const isOpen = navLinks.classList.toggle('open');
        navToggle.setAttribute('aria-expanded', String(isOpen));
      });
    }

    document.addEventListener('DOMContentLoaded', async () => {
      try {
        const projects = await window.projectsClient.getProjects(false);
        window.projectsClient.renderProjects(projects, 'all-projects-grid');
      } catch (err) {
        document.getElementById('all-projects-grid').innerHTML =
          '<p style="color: var(--text-secondary);">No se pudieron cargar los proyectos en este momento.</p>';
      }
    });
