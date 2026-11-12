/** A feed's link: checking it, turning a Google Sheets link into its CSV export, fetching it. */
import { parseCsv } from "../csv";
import { FeedError } from "./parse";

const MAX_BYTES = 25 * 1024 * 1024;

/** The server fetches these links: https only, and never this machine or the local network. */
function assertPublicHttps(url: URL): void {
  if (url.protocol !== "https:") {
    throw new FeedError(`Only https:// links are read. This one starts with ${url.protocol}//.`);
  }
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^\[|^[\d.]+$|(^|\.)localhost$|\.local$|\.internal$|\.lan$/.test(host)) {
    throw new FeedError("The link must point to a public address, such as a Google Sheet.");
  }
}

/**
 * The CSV address behind a pasted link. Accepts a Google Sheets link (with or
 * without a tab gid, shared or published to the web) or any https CSV link.
 * Throws FeedError with a message fit to show.
 */
export function csvUrl(source: string): string {
  let url: URL;
  try {
    url = new URL(source.trim());
  } catch {
    throw new FeedError("That is not a link. Paste the full address, starting with https://.");
  }
  assertPublicHttps(url);
  const host = url.hostname.toLowerCase();

  if (host === "docs.google.com") {
    const gid = url.searchParams.get("gid") ?? /[#&]gid=(\d+)/.exec(url.hash)?.[1] ?? null;
    if (gid !== null && !/^\d+$/.test(gid)) {
      throw new FeedError("The gid in the link must be a number. Copy the link again from the sheet tab.");
    }
    const published = /^\/spreadsheets\/d\/e\/([\w-]+)/.exec(url.pathname);
    if (published) {
      return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${gid ? `&gid=${gid}&single=true` : ""}`;
    }
    const shared = /^\/spreadsheets\/d\/([\w-]+)/.exec(url.pathname);
    if (!shared) {
      throw new FeedError("This Google link is not a spreadsheet. Open the sheet and copy its address.");
    }
    // No gid means the first tab of the sheet.
    return `https://docs.google.com/spreadsheets/d/${shared[1]}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
  }
  return url.toString();
}

/** A file's text as a grid. Excel saves CSV with a byte-order mark; drop it. */
export function csvGrid(text: string): string[][] {
  return parseCsv(text.replace(/^\uFEFF/, ""));
}

export function assertCsvText(text: string): void {
  if (/^\s*<(!doctype|html)/i.test(text)) {
    throw new FeedError(
      "The link returned a web page, not a CSV. A Google Sheet must be shared as “Anyone with the link can view”.",
    );
  }
}

export async function fetchFeedGrid(source: string): Promise<string[][]> {
  let url = csvUrl(source);
  let res: Response;
  try {
    // Redirects are followed by hand so that each hop is checked, not only the pasted link.
    for (let hop = 0; ; hop++) {
      res = await fetch(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(60_000) });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!next) break;
      if (hop >= 5) throw new FeedError("The link redirects too many times.");
      const target = new URL(next, url);
      assertPublicHttps(target);
      url = target.toString();
    }
  } catch (err) {
    if (err instanceof FeedError) throw err;
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new FeedError(timedOut ? "The link did not answer within 60 seconds." : "The link could not be reached.");
  }
  if (res.status === 401 || res.status === 403) {
    throw new FeedError("The link needs a sign-in. A Google Sheet must be shared as “Anyone with the link can view”.");
  }
  if (res.status === 400 || res.status === 404 || res.status === 410) {
    throw new FeedError(`Nothing was found at the link (${res.status}). Check the link and the tab.`);
  }
  if (!res.ok) throw new FeedError(`The link returned an error (${res.status}).`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) {
    throw new FeedError("The file is larger than 25 MB.");
  }
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new FeedError("The file is larger than 25 MB.");
  assertCsvText(text);
  return csvGrid(text);
}

export { MAX_BYTES };
