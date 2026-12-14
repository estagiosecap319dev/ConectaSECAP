-- Notificações de mensagens não lidas e citação manual de obra no chat.
-- Uma citação digitada compartilha somente o nome informado, sem conceder acesso à obra.

alter table public.chat_conversation_members
  add column if not exists last_read_at timestamptz;

alter table public.chat_messages
  add column if not exists obra_nome text;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chat_message_obra_nome_length'
      and conrelid = 'public.chat_messages'::regclass
  ) then
    alter table public.chat_messages add constraint chat_message_obra_nome_length
      check (obra_nome is null or char_length(btrim(obra_nome)) between 1 and 200);
  end if;
end $$;

create or replace function secap_private.chat_member(target_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_conversation_members m
    join public.profiles p on p.id = m.user_id and p.role in ('administrador', 'usuario')
    where m.conversation_id = target_conversation and m.user_id = auth.uid()
  );
$$;

create or replace function public.secap_chat_unread_count()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from public.chat_messages m
  join public.chat_conversation_members mine on mine.conversation_id = m.conversation_id
  join public.profiles p on p.id = auth.uid() and p.role in ('administrador', 'usuario')
  where mine.user_id = auth.uid()
    and m.sender_id <> auth.uid()
    and m.created_at > coalesce(mine.last_read_at, mine.joined_at);
$$;
revoke all on function public.secap_chat_unread_count() from public, anon;
grant execute on function public.secap_chat_unread_count() to authenticated;

create or replace function public.secap_chat_mark_read(target_conversation uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not exists(select 1 from public.profiles where id = auth.uid() and role in ('administrador', 'usuario')) then
    raise exception 'Apenas usuários aprovados podem atualizar as notificações do chat.' using errcode = '42501';
  end if;
  update public.chat_conversation_members
     set last_read_at = now()
   where conversation_id = target_conversation and user_id = auth.uid();
  return found;
end;
$$;
revoke all on function public.secap_chat_mark_read(uuid) from public, anon;
grant execute on function public.secap_chat_mark_read(uuid) to authenticated;

-- A pessoa pode citar manualmente uma obra pelo nome mesmo sem ter acesso aos seus dados.
-- A citação não inclui identificadores de obra/projeto e não altera as permissões existentes.
drop policy if exists chat_messages_send on public.chat_messages;
create policy chat_messages_send on public.chat_messages
for insert to authenticated with check (
  sender_id = auth.uid()
  and secap_private.chat_member(conversation_id)
  and obra_id is null
  and project_id is null
);

notify pgrst, 'reload schema';
