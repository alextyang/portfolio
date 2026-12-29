// Display metadata only: never use a label as an edit key or source locator.
export function fieldLabel(el: HTMLElement, id: string): string {
  const phrase = /^home:phrase:(\d+)/.exec(id);
  if (phrase) return `Intro line ${Number(phrase[1]) + 1}`;
  const poster = el.closest<HTMLElement>('[data-ink$="-caption"]');
  if (poster && id.startsWith("poster:")) {
    const title = poster.querySelector("h3")?.textContent?.trim() || "Poster";
    const part = id.endsWith(":sub") ? "subtitle" : "title";
    return `${title.slice(0, 120 - part.length - 2)}, ${part}`;
  }
  // Search locally before walking out to a larger section. Section labels on
  // the home page are small paragraphs rather than semantic headings.
  const selector = 'h1, h2, h3, h4, h5, h6, p.sans.small';
  let scope: HTMLElement | null = el.parentElement;
  while (scope && scope !== el.ownerDocument.body) {
    const headings = Array.from(scope.querySelectorAll<HTMLElement>(selector));
    const heading = headings.filter(h => h === el || Boolean(h.compareDocumentPosition(el) & 4)).at(-1);
    const text = heading?.textContent?.replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 120);
    scope = scope.parentElement;
  }
  return (el.textContent?.replace(/\s+/g, " ").trim() || "Text").slice(0, 120);
}
