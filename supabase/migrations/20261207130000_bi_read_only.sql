begin;
alter table public.profiles add column if not exists bi_edit boolean not null default true;

-- Lista para a tela de acessos: uma linha por cadastro com a opção do BI.
create or replace function public.secap_bi_access_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador.' using errcode = '42501';
  end if;
  return coalesce(
    (select jsonb_agg(jsonb_build_object('request_id', r.id, 'bi_access', p.bi_access, 'bi_edit', p.bi_edit))
       from public.account_requests r
       join public.profiles p on lower(p.email) = lower(r.email)),
    '[]'::jsonb
  );
end;
$$;
revoke all on function public.secap_bi_access_list() from public, anon;
grant execute on function public.secap_bi_access_list() to authenticated;

-- Liberar ou bloquear o BI de um usuário aprovado (somente administrador).
create or replace function public.admin_set_bi_access_mode(request_id bigint, allowed boolean, editable boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_email text;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador.' using errcode = '42501';
  end if;
  if request_id is null or request_id < 1 or allowed is null or editable is null or (not allowed and editable) then
    raise exception 'Solicitação ou permissão inválida.' using errcode = '22023';
  end if;

  select r.email into request_email
    from public.account_requests r
   where r.id = admin_set_bi_access_mode.request_id and r.status = 'Aprovada';
  if not found then
    return false;
  end if;

  -- Só contas de usuário aprovado; administrador sempre vê o BI.
  update public.profiles
     set bi_access = admin_set_bi_access_mode.allowed, bi_edit = admin_set_bi_access_mode.editable
   where lower(email) = lower(request_email)
     and role = 'usuario';
  return found;
end;
$$;
revoke all on function public.admin_set_bi_access_mode(bigint, boolean, boolean) from public, anon;
grant execute on function public.admin_set_bi_access_mode(bigint, boolean, boolean) to authenticated;

-- Protege as configurações persistidas de BI também contra gravações diretas pela RPC.
-- Preserva as outras verificações da função instalada.
do $$
declare
  fn regprocedure := 'public.secap_save_project_state(jsonb,jsonb,jsonb)'::regprocedure;
  def text := pg_get_functiondef(fn);
  guard text := $g$
  if exists (select 1 from public.profiles pr where pr.id=auth.uid() and (not pr.bi_access or not pr.bi_edit)) and exists (
    select 1 from jsonb_array_elements(current_visible) cv
    cross join lateral (select key from jsonb_object_keys(item || cv) as keys(key) where key like 'bi%' or key = 'milestones') k
    where cv->>'id'=item->>'id' and (item->k.key) is distinct from (cv->k.key)
  ) then
    raise exception 'BI/Painéis: permissão somente de leitura.' using errcode='42501';
  end if;
 end loop;$g$;
begin
  if position('BI/Painéis: permissão somente de leitura.' in def)>0 then return; end if;
  if def !~ 'end loop;' then raise exception 'Definição inesperada de secap_save_project_state.'; end if;
  execute regexp_replace(def, '\s*end loop;', guard);
end $$;
notify pgrst, 'reload schema';

commit;
