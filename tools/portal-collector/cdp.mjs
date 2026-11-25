// Minimal Chrome DevTools Protocol client over Node's built-in WebSocket.
// It attaches to tabs of a Chrome that a person has already opened and logged
// in to. It can read page text and move between pages; it is not allowed to
// read cookies, storage or password fields, and it never types into a page.

const FORBIDDEN = /document\s*\.\s*cookie|localStorage|sessionStorage|indexedDB|password|\.value\b/i;

// Labels the collector must never click: anything that files, pays, signs or ends the session.
const UNSAFE_LABEL =
  "/submit|sign|pay|delete|remove|cancel|save|apply|upload|withdraw|confirm|approve|generate|amend|log\\s*out|proceed/i";

export async function listTabs(chromeUrl) {
  let res;
  try {
    res = await fetch(`${chromeUrl}/json/list`, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error(
      `No Chrome listening at ${chromeUrl}. Start the office browser with --remote-debugging-port (see README.md).`,
    );
  }
  return (await res.json()).filter((t) => t.type === "page");
}

/** The first open tab on this host, or null. */
export async function findTab(chromeUrl, host) {
  const tabs = await listTabs(chromeUrl);
  const onHost = (t) => {
    try {
      return new URL(t.url).hostname.endsWith(host);
    } catch {
      return false;
    }
  };
  return tabs.find(onHost) ?? null;
}

export class Page {
  #ws;
  #next = 1;
  #pending = new Map();

  static async attach(tab) {
    const page = new Page();
    await new Promise((resolve, reject) => {
      page.#ws = new WebSocket(tab.webSocketDebuggerUrl);
      page.#ws.addEventListener("open", resolve, { once: true });
      page.#ws.addEventListener("error", () => reject(new Error("Could not attach to the browser tab.")), {
        once: true,
      });
    });
    page.#ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      const waiter = msg.id && page.#pending.get(msg.id);
      if (!waiter) return;
      page.#pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message));
      else waiter.resolve(msg.result);
    });
    return page;
  }

  #send(method, params = {}) {
    // Only what a read-only collector needs. Network.getCookies, Storage.* and Input.* stay unreachable.
    if (!["Runtime.evaluate", "Page.navigate"].includes(method)) {
      throw new Error(`CDP method ${method} is not allowed in the collector.`);
    }
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.#pending.delete(id)) reject(new Error(`${method} timed out`));
      }, 60_000).unref();
    });
  }

  /** Runs a read-only expression in the page and returns its JSON-serialisable value. */
  async evaluate(expression) {
    if (FORBIDDEN.test(expression)) {
      throw new Error("Refused: the collector must not read cookies, storage, password fields or input values.");
    }
    const result = await this.#send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`Page script failed: ${result.exceptionDetails.text}`);
    return result.result.value;
  }

  location() {
    return this.evaluate("location.href");
  }

  /** Same-site navigation only, so a scraper cannot wander off the portal. */
  async goto(url) {
    const here = new URL(await this.location());
    const target = new URL(url, here);
    if (target.hostname !== here.hostname) throw new Error(`Refused to leave ${here.hostname}.`);
    await this.#send("Page.navigate", { url: target.href });
    await new Promise((r) => setTimeout(r, 3000));
  }

  /** Every HTML table on the page as arrays of cell text: the usual shape of portal reports. */
  tables() {
    return this.evaluate(
      "[...document.querySelectorAll('table')].map(t => [...t.rows].map(r => [...r.cells].map(c => c.innerText.trim())))",
    );
  }

  /** Polls a read-only expression until it is truthy. False when it never was. */
  async waitFor(expression, timeoutMs = 30_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      if (await this.evaluate(expression).catch(() => false)) return true;
      if (Date.now() > until) return false;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /**
   * Clicks the first visible element matching the selector: for paging and "show more" only.
   * Refuses form controls and anything whose label looks like filing, paying or signing out.
   * Returns false when nothing matched.
   */
  async click(selector) {
    const outcome = await this.evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent !== null);
      if (!el) return "none";
      const label = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
      if (/^(input|select|textarea)$/i.test(el.tagName)) return "refused: form control";
      if (el.type === "submit" && el.closest("form")) return "refused: form button";
      if (${UNSAFE_LABEL}.test(label)) return "refused: " + label;
      el.click();
      return "clicked";
    })()`);
    if (outcome.startsWith("refused")) throw new Error(`Click ${outcome}. The collector only pages through lists.`);
    return outcome === "clicked";
  }

  /**
   * Follows one of the portal's own menu links: an element whose onclick is menuAct('…') and
   * contains `match` (a screen id). Menu links sit in closed drop-downs, so click() cannot
   * reach them. menuAct only loads a page; it files nothing. False when no such link exists.
   */
  async openMenu(match) {
    return this.evaluate(`(() => {
      const el = [...document.querySelectorAll("[onclick]")].find((e) => {
        const on = e.getAttribute("onclick").trim();
        return /^menuAct\\('[^']*'\\);?(showProgressbar\\(\\);?)?$/.test(on) && on.includes(${JSON.stringify(match)});
      });
      if (!el) return false;
      el.click();
      return true;
    })()`);
  }

  /**
   * Search filters only. Puts a date (dd/mm/yyyy) into a text box, or picks an option of a
   * drop-down by its visible text. Nothing else can be typed: no free text, and never into a
   * password, user name, OTP or CAPTCHA field. False when the field or option is not there.
   */
  async setFilter(selector, text) {
    if (/pass|pwd|user|login|otp|captcha|pin/i.test(selector)) throw new Error(`Refused: ${selector} is not a search filter.`);
    const result = await this.#send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const text = ${JSON.stringify(String(text))};
        if (!el) return "none";
        if (/pass|pwd|user|login|otp|captcha|pin/i.test(el.id + " " + el.name + " " + el.type)) return "refused";
        if (el.tagName === "SELECT") {
          const i = [...el.options].findIndex((o) => o.text.trim() === text);
          if (i < 0) return "none";
          el.selectedIndex = i;
        } else if (el.tagName === "INPUT" && el.type === "text" && /^\\d{2}\\/\\d{2}\\/\\d{4}$/.test(text)) {
          el.value = text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        } else return "refused";
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return "set";
      })()`,
    });
    const outcome = result.result.value;
    if (outcome === "refused") throw new Error(`Refused: ${selector} takes only a date or a listed option.`);
    return outcome === "set";
  }

  close() {
    this.#ws?.close();
  }
}
