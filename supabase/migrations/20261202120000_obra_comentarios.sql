-- SECAP: comentários nas obras.
--
-- Qualquer usuário aprovado (administrador ou usuário) pode comentar nas obras que consegue ver.
-- A leitura segue a mesma regra de visibilidade das obras (o RLS de public.obras vale dentro da
-- política). O autor e o nome do autor são preenchidos pelo banco, não pelo navegador.
-- Excluir: o próprio autor ou um administrador. Não há edição: para corrigir, exclua e comente de novo.
--
-- Sem chave estrangeira para public.obras de propósito: reimportar a planilha recria as obras
-- com o mesmo id, e os comentários não podem ser apagados junto.

create table if not exists public.obra_comentarios (
  id uuid primary key default gen_random_uuid(),
  obra_id text not null,
  autor uuid not null default auth.uid(),
  autor_nome text not null default '',
  texto text not null,
  created_at timestamptz not null default now(),
  constraint obra_comentarios_texto_tamanho check (char_length(btrim(texto)) between 1 and 500)
);

create index if not exists obra_comentarios_obra_idx on public.obra_comentarios (obra_id, created_at);

create or replace function secap_private.obra_comentario_autor()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.autor := auth.uid();
  new.texto := btrim(new.texto);
  new.created_at := now();
  select coalesce(nullif(btrim(p.name), ''), p.email, 'Usuário')
    into new.autor_nome
    from public.profiles p where p.id = auth.uid();
  new.autor_nome := coalesce(new.autor_nome, 'Usuário');
  return new;
end $$;
revoke all on function secap_private.obra_comentario_autor() from public, anon, authenticated;

drop trigger if exists obra_comentarios_autor on public.obra_comentarios;
create trigger obra_comentarios_autor
  before insert on public.obra_comentarios
  for each row execute function secap_private.obra_comentario_autor();

alter table public.obra_comentarios enable row level security;

drop policy if exists obra_comentarios_select on public.obra_comentarios;
create policy obra_comentarios_select on public.obra_comentarios
  for select to authenticated
  using (exists (select 1 from public.obras o where o.id = obra_comentarios.obra_id));

drop policy if exists obra_comentarios_insert on public.obra_comentarios;
create policy obra_comentarios_insert on public.obra_comentarios
  for insert to authenticated
  with check (
    autor = auth.uid()
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('administrador', 'usuario')
    )
    and exists (select 1 from public.obras o where o.id = obra_comentarios.obra_id)
  );

drop policy if exists obra_comentarios_delete on public.obra_comentarios;
create policy obra_comentarios_delete on public.obra_comentarios
  for delete to authenticated
  using (autor = auth.uid() or public.is_admin());

revoke all on public.obra_comentarios from anon, public;
grant select, insert, delete on public.obra_comentarios to authenticated;

notify pgrst, 'reload schema';
