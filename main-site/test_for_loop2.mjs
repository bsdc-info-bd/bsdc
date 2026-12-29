import { PGlite } from '@electric-sql/pglite';
const db = await new PGlite();
// Test: for loop over SELECT unnest
try {
  await db.exec(`
    create or replace function test_for_select() returns int
    language plpgsql
    as $$
    declare
      v_skill text;
      v_skills text[] := array['a','b'];
    begin
      for v_skill in select unnest(v_skills) loop
        null;
      end loop;
      return 1;
    end;
    $$;
  `);
  console.log('Test (for...in select unnest): OK');
} catch (e) {
  console.error(`Test failed: ${e.message}`);
}
