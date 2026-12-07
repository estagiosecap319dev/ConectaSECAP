-- SECAP: aviso de atualização exibido aos usuários ao abrir o sistema.
--
-- Uma única linha (id = 1). O administrador escreve o aviso em Administração › Aviso de
-- atualização; cada nova publicação incrementa "version", e o navegador de cada usuário mostra
-- o aviso uma vez por versão.

create table if not exists public.system_notice (
  id smallint primary key default 1 check (id = 1),
  title text not null default '',
  body text not null default '',
  active boolean not null default false,
  version integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.system_notice (id) values (1) on conflict (id) do nothing;

alter table public.system_notice enable row level security;

drop policy if exists system_notice_read on public.system_notice;
create policy system_notice_read on public.system_notice
  for select to authenticated using (true);

revoke all on public.system_notice from public, anon;
grant select on public.system_notice to authenticated;

-- Publicar ou desativar o aviso (somente administrador).
-- new_version = true faz o aviso aparecer de novo para todos.
create or replace function public.admin_save_system_notice(
  p_title text,
  p_body text,
  p_active boolean,
  p_new_version boolean
)
returns public.system_notice
language plpgsql
security definer
set search_path = ''
as $$
declare
  result public.system_notice;
begin
  if not public.is_admin() then
    raise exception 'Acesso restrito ao administrador.' using errcode = '42501';
  end if;
  if length(coalesce(p_title, '')) > 200 or length(coalesce(p_body, '')) > 10000 then
    raise exception 'Aviso muito longo.' using errcode = '22023';
  end if;

  update public.system_notice
     set title = coalesce(p_title, ''),
         body = coalesce(p_body, ''),
         active = coalesce(p_active, false),
         version = version + case when p_new_version then 1 else 0 end,
         updated_at = now()
   where id = 1
  returning * into result;
  return result;
end;
$$;
revoke all on function public.admin_save_system_notice(text, text, boolean, boolean) from public, anon;
grant execute on function public.admin_save_system_notice(text, text, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';
