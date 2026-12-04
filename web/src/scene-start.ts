/** Let the connected workbench paint before optional WebGL modules compete. */
export function startWhenIdle(start: () => void) {
  if ('requestIdleCallback' in window) {
    const id = window.requestIdleCallback(start, {timeout: 800});
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(start, 16); return () => clearTimeout(id);
}
