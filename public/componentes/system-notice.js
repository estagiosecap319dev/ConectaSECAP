/* Aviso de atualização: o administrador escreve em Administração › Aviso de atualização,
   e cada usuário vê o aviso uma vez (por versão) ao abrir o sistema. */
let systemNoticeCache = null;
let systemNoticeError = '';

async function fetchSystemNotice() {
  if (!window.sb) return null;
  const res = await window.sb
    .from('system_notice')
    .select('title,body,active,version,updated_at')
    .eq('id', 1)
    .maybeSingle();
  if (res.error) throw res.error;
  return res.data;
}

function systemNoticeSeenKey(version) {
  return 'secap.notice.seen.' + String(window.SECAP_EMAIL || 'user').toLowerCase() + '.' + version;
}

// Texto simples: linhas em branco viram parágrafos; linhas com "-" ou "•" viram lista.
function systemNoticeHtml(body) {
  return String(body || '')
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim());
      if (lines.length && lines.every((l) => /^\s*[-•*]\s+/.test(l)))
        return '<ul>' + lines.map((l) => '<li>' + esc(l.replace(/^\s*[-•*]\s+/, '')) + '</li>').join('') + '</ul>';
      return '<p>' + lines.map(esc).join('<br>') + '</p>';
    })
    .join('');
}

function showSystemNotice(n, preview = false) {
  modal(
    n.title || 'Novidades no sistema',
    `<div class="system-notice-body" style="line-height:1.55">${systemNoticeHtml(n.body)}</div>`,
    `<button class="btn primary" type="button" onclick="dismissSystemNotice(${preview ? 'null' : Number(n.version)})">Entendi</button>`
  );
}

function dismissSystemNotice(version) {
  if (version !== null && version !== undefined) {
    try {
      localStorage.setItem(systemNoticeSeenKey(version), '1');
    } catch (e) {}
  }
  closeModal();
}

async function checkSystemNotice() {
  try {
    const n = await fetchSystemNotice();
    if (!n || !n.active || !n.version || !String(n.body || n.title).trim()) return;
    let seen = false;
    try {
      seen = localStorage.getItem(systemNoticeSeenKey(n.version)) === '1';
    } catch (e) {}
    if (!seen) showSystemNotice(n);
  } catch (error) {
    console.warn('Aviso do sistema indisponível:', error);
  }
}

/* ---- Administração ---- */
async function loadSystemNoticeAdmin() {
  systemNoticeError = '';
  try {
    systemNoticeCache = (await fetchSystemNotice()) || { title: '', body: '', active: false, version: 0 };
  } catch (error) {
    systemNoticeError = error.message || 'Não foi possível carregar o aviso.';
  }
  if (tab === 'admin' && adminSection === 'notice') render();
}

function adminSystemNotice() {
  if (!systemNoticeCache && !systemNoticeError) {
    loadSystemNoticeAdmin();
    return '<section class="panel"><div class="panelbody"><p class="subtitle">Carregando o aviso…</p></div></section>';
  }
  if (systemNoticeError)
    return `<section class="panel"><div class="panelbody"><p class="subtitle">${esc(systemNoticeError)}</p><button class="btn" type="button" onclick="loadSystemNoticeAdmin()">Tentar de novo</button></div></section>`;
  const n = systemNoticeCache;
  const when = n.updated_at && n.version ? new Date(n.updated_at).toLocaleString('pt-BR') : '';
  return `<section class="panel"><div class="panelhead"><div><h2>Aviso de atualização</h2><small>${
    n.active && n.version
      ? 'Publicado' + (when ? ' em ' + esc(when) : '') + ' · aparece uma vez para cada usuário ao abrir o sistema'
      : 'Nenhum aviso ativo no momento'
  }</small></div></div><div class="panelbody">
    <div class="field"><label for="noticeTitle">Título</label><input id="noticeTitle" maxlength="200" value="${esc(n.title || '')}" placeholder="Ex.: Novidades do Portal SECAP"></div>
    <div class="field"><label for="noticeBody">Mensagem</label><textarea id="noticeBody" rows="10" maxlength="10000" placeholder="Descreva o que mudou. Linhas começando com &quot;-&quot; viram lista.">${esc(n.body || '')}</textarea><small>Deixe uma linha em branco entre parágrafos. Linhas começando com "-" viram itens de lista.</small></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
      <button class="btn" type="button" onclick="previewSystemNotice()">${icon('eye')} Pré-visualizar</button>
      <button class="btn primary" type="button" onclick="saveSystemNotice(true)">${icon('check')} Publicar para todos</button>
      ${n.active ? `<button class="btn" type="button" onclick="saveSystemNotice(false, true)">Salvar correção sem mostrar de novo</button><button class="btn" type="button" onclick="saveSystemNotice(false, false, true)">${icon('close')} Desativar aviso</button>` : ''}
    </div></div></section>`;
}

function previewSystemNotice() {
  showSystemNotice({ title: $('#noticeTitle').value.trim(), body: $('#noticeBody').value }, true);
}

async function saveSystemNotice(publish, keepVersion = false, deactivate = false) {
  const title = $('#noticeTitle').value.trim();
  const body = $('#noticeBody').value.trim();
  if (!deactivate && !body) return notify('Escreva a mensagem do aviso.');
  const res = await window.sb.rpc('admin_save_system_notice', {
    p_title: title,
    p_body: body,
    p_active: !deactivate,
    p_new_version: !!publish,
  });
  if (res.error) return notify('Não foi possível salvar o aviso: ' + res.error.message);
  const old = systemNoticeCache || {};
  const summary = (t, b) => (t ? t + ' — ' : '') + String(b || '').slice(0, 500);
  if (typeof persist === 'function')
    persist(
      deactivate
        ? 'Desativou o aviso de atualização'
        : publish
          ? 'Publicou aviso de atualização'
          : 'Corrigiu o aviso de atualização',
      'Administração',
      old.active ? summary(old.title, old.body) : '',
      deactivate ? '' : summary(title, body),
      'Aviso de atualização'
    );
  systemNoticeCache = res.data;
  render();
  notify(
    deactivate
      ? 'Aviso desativado.'
      : publish
        ? 'Aviso publicado. Cada usuário verá ao abrir o sistema.'
        : 'Correção salva.'
  );
}

if (window.SECAP_AUTH) setTimeout(checkSystemNotice, 800);
