import { clear, el } from '../ui.js';

const statusEl = document.querySelector('#status');
const docsEl = document.querySelector('#api-docs');

// Self-hosted API docs: renders the OpenAPI document served at /openapi.json.
// (The previous CDN-hosted viewer was removed so the site-wide
// Content-Security-Policy can refuse all third-party and inline scripts.)

async function loadDocs() {
  try {
    const response = await fetch('/openapi.json');
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    const spec = await response.json();

    clear(docsEl);
    statusEl.textContent = `${spec.info?.title ?? 'API'} — ${spec.info?.description ?? ''}`;

    for (const [path, methods] of Object.entries(spec.paths ?? {})) {
      const section = el('section', { className: 'tier' }, [
        el('h2', { textContent: path }),
      ]);
      const list = el('ul');
      for (const [method, route] of Object.entries(methods)) {
        const security = route.security ? ' · auth required' : '';
        list.appendChild(
          el('li', {
            textContent: `${method.toUpperCase()} — ${route.summary ?? ''}${security}`,
          }),
        );
      }
      section.appendChild(list);
      docsEl.appendChild(section);
    }
  } catch (error) {
    statusEl.textContent = '';
    docsEl.appendChild(el('p', { className: 'error', role: 'alert', textContent: error.message }));
  }
}

await loadDocs();
