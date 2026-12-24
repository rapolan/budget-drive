/** Its own file so tests can stand in for it: jsdom can't reload a page. */
export function reloadPage(): void {
  window.location.reload();
}
