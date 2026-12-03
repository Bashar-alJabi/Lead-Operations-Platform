try {
  const appearance = localStorage.getItem('lop-appearance');
  if (appearance === 'light' || appearance === 'dark' || appearance === 'system') {
    document.documentElement.dataset.appearance = appearance;
  }
} catch {
  // The browser's system appearance remains the default when storage is blocked.
}
