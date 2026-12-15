-- O PostgREST repete falhas de serialização. Um conflito de edição só
-- se resolve depois de recarregar os dados. Preserve a versão instalada
-- de cada função, inclusive as permissões e as regras de acesso.
do $migration$
declare
  fn regprocedure;
  original text;
  corrigida text;
begin
  foreach fn in array array[
    'public.secap_save_project_state(jsonb,jsonb,jsonb)'::regprocedure,
    'public.secap_recover_audit(uuid,boolean)'::regprocedure
  ] loop
    original := pg_get_functiondef(fn);
    corrigida := regexp_replace(original,
      $re$(Recarregue antes de salvar\.|não sobrescrever informações mais recentes\.)'\s+using\s+errcode\s*=\s*'40001'$re$,
      $sub$\1' using errcode='P0001'$sub$, 'i');
    if corrigida <> original then
      execute corrigida;
    end if;
  end loop;
end
$migration$;
