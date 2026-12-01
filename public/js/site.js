(() => {
  const store = { get() { try { return localStorage.getItem('lang'); } catch { return null; } }, set(v) { try { localStorage.setItem('lang', v); } catch {} } };
  let lang = store.get() || (navigator.language.startsWith('es') ? 'es' : 'en');
  const t = (k) => T[k][lang === 'es' ? 1 : 0];
  const button = document.getElementById('lang');
  function apply() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    button.textContent = lang === 'es' ? 'EN' : 'ES';
  }
  button.addEventListener('click', () => { lang = lang === 'es' ? 'en' : 'es'; store.set(lang); apply(); });
  apply();

  // Mobile menu. Without JavaScript the menu simply stays open (see the .js rules in site.css).
  document.documentElement.classList.add('js');
  const header = document.querySelector('header');
  const toggle = document.getElementById('menu-toggle');
  const setOpen = (open) => { header.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); };
  toggle.addEventListener('click', () => setOpen(!header.classList.contains('open')));
  document.getElementById('menu').addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && header.classList.contains('open')) { setOpen(false); toggle.focus(); } });

  document.getElementById('contact-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target, msg = form.querySelector('.msg');
    let ok = false;
    try {
      ok = (await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trade4cash' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) })).ok;
    } catch {}
    msg.className = `msg ${ok ? 'ok' : 'error'}`;
    msg.textContent = t(ok ? 'sent' : 'err');
    if (ok) form.reset();
  });
})();
