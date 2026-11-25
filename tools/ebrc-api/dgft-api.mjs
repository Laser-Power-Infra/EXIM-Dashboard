// DGFT eBRC API client (apiservices.dgft.gov.in/genebrc). Node built-ins only.
// Read-only: it calls getAccessToken and the three fetch endpoints. The push
// endpoint (pushIRMToGenEBRC), which generates eBRCs, is deliberately not here.
//
// Credentials come from a JSON file downloaded from the portal (eBRC > API
// Credentials): { clientId, clientSecret, userprivateKey, userpublicKey, xApiKey }.
// Keep that file out of git and never log its values.

import crypto from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = "https://apiservices.dgft.gov.in/genebrc";

export function loadCredentials(path) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  for (const k of ["clientId", "clientSecret", "userprivateKey", "userpublicKey", "xApiKey"]) {
    if (!c[k]) throw new Error(`Credentials file has no "${k}".`);
  }
  return { ...c, iec: c.iec ?? c.clientId.split("_")[0] };
}

const privatePem = (raw) =>
  raw.includes("BEGIN") ? raw : `-----BEGIN PRIVATE KEY-----\n${raw.replace(/\s+/g, "").match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----`;

/** base64(32-byte salt + PBKDF2-HMAC-SHA256(secret, salt, 65536, 32 bytes)) */
function saltedSecret(secret) {
  const salt = crypto.randomBytes(32);
  return Buffer.concat([salt, crypto.pbkdf2Sync(secret, salt, 65536, 32, "sha256")]).toString("base64");
}

function randomKey32() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return [...crypto.randomBytes(32)].map((b) => chars[b % chars.length]).join("");
}

/**
 * RSA-OAEP with separate hashes for the label and for MGF1. Java's
 * "RSA/ECB/OAEPWithSHA-256AndMGF1Padding" (what the spec names) uses SHA-256 for the
 * label but SHA-1 inside MGF1; Node's built-in OAEP uses one hash for both, so the
 * padding is built here and the block is encrypted raw.
 */
function oaepEncrypt(publicKey, message, labelHash, mgfHash) {
  const k = publicKey.asymmetricKeyDetails.modulusLength / 8;
  const hLen = crypto.createHash(labelHash).digest().length;
  const mgf1 = (seed, len) => {
    const out = [];
    for (let i = 0; Buffer.concat(out).length < len; i++) {
      const c = Buffer.alloc(4);
      c.writeUInt32BE(i);
      out.push(crypto.createHash(mgfHash).update(seed).update(c).digest());
    }
    return Buffer.concat(out).subarray(0, len);
  };
  const xor = (a, b) => Buffer.from(a.map((v, i) => v ^ b[i]));
  const db = Buffer.concat([crypto.createHash(labelHash).digest(), Buffer.alloc(k - message.length - 2 * hLen - 2), Buffer.from([1]), message]);
  const seed = crypto.randomBytes(hLen);
  const maskedDb = xor(db, mgf1(seed, db.length));
  const maskedSeed = xor(seed, mgf1(maskedDb, hLen));
  return crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_NO_PADDING }, Buffer.concat([Buffer.from([0]), maskedSeed, maskedDb]));
}

async function post(url, headers, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, text, json };
}

/** Returns { accessToken, clientId } or throws with DGFT's answer. A token lives 5 minutes. */
export async function getAccessToken(creds) {
  const res = await post(`${BASE}/getAccessToken`, { "x-api-key": creds.xApiKey }, {
    client_id: creds.clientId,
    client_secret: saltedSecret(creds.clientSecret),
  });
  if (res.status !== 200 || !res.json?.accessToken) {
    throw new Error(`getAccessToken: HTTP ${res.status} ${res.text.slice(0, 300) || "(empty body)"}`);
  }
  return { accessToken: res.json.accessToken, clientId: res.json.client_id ?? creds.clientId };
}

/**
 * One encrypted call. Payload -> base64 -> AES-256-GCM with a one-time 32-character key
 * (PBKDF2, 32-byte salt, 12-byte IV); the key goes RSA-encrypted with DGFT's certificate
 * in the secretVal header; the base64 payload is signed with the exporter's private key.
 */
export async function call(creds, token, endpoint, payload, opts = {}) {
  const first = await callOnce(creds, token, endpoint, payload, { ...opts, dgftPem: creds.dgftpublicKey ?? creds.userpublicKey });
  // DGFT rotates its certificate: when the key wrapped with the older one ("dgftpublicKey") is
  // refused, try once with the certificate shipped in the credential file before giving up.
  if (creds.dgftpublicKey && creds.userpublicKey && first.status !== 200 && /secretVal|verif/i.test(first.raw)) {
    const second = await callOnce(creds, token, endpoint, payload, { ...opts, dgftPem: creds.userpublicKey });
    if (second.status === 200) {
      return { ...second, note: "The older DGFT certificate was refused and the one in userpublicKey worked: remove dgftpublicKey from the credential file." };
    }
  }
  return first;
}

