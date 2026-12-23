/** Read inherited theme styles at mount/theme changes, never in the paint loop. */
export function watchImageBackground(host: HTMLElement, publish: (colour: string) => void) {
  const read = () => publish(getComputedStyle(host).getPropertyValue('--image-bg').trim() || '#05070b');
  const observer = new MutationObserver(read);
  const options = { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] };
  observer.observe(document.documentElement, options);
  const root = host.closest('.ga-root');
  if (root && root !== document.documentElement) observer.observe(root, options);
  read();
  return () => observer.disconnect();
}
