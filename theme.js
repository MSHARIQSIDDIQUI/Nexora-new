(() => {
  const key = 'nexora-color-palette';
  const defaultPalette = 'violet';
  const paletteNames = new Set(["violet","emerald","blue","gold","light"]);
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let picker;

  function applyPalette(palette) {
    const selected = paletteNames.has(palette) ? palette : defaultPalette;
    root.dataset.nexoraTheme = selected;
    if (picker) picker.value = selected;
    const color = getComputedStyle(root).getPropertyValue('--nx-panel').trim();
    if (color && themeColor) themeColor.content = color;
  }

  try {
    applyPalette(localStorage.getItem(key));
  } catch {
    applyPalette(defaultPalette);
  }

  document.addEventListener('DOMContentLoaded', () => {
    picker = document.getElementById('nexora-palette');
    if (!picker) return;
    applyPalette(root.dataset.nexoraTheme);
    picker.addEventListener('change', () => {
      applyPalette(picker.value);
      try {
        localStorage.setItem(key, picker.value);
      } catch {
        // The palette still applies for this page when storage is unavailable.
      }
    });
  });

  window.addEventListener('storage', (event) => {
    if (event.key === key) applyPalette(event.newValue);
  });
})();