/**
 * The most likely reasons for an HTTP 403 from DGFT's AWS API Gateway, read from the answer.
 * Never includes a credential value.
 */
export function explain403(res) {
  if (res.status !== 403) return "";
  const t = String(res.raw ?? "");
  const hints = [];
  if (/Missing Authentication Token/i.test(t)) {
    hints.push("wrong URL or method: that path/stage does not exist on the gateway (check BASE and the endpoint name; POST only)");
  }
  if (/"message"\s*:\s*"Forbidden"/i.test(t) || t.trim() === "") {
    hints.push("the gateway refused before DGFT's code ran: x-api-key missing or wrong, or this machine's public IP is not the one registered with the credentials (a new IP takes 24 hours)");
  }
  if (/not authorized|explicit deny|anonymous/i.test(t)) hints.push("resource policy denies this caller: public IP not whitelisted for this client id");
  if (/token|expired/i.test(t)) hints.push("access token expired (5 minutes) or not sent in the accessToken header");
  if (/sign/i.test(t)) hints.push("signature refused: RSA-SHA256 over the base64 payload text, with the exporter's private key, sent base64");
  if (/secretVal/i.test(t)) hints.push("secretVal not unwrapped: wrong DGFT certificate or padding");
  return hints.length ? hints.join("; ") : "403 with no known reason: check x-api-key, IP whitelisting, token, then the signature";
}

async function callOnce(creds, token, endpoint, payload, { oaepHash = "sha256-mgf1sha1", dgftPem }) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64");
  const key = randomKey32();
  const iv = crypto.randomBytes(12);
  const salt = crypto.randomBytes(32);
  const cipher = crypto.createCipheriv("aes-256-gcm", crypto.pbkdf2Sync(key, salt, 65536, 32, "sha256"), iv);
  const data = Buffer.concat([iv, salt, cipher.update(b64, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
  const sign = crypto.createSign("RSA-SHA256").update(b64).end().sign(privatePem(creds.userprivateKey), "base64");
  // The one-time key is wrapped with DGFT's certificate. In the file downloaded on 16 Nov 2026
  // DGFT's new certificate sits under "userpublicKey", but the server still unwrapped only with
  // its previous one, so a "dgftpublicKey" entry, when present, is used first.
  const dgftKey = crypto.createPublicKey(dgftPem.replace(/\\r\\n|\\n/g, "\n"));
  const keyBytes = Buffer.from(key, "utf8");
  const wrapped =
    oaepHash === "pkcs1"
      ? crypto.publicEncrypt({ key: dgftKey, padding: crypto.constants.RSA_PKCS1_PADDING }, keyBytes)
      : oaepHash === "sha256-mgf1sha1"
        ? oaepEncrypt(dgftKey, keyBytes, "sha256", "sha1")
        : crypto.publicEncrypt({ key: dgftKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash }, keyBytes);
  const secretVal = wrapped.toString("base64");

  // x-api-key on every call, not only on getAccessToken: an API Gateway method marked
  // "API key required" answers a bare 403 {"message":"Forbidden"} without it.
  const res = await post(`${BASE}/${endpoint}`, { "x-api-key": creds.xApiKey, accessToken: token.accessToken, client_id: token.clientId, secretVal }, { data, sign });
  let decoded = res.json;
  if (res.status === 200 && typeof res.json?.data === "string") {
    try {
      const buf = Buffer.from(res.json.data, "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", crypto.pbkdf2Sync(key, buf.subarray(12, 44), 65536, 32, "sha256"), buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(buf.length - 16));
      const plain = Buffer.concat([d.update(buf.subarray(44, buf.length - 16)), d.final()]).toString("utf8");
      const text = Buffer.from(plain, "base64").toString("utf8");
      try {
        decoded = JSON.parse(text);
      } catch {
        decoded = text;
      }
    } catch (err) {
      decoded = { undecrypted: true, reason: err.message, envelope: Object.keys(res.json) };
    }
  }
  return { status: res.status, body: decoded, raw: res.text };
}

/** ddMMyyyy, the date format the API takes. */
export const apiDate = (d) => `${String(d.getDate()).padStart(2, "0")}${String(d.getMonth() + 1).padStart(2, "0")}${d.getFullYear()}`;

/** eBRCs issued between two dates (Date objects) for the IEC of the credentials. */
export const fetchEbrc = (creds, token, from, to, opts) =>
  call(creds, token, "fetchEBRCDetails", {
    sbCumInvoiceNumber: null,
    sbCumInvoiceDate: null,
    eBRCIssueFromDt: apiDate(from),
    eBRCIssueToDt: apiDate(to),
    iecCode: creds.iec,
  }, opts);
