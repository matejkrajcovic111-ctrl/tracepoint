// Sign-in page. With no accounts on the server it shows the first-time setup (setup code + master account).
import './styles/base.css';
import './styles/login.css';
import { api } from './api';
import { field, h } from './dom';
import { getLang, setLang, t, type Lang } from './i18n';
import { VERSION } from './version';

const root = document.getElementById('login-root')!;

function applyTheme() {
  try { document.documentElement.dataset.theme = localStorage.getItem('tp-theme') === 'light' ? 'light' : 'dark'; } catch { /* storage blocked */ }
}

function langSwitch(rerender: () => void) {
  const btn = (l: Lang, label: string) => h('button', {
    class: `btn sm ${getLang() === l ? '' : 'ghost'}`, type: 'button',
    onclick: () => { setLang(l); rerender(); },
  }, label);
  return h('div', { class: 'lang-switch' }, btn('en', 'English'), btn('sk', 'Slovensky'));
}

function render(setupNeeded: boolean) {
  root.replaceChildren();
  const error = h('div', { class: 'error-text', role: 'alert' });
  const busy = (b: boolean, btn: HTMLButtonElement) => { btn.disabled = b; };
  // A plain sign-in window, like a desktop program's: a title bar, the fields, the button.
  const panel = h('section', { class: 'login-panel' });

  if (setupNeeded) {
    const code = h('input', { class: 'input mono', name: 'code', autocomplete: 'off', required: true, placeholder: 'XXXX-XXXX' });
    const name = h('input', { class: 'input', name: 'name', autocomplete: 'name', required: true });
    const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true });
    const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, t('setup.submit'));
    const form = h('form', {}, field(t('setup.code'), code), field(t('setup.name'), name),
      field(t('login.username'), user), field(t('login.password'), pass), error, submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); busy(true, submit); error.textContent = '';
      try {
        await api.setup({ code: code.value, displayName: name.value, username: user.value, password: pass.value });
        location.href = '/';
      } catch (err) { error.textContent = (err as Error).message; busy(false, submit); }
    });
    panel.append(h('h2', {}, t('setup.title')), h('p', { class: 'lead' }, t('setup.intro')), form);
  } else {
    const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true, autofocus: true });
    const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, t('login.submit'));
    const form = h('form', {}, field(t('login.username'), user), field(t('login.password'), pass), error, submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); busy(true, submit); error.textContent = '';
      try { await api.login(user.value, pass.value); location.href = '/'; } catch (err) { error.textContent = (err as Error).message; busy(false, submit); }
    });
    panel.append(h('h2', {}, t('login.title')), form);
    queueMicrotask(() => user.focus());
  }
  panel.append(langSwitch(() => render(setupNeeded)));
  root.append(h('div', { class: 'login-box' },
    h('header', { class: 'login-title' }, h('img', { src: '/favicon.svg', alt: '' }), 'tracepoint',
      h('span', { class: 'login-version' }, `v${VERSION}`)), panel));
}

applyTheme();
api.session().then((s) => {
  if (s.user) location.href = '/';
  else render(s.setupNeeded);
}).catch(() => render(false));
