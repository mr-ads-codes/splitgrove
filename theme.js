(() => {
  const key = 'tabwoven-appearance';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try { preference = localStorage.getItem(key) || 'system'; } catch {}
  const modes = ['system', 'light', 'dark'];
  const render = () => {
    document.documentElement.dataset.appearance = preference === 'dark' || (preference === 'system' && media.matches) ? 'dark' : 'light';
    for (const button of document.querySelectorAll('[data-theme]')) button.setAttribute('aria-pressed', String(button.dataset.theme === preference));
  };
  if (!modes.includes(preference)) preference = 'system';
  render();
  media.addEventListener('change', render);
  document.addEventListener('DOMContentLoaded', () => {
    for (const button of document.querySelectorAll('[data-theme]')) button.addEventListener('click', () => {
      preference = button.dataset.theme;
      try { localStorage.setItem(key, preference); } catch {}
      render();
    });
    render();
  });
})();
