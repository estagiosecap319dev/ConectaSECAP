-- A obra nova precisa entrar na seleção do criador antes do WITH CHECK e do
-- SELECT usado pelo INSERT ... RETURNING. A transação desfaz o vínculo se
-- qualquer validação posterior rejeitar o INSERT.
begin;

create or replace function secap_private.assign_new_work_to_creator()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  uid text := auth.uid()::text;
  body_value jsonb;
  works jsonb;
begin
  if uid is null or not secap_private.project_allowed(new.project_id, true) then
    raise exception 'Sem permissão para criar obras neste projeto.' using errcode = '42501';
  end if;
  if public.is_admin() then return new; end if;
  -- Impede que um UPSERT de uma obra existente atribua acesso ao chamador.
  if exists (select 1 from public.obras where id = new.id) then
    raise exception 'Já existe uma obra com este identificador.' using errcode = '23505';
  end if;

  select body into body_value from public.app_state where id = 1 for update;
  if body_value is null then
    raise exception 'Configuração de permissões do projeto indisponível.' using errcode = '42501';
  end if;
  works := body_value -> 'projectWorkAccess' -> uid -> new.project_id;
  if jsonb_typeof(works) is distinct from 'array' then works := '[]'::jsonb; end if;
  if not (works ? new.id) then
    body_value := jsonb_set(body_value, '{projectWorkAccess}',
      coalesce(body_value -> 'projectWorkAccess', '{}'::jsonb), true);
    body_value := jsonb_set(body_value, array['projectWorkAccess', uid],
      coalesce(body_value -> 'projectWorkAccess' -> uid, '{}'::jsonb), true);
    update public.app_state
       set body = jsonb_set(
         body_value,
         array['projectWorkAccess', uid, new.project_id],
         works || to_jsonb(new.id),
         true
       )
     where id = 1;
  end if;
  return new;
end $$;

revoke all on function secap_private.assign_new_work_to_creator() from public, anon, authenticated;
drop trigger if exists secap_assign_new_work_to_creator on public.obras;
create trigger secap_assign_new_work_to_creator
  before insert on public.obras
  for each row execute function secap_private.assign_new_work_to_creator();

-- O formulário usa este valor inicial. Ele não representa uma edição do campo.
create or replace function secap_private.obra_default_status_allowed(v text)
returns boolean language sql immutable set search_path = '' as $$
  select v in ('Planejamento', 'Ainda não definido');
$$;
revoke all on function secap_private.obra_default_status_allowed(text) from public, anon;

-- Atualiza somente a comparação do status no gatilho existente, preservando
-- todas as demais validações de campo configuradas no banco.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.guard_obras_field_permissions()'::regprocedure) into definition;
  if definition not like '%new.status is distinct from ''Planejamento''%' then
    raise exception 'Versão inesperada de guard_obras_field_permissions; revise antes de aplicar.';
  end if;
  definition := replace(definition,
    'new.status is distinct from ''Planejamento''',
    'not secap_private.obra_default_status_allowed(new.status)');
  execute definition;
end $$;

commit;
