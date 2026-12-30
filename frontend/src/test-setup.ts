/**
 * A layout and a viewport for jsdom.
 *
 * jsdom has neither: every element measures zero pixels tall and every
 * element's bounding box is empty. Both matter here, because the browse
 * page is a *windowed* list: it measures the element it scrolls to know
 * how much of the list to draw, and it measures its rows to know where
 * they go. Told that it is drawing into nothing, it draws nothing at
 * all; told that every row is nothing tall, it cannot tell where the
 * reader is and picks an arbitrary window.
 *
 * So the elements are given a viewport to be in, and a height: the one
 * its own style declares, or the tallest of its children, or a flat
 * row's worth for the ones with anything in them. The heights are not
 * the real heights of anything: they only have to be heights, and the
 * same one from one element to the next, for the window to be a window.
 */
const VIEWPORT = { width: 1024, height: 768 };
const ROW_HEIGHT = 96;

Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
  configurable: true,
  get(this: HTMLElement) {
    const declared = this.style.height;
    if (declared.endsWith('px')) {
      const value = Number.parseFloat(declared);
      if (!Number.isNaN(value)) return value;
    }

    let tallest = 0;
    for (const child of Array.from(this.children)) {
      const height = (child as HTMLElement).offsetHeight;
      if (height > tallest) tallest = height;
    }
    if (tallest > 0) return tallest;

    return this.textContent?.trim() ? ROW_HEIGHT : 0;
  },
});

Element.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: VIEWPORT.width,
    bottom: VIEWPORT.height,
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    toJSON() {
      return this;
    },
  } as DOMRect;
};

/**
 * The size of the element being scrolled.
 *
 * This is what the list is told it is drawing into, and it is measured
 * from the element's client box, so it is the client box that has to
 * have a size.
 */
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() {
    return VIEWPORT.height;
  },
});

Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
  configurable: true,
  get() {
    return VIEWPORT.width;
  },
});
