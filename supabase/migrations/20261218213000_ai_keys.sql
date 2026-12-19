-- key 保险箱：每个账号一行，只存浏览器用登录密码加密过的 AI key（字段对应 lib/keyVault.ts 的 SealedKey）。
-- 明文 key 从不进这张表。
create table public.ai_keys (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  provider text not null check (provider in ('openai', 'anthropic', 'google')),
  salt text not null,
  iv text not null,
  ciphertext text not null,
  iterations integer not null check (iterations > 0)
);

alter table public.ai_keys enable row level security;

create policy "own row only" on public.ai_keys
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.ai_keys from anon, authenticated;
grant select, insert, update on public.ai_keys to authenticated;
