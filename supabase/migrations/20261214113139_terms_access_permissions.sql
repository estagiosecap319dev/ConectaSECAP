-- Permissões individuais para a aba Termos de compromisso.
begin;

alter table public.profiles
  add column if not exists terms_access boolean not null default true,
  add column if not exists terms_edit boolean not null default true;

create or replace function public.secap_terms_access_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(public.is_admin(),false) then
    raise exception 'Acesso restrito ao administrador.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('request_id',r.id,'terms_access',p.terms_access,'terms_edit',p.terms_edit))
      from public.account_requests r
      join public.profiles p on lower(p.email)=lower(r.email)
  ),'[]'::jsonb);
end;
$$;
revoke all on function public.secap_terms_access_list() from public,anon;
grant execute on function public.secap_terms_access_list() to authenticated;

create or replace function public.admin_set_terms_access_mode(request_id bigint, allowed boolean, editable boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare request_email text;
begin
  if not coalesce(public.is_admin(),false) then
    raise exception 'Acesso restrito ao administrador.' using errcode='42501';
  end if;
  if request_id is null or request_id<1 or allowed is null or editable is null or (not allowed and editable) then
    raise exception 'Solicitação ou permissão inválida.' using errcode='22023';
  end if;
  select r.email into request_email from public.account_requests r
   where r.id=admin_set_terms_access_mode.request_id and r.status='Aprovada';
  if not found then return false; end if;
  update public.profiles set terms_access=admin_set_terms_access_mode.allowed,
    terms_edit=admin_set_terms_access_mode.editable
   where lower(email)=lower(request_email) and role='usuario';
  return found;
end;
$$;
revoke all on function public.admin_set_terms_access_mode(bigint,boolean,boolean) from public,anon;
grant execute on function public.admin_set_terms_access_mode(bigint,boolean,boolean) to authenticated;

-- Membros recebem somente termos dos projetos permitidos e somente quando liberados.
create or replace function public.secap_read_state()
returns jsonb language plpgsql security definer set search_path='' as $$
declare body_value jsonb; personal jsonb; member_email text; terms_allowed boolean;
begin
  if not coalesce(public.is_member(),false) then raise exception 'Acesso não aprovado.' using errcode='42501'; end if;
  select body into body_value from public.app_state where id=1;
  if body_value is null then return body_value; end if;
  if coalesce(public.is_admin(),false) then return jsonb_set(body_value,'{logs}','[]'::jsonb); end if;
  select body into personal from public.secap_member_state where owner=auth.uid();
  select lower(email),coalesce(terms_access,true) into member_email,terms_allowed from public.profiles where id=auth.uid();
  return jsonb_build_object(
    'projects',coalesce((select jsonb_agg((p-'records')||jsonb_build_object('records','[]'::jsonb)) from jsonb_array_elements(coalesce(body_value->'projects','[]')) p where secap_private.project_allowed(p->>'id')),'[]'::jsonb),
    'users','[]'::jsonb,
    'notes',coalesce(personal->'notes','[]'::jsonb),
    'terms',case when terms_allowed then coalesce((select jsonb_agg(t) from jsonb_array_elements(coalesce(body_value->'terms','[]')) t where secap_private.project_allowed(t->>'project')),'[]'::jsonb) else '[]'::jsonb end,
    'logs','[]'::jsonb,
    'projectWorkAccess',jsonb_build_object(auth.uid()::text,coalesce(body_value->'projectWorkAccess'->auth.uid()::text,'{}'::jsonb)),
    'fieldPermissions',jsonb_build_object(member_email,coalesce(body_value->'fieldPermissions'->member_email,'{}'::jsonb)),
    'rowFilters',jsonb_build_object(member_email,coalesce(body_value->'rowFilters'->member_email,'{}'::jsonb))
  );
end;
$$;

-- Mantém todas as proteções existentes ao salvar projetos, BI e configurações.
-- A lista de termos do membro é mesclada apenas dentro dos projetos visíveis.
create or replace function public.secap_save_project_state(projects jsonb, expected_projects jsonb, personal_state jsonb default '{}')
returns boolean language plpgsql security definer set search_path='' as $$
declare saved jsonb; current_visible jsonb; next_projects jsonb; item jsonb;
  terms_allowed boolean; terms_editable boolean; current_terms jsonb; incoming_terms jsonb; next_terms jsonb;
begin
  if not coalesce(public.is_member(),false) or coalesce(public.is_admin(),false) then raise exception 'Operação inválida.' using errcode='42501'; end if;
  if jsonb_typeof(projects)<>'array' or jsonb_typeof(expected_projects)<>'array' then raise exception 'Projetos inválidos.'; end if;
  if jsonb_typeof(coalesce(personal_state,'{}'::jsonb))<>'object' then raise exception 'Dados pessoais inválidos.'; end if;
  select body into saved from public.app_state where id=1 for update;
  select coalesce(jsonb_agg(p),'[]'::jsonb) into current_visible from jsonb_array_elements(coalesce(saved->'projects','[]'::jsonb)) p where secap_private.project_allowed(p->>'id');
  if current_visible is distinct from expected_projects then raise exception 'Os projetos ou suas permissões mudaram. Recarregue antes de salvar.' using errcode='40001'; end if;
  if (select coalesce(jsonb_agg(p->>'id' order by p->>'id'),'[]'::jsonb) from jsonb_array_elements(projects) p) is distinct from (select coalesce(jsonb_agg(p->>'id' order by p->>'id'),'[]'::jsonb) from jsonb_array_elements(current_visible) p) then raise exception 'Somente administradores podem criar ou excluir pastas de projeto.' using errcode='42501'; end if;
  for item in select value from jsonb_array_elements(projects) loop
    if (item-'records') is distinct from (select p-'records' from jsonb_array_elements(current_visible) p where p->>'id'=item->>'id') and not secap_private.project_allowed(item->>'id',true) then raise exception 'Você não pode editar este projeto.' using errcode='42501'; end if;
    if exists(select 1 from jsonb_array_elements(current_visible) cv cross join lateral (select key from jsonb_object_keys(item||cv) keys(key) where key like 'bi%' or key='milestones') k where cv->>'id'=item->>'id' and (item->k.key) is distinct from (cv->k.key))
       and exists(select 1 from public.profiles pr where pr.id=auth.uid() and (not pr.bi_access or not pr.bi_edit)) then raise exception 'BI/Painéis: permissão somente de leitura.' using errcode='42501'; end if;
    if exists(select 1 from jsonb_array_elements(current_visible) cv where cv->>'id'=item->>'id' and ((item->'sheetSync') is distinct from (cv->'sheetSync') or (item->'financeFormulas') is distinct from (cv->'financeFormulas'))) then raise exception 'Somente administradores podem conectar planilhas ou alterar fórmulas financeiras.' using errcode='42501'; end if;
  end loop;
  select jsonb_agg(coalesce((select n-'records'||'{"records":[]}'::jsonb from jsonb_array_elements(projects) n where n->>'id'=p->>'id'),p)) into next_projects from jsonb_array_elements(coalesce(saved->'projects','[]'::jsonb)) p;

  if personal_state ? 'terms' then
    select coalesce(terms_access,true),coalesce(terms_edit,true) into terms_allowed,terms_editable from public.profiles where id=auth.uid();
    if not terms_allowed then raise exception 'Você não tem acesso aos Termos de compromisso.' using errcode='42501'; end if;
    incoming_terms:=personal_state->'terms';
    if jsonb_typeof(incoming_terms)<>'array' then raise exception 'Lista de termos inválida.'; end if;
    if exists(select 1 from jsonb_array_elements(incoming_terms) t where jsonb_typeof(t)<>'object' or coalesce(t->>'id','')='' or coalesce(t->>'project','')='' or not secap_private.project_allowed(t->>'project')) then raise exception 'Termo inválido ou fora dos projetos permitidos.' using errcode='42501'; end if;
    if exists(select 1 from jsonb_array_elements(incoming_terms) t group by t->>'id' having count(*)>1) then raise exception 'Há termos duplicados.'; end if;
    current_terms:=coalesce((select jsonb_agg(t) from jsonb_array_elements(coalesce(saved->'terms','[]'::jsonb)) t where secap_private.project_allowed(t->>'project')),'[]'::jsonb);
    if not terms_editable and incoming_terms is distinct from current_terms then raise exception 'Termos de compromisso: permissão somente para visualizar.' using errcode='42501'; end if;
    if terms_editable then
      select coalesce(jsonb_agg(t),'[]'::jsonb) into next_terms from jsonb_array_elements(coalesce(saved->'terms','[]'::jsonb)) t where not secap_private.project_allowed(t->>'project');
      next_terms:=next_terms||incoming_terms;
    else next_terms:=coalesce(saved->'terms','[]'::jsonb); end if;
  else next_terms:=coalesce(saved->'terms','[]'::jsonb);
  end if;

  update public.app_state set body=jsonb_set(jsonb_set(saved,'{projects}',coalesce(next_projects,'[]'::jsonb)),'{terms}',next_terms),updated_at=now() where id=1;
  if jsonb_typeof(coalesce(personal_state->'notes','[]'::jsonb))<>'array' or jsonb_typeof(coalesce(personal_state->'logs','[]'::jsonb))<>'array' then raise exception 'Dados pessoais inválidos.'; end if;
  insert into public.secap_member_state(owner,body) values(auth.uid(),jsonb_build_object('notes',coalesce(personal_state->'notes','[]'::jsonb),'logs',coalesce(personal_state->'logs','[]'::jsonb))) on conflict(owner) do update set body=jsonb_set(excluded.body,'{logs}',
    (select coalesce(jsonb_agg(entry),'[]'::jsonb) from (select distinct value as entry from jsonb_array_elements(coalesce(public.secap_member_state.body->'logs','[]'::jsonb)||coalesce(excluded.body->'logs','[]'::jsonb))) preserved_logs));
  return true;
end;
$$;

revoke all on function public.secap_read_state(),public.secap_save_project_state(jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.secap_read_state(),public.secap_save_project_state(jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
