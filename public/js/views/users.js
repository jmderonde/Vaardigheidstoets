import { $, $$, api, ask, confirmBox, esc, fail, toast } from '../lib.js';
import { go, header, requireLogin, wireLogout } from '../router.js';

/* Gebruikers: extra beheerders en de pool van juryleden (per wedstrijddag worden daaruit juryleden geselecteerd). */
export async function usersView(root) {
  const me = await requireLogin();
  if (!me) return;
  if (me.role !== 'admin') { go('/days', true); return; }
  let data = await api('GET', '/users');
  const reload = async () => { data = await api('GET', '/users'); draw(); };
  const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };

  const table = (list, kind) => (list.length ? `<table><tbody>${list.map((u) => `<tr><td><b>${esc(u.name || '')}</b>${u.id === data.me ? ' <span class="chip">jij</span>' : ''}<div class="hint">${esc(u.email)}${kind === 'jury' ? ` · ${u.days} wedstrijddag${u.days === 1 ? '' : 'en'}` : ''}</div></td>
    <td class="n" style="white-space:nowrap"><button class="btn sm" data-pw="${u.id}" data-mail="${esc(u.email)}">Wachtwoord instellen</button>
     ${u.id !== data.me ? `<button class="btn sm" data-role="${u.id}" data-to="${kind === 'admin' ? 'jury' : 'admin'}">${kind === 'admin' ? 'Maak jurylid' : 'Maak beheerder'}</button> <button class="btn sm dng" data-rm="${u.id}" data-name="${esc(u.name || u.email)}">Verwijderen</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="ink2">Nog niemand.</p>');
  const addForm = (kind, label) => `<form class="fg add" data-kind="${kind}" style="margin-top:12px"><label class="f">Naam<input name="name"></label><label class="f">E-mailadres<input name="email" type="email" required></label>
    <label class="f">Wachtwoord (min. 8 tekens)<input name="password" type="text" autocomplete="off" required></label><div style="align-self:end"><button class="btn pri">${label}</button></div></form>`;

  function draw() {
    const admins = data.users.filter((u) => u.role === 'admin'), jury = data.users.filter((u) => u.role === 'jury');
    root.innerHTML = `${header(me)}<div style="max-width:900px;margin:0 auto">
     <section class="p"><h2><span>Beheerders</span><span class="mono mut">${admins.length}</span></h2>
      <p class="hint" style="margin-top:0">Beheerders maken wedstrijddagen aan, richten ze in en hebben toegang tot alle dagen en de console.</p>${table(admins, 'admin')}${addForm('admin', 'Beheerder toevoegen')}</section>
     <section class="p" style="margin-top:14px"><h2><span>Pool van juryleden</span><span class="mono mut">${jury.length}</span></h2>
      <p class="hint" style="margin-top:0">Maak hier juryleden aan. Per wedstrijddag selecteer je onder <i>Inrichten → Juryleden</i> wie meedoet.</p>${table(jury, 'jury')}${addForm('jury', 'Jurylid toevoegen')}</section></div>`;
    wireLogout(root);
    $$('form.add', root).forEach((f) => (f.onsubmit = act(async (e) => {
      e.preventDefault();
      await api('POST', '/users', { ...Object.fromEntries(new FormData(f)), role: f.dataset.kind });
      toast('Opgeslagen', 'ok'); await reload();
    })));
    $$('[data-pw]', root).forEach((b) => (b.onclick = act(async () => {
      const v = await ask({ title: 'Nieuw wachtwoord', text: esc(b.dataset.mail), fields: [{ name: 'password', label: 'Wachtwoord (minimaal 8 tekens)', required: true, minLength: 8 }] });
      if (!v) return;
      await api('PATCH', `/users/${b.dataset.pw}`, { password: v.password }); toast('Wachtwoord ingesteld', 'ok');
    })));
    $$('[data-role]', root).forEach((b) => (b.onclick = act(async () => {
      if (!(await confirmBox('Rol wijzigen', b.dataset.to === 'admin' ? 'Deze gebruiker wordt beheerder en krijgt toegang tot alle wedstrijddagen.' : 'Deze gebruiker wordt jurylid en verliest beheerrechten.', 'Wijzigen'))) return;
      await api('PATCH', `/users/${b.dataset.role}`, { role: b.dataset.to }); await reload();
    })));
    $$('[data-rm]', root).forEach((b) => (b.onclick = act(async () => {
      if (!(await confirmBox('Gebruiker verwijderen', `${b.dataset.name} kan daarna niet meer inloggen en wordt van alle wedstrijddagen gehaald.`, 'Verwijderen', true))) return;
      await api('DELETE', `/users/${b.dataset.rm}`); await reload();
    })));
  }
  draw();
}
