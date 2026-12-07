import { clear, el } from './ui.js';

const TOKEN_KEY = 'ticketing_token';
const USER_KEY = 'ticketing_user';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getSession() {
  const token = getToken();
  const user = getUser();
  return token && user ? { token, user } : null;
}

export function setSession({ token, user }) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function renderNav(headerEl = document.querySelector('.site-header'), onLogout) {
  if (!headerEl) return;
  clear(headerEl);

  const session = getSession();
  const links = [el('a', { href: '/', textContent: 'Events' })];

  if (session?.user?.role === 'attendee') {
    links.push(el('a', { href: '/tickets', textContent: 'My tickets' }));
  }
  if (session?.user?.role === 'organizer') {
    links.push(el('a', { href: '/organizer', textContent: 'Organizer' }));
  }
  if (session?.user?.role === 'staff') {
    links.push(el('a', { href: '/checkin', textContent: 'Staff check-in' }));
  }

  if (session) {
    links.push(
      el('span', {
        className: 'nav-user',
        textContent: `${session.user.email} (${session.user.role})`,
      }),
      el('button', {
        type: 'button',
        className: 'nav-logout',
        textContent: 'Log out',
        onClick: () => {
          clearSession();
          if (onLogout) {
            onLogout();
          } else {
            window.location.href = '/';
          }
        },
      }),
    );
  } else {
    links.push(el('a', { href: '/login', textContent: 'Log in / Sign up' }));
  }

  headerEl.append(
    el('a', { className: 'brand', href: '/', textContent: 'Event Ticketing' }),
    el('nav', { className: 'site-nav', 'aria-label': 'Main navigation' }, links),
  );
}
