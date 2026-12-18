-- Confirmação individual de edição; não altera o registro nem as pendências de dados.
create table if not exists public.secap_work_edit_checks (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id text not null,
  checked_at timestamptz not null default clock_timestamp(),
  primary  key (user_id, record_id)
);
alter table public.secap_work_edit_checks enable row level security;
revoke all on public.secap_work_edit_checks from public, anon, authenticated;

create or replace function public.secap_set_work_edit_check(p_record_id text, p_checked boolean)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_checked_at timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.obras o where o.id = p_record_id
      and secap_private.obra_allowed(o, false)
  ) then
    raise exception 'Obra indisponível para esta conta.' using errcode = '42501';
  end if;
  if p_checked then
    insert into public.secap_work_edit_checks(user_id, record_id)
    values (auth.uid(), p_record_id)
    on conflict (user_id, record_id) do update set checked_at = clock_timestamp()
    returning checked_at into v_checked_at;
  else
    delete from public.secap_work_edit_checks
    where user_id = auth.uid() and record_id = p_record_id;
  end if;
  return v_checked_at;
end $$;
revoke all on function public.secap_set_work_edit_check(text, boolean) from public, anon;
grant execute on function public.secap_set_work_edit_check(text, boolean) to authenticated;

create or replace function public.secap_my_work_monitor(p_activity_limit integer default 40)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_member(), false) then
    raise exception 'Acesso não aprovado.' using errcode = '42501';
  end if;
  with allowed as (
    select o.id, o.project_id, o.created_at, o.updated_at
    from public.obras o
    where secap_private.obra_allowed(o, false)
  ), work as (
    select a.id, a.project_id, a.created_at, a.updated_at,
      (select max(v.viewed_at) from public.secap_work_views v
       where v.user_id = auth.uid() and v.record_id = a.id) as last_viewed_at,
      (select max(e.at) from public.secap_audit_events e
       where e.record_id = a.id and e.project_id = a.project_id
         and e.actor is not null) as last_edit_at,
      (select max(e.at) from public.secap_audit_events e
       where e.record_id = a.id and e.project_id = a.project_id
         and e.actor = auth.uid()) as last_my_edit_at,
      (select c.checked_at from public.secap_work_edit_checks c
       where c.user_id = auth.uid() and c.record_id = a.id) as edit_checked_at,
      (select max(e.at) from public.secap_audit_events e
       where e.record_id = a.id and e.project_id = a.project_id
         and e.actor is not null and e.actor <> auth.uid()) as last_other_at
    from allowed a
  ), activity as (
    select e.id, e.record_id, e.project_id, e.at, e.actor, e.who,
      e.action, e.field_name, e.record_name
    from public.secap_audit_events e
    join allowed a on a.id = e.record_id and a.project_id = e.project_id
    order by e.at desc
    limit least(greatest(coalesce(p_activity_limit,40),1),200)
  )
  select jsonb_build_object(
    'works', coalesce((select jsonb_agg(to_jsonb(w)) from work w), '[]'::jsonb),
    'activities', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from activity x), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'record_id', c.obra_id, 'at', c.created_at,
      'who', c.autor_nome, 'actor', c.autor, 'action', 'Nova observação registrada',
      'field_name', '', 'record_name', '') order by c.created_at desc)
      from (select c.* from public.obra_comentarios c
            join allowed a on a.id = c.obra_id
            order by c.created_at desc
            limit least(greatest(coalesce(p_activity_limit,40),1),200)) c), '[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.secap_my_work_monitor(integer) from public, anon;
grant execute on function public.secap_my_work_monitor(integer) to authenticated;
notify pgrst, 'reload schema';


