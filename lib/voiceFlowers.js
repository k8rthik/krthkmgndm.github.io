// The rules of the voice-flowers gallery, kept free of the network and the
// database so they can be tested on their own. The page that uses it is built
// by the voice-flowers repo.
import { createHash, createHmac, randomBytes } from "node:crypto";

// a flower is nine positions between 0 and 1, sent as whole thousandths: five
// traits, then four for the fingerprint. It is enough to draw the flower and
// far too little to recognize the voice.
export const SHAPE_LENGTH = 9;
export const SHAPE_MAX = 1000;

export const PAGE_SIZE = 60;
export const ADDS_PER_VISITOR = 12; // a day
export const ADDS_PER_DAY = 3000; // from everyone, so a flood stops itself
export const MAX_BODY_BYTES = 1000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const KEY = /^[0-9a-f]{48}$/;
const CURSOR = /^\d{1,15}$/;

export function parseShape(value) {
  if (!Array.isArray(value) || value.length !== SHAPE_LENGTH) return null;
  return value.every((n) => Number.isInteger(n) && n >= 0 && n <= SHAPE_MAX) ? value : null;
}

export function parseRemoval(value) {
  const { id, key } = value ?? {};
  return typeof id === "string" && UUID.test(id) && typeof key === "string" && KEY.test(key) ? { id, key } : null;
}

export function parseReplacement(value) {
  const owned = parseRemoval(value), shape = parseShape(value?.shape);
  return owned && shape ? { ...owned, shape } : null;
}

// undefined for a bad cursor, null for the first page
export function parseCursor(value) {
  if (value === null || value === undefined) return null;
  return CURSOR.test(value) ? value : undefined;
}

// whoever adds a flower keeps the key, and only its hash is stored
export const newKey = () => randomBytes(24).toString("hex");
export const hashKey = (key) => createHash("sha256").update(key).digest("hex");

// counts a visitor for one day without keeping their address: the same address
// gives an unrelated value tomorrow
export const visitorOf = (address, day, salt) =>
  createHmac("sha256", salt).update(`${day} ${address}`).digest("hex").slice(0, 32);

// browsers send where a request came from; only this site may add or remove
export function isSameSite(origin, host) {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
