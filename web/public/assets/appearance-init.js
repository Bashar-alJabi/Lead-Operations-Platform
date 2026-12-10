{
  const fallback = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  let mode = fallback;
  try {
    const saved = localStorage.getItem('lop-appearance');
    if (saved === 'light' || saved === 'dark') mode = saved;
    else if (saved === 'system') localStorage.setItem('lop-appearance', mode);
  } catch {
    // The resolved appearance is still applied in this tab.
  }
  document.documentElement.dataset.appearance = mode;
}
