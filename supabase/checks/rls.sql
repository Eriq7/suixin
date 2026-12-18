-- Run: supabase db query --linked -f supabase/checks/rls.sql
-- Expect the error "RLS CHECK PASSED (rolled back)". Anything else is a broken rule.
-- Two made-up users A and B; the block always raises at the end, so nothing is left behind.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  t uuid := gen_random_uuid();
  n int;
  failed text := '';
  as_user text := 'select set_config(''request.jwt.claims'', json_build_object(''sub'', %L, ''role'', ''authenticated'')::text, true)';
begin
  insert into auth.users (id, email, aud, role) values
    (a, 'rls-a@example.invalid', 'authenticated', 'authenticated'),
    (b, 'rls-b@example.invalid', 'authenticated', 'authenticated');

  -- A adds and edits a todo without passing user_id.
  execute format(as_user, a);
  execute 'set local role authenticated';
  insert into public.todos (id, text, added_on, position) values (t, '买菜', current_date, 1);
  update public.todos set text = '买水果' where id = t;
  get diagnostics n = row_count;
  if n <> 1 then failed := failed || ' A cannot edit own todo;'; end if;

  -- B must not see, edit, delete or forge A's rows.
  execute 'reset role';
  execute format(as_user, b);
  execute 'set local role authenticated';
  select count(*) into n from public.todos;
  if n <> 0 then failed := failed || ' B reads A todos;'; end if;
  update public.todos set text = 'hacked';
  get diagnostics n = row_count;
  if n <> 0 then failed := failed || ' B edits A todos;'; end if;
  delete from public.todos;
  get diagnostics n = row_count;
  if n <> 0 then failed := failed || ' B deletes A todos;'; end if;
  begin
    insert into public.todos (id, user_id, text, position) values (gen_random_uuid(), a, 'forged', 2);
    failed := failed || ' B writes row as A;';
  exception when insufficient_privilege then null;
  end;

  -- Not logged in: no access at all.
  execute 'reset role';
  execute 'set local role anon';
  begin
    select count(*) into n from public.todos;
    failed := failed || ' anon reads todos;';
  exception when insufficient_privilege then null;
  end;

  execute 'reset role';
  if failed = '' then
    raise exception 'RLS CHECK PASSED (rolled back)';
  else
    raise exception 'RLS CHECK FAILED:%', failed;
  end if;
end $$;
