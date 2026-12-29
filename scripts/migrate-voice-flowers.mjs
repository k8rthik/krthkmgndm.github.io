// Creates the gallery's tables, and the login the site uses, which can list, add,
// change and remove flowers and nothing else. Safe to run again.
//   OWNER_URL=... GALLERY_PASSWORD=<48 hex characters> node scripts/migrate-voice-flowers.mjs
import { neon } from "@neondatabase/serverless";

const { OWNER_URL, GALLERY_PASSWORD } = process.env;
if (!OWNER_URL || !/^[0-9a-f]{48}$/.test(GALLERY_PASSWORD ?? "")) {
  console.error("Set OWNER_URL, and GALLERY_PASSWORD to 48 hex characters.");
  process.exit(1);
}
const sql = neon(OWNER_URL);

await sql`
  create table if not exists flowers (
    id uuid primary key default gen_random_uuid(),
    place bigint generated always as identity unique,
    shape smallint[] not null check (cardinality(shape) = 9 and 0 <= all (shape) and 1000 >= all (shape)),
    key_hash text not null,
    added date not null default current_date
  )`;
await sql`
  create table if not exists flower_adds (
    day date not null,
    visitor text not null,
    adds integer not null,
    primary key (day, visitor)
  )`;
const [login] = await sql`select 1 from pg_roles where rolname = 'gallery'`;
// a role cannot take a parameter here, and the password is known to be plain hex
await sql.query(`${login ? "alter" : "create"} role gallery login password '${GALLERY_PASSWORD}'`);
await sql`grant select, insert, update, delete on flowers to gallery`;
await sql`grant select, insert, update, delete on flower_adds to gallery`;

const [{ count }] = await sql`select count(*)::int from flowers`;
console.log(`ready, ${count} flowers`);
