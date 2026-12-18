-- 条目表：字段对应 lib/todoCore.ts 的 Todo。id 由前端生成，前端不传 user_id。
create table public.todos (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text text not null check (length(btrim(text)) > 0),
  added_on date,                -- null = 待定
  position integer not null,
  place text not null default 'list' check (place in ('list', 'priority', 'done')),
  priority_rank smallint check (priority_rank between 1 and 3),
  done_at timestamptz
);

create index todos_user_id_idx on public.todos (user_id);

alter table public.todos enable row level security;

create policy "own rows only" on public.todos
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.todos from anon, authenticated;
grant select, insert, update, delete on public.todos to authenticated;

-- 实时同步：另一台设备改了，几秒内推过来。
alter publication supabase_realtime add table public.todos;
