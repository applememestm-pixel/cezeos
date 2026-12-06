// Тема оформления: система / светлая / тёмная. Подключается в <head> без
// defer, чтобы тема применилась до первой отрисовки (без вспышки).
(() => {
  const key = 'cezeos-theme';
  const mode = () => { try { return localStorage.getItem(key) || 'system'; } catch { return 'system'; } };
  const resolve = value => value === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : value;
  let preview, preset;
  function apply() {
    const theme = preview ?? preset ?? resolve(mode());
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new Event('cezeos-theme-mode'));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#fbfbf8' : '#0c0f0d');
  }
  window.cezeosTheme = {
    get: mode,
    preset(value) {
      if(value===preset) return;
      preset=value;
      apply();
    },
    preview(value) {
      preview = ['light', 'dark'].includes(value) ? value : undefined;
      apply();
    },
    set(value) {
      preview = undefined;
      try { value === 'system' ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {}
      apply();
    }
  };
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', apply);
  apply();
})();
