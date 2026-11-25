// Contact test: token, then eBRCs quarter by quarter. Prints counts and field names, never credentials.
//   node try.mjs [from yyyy-mm-dd] [path to credentials json]
import { loadCredentials, getAccessToken, fetchEbrc } from "./dgft-api.mjs";

const creds = loadCredentials(process.argv[3] ?? new URL("../../.secrets/dgft-ebrc-api.json", import.meta.url));
console.log("IEC:", creds.iec);

// The live API allows one calendar month per call (the spec PDF says three).
const [y, m] = (process.argv[2] ?? "2025-01-01").split("-").map(Number);
let from = new Date(y, m - 1, 1);
const today = new Date();
let shown = false;
while (from <= today) {
  const to = new Date(Math.min(new Date(from.getFullYear(), from.getMonth() + 1, 0).getTime(), today.getTime()));
  const res = await fetchEbrc(creds, await getAccessToken(creds), from, to);
  const body = res.body;
  const list = Array.isArray(body) ? body : body && typeof body === "object" ? Object.values(body).find(Array.isArray) : null;
  const range = `${from.toLocaleDateString("en-CA")} .. ${to.toLocaleDateString("en-CA")}`;
  if (res.status === 200 && list) {
    console.log(range, "->", list.length, "eBRC(s)");
    if (!shown && list[0]) {
      shown = true;
      console.log("  answer keys:", Array.isArray(body) ? "(array)" : Object.keys(body).join(", "), "| record fields:", Object.keys(list[0]).join(", "));
    }
  } else {
    console.log(range, "-> HTTP", res.status, (typeof body === "string" ? body : JSON.stringify(body) ?? res.raw).slice(0, 200));
  }
  from = new Date(to.getFullYear(), to.getMonth() + 1, 1);
  await new Promise((r) => setTimeout(r, 1500));
}
