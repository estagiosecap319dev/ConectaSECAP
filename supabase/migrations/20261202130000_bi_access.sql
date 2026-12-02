-- SECAP: acesso à aba BI/Painéis por usuário.
--
-- profiles.bi_access: true = o usuário vê a aba BI/Painéis; false = a aba some do menu dele.
-- Começa liberado para todos (nada muda para quem já usa); o administrador bloqueia quem não
-- precisa em Administração › Acessos. Administradores sempre veem o BI.
-- Os usuários não alteram public.profiles pela API, então só o administrador muda essa opção
-- (pela função abaixo).

alter table public.profiles add column if not exists bi_access boolean not null default true;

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
    (select jsonb_agg(jsonb_build_object('request_id', r.id, 'bi_access', p.bi_access))
       from public.account_requests r
       join public.profiles p on lower(p.email) = lower(r.email)),
    '[]'::jsonb
  );
end;
$$;
revoke all on function public.secap_bi_access_list() from public, anon;
grant execute on function public.secap_bi_access_list() to authenticated;

-- Liberar ou bloquear o BI de um usuário aprovado (somente administrador).
create or replace function public.admin_set_bi_access(request_id bigint, allowed boolean)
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
  if request_id is null or request_id < 1 or allowed is null then
    raise exception 'Solicitação ou permissão inválida.' using errcode = '22023';
  end if;

  select r.email into request_email
    from public.account_requests r
   where r.id = admin_set_bi_access.request_id and r.status = 'Aprovada';
  if not found then
    return false;
  end if;

  -- Só contas de usuário aprovado; administrador sempre vê o BI.
  update public.profiles
     set bi_access = admin_set_bi_access.allowed
   where lower(email) = lower(request_email)
     and role = 'usuario';
  return found;
end;
$$;
revoke all on function public.admin_set_bi_access(bigint, boolean) from public, anon;
grant execute on function public.admin_set_bi_access(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
