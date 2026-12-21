// A DOM just big enough for h() and the HUD / end-screen widgets (the tests run in Node):
// tree, classes, attributes, listeners, textContent. No layout, no CSS.

export class FakeNode {
  parentNode: FakeEl | null = null;
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    p.childNodes.splice(p.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  get textContent(): string {
    return '';
  }
}

export class FakeText extends FakeNode {
  constructor(readonly text: string) {
    super();
  }
  override get textContent(): string {
    return this.text;
  }
}

export class FakeEl extends FakeNode {
  readonly childNodes: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly listeners: Record<string, ((ev: unknown) => void)[]> = {};
  readonly style: Record<string, unknown> & { setProperty(k: string, v: string): void } = {
    setProperty(k: string, v: string) {
      (this as Record<string, unknown>)[k] = v;
    },
  };
  className = '';
  title = '';
  disabled = false;
  tabIndex = 0;
  offsetWidth = 0;
  scrollWidth = 0;
  clientWidth = 0;
  scrollTop = 0;
  scrollHeight = 0;
  constructor(readonly tagName: string) {
    super();
  }
  get classList(): { add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): void } {
    const list = (): string[] => this.className.split(/\s+/).filter(Boolean);
    return {
      add: (...cs) => void (this.className = [...new Set([...list(), ...cs])].join(' ')),
      remove: (...cs) => void (this.className = list().filter((x) => !cs.includes(x)).join(' ')),
      contains: (c) => list().includes(c),
      toggle: (c, on) => void ((on ?? !list().includes(c)) ? this.classList.add(c) : this.classList.remove(c)),
    };
  }
  appendChild<T extends FakeNode>(c: T): T {
    c.remove();
    this.childNodes.push(c);
    c.parentNode = this;
    return c;
  }
  append(...cs: (FakeNode | string)[]): void {
    for (const c of cs) this.appendChild(typeof c === 'string' ? new FakeText(c) : c);
  }
  replaceChildren(...cs: (FakeNode | string)[]): void {
    for (const c of [...this.childNodes]) c.remove();
    this.append(...cs);
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null;
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  click(): void {
    if (this.disabled) return;
    for (const fn of [...(this.listeners.click ?? [])]) fn({ stopPropagation: () => undefined, preventDefault: () => undefined });
  }
  get children(): FakeEl[] {
    return this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl);
  }
  override get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }
  override set textContent(v: string) {
    this.replaceChildren(...(v ? [v] : []));
  }
  /** every descendant (depth-first) with this class */
  all(cls: string): FakeEl[] {
    return this.children.flatMap((c) => [...(c.classList.contains(cls) ? [c] : []), ...c.all(cls)]);
  }
  find(cls: string): FakeEl | null {
    return this.all(cls)[0] ?? null;
  }
}

/** Install the fakes on globalThis; returns the restore function. */
export function installFakeDom(): () => void {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, Node: g.Node };
  g.Node = FakeNode;
  g.document = {
    createElement: (tag: string) => new FakeEl(tag.toUpperCase()),
    createElementNS: (_ns: string, tag: string) => new FakeEl(tag.toUpperCase()),
    createTextNode: (s: string) => new FakeText(s),
  };
  return () => {
    g.document = saved.document;
    g.Node = saved.Node;
  };
}

/** A widget's element as the fake it is. */
export const fake = (el: unknown): FakeEl => el as FakeEl;
