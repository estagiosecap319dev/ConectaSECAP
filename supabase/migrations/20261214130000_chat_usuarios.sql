-- Chat entre usuários aprovados do Conecta SECAP.
-- Mensagens são texto simples e referências opcionais a obras; conversas e mensagens
-- são eliminadas após 30 dias sem atividade e mensagens antigas são removidas diariamente.

create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct' check (kind = 'direct'),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now()
);

create table if not exists public.chat_conversation_members (
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  obra_id text,
  project_id text,
  created_at timestamptz not null default now(),
  constraint chat_message_work_pair check ((obra_id is null) = (project_id is null))
);

create index if not exists chat_members_user_idx on public.chat_conversation_members(user_id, conversation_id);
create index if not exists chat_messages_conversation_time_idx on public.chat_messages(conversation_id, created_at desc);
create index if not exists chat_conversations_activity_idx on public.chat_conversations(last_activity_at);

create or replace function secap_private.chat_member(target_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_conversation_members m
    where m.conversation_id = target_conversation and m.user_id = auth.uid()
  );
$$;
revoke all on function secap_private.chat_member(uuid) from public, anon;
grant execute on function secap_private.chat_member(uuid) to authenticated;

create or replace function secap_private.chat_refresh_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.chat_conversations set last_activity_at = now() where id = new.conversation_id;
  return new;
end;
$$;
revoke all on function secap_private.chat_refresh_activity() from public, anon, authenticated;
drop trigger if exists chat_messages_refresh_activity on public.chat_messages;
create trigger chat_messages_refresh_activity after insert on public.chat_messages
for each row execute function secap_private.chat_refresh_activity();

alter table public.chat_conversations enable row level security;
alter table public.chat_conversation_members enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists chat_conversations_read on public.chat_conversations;
create policy chat_conversations_read on public.chat_conversations
for select to authenticated using (secap_private.chat_member(id));

drop policy if exists chat_members_read on public.chat_conversation_members;
create policy chat_members_read on public.chat_conversation_members
for select to authenticated using (secap_private.chat_member(conversation_id));

drop policy if exists chat_messages_read on public.chat_messages;
create policy chat_messages_read on public.chat_messages
for select to authenticated using (secap_private.chat_member(conversation_id));

drop policy if exists chat_messages_send on public.chat_messages;
create policy chat_messages_send on public.chat_messages
for insert to authenticated with check (
  sender_id = auth.uid()
  and secap_private.chat_member(conversation_id)
  and (project_id is null or (
    secap_private.project_allowed(project_id, false)
    and exists(select 1 from public.obras o where o.id = obra_id and o.project_id = chat_messages.project_id)
  ))
);

revoke all on public.chat_conversations, public.chat_conversation_members, public.chat_messages from anon, public;
grant select on public.chat_conversations, public.chat_conversation_members, public.chat_messages to authenticated;
grant insert on public.chat_messages to authenticated;

create or replace function public.secap_chat_users()
returns table(id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(btrim(p.name), ''), 'Usuário SECAP')
  from public.profiles p
  where p.role in ('administrador', 'usuario')
    and auth.uid() is not null
    and exists(select 1 from public.profiles me where me.id = auth.uid() and me.role in ('administrador', 'usuario'))
  order by coalesce(nullif(btrim(p.name), ''), 'Usuário SECAP');
$$;
revoke all on function public.secap_chat_users() from public, anon;
grant execute on function public.secap_chat_users() to authenticated;

create or replace function public.secap_chat_open_direct(target_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_conversation uuid;
begin
  if auth.uid() is null or target_user is null or target_user = auth.uid() then
    raise exception 'Selecione outro usuário aprovado.' using errcode = '22023';
  end if;
  if not exists(select 1 from public.profiles where id = auth.uid() and role in ('administrador', 'usuario'))
     or not exists(select 1 from public.profiles where id = target_user and role in ('administrador', 'usuario')) then
    raise exception 'O chat está disponível apenas para usuários aprovados.' using errcode = '42501';
  end if;

  select c.id into new_conversation
  from public.chat_conversations c
  where c.kind = 'direct'
    and exists(select 1 from public.chat_conversation_members a where a.conversation_id = c.id and a.user_id = auth.uid())
    and exists(select 1 from public.chat_conversation_members b where b.conversation_id = c.id and b.user_id = target_user)
    and (select count(*) from public.chat_conversation_members m where m.conversation_id = c.id) = 2
  order by c.last_activity_at desc limit 1;

  if new_conversation is not null then return new_conversation; end if;

  insert into public.chat_conversations(created_by) values(auth.uid()) returning id into new_conversation;
  insert into public.chat_conversation_members(conversation_id, user_id)
  values (new_conversation, auth.uid()), (new_conversation, target_user);
  return new_conversation;
end;
$$;
revoke all on function public.secap_chat_open_direct(uuid) from public, anon;
grant execute on function public.secap_chat_open_direct(uuid) to authenticated;

create or replace function public.secap_chat_list_previews()
returns table(conversation_id uuid, last_body text, last_sender_id uuid, last_created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select c.id, latest.body, latest.sender_id, latest.created_at
  from public.chat_conversations c
  join public.chat_conversation_members mine on mine.conversation_id = c.id and mine.user_id = auth.uid()
  left join lateral (
    select m.body, m.sender_id, m.created_at
    from public.chat_messages m
    where m.conversation_id = c.id
    order by m.created_at desc limit 1
  ) latest on true
  order by c.last_activity_at desc;
$$;
revoke all on function public.secap_chat_list_previews() from public, anon;
grant execute on function public.secap_chat_list_previews() to authenticated;

-- Permite que o envio e recebimento das mensagens atualizem o chat em tempo real.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages') then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end $$;

-- Exclusão diária: mensagens com mais de 30 dias e conversas sem atividade nos últimos 30 dias.
create extension if not exists pg_cron;
create or replace function secap_private.chat_cleanup_expired()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.chat_messages where created_at < now() - interval '30 days';
  delete from public.chat_conversations where last_activity_at < now() - interval '30 days';
end;
$$;
revoke all on function secap_private.chat_cleanup_expired() from public, anon, authenticated;
do $$
declare old_job bigint;
begin
  select jobid into old_job from cron.job where jobname = 'secap-chat-cleanup';
  if old_job is not null then perform cron.unschedule(old_job); end if;
  perform cron.schedule('secap-chat-cleanup', '15 3 * * *', 'select secap_private.chat_cleanup_expired()');
end $$;

notify pgrst, 'reload schema';
