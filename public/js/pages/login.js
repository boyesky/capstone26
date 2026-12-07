import { login, signup } from '../api.js';
import { getSession, renderNav, setSession } from '../session.js';

const statusEl = document.querySelector('#status');
const loginForm = document.querySelector('#login-form');
const loginError = document.querySelector('#login-error');
const loginSubmit = document.querySelector('#login-submit');
const signupForm = document.querySelector('#signup-form');
const signupError = document.querySelector('#signup-error');
const signupSubmit = document.querySelector('#signup-submit');

renderNav();

const existing = getSession();
if (existing) {
  statusEl.textContent = `Currently signed in as ${existing.user.email} (${existing.user.role}).`;
}

function redirectAfterAuth(user) {
  if (user.role === 'organizer') {
    window.location.href = '/organizer';
  } else if (user.role === 'attendee') {
    window.location.href = '/';
  } else {
    window.location.href = '/';
  }
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.textContent = '';
  loginSubmit.disabled = true;
  loginSubmit.textContent = 'Logging in...';

  try {
    const data = new FormData(loginForm);
    const result = await login({
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
    });
    setSession(result);
    redirectAfterAuth(result.user);
  } catch (error) {
    loginError.textContent = error.message;
    loginSubmit.disabled = false;
    loginSubmit.textContent = 'Log in';
  }
});

signupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  signupError.textContent = '';
  signupSubmit.disabled = true;
  signupSubmit.textContent = 'Creating account...';

  try {
    const data = new FormData(signupForm);
    const result = await signup({
      name: String(data.get('name') ?? ''),
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
      role: String(data.get('role') ?? 'attendee'),
      staffSecret: String(data.get('staffSecret') ?? '') || undefined,
    });
    setSession(result);
    redirectAfterAuth(result.user);
  } catch (error) {
    signupError.textContent = error.message;
    signupSubmit.disabled = false;
    signupSubmit.textContent = 'Sign up';
  }
});
