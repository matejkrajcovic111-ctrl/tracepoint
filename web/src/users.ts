// Users dialog (master): list, add, rename, role, activate/deactivate, set password.
import { api, type User } from './api';
import { field, h, modal, toast } from './dom';
import { t } from './i18n';

export async function openUsersDialog(me: User) {
  const tbody = h('tbody');
  const body = h('div', {},
    h('div', { style: 'display:flex;justify-content:flex-end;margin-bottom:10px' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => addUser() }, t('users.add'))),
    h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, t('setup.name')), h('th', {}, t('login.username')), h('th', {}, t('users.role')),
        h('th', {}, t('users.active')), h('th', {}, ''))),
      tbody));

  const refresh = async () => {
    const users = await api.users();
    tbody.replaceChildren(...users.map((u) => {
      const role = h('select', { class: 'input', style: 'height:26px;width:auto', disabled: u.id === me.id },
        h('option', { value: 'worker', selected: u.role === 'worker' }, t('users.role.worker')),
        h('option', { value: 'master', selected: u.role === 'master' }, t('users.role.master')));
      role.addEventListener('change', () => update(u, { role: role.value }));
      const active = h('input', { type: 'checkbox', checked: !!u.active, disabled: u.id === me.id });
      active.addEventListener('change', () => update(u, { active: active.checked }));
      return h('tr', {},
        h('td', {}, u.displayName), h('td', { class: 'mono' }, u.username), h('td', {}, role), h('td', {}, active),
        h('td', { style: 'text-align:right' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => rename(u) }, t('common.rename')), ' ',
          h('button', { class: 'btn sm', type: 'button', onclick: () => setPassword(u) }, t('users.resetPassword'))));
    }));
  };
  const update = async (u: User, b: Parameters<typeof api.updateUser>[1]) => {
    try { await api.updateUser(u.id, b); } catch (err) { toast((err as Error).message, 'error'); }
    refresh();
  };
  const rename = (u: User) => {
    const name = h('input', { class: 'input', value: u.displayName });
    const d = modal({
      title: t('common.rename'), body: field(t('setup.name'), name),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => { await update(u, { displayName: name.value }); d.close(); } }, t('common.save'))],
    });
  };
  const setPassword = (u: User) => {
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: `${t('users.resetPassword')}: ${u.displayName}`, body: h('div', {}, field(t('login.password'), pw), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await api.updateUser(u.id, { password: pw.value }); d.close(); toast(t('users.passwordSet'), 'ok'); } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.save'))],
    });
  };
  const addUser = () => {
    const name = h('input', { class: 'input' });
    const user = h('input', { class: 'input', autocomplete: 'off' });
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    const role = h('select', { class: 'input' }, h('option', { value: 'worker' }, t('users.role.worker')), h('option', { value: 'master' }, t('users.role.master')));
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: t('users.add'),
      body: h('div', {}, field(t('setup.name'), name), field(t('login.username'), user), field(t('login.password'), pw), field(t('users.role'), role), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try {
            await api.createUser({ displayName: name.value, username: user.value, password: pw.value, role: role.value });
            d.close(); refresh();
          } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.create'))],
    });
  };

  modal({ title: t('users.title'), body, wide: true });
  await refresh();
}

export function openChangePassword() {
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const err = h('div', { class: 'error-text' });
  const d = modal({
    title: t('user.changePassword'),
    body: h('div', {}, field(t('user.currentPassword'), cur), field(t('user.newPassword'), pw), err),
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
      h('button', { class: 'btn primary', onclick: async () => {
        try { await api.changePassword(cur.value, pw.value); d.close(); toast(t('user.passwordChanged'), 'ok'); } catch (e) { err.textContent = (e as Error).message; }
      } }, t('common.save'))],
  });
}
