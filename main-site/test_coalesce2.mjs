import { PGlite } from '@electric-sql/pglite';
const db = await new PGlite();
// Test coalesce in return
try {
  await db.exec(`
    create or replace function test_return() returns boolean
    language plpgsql
    as $$
    declare
      v_inserted boolean;
    begin
      v_inserted := true;
      return coalesce(v_inserted, false);
    end;
    $$;
  `);
  console.log('return coalesce: OK');
} catch (e) {
  console.error(`return coalesce: ${e.message}`);
}
// Test coalesce in if
try {
  await db.exec(`
    create or replace function test_if() returns boolean
    language plpgsql
    as $$
    declare
      v_secret text;
    begin
      v_secret := 'abc';
      if char_length(coalesce(v_secret, '')) < 32 then
        return true;
      end if;
      return false;
    end;
    $$;
  `);
  console.log('if coalesce: OK');
} catch (e) {
  console.error(`if coalesce: ${e.message}`);
}
// Test coalesce in assignment
try {
  await db.exec(`
    create or replace function test_assign() returns text
    language plpgsql
    as $$
    declare
      v_url text;
    begin
      v_url := null;
      v_url := coalesce(nullif(btrim(v_url), ''), 'https://example.com');
      return v_url;
    end;
    $$;
  `);
  console.log('assign coalesce: OK');
} catch (e) {
  console.error(`assign coalesce: ${e.message}`);
}
