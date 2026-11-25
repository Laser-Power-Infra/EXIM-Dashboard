// Talks to the EXIM Dashboard fetch API. Node built-ins only (global fetch).

export class DashboardClient {
  /** @param {{ dashboardUrl: string, apiKey: string, company: string }} config */
  constructor(config) {
    this.base = config.dashboardUrl;
    this.apiKey = config.apiKey;
    this.company = config.company;
  }

  async #call(method, path, body) {
    let res;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: { "x-api-key": this.apiKey, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new Error(`Dashboard not reachable at ${this.base}: ${err.cause?.message ?? err.message}`);
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // A redirect to /login or an HTML error page: not JSON.
    }
    if (res.status === 401 || (res.status >= 300 && res.status < 400)) {
      throw new Error("Dashboard rejected the API key (EXIM_API_KEY must equal the server's SYNC_API_KEY).");
    }
    if (!res.ok || !json) {
      throw new Error(`Dashboard answered ${res.status} for ${path}: ${json?.error ?? text.slice(0, 200)}`);
    }
    return json;
  }

  /** Rows of one dataset. Returns { runId, rowsReceived, rowsNew, rowsChanged, rowsUnchanged, rowsSkipped }. */
  postRows(portal, dataset, rows, startedAt, source = "collector") {
    return this.#call("POST", "/api/fetch/ingest", {
      portal,
      dataset,
      company: this.company,
      rows,
      source,
      startedAt: startedAt?.toISOString(),
    });
  }

  /** state: "ok" | "login-needed" | "unknown". The note is a plain description, never a credential. */
  reportSession(portal, state, note = "") {
    return this.#call("POST", "/api/fetch/session", { portal, company: this.company, state, note });
  }

  reportFailure(portal, dataset, error, startedAt, source = "collector") {
    return this.#call("POST", "/api/fetch/run-failed", {
      portal,
      dataset,
      company: this.company,
      error: String(error?.message ?? error).slice(0, 1500),
      source,
      startedAt: startedAt?.toISOString(),
    });
  }

  /** Documents to look up one by one: { targets: [{ key, date, port }], skippedDone, noPort }. */
  targets(dataset, from, all = false) {
    const q = new URLSearchParams({ dataset, company: this.company, from, ...(all ? { all: "1" } : {}) });
    return this.#call("GET", `/api/fetch/targets?${q}`);
  }

  /** Read-only: proves the URL and key work. */
  alerts() {
    return this.#call("GET", "/api/fetch/alerts");
  }
}
