-- O check é um evento de acompanhamento auditável, sem contar como edição da obra.
create or replace function public.secap_set_work_check(
  p_record_id text, p_checked boolean, p_justification text default null
)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_checked_at timestamptz;
  v_work public.obras%rowtype;
  v_project_name text;
  v_actor_name text;
  v_before jsonb;
  v_after jsonb;
begin
  if auth.uid() is null then
    raise exception 'Acesso não aprovado.' using errcode = '42501';
  end if;
  select * into v_work from public.obras o
   where o.id = p_record_id and secap_private.obra_allowed(o, false);
  if not found then
    raise exception 'Obra indisponível para esta conta.' using errcode = '42501';
  end if;
  select jsonb_build_object('checked_at', c.checked_at, 'justification', c.justification)
    into v_before from public.secap_work_edit_checks c
   where c.user_id = auth.uid() and c.record_id = p_record_id;
  if p_checked then
    insert into public.secap_work_edit_checks(user_id, record_id, justification)
    values (auth.uid(), p_record_id, nullif(left(trim(coalesce(p_justification, '')), 1000), ''))
    on conflict (user_id, record_id) do update
      set checked_at = clock_timestamp(), justification = excluded.justification
    returning checked_at into v_checked_at;
    v_after := jsonb_build_object('checked_at', v_checked_at, 'justification', nullif(left(trim(coalesce(p_justification, '')), 1000), ''));
  else
    delete from public.secap_work_edit_checks
    where user_id = auth.uid() and record_id = p_record_id;
    if v_before is null then return null; end if;
  end if;
  select p->>'name' into v_project_name
    from public.app_state s cross join lateral jsonb_array_elements(s.body->'projects') p
   where s.id = 1 and p->>'id' = v_work.project_id limit 1;
  select secap_private.audit_actor_name(auth.uid()) into v_actor_name;
  insert into public.secap_audit_events(
    actor, who, project_id, project_name, record_id, record_name,
    field_id, field_name, before_value, after_value, before_present, after_present, action
  ) values (
    auth.uid(), coalesce(v_actor_name, 'Usuário'), v_work.project_id,
    coalesce(v_project_name, v_work.project_id), v_work.id, coalesce(v_work.nome, 'Obra'),
    '__monitor_check', 'Check do acompanhamento', v_before, v_after,
    v_before is not null, v_after is not null,
    case when p_checked then 'Marcou check de acompanhamento' else 'Removeu check de acompanhamento' end
  );
  return v_checked_at;
end $$;
revoke all on function public.secap_set_work_check(text, boolean, text) from public, anon;
grant execute on function public.secap_set_work_check(text, boolean, text) to authenticated;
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
         and e.actor is not null and e.field_id <> '__monitor_check') as last_edit_at,
      (select max(e.at) from public.secap_audit_events e
       where e.record_id = a.id and e.project_id = a.project_id
         and e.actor = auth.uid() and e.field_id <> '__monitor_check') as last_my_edit_at,
      (select c.checked_at from public.secap_work_edit_checks c
       where c.user_id = auth.uid() and c.record_id = a.id) as edit_checked_at,
      (select c.justification from public.secap_work_edit_checks c
       where c.user_id = auth.uid() and c.record_id = a.id) as edit_check_reason,
      (select max(e.at) from public.secap_audit_events e
       where e.record_id = a.id and e.project_id = a.project_id
         and e.actor is not null and e.actor <> auth.uid()
         and e.field_id <> '__monitor_check') as last_other_at
    from allowed a
  ), activity as (
    select e.id, e.record_id, e.project_id, e.at, e.actor, e.who,
      e.action, e.field_name, e.record_name, e.after_value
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




