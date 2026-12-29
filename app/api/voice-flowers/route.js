import { NextResponse } from "next/server";
import {
  MAX_BODY_BYTES, hashKey, isSameSite, newKey, parseCursor, parseRemoval, parseReplacement, parseShape, visitorOf,
} from "../../../lib/voiceFlowers";
import { addFlower, forgetOldVisitors, listFlowers, removeFlower, replaceFlower } from "../../../lib/voiceFlowersStore";

export const dynamic = "force-dynamic";

const ok = (data, init) => NextResponse.json({ success: true, data, error: null }, init);
const no = (status, error) => NextResponse.json({ success: false, data: null, error }, { status });

const failed = (doing, error) => {
  console.error(`voice-flowers: ${doing} failed`, error);
  return no(503, "The gallery could not be reached. Try again in a moment.");
};

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function GET(request) {
  const before = parseCursor(request.nextUrl.searchParams.get("before"));
  if (before === undefined) return no(400, "That page does not exist.");
  try {
    // a short shared cache, so a busy day does not keep the database awake
    return ok(await listFlowers(before), {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=300" },
    });
  } catch (error) {
    return failed("list", error);
  }
}

const FULL = "The gallery has all the flowers it can take today. Come back tomorrow.";
const MISSING = "That flower could not be found.";
const fromHere = (request) => isSameSite(request.headers.get("origin"), request.headers.get("host"));

function visit(request) {
  const salt = process.env.VOICE_FLOWERS_SALT;
  if (!salt) throw new Error("VOICE_FLOWERS_SALT is not set");
  const day = new Date().toISOString().slice(0, 10);
  const address = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  return { day, visitor: visitorOf(address, day, salt) };
}

export async function POST(request) {
  if (!fromHere(request)) return no(403, "Flowers can only be added from the page itself.");
  const shape = parseShape((await readBody(request))?.shape);
  if (!shape) return no(400, "That is not a flower.");
  try {
    const { day, visitor } = visit(request), key = newKey();
    const id = await addFlower({ shape, keyHash: hashKey(key), visitor, day });
    if (!id) return no(429, FULL);
    await forgetOldVisitors(day).catch((error) => console.error("voice-flowers: tidying failed", error));
    return ok({ id, key }, { status: 201 });
  } catch (error) {
    return failed("add", error);
  }
}

export async function PUT(request) {
  if (!fromHere(request)) return no(403, "Flowers can only be replaced from the page itself.");
  const replacement = parseReplacement(await readBody(request));
  if (!replacement) return no(400, "That is not a flower.");
  try {
    const { id, key, shape } = replacement;
    const outcome = await replaceFlower({ id, shape, keyHash: hashKey(key), ...visit(request) });
    if (outcome === "full") return no(429, FULL);
    return outcome === "replaced" ? ok({ id }) : no(404, MISSING);
  } catch (error) {
    return failed("replace", error);
  }
}

export async function DELETE(request) {
  if (!fromHere(request)) return no(403, "Flowers can only be removed from the page itself.");
  const removal = parseRemoval(await readBody(request));
  if (!removal) return no(400, MISSING);
  try {
    return (await removeFlower(removal.id, hashKey(removal.key))) ? ok({ id: removal.id }) : no(404, MISSING);
  } catch (error) {
    return failed("remove", error);
  }
}
