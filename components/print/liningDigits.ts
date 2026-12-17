// The digits-only Baskervville subsets use lining forms by default. Canvas
// ignores font-variant-numeric. Use the same Next-managed faces as the DOM.
export function liningFamily() {
    return getComputedStyle(document.documentElement).getPropertyValue("--lining").trim();
}

export async function addLiningDigits() {
    const face = liningFamily();
    if (face) await Promise.allSettled(["normal", "italic"].map(style =>
        document.fonts.load(style + " 450 18px " + face, "0123456789")));
}
