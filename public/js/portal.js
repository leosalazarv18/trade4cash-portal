(() => {
  const app = document.getElementById('app');
  let data = null, admin = null;

  // All dynamic content goes through text nodes, so user input is never parsed as HTML.
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
    return el;
  }

  // Same wordmark as the public site header. SVG elements need their own namespace.
  function logo() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'logo-mark');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const rect = document.createElementNS(NS, 'rect');
    for (const [k, v] of [['width', 24], ['height', 24], ['rx', 5]]) rect.setAttribute(k, v);
    const bars = document.createElementNS(NS, 'path');
    bars.setAttribute('d', 'M6.5 17v-3M12 17v-6.5M17.5 17V7');
    svg.append(rect, bars);
    return h('a', { class: 'logo', href: '/', 'aria-label': 'Trade4Cash home' }, svg, h('span', {}, 'Trade4Ca', h('b', {}, '$'), 'h'));
  }

  // API error codes -> [English, Spanish]. The portal UI is English; error text follows the language
  // chosen on the public site (localStorage "lang") or the browser, like the site does.
  const savedLang = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })();
  const L = (savedLang || (navigator.language.startsWith('es') ? 'es' : 'en')) === 'es' ? 1 : 0;
  const ERRORS = {
    bad_request: ['The request could not be understood. Please try again.', 'No se pudo entender la solicitud. Intente de nuevo.'],
    invalid_json: ['The request could not be read. Please try again.', 'No se pudo leer la solicitud. Intente de nuevo.'],
    too_large: ['That is too much text. Please shorten it.', 'El texto es demasiado largo. Acórtelo, por favor.'],
    forbidden: ['You are not allowed to do that.', 'No tiene permiso para hacer eso.'],
    unauthorized: ['Please log in again.', 'Vuelva a iniciar sesión.'],
    not_found: ['That item was not found.', 'No se encontró ese elemento.'],
    method_not_allowed: ['That action is not available.', 'Esa acción no está disponible.'],
    invalid_input: ['Check the fields and try again.', 'Revise los campos e intente de nuevo.'],
    invalid_email: ['Enter a valid email address.', 'Ingrese un correo válido.'],
    weak_password: ['Use a password with at least 10 characters.', 'Use una contraseña de al menos 10 caracteres.'],
    must_accept: ['Please tick the confirmation box.', 'Marque la casilla de confirmación.'],
    email_taken: ['That email is already registered.', 'Ese correo ya está registrado.'],
    bad_credentials: ['Email or password is incorrect.', 'El correo o la contraseña no son correctos.'],
    too_many_requests: ['Too many attempts. Please wait and try again.', 'Demasiados intentos. Espere e intente de nuevo.'],
    kyc_locked: ['Verification was already requested or approved.', 'La verificación ya fue solicitada o aprobada.'],
    kyc_required: ['Verification must be approved first.', 'Primero debe aprobarse la verificación.'],
    account_limit: ['You can hold up to 5 accounts.', 'Puede tener hasta 5 cuentas.'],
    invalid_amount: ['Enter an amount from 1.00 to 1,000,000.00, with up to 2 decimals.', 'Ingrese un monto de 1.00 a 1,000,000.00, con hasta 2 decimales.'],
    insufficient_funds: ['The amount is higher than the available balance.', 'El monto supera el saldo disponible.'],
    wrong_password: ['Your current password is incorrect.', 'Su contraseña actual no es correcta.'],
    already_processed: ['This item was already processed.', 'Este elemento ya fue procesado.'],
    server_error: ['Something went wrong. Please try again.', 'Algo salió mal. Intente de nuevo.'],
  };

  // Every /api response is JSON; errors are { error: { code, message } }.
  async function request(path, body) {
    const res = await fetch(`/api/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trade4cash' }, body: JSON.stringify(body) } : {});
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = out.error?.code;
      const text = ERRORS[code]?.[L] || (L === 0 && out.error?.message) || ERRORS.server_error[L];
      throw Object.assign(new Error(text), { status: res.status, code });
    }
    return out;
  }

  const money = (c) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const date = (s) => new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const cap = (s) => s.replace('_', ' ').replace(/^./, (c) => c.toUpperCase());
  const badge = (s) => h('span', { class: `badge ${s}` }, cap(s));
  const fig = (text) => h('span', { class: 'num' }, text); // figures in tables use the monospace
  const accNo = (id) => `TC-${String(100000 + id)}`;
  const field = (label, name, attrs = {}) => h('label', {}, label, h('input', { name, required: true, ...attrs }));
  const select = (label, name, options) => h('label', {}, label, h('select', { name }, options.map(([v, t]) => h('option', { value: v }, t))));
  const check = (name, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, required: true }), h('span', {}, label));
  const table = (heads, rows, empty) => h('div', { class: 'table-scroll' }, rows.length
    ? h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))))
    : h('p', { class: 'empty' }, empty));

  let flash = null; // { text, error } shown once above the next page render
  function form(path, fields, label, { transform = (v) => v, done, success, cls = 'card form' } = {}) {
    const msg = h('p', { class: 'msg', role: 'status' });
    const button = h('button', { class: 'btn' }, label);
    return h('form', { class: cls, onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      msg.textContent = '';
      try {
        const values = Object.fromEntries(new FormData(e.target));
        for (const box of e.target.querySelectorAll('input[type=checkbox]')) values[box.name] = box.checked;
        await request(path, transform(values));
        flash = success ? { text: success } : null;
        await done?.();
      } catch (err) {
        if (err.status === 401 && path !== 'login') return signOut();
        msg.className = 'msg error';
        msg.textContent = err.message;
      } finally { button.disabled = false; }
    } }, fields, button, msg);
  }

  const reload = async () => { await load(); render(); };
  const enter = async () => { await load(); location.hash = data.user.role === 'admin' ? 'admin' : 'dashboard'; render(); };
  const signOut = () => { data = admin = null; location.hash = 'login'; render(); };

  async function load() {
    try {
      data = await request('me');
      admin = data.user.role === 'admin' ? await request('admin/overview') : null;
    } catch (e) {
      if (e.status !== 401) throw e;
      data = admin = null;
    }
  }

  function authPage(register) {
    const fields = register
      ? [field('Full name', 'name', { maxlength: 80, autocomplete: 'name' }), field('Email', 'email', { type: 'email', autocomplete: 'email' }),
         field('Country', 'country', { maxlength: 60, autocomplete: 'country-name' }),
         field('Password (10 characters or more)', 'password', { type: 'password', minlength: 10, maxlength: 128, autocomplete: 'new-password' }),
         check('acceptDemo', 'I understand this is a demo and no real money is involved.')]
      : [field('Email', 'email', { type: 'email', autocomplete: 'username' }), field('Password', 'password', { type: 'password', autocomplete: 'current-password' })];
    return h('main', { class: 'auth' }, h('div', { class: 'card' },
      logo(),
      h('h1', {}, register ? 'Open your demo account' : 'Client login'),
      form(register ? 'register' : 'login', fields, register ? 'Create account' : 'Log in', { done: enter, cls: '' }),
      h('p', { class: 'alt' }, register ? 'Already registered? ' : 'New to Trade4Ca$h? ',
        h('a', { href: register ? '#login' : '#register' }, register ? 'Log in' : 'Open a demo account'))));
  }

  const txRows = (list) => list.map((t) => [date(t.created_at), fig(accNo(t.account_id)), cap(t.kind), fig(money(t.cents)), badge(t.status)]);
  const txTable = (list) => table(['Date', 'Account', 'Type', 'Amount', 'Status'], txRows(list), 'No funding requests yet.');

  const pages = {
    dashboard: ['Overview', () => {
      const total = data.accounts.reduce((s, a) => s + a.balance, 0);
      const stat = (k, v) => h('div', { class: 'card' }, h('span', {}, k), h('strong', {}, v));
      // Point new clients to the one thing they need to do next.
      const step = data.user.kyc === 'not_started' || data.user.kyc === 'rejected' ? ['Request verification to unlock simulated funding.', '#verification', 'Go to verification']
        : !data.accounts.length ? ['Open your first trading account.', '#accounts', 'Open an account']
        : data.user.kyc === 'verified' && !data.transactions.length ? ['Submit a simulated deposit to see the review flow.', '#funds', 'Go to funding']
        : null;
      return [step && h('p', { class: 'card next-step' }, h('strong', {}, 'Next step: '), step[0], ' ', h('a', { href: step[1] }, step[2])),
        h('div', { class: 'stats' }, stat('Simulated balance', fig(money(total))), stat('Trading accounts', String(data.accounts.length)),
        stat('Pending requests', String(data.transactions.filter((t) => t.status === 'pending').length)), stat('Verification', badge(data.user.kyc))),
        h('h2', {}, 'Recent activity'), txTable(data.transactions.slice(0, 5))];
    }],
    accounts: ['Accounts', () => [
      table(['Account', 'Type', 'Platform', 'Leverage', 'Balance'], data.accounts.map((a) => [fig(accNo(a.id)), cap(a.type), cap(a.platform), fig(`1:${a.leverage}`), fig(money(a.balance))]), 'You have no accounts yet.'),
      h('h2', {}, 'Open a new account'),
      form('accounts', [select('Account type', 'type', [['standard', 'Standard'], ['raw', 'Raw']]), select('Platform', 'platform', [['web', 'Web'], ['desktop', 'Desktop']]),
        select('Leverage', 'leverage', [10, 30, 50, 100].map((n) => [n, `1:${n}`]))], 'Open account', { done: reload, success: 'Account opened.' }),
    ]],
    funds: ['Funding', () => {
      let top;
      if (data.user.kyc !== 'verified') top = h('p', { class: 'card' }, 'Funding unlocks after your verification is approved. ', h('a', { href: '#verification' }, 'Go to verification'));
      else if (!data.accounts.length) top = h('p', { class: 'card' }, 'Open a trading account first. ', h('a', { href: '#accounts' }, 'Go to accounts'));
      else top = form('transactions', [
        select('Account', 'accountId', data.accounts.map((a) => [a.id, `${accNo(a.id)} · available ${money(a.balance - a.held)}`])),
        select('Request type', 'kind', [['deposit', 'Simulated deposit'], ['withdrawal', 'Simulated withdrawal']]),
        field('Amount (USD)', 'amount', { inputmode: 'decimal', placeholder: '500.00' })], 'Submit request', { done: reload, success: 'Request submitted for review.' });
      return [top, h('h2', {}, 'History'), txTable(data.transactions)];
    }],
    verification: ['Verification', () => {
      const status = h('p', {}, 'Status: ', badge(data.user.kyc));
      if (['pending', 'verified'].includes(data.user.kyc)) return h('div', { class: 'card form' }, status,
        h('p', {}, data.user.kyc === 'pending' ? 'An administrator is reviewing your request.' : 'Your account is verified.'));
      return form('kyc', [status, h('p', {}, 'This demo does not collect identity documents.'), check('confirm', 'The details in my profile are sample or accurate information.')],
        'Request review', { done: reload, success: 'Review requested.' });
    }],
    support: ['Support', () => [
      form('tickets', [field('Subject', 'subject', { minlength: 3, maxlength: 120 }), h('label', {}, 'Message', h('textarea', { name: 'message', required: true, minlength: 5, maxlength: 2000 }))],
        'Send ticket', { done: reload, success: 'Ticket sent.' }),
      h('h2', {}, 'Your tickets'), data.tickets.length ? data.tickets.map((k) => ticket(k)) : h('p', { class: 'card empty' }, 'No tickets yet.'),
    ]],
    security: ['Profile & security', () => [
      h('div', { class: 'card form' }, h('p', {}, data.user.name), h('p', {}, data.user.email), h('p', {}, data.user.country)),
      h('h2', {}, 'Change password'),
      form('password', [field('Current password', 'current', { type: 'password', autocomplete: 'current-password' }),
        field('New password (10 characters or more)', 'next', { type: 'password', minlength: 10, maxlength: 128, autocomplete: 'new-password' })],
        'Update password', { done: reload, success: 'Password updated. Other sessions were signed out.' }),
    ]],
  };

  const ticket = (k, replying) => h('article', { class: 'card ticket-item' },
    h('h3', {}, k.subject, ' ', badge(k.reply ? 'answered' : 'open')),
    h('small', {}, replying ? `${k.name} (${k.email}) · ` : '', date(k.created_at)), h('p', {}, k.message),
    k.reply && h('p', { class: 'reply' }, k.reply),
    replying && !k.reply && form(`admin/tickets/${k.id}`, h('label', {}, 'Reply', h('textarea', { name: 'reply', required: true, minlength: 2, maxlength: 2000 })), 'Send reply', { done: reload, cls: '' }));

  const decide = (path, yes) => h('div', { class: 'row' }, [[yes, 'Approve', 'btn small'], ['rejected', 'Reject', 'btn small danger']].map(([status, label, cls]) => {
    const button = h('button', { class: cls, type: 'button', onclick: async () => {
      button.disabled = true;
      try { await request(path, { status }); flash = { text: 'Updated.' }; await reload(); }
      catch (e) { flash = { text: e.message, error: true }; await reload(); }
    } }, label);
    return button;
  }));

  const adminPages = {
    admin: ['Review queue', () => [
      h('h2', {}, 'Verification requests'),
      table(['Client', 'Email', 'Country', 'Action'], admin.clients.filter((c) => c.kyc === 'pending').map((c) => [c.name, c.email, c.country, decide(`admin/kyc/${c.id}`, 'verified')]), 'Nothing to review.'),
      h('h2', {}, 'Funding requests'),
      table(['Client', 'Account', 'Type', 'Amount', 'Action'], admin.transactions.map((t) => [t.name, fig(accNo(t.account_id)), cap(t.kind), fig(money(t.cents)), decide(`admin/transactions/${t.id}`, 'approved')]), 'Nothing to review.'),
    ]],
    clients: ['Clients', () => table(['Name', 'Email', 'Country', 'Verification', 'Joined'], admin.clients.map((c) => [c.name, c.email, c.country, badge(c.kyc), date(c.created_at)]), 'No clients yet.')],
    tickets: ['Support tickets', () => (admin.tickets.length ? admin.tickets.map((k) => ticket(k, true)) : h('p', { class: 'card empty' }, 'No tickets.'))],
    leads: ['Website enquiries', () => table(['Date', 'Name', 'Email', 'Message'], admin.leads.map((l) => [date(l.created_at), l.name, l.email, l.message]), 'No enquiries.')],
    security: pages.security,
  };

  function render() {
    const route = location.hash.slice(1);
    if (!data) return app.replaceChildren(authPage(route === 'register'));
    const set = data.user.role === 'admin' ? adminPages : pages;
    const key = Object.hasOwn(set, route) ? route : Object.keys(set)[0];
    const [title, view] = set[key];
    const side = h('aside', { class: 'side' }, logo(),
      h('nav', { 'aria-label': 'Portal' }, Object.entries(set).map(([k, [label]]) => h('a', { class: 'item', href: `#${k}`, 'aria-current': k === key ? 'page' : false }, label))),
      h('div', { class: 'who' }, h('p', {}, data.user.email), h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await request('logout', {}).catch(() => {}); signOut(); } }, 'Log out')));
    const heading = h('h1', { tabindex: '-1' }, title);
    app.replaceChildren(h('div', { class: 'shell' }, side, h('main', { class: 'content' }, heading,
      flash && h('p', { class: `msg ${flash.error ? 'error' : 'ok'}`, role: flash.error ? 'alert' : 'status' }, flash.text), view())));
    flash = null;
    document.title = `${title} | Trade4Ca$h`;
    // Move focus to the new page's heading so keyboard and screen-reader users land on the new content.
    if (shownPage && shownPage !== key) heading.focus();
    shownPage = key;
  }
  let shownPage = null;

  window.addEventListener('hashchange', async () => { try { if (data) await reload(); else render(); } catch { failed(); } });
  const failed = () => app.replaceChildren(h('p', { class: 'content' }, 'The server could not be reached. Reload the page to try again.'));
  load().then(render, failed);
})();
