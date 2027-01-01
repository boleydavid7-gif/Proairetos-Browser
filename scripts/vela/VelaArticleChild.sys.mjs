/* Asked when the person saves a page to read later, sends it to an app or wants it read aloud: the page's own words, by Firefox's reader, as
 * plain text; and, in reader view, its read-aloud control pressed. Nothing is asked of a page otherwise.
 */
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, { ReaderMode: "moz-src:///toolkit/components/reader/ReaderMode.sys.mjs" });
const KINDS = { H1: "h", H2: "h", H3: "h", H4: "h", H5: "h", H6: "h", P: "p", LI: "li", PRE: "pre", BLOCKQUOTE: "p", FIGCAPTION: "p", TD: "p", TH: "p", DT: "p", DD: "p" };
const BLOCKS = Object.keys(KINDS).join().toLowerCase();

export class VelaArticleChild extends JSWindowActorChild {
  async receiveMessage({ name }) {
    if (name === "words") return this.#words();
    if (name === "aloud") return this.#aloud();
    if (name === "page") return this.#page();
    return null;
  }
  async #words() {
    const { document, contentWindow: window } = this;
    if (!document || !/^https?:$/.test(document.location.protocol)) return null;
    let article = null;
    try { article = await lazy.ReaderMode.parseDocument(document); } catch { /* Not an article. */ }
    if (!article?.content || !this.contentWindow) return null;
    // Read in a document of its own, where nothing runs or loads.
    const body = new window.DOMParser().parseFromString(article.content, "text/html").body;
    const parts = [];
    for (const block of body.querySelectorAll(BLOCKS)) {
      if (block.querySelector(BLOCKS)) continue;
      const kind = KINDS[block.nodeName];
      const text = kind === "pre" ? block.textContent.trimEnd() : block.textContent.replace(/\s+/g, " ").trim();
      if (text.trim()) parts.push({ kind, text });
    }
    if (!parts.length && body.textContent.trim()) parts.push({ kind: "p", text: body.textContent.replace(/\s+/g, " ").trim() });
    return { title: article.title ?? "", by: article.byline ?? "", parts };
  }
  /** A page sent to an app: the words in view on it and what its site says in structured data (schema.org). */
  #page() {
    const { document } = this;
    if (!document?.body || !/^https?:$/.test(document.location.protocol)) return null;
    let room = 400000;
    const data = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
      const text = script.textContent;
      if (data.length < 40 && text.length <= room) { data.push(text); room -= text.length; }
    }
    const site = document.querySelector('meta[property="og:site_name"]')?.content ?? "";
    return { text: document.body.innerText.slice(0, 200000), data, site: site.trim().slice(0, 80) };
  }
  /** "started", "no-voices" or "not-ready". The control shows only once the device's voices are known. */
  async #aloud() {
    const { contentWindow: window } = this;
    for (let tries = 0; tries < 30; tries++) {
      const document = this.document;
      const toggle = document?.querySelector(".narrate-toggle"), start = document?.querySelector(".narrate-start-stop");
      if (toggle && start && !toggle.hidden) {
        if (!document.querySelector(".narrate-dropdown.speaking, .speaking .narrate-start-stop")) start.click();
        return "started";
      }
      if (tries > 12 && toggle && !window.speechSynthesis?.getVoices().length) return "no-voices";
      await new Promise(resolve => window.setTimeout(resolve, 150));
      if (!this.contentWindow) return "not-ready";
    }
    return this.document?.querySelector(".narrate-toggle") ? "no-voices" : "not-ready";
  }
}
