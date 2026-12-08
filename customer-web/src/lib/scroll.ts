/** Puts every scroll container back at the top (the page itself on desktop, the <main> panel on phones). */
export function scrollToTop(): void {
  window.scrollTo(0, 0);
  document.querySelectorAll('main').forEach((m) => { m.scrollTop = 0; });
}
