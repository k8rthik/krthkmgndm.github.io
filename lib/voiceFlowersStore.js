// Where the gallery lives. Every statement stands alone, so each is one HTTP
// request to Neon and no connection is held.
import { neon } from "@neondatabase/serverless";
import { ADDS_PER_DAY, ADDS_PER_VISITOR, PAGE_SIZE } from "./voiceFlowers.js";

let sql;
const db = () => {
  if (!sql) {
    if (!process.env.VOICE_FLOWERS_DATABASE_URL) throw new Error("VOICE_FLOWERS_DATABASE_URL is not set");
    sql = neon(process.env.VOICE_FLOWERS_DATABASE_URL);
  }
  return sql;
};

export async function listFlowers(before) {
  const rows = await db()`
    select id, place::text as cursor, shape from flowers
    where ${before}::bigint is null or place < ${before}::bigint
    order by flowers.place desc limit ${PAGE_SIZE + 1}`;
  const page = rows.slice(0, PAGE_SIZE);
  return {
    flowers: page.map(({ id, shape }) => ({ id, shape })),
    next: rows.length > PAGE_SIZE ? page[page.length - 1].cursor : null,
  };
}

// null when this visitor, or everyone together, has added enough for today.
// Counting and adding are one statement, so nobody can slip past by hurrying.
export async function addFlower({ shape, keyHash, visitor, day }) {
  const [row] = await db()`
    with today as (
      insert into flower_adds (day, visitor, adds) values (${day}, ${visitor}, 1), (${day}, 'everyone', 1)
      on conflict (day, visitor) do update set adds = flower_adds.adds + 1
      returning visitor, adds
    )
    insert into flowers (shape, key_hash)
    select ${shape}::smallint[], ${keyHash}
    where (select adds from today where visitor <> 'everyone') <= ${ADDS_PER_VISITOR}
      and (select adds from today where visitor = 'everyone') <= ${ADDS_PER_DAY}
    returning id`;
  return row?.id ?? null;
}

// A new shape for a flower already there, moved to the front. Counts towards the
// day like any other. "missing" when it is not there or the key is wrong.
export async function replaceFlower({ id, shape, keyHash, visitor, day }) {
  const [row] = await db()`
    with today as (
      insert into flower_adds (day, visitor, adds) values (${day}, ${visitor}, 1), (${day}, 'everyone', 1)
      on conflict (day, visitor) do update set adds = flower_adds.adds + 1
      returning visitor, adds
    ), allowed as (
      select bool_and(adds <= case when visitor = 'everyone' then ${ADDS_PER_DAY}::int else ${ADDS_PER_VISITOR}::int end) as yes from today
    ), changed as (
      update flowers set shape = ${shape}::smallint[], place = default, added = current_date
      where id = ${id} and key_hash = ${keyHash} and (select yes from allowed)
      returning id
    )
    select (select yes from allowed) as allowed, exists (select 1 from changed) as replaced`;
  return !row.allowed ? "full" : row.replaced ? "replaced" : "missing";
}

export async function forgetOldVisitors(day) {
  await db()`delete from flower_adds where day < ${day}`;
}

export async function removeFlower(id, keyHash) {
  const rows = await db()`delete from flowers where id = ${id} and key_hash = ${keyHash} returning id`;
  return rows.length > 0;
}
