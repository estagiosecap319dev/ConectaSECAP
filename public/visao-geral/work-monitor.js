/* Central individual de acompanhamento. Dados de consulta e atividade vêm do Supabase. */
(function () {
  'use strict';
  let snapshot = null, loading = false, error = '', filter = 'unchecked', sort = 'idle';
  let search = '', selected = '', activityLimit = 40, generation = 0;
  const checking = new Set();
  let editors = {data:null, loading:false, error:'', at:0};
  const DAY = 86400000;
  const key = () => String(window.SECAP_ACTOR_ID || session || '');
  const age = value => value ? Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / DAY)) : Infinity;
  const when = value => value ? new Date(value).toLocaleString('pt-BR', {dateStyle:'short',timeStyle:'short'}) : 'Nunca consultada';
  const safe = value => esc(String(value ?? ''));
  const monitorKey = (p, r) => String(p.id) + '|' + String(r.id);
  const daysKey = () => 'secap-monitor-days:' + key();
  function daysLimit() {
    const n = Number(localStorage.getItem(daysKey()));
    return Number.isInteger(n) && n >= 1 && n <= 365 ? n : 15;
  }
  function load() {
    if (loading || !window.sb || !key()) return;
    loading = true; error = '';
    const token = key(), request = ++generation;
    window.sb.rpc('secap_my_work_monitor', {p_activity_limit:activityLimit}).then(({data, error: problem}) => {
      if (request !== generation || token !== key()) return;
      loading = false;
      if (problem) { error = problem.message; snapshot = null; }
      else snapshot = {key:token, data:data || {works:[],activities:[],comments:[]}};
      if (tab === 'dashboard') render();
    }).catch(problem => {
      if (request !== generation) return;
      loading = false; error = problem.message; snapshot = null;
      if (tab === 'dashboard') render();
    });
  }
  function items() {
    if (!snapshot || snapshot.key !== key()) return [];
    const metadata = new Map((snapshot.data.works || []).map(w => [String(w.project_id) + '|' + String(w.id), w]));
    return visible().flatMap(p => (p.records || []).map(r => {
      const m = metadata.get(monitorKey(p,r));
      if (!m || String(m.project_id) !== String(p.id)) return null;
      const lastView = m.last_viewed_at || null;
      const recent = age(m.last_edit_at) <= 7;
      const unviewed = age(lastView) > daysLimit();
      const changedByOther = !!m.last_other_at && (!lastView || new Date(m.last_other_at) > new Date(lastView));
      return {p,r,m,editChecked:!!m.edit_checked_at,lastView,recent,unviewed,changedByOther};
    }).filter(Boolean));
  }
  function activity() {
    const d = snapshot?.data || {};
    return (d.activities || []).concat(d.comments || []).sort((a,b) => new Date(b.at)-new Date(a.at));
  }
  function loadEditors() {
    if (!isSysAdmin() || !window.sb) return;
    if (editors.key !== key()) editors = {data:null, loading:false, error:'', at:0, key:key()};
    if (editors.loading || ((editors.data || editors.error) && Date.now() - editors.at < 60000)) return;
    editors.loading = true;
    const actorKey = key();
    window.sb.rpc('secap_recent_editors', {p_days:30, p_users:12, p_obras:6}).then(({data,error:problem}) => {
      if (actorKey !== key()) return;
      editors = {data:problem ? null : Array.isArray(data) ? data : [], loading:false,
        error:problem?.message || '', at:Date.now(), key:actorKey};
      const target = document.getElementById('wmEditors');
      if (target) target.innerHTML = editorsBody();
    }).catch(problem => {
      if (actorKey !== key()) return;
      editors = {data:null, loading:false, error:problem.message || 'Consulta indisponível.', at:Date.now(), key:actorKey};
      const target = document.getElementById('wmEditors');
      if (target) target.innerHTML = editorsBody();
    });
  }
  function editorsBody() {
    if (editors.error) return '<p>Não foi possível consultar as alterações recentes. <button class="textbtn" onclick="monitorRetryEditors()">Tentar novamente</button></p>';
    if (!editors.data) return '<p role="status">Consultando a auditoria…</p>';
    if (!editors.data.length) return '<p>Nenhuma alteração de usuário nos últimos 30 dias.</p>';
    return '<div class="wm-editor-grid">' + editors.data.map(u =>
      '<article class="wm-editor"><div class="wm-editor-head"><strong>' + safe(u.who || 'Usuário') + '</strong><small>Última alteração: ' + safe(when(u.lastAt)) + ' · ' + Number(u.obrasCount || 0) + ' obra(s)</small></div><ul>' +
      (u.obras || []).map(o => '<li><button type="button" data-actor="' + safe(u.actor || '') + '" data-project="' + safe(o.projectId) + '" data-record="' + safe(o.recordId) + '" data-who="' + safe(u.who || 'Usuário') + '" onclick="monitorEditorChanges(this.dataset)"><span>' + safe(o.recordName || 'Obra') + '</span><small>' + safe(when(o.at)) + ' · ' + Number(o.changes || 0) + (Number(o.changes) === 1 ? ' alteração' : ' alterações') + '</small></button></li>').join('') +
      '</ul></article>').join('') + '</div>';
  }
  window.monitorRetryEditors = function () { editors.at = 0; editors.data = null; editors.error = ''; loadEditors(); };
  window.addEventListener('secap:obra-saved', () => { editors.at = 0; });
  window.monitorEditorChanges = function (data) {
    if (typeof openEditorChanges === 'function' && data.actor) openEditorChanges(data);
    else go('history');
  };
  function status(i) {
    if (i.editChecked) return '<span class="wm-tag success">Check registrado</span>';
    return '<span class="wm-tag warning">Sem check</span>';
  }
  function consultation(i) {
    const n = age(i.lastView);
    return n <= 7 ? '<span class="wm-tag success">Consulta recente</span>' :
      n <= 15 ? '<span class="wm-tag warning">Atenção · ' + n + ' dias</span>' :
      '<span class="wm-tag danger">Precisa revisar' + (Number.isFinite(n) ? ' · ' + n + ' dias' : '') + '</span>';
  }
  function fieldProgress(i) {
    const fields = (i.p.fields || []).filter(f => f && f.id && f.type !== 'section' && f.type !== 'divider');
    const filled = fields.filter(f => {
      const value = i.r[f.id];
      return Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && String(value).trim() !== '';
    }).length;
    return {filled, total:fields.length, percent:fields.length ? Math.round(filled * 100 / fields.length) : 0};
  }
  function row(i) {
    const stage = typeof workSituation === 'function' ? workSituation(i.r,i.p) : String(val(i.r,i.p,'status') || 'Não informada');
    const lastMine = i.m.last_my_edit_at;
    const daysWithoutEdit = age(lastMine || i.m.created_at);
    const severity = !Number.isFinite(daysWithoutEdit) ? 'unknown' : daysWithoutEdit >= 30 ? 'critical' : daysWithoutEdit >= 7 ? 'attention' : 'recent';
    const editNote = lastMine ? 'Sua última edição: ' + when(lastMine) : 'Nenhuma edição sua registrada';
    const progress = fieldProgress(i);
    const owner = typeof workCardNames === 'function' ? workCardNames(i.r,i.p).join(', ') : String(i.r.responsavel || '');
    const id = JSON.stringify(String(i.r.id)).replace(/"/g,'&quot;');
    return '<article class="wm-work wm-work-' + severity + '"><div class="wm-card-top"><small>' + safe(val(i.r,i.p,'agency') || i.r.orgao || i.p.name) +
      '</small><span class="wm-card-status">' + safe(stage) + '</span></div><h3>' + safe(recordTitle(i.r,i.p)) +
      '</h3><div class="wm-card-stale"><strong>' + (Number.isFinite(daysWithoutEdit) ? 'Há ' + daysWithoutEdit + (daysWithoutEdit === 1 ? ' dia' : ' dias') + ' sem sua edição' : 'Sem edição registrada') +
      '</strong><small>' + safe(editNote) + '</small></div><div class="wm-card-progress"><div><span>Progresso físico</span><strong>' + progress.percent +
      '%</strong></div><div class="wm-card-track" role="progressbar" aria-label="Informações preenchidas" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progress.percent + '"><span style="width:' + progress.percent + '%"></span></div><small>' + progress.filled + ' de ' + progress.total + ' informações preenchidas</small></div>' +
      '<div class="wm-card-foot"><span><b>' + safe(owner || 'Sem responsável') + '</b><small>' + safe(i.p.name) + '</small></span>' + status(i) + '</div>' +
      '<div class="wm-work-actions"><button type="button" class="wm-edit-check' + (i.editChecked ? ' is-checked' : '') + '" onclick="monitorCheckDialog(' + id + ')">' + icon('check') + (i.editChecked ? 'Check registrado' : 'Marcar check') + '</button><button class="btn primary" type="button" onclick="monitorOpen(' + id + ')">Acompanhar</button></div></article>';
  }
  function detail(i) {
    const events = activity().filter(e => String(e.record_id) === String(i.r.id)).slice(0,8);
    return '<div class="wm-shade" onclick="monitorClose()"></div><aside class="wm-detail" role="dialog" aria-modal="true" aria-label="Acompanhamento da obra"><button class="iconbtn wm-close" onclick="monitorClose()" aria-label="Fechar">' + icon('close') +
      '</button><small>' + safe(i.p.name) + '</small><h2>' + safe(recordTitle(i.r,i.p)) + '</h2><p>' + safe(val(i.r,i.p,'agency') || i.r.orgao || 'Órgão não informado') +
      '</p><div class="wm-tags">' + status(i) + consultation(i) + '</div><dl><dt>Situação atual</dt><dd>' + safe(typeof workSituation === 'function' ? workSituation(i.r,i.p) : val(i.r,i.p,'status')) +
      '</dd><dt>Última consulta</dt><dd>' + safe(when(i.lastView)) + '</dd><dt>Última atualização</dt><dd>' + safe(when(i.m.updated_at)) +
      '</dd></dl><h3>Acompanhamento</h3><p>' + (i.editChecked ? 'Check registrado em ' + safe(when(i.m.edit_checked_at)) + '.' : 'Esta obra ainda está sem check nesta conta.') + '</p>' +
      '<h3>Histórico de atividades</h3>' + (events.length ? '<ul class="wm-activity">' + events.map(eventRow).join('') + '</ul>' : '<p>Sem atividades registradas.</p>') +
      '<button class="btn primary" onclick="monitorGoToWork()">Abrir obra no sistema</button></aside>';
  }
  function eventRow(e) {
    const type = e.action || 'Obra atualizada';
    const reason = e.after_value?.justification;
    return '<li><strong>' + safe(type) + '</strong><span>' + safe(e.record_name || '') +
      '</span><small>' + safe(when(e.at)) + ' · ' + safe(e.who || 'Usuário') +
      (e.field_name ? ' · ' + safe(e.field_name) : '') + '</small>' + (reason ? '<small>Justificativa: ' + safe(reason) + '</small>' : '') + '</li>';
  }
  window.monitorOpen = function (id) {
    selected = String(id);
    const i = items().find(x => String(x.r.id) === selected);
    if (!i) return;
    render();
    window.sb.rpc('secap_mark_work_view', {p_record_id:selected}).then(({error:problem}) => {
      if (problem) { notify('Não foi possível registrar a consulta.'); return; }
      i.m.last_viewed_at = new Date().toISOString();
      if (tab === 'dashboard') render();
    }).catch(() => notify('Não foi possível registrar a consulta.'));
  };
  window.monitorClose = function () { selected = ''; render(); };
  window.monitorCheckDialog = function (id) {
    const i = items().find(x => String(x.r.id) === String(id));
    if (!i) return;
    const checked = i.editChecked;
    modal(checked ? 'Check registrado' : 'Marcar check da obra',
      '<p><strong>' + safe(recordTitle(i.r,i.p)) + '</strong></p>' +
      (checked ? '<p>Check registrado em ' + safe(when(i.m.edit_checked_at)) + '.</p><p><strong>Justificativa:</strong> ' + safe(i.m.edit_check_reason || 'Não informada') + '</p><p>Você pode remover o check para devolver a obra à lista Sem check.</p>' :
      '<p>Confirme o acompanhamento desta obra. Ela sairá da lista Sem check na sua visualização.</p><div class="field"><label for="monitorCheckReason">Justificativa (opcional)</label><textarea id="monitorCheckReason" rows="4" maxlength="1000" placeholder="Por que você está marcando este check?"></textarea></div>'),
      '<button class="btn" type="button" onclick="closeModal()">Cancelar</button><button class="btn primary" type="button" onclick="monitorSetEditCheck(' + JSON.stringify(String(id)).replace(/"/g,'&quot;') + ',' + !checked + ')">' + (checked ? 'Remover check' : 'Confirmar check') + '</button>');
  };
  window.monitorSetEditCheck = async function (id, checked) {
    id = String(id);
    if (checking.has(id)) return;
    const i = items().find(x => String(x.r.id) === id);
    if (!i) return;
    checking.add(id);
    const actionButton = document.activeElement;
    actionButton?.classList.add('is-saving');
    if (actionButton?.tagName === 'BUTTON') actionButton.disabled = true;
    try {
      const reason = checked ? String(document.getElementById('monitorCheckReason')?.value || '').trim() : '';
      const {data, error:problem} = await window.sb.rpc('secap_set_work_check', {p_record_id:id, p_checked:checked, p_justification:reason});
      if (problem) throw problem;
      i.m.edit_checked_at = checked ? data || new Date().toISOString() : null;
      i.m.edit_check_reason = checked ? reason : null;
      snapshot.data.activities.unshift({record_id:id, record_name:recordTitle(i.r,i.p), at:new Date().toISOString(),
        who:me()?.name || 'Usuário', action:checked ? 'Marcou check de acompanhamento' : 'Removeu check de acompanhamento',
        field_name:'Check do acompanhamento', after_value:checked ? {justification:reason} : null});
      closeModal();
      notify(checked ? 'Check registrado. A obra saiu da lista Sem check.' : 'Check removido.');
    } catch (problem) {
      notify('Não foi possível salvar o check.', 'error');
    } finally {
      checking.delete(id);
      actionButton?.classList.remove('is-saving');
      if (actionButton?.tagName === 'BUTTON') actionButton.disabled = false;
      render();
    }
  };
  window.monitorGoToWork = function () {
    const i = items().find(x => String(x.r.id) === selected);
    if (i) { selected = ''; editRecord(i.p.id,i.r.id); }
  };
  window.monitorFilter = function (value) { filter = value; selected = ''; render(); };
  window.monitorSort = function (value) { sort = value; render(); };
  window.monitorSearch = function (value) {
    const input = document.activeElement;
    const position = input?.selectionStart;
    search = value;
    render();
    const next = document.querySelector('.wm-search');
    next?.focus();
    if (next && position !== null && position !== undefined) next.setSelectionRange(position,position);
  };
  window.monitorDays = function (value) {
    const n = Math.min(365,Math.max(1,Number(value) || 15));
    localStorage.setItem(daysKey(),String(n)); render();
  };
  window.monitorMore = function () { activityLimit = Math.min(200,activityLimit + 40); snapshot = null; load(); render(); };
  function reportItems() {
    return items().filter(i => !i.editChecked).sort((a,b) => age(b.m.last_my_edit_at || b.m.created_at)-age(a.m.last_my_edit_at || a.m.created_at));
  }
  function reasons(i) {
    return ['Situação: ' + (typeof workSituation === 'function' ? workSituation(i.r,i.p) : val(i.r,i.p,'status') || 'Não informada'),
      'Dias sem sua edição: ' + (Number.isFinite(age(i.m.last_my_edit_at || i.m.created_at)) ? age(i.m.last_my_edit_at || i.m.created_at) : 'não informado')];
  }
  window.monitorCopy = async function () {
    const list = reportItems();
    const lines = ['Obras sem check', new Date().toLocaleDateString('pt-BR'),
      'Total: ' + list.length, ''].concat(list.map(i => '• ' + recordTitle(i.r,i.p) + ' — ' + i.p.name +
        '\n  ' + reasons(i).join('; ')));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('Resumo copiado.');
    } catch (e) {
      const box = document.createElement('textarea');
      box.value = lines.join('\n'); document.body.appendChild(box); box.select();
      const copied = document.execCommand('copy'); box.remove();
      notify(copied ? 'Resumo copiado.' : 'Não foi possível copiar o resumo.');
    }
  };
  window.monitorPrint = function () {
    const list = reportItems(), page = window.open('', '_blank');
    if (!page) { notify('Permita a abertura da janela de impressão.'); return; }
    const rows = list.map((i,n) => '<tr><td>' + (n+1) + '</td><td>' + safe(recordTitle(i.r,i.p)) +
      '</td><td>' + safe(i.p.name) + '</td><td>' + safe(when(i.lastView)) +
      '</td><td>' + safe(when(i.m.updated_at)) + '</td><td>' + safe(reasons(i).join('; ')) + '</td></tr>').join('');
    page.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Obras sem check</title><style>body{font:12px Arial;color:#003856;margin:24px}h1{font-size:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccdce4;padding:8px;text-align:left;vertical-align:top}th{background:#edf4f7}tr{page-break-inside:avoid}@page{size:landscape;margin:12mm}</style></head><body><h1>Obras sem check</h1><p>' +
      list.length + ' obra(s) · ' + safe(new Date().toLocaleString('pt-BR')) + '</p><table><thead><tr><th>#</th><th>Obra</th><th>Projeto</th><th>Última consulta</th><th>Última atualização</th><th>Situação e tempo</th></tr></thead><tbody>' + rows + '</tbody></table></body></html>');
    page.document.close(); page.focus(); setTimeout(() => page.print(),300);
  };
  window.dashboard = function () {
    if (!snapshot || snapshot.key !== key()) {
      if (!loading && !error) setTimeout(load,0);
      return head('PORTAL SECAP','Acompanhamento','Monitoramento das obras vinculadas à sua conta.') +
        '<section class="wm-shell panel"><p role="status">' + (error ? 'Não foi possível carregar o acompanhamento: ' + safe(error) : 'Carregando acompanhamento…') +
        '</p>' + (error ? '<button class="btn" onclick="monitorRetry()">Tentar novamente</button>' : '') + '</section>';
    }
    const all = items(), events = activity();
    const unchecked = all.filter(i => !i.editChecked), checked = all.filter(i => i.editChecked), recent = all.filter(i => i.recent);
    let shown = all.filter(i => filter === 'unchecked' ? !i.editChecked : filter === 'checked' ? i.editChecked : filter === 'stale' ? i.unviewed : filter === 'recent' ? i.recent : true)
      .filter(i => !search || [recordTitle(i.r,i.p),i.p.name,val(i.r,i.p,'agency')].join(' ').toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
    shown.sort((a,b) => sort === 'unviewed' ? age(b.lastView)-age(a.lastView) : sort === 'updated' ? new Date(b.m.updated_at)-new Date(a.m.updated_at) : age(b.m.last_my_edit_at || b.m.created_at)-age(a.m.last_my_edit_at || a.m.created_at));
    const kpis = [['all','Minhas obras',all.length,'Obras vinculadas'],['unchecked','Sem check',unchecked.length,'Aguardando sua confirmação'],
      ['checked','Com check',checked.length,'Acompanhamento confirmado'],['recent','Atualizadas nos últimos 7 dias',recent.length,'Por qualquer usuário']];
    if (isSysAdmin()) {
      if (editors.key !== key()) editors = {data:null, loading:false, error:'', at:0, key:key()};
      setTimeout(loadEditors, 0);
    }
    return head('PORTAL SECAP','Acompanhamento','Situação das suas obras, checks e atividades recentes.') +
      '<div class="wm-shell"><section class="wm-kpis" aria-label="Indicadores">' + kpis.map(k => '<button type="button" class="wm-kpi" onclick="monitorFilter(\'' + k[0] + '\')"><small>' + k[1] + '</small><strong>' + k[2] + '</strong><span>' + k[3] + '</span></button>').join('') +
      '</section><section class="wm-summary"><div><h2>Obras sem check</h2><p>' + unchecked.length + ' obra(s) aguardando sua confirmação de acompanhamento.</p></div><div class="wm-summary-actions"><button class="btn" onclick="monitorPrint()">Imprimir</button><button class="btn" onclick="monitorCopy()">Copiar</button><button class="btn primary" onclick="monitorFilter(\'unchecked\')">Ver obras sem check</button></div></section>' +
      '<section class="wm-controls"><div class="wm-pills" aria-label="Filtrar obras">' + [['all','Todas'],['unchecked','Sem check'],['checked','Com check'],['stale','Sem consulta recente'],['recent','Atualizadas recentemente']].map(x => '<button class="' + (filter===x[0]?'active':'') + '" onclick="monitorFilter(\'' + x[0] + '\')">' + x[1] + '</button>').join('') +
      '</div><label>Prazo sem consulta <input type="number" min="1" max="365" value="' + daysLimit() + '" onchange="monitorDays(this.value)"> dias</label><input class="wm-search" type="search" aria-label="Buscar obra" placeholder="Buscar obra ou órgão" value="' + safe(search) + '" oninput="monitorSearch(this.value)"><select aria-label="Ordenar obras" onchange="monitorSort(this.value)"><option value="idle"' + (sort==='idle'?' selected':'') + '>Mais dias sem minha edição</option><option value="unviewed"' + (sort==='unviewed'?' selected':'') + '>Tempo sem consulta</option><option value="updated"' + (sort==='updated'?' selected':'') + '>Atualização recente</option></select></section>' +
      '<section class="wm-list"><h2>' + (filter === 'unchecked' ? 'Obras pendentes' : filter === 'checked' ? 'Obras com check' : 'Monitoramento das obras') + ' <small>' + shown.length + '</small></h2><div class="wm-card-grid">' + (shown.length ? shown.map(row).join('') : '<p>Nenhuma obra para este filtro.</p>') + '</div></section>' +
      '<section class="wm-recent"><div><h2>Atividades recentes</h2><p>Alterações e observações nas obras vinculadas</p></div>' + (events.length ? '<ul class="wm-activity">' + events.slice(0,activityLimit).map(eventRow).join('') + '</ul>' : '<p>Sem atividades registradas.</p>') +
      (activityLimit < 200 && events.length >= activityLimit ? '<button class="btn" onclick="monitorMore()">Ver mais atividades</button>' : '') + '</section>' +
      (isSysAdmin() ? '<section class="wm-editors"><div class="wm-editors-title"><div><h2>Quem alterou recentemente</h2><p>Usuários e obras alteradas nos últimos 30 dias</p></div><button class="textbtn" onclick="go(\'history\')">Ver auditoria</button></div><div id="wmEditors">' + editorsBody() + '</div></section>' : '') + '</div>' +
      (selected ? (all.find(i => String(i.r.id) === selected) ? detail(all.find(i => String(i.r.id) === selected)) : '') : '');
  };
  window.monitorRetry = function () { error = ''; load(); render(); };
})();
