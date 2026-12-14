/* Chat direto entre usuários aprovados, com referência a obras e atualização em tempo real. */
(() => {
  const state = { ready: false, busy: false, error: '', users: [], conversations: [], members: [], messages: [], previews: [], active: '', works: [], channel: null, loadingMessages: false };
  const actor = () => window.SECAP_ACTOR_ID || '';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const shortDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const userName = (id) => state.users.find((user) => user.id === id)?.name || 'Usuário';
  const conversationTitle = (conversationId) => {
    const other = state.members.find((member) => member.conversation_id === conversationId && member.user_id !== actor());
    return userName(other?.user_id);
  };
  const activeMessages = () => state.messages.filter((message) => message.conversation_id === state.active);
  const workFor = (message) => state.works.find((work) => work.id === message.obra_id && work.project_id === message.project_id);

  async function loadBase() {
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    try {
      if (!window.sb || !actor()) throw new Error('Entre novamente no portal para acessar o chat.');
      const [usersResult, membersResult] = await Promise.all([
        window.sb.rpc('secap_chat_users'),
        window.sb.from('chat_conversation_members').select('conversation_id,user_id').eq('user_id', actor()),
      ]);
      if (usersResult.error) throw usersResult.error;
      if (membersResult.error) throw membersResult.error;
      state.users = usersResult.data || [];
      const ids = [...new Set((membersResult.data || []).map((row) => row.conversation_id))];
      state.members = [];
      state.conversations = [];
      state.previews = [];
      if (ids.length) {
        const [conversationsResult, allMembersResult, previewsResult] = await Promise.all([
          window.sb.from('chat_conversations').select('id,created_at,last_activity_at').in('id', ids).order('last_activity_at', { ascending: false }),
          window.sb.from('chat_conversation_members').select('conversation_id,user_id').in('conversation_id', ids),
          window.sb.rpc('secap_chat_list_previews'),
        ]);
        if (conversationsResult.error) throw conversationsResult.error;
        if (allMembersResult.error) throw allMembersResult.error;
        if (previewsResult.error) throw previewsResult.error;
        state.conversations = conversationsResult.data || [];
        state.members = allMembersResult.data || [];
        state.previews = previewsResult.data || [];
      }
      state.works = typeof window.SECAP_CHAT_WORKS === 'function' ? window.SECAP_CHAT_WORKS() : [];
      state.ready = true;
      if (state.active && !state.conversations.some((conversation) => conversation.id === state.active)) state.active = '';
      if (!state.active && state.conversations.length) state.active = state.conversations[0].id;
      await loadMessages();
      subscribe();
    } catch (error) {
      state.error = error?.message || 'Não foi possível carregar o chat.';
    } finally {
      state.busy = false;
      renderIntoPage();
    }
  }

  async function loadMessages() {
    if (!state.active || !window.sb) { state.messages = []; return; }
    state.loadingMessages = true;
    const { data, error } = await window.sb.from('chat_messages')
      .select('id,conversation_id,sender_id,body,obra_id,project_id,created_at')
      .eq('conversation_id', state.active).order('created_at', { ascending: true }).limit(500);
    state.loadingMessages = false;
    if (error) throw error;
    state.messages = (data || []).filter((message) => message.conversation_id === state.active);
  }

  function subscribe() {
    if (!window.sb || state.channel) return;
    state.channel = window.sb.channel(`secap-chat-${actor()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, () => {
        refreshAfterRealtime();
      }).subscribe();
  }

  let refreshQueued = false;
  async function refreshAfterRealtime() {
    if (refreshQueued) return;
    refreshQueued = true;
    try { await loadBase(); } finally { refreshQueued = false; }
  }

  function render() {
    queueMicrotask(() => { if (!state.ready && !state.busy) loadBase(); });
    return `<section class="chat-page">
      <div class="chat-heading"><div><span class="chat-eyebrow">ÁREA PESSOAL</span><h1>Chat</h1><p>Converse com outros usuários e compartilhe referências às obras.</p></div><button class="btn primary" type="button" onclick="SECAPChat.showNewChat()">＋ Nova conversa</button></div>
      ${state.error ? `<div class="chat-error" role="alert">${escapeHtml(state.error)} <button type="button" onclick="SECAPChat.retry()">Tentar novamente</button></div>` : ''}
      <div class="chat-layout">
        <aside class="chat-list-panel"><div class="chat-list-title"><strong>Conversas</strong><span>${state.conversations.length}</span></div>
          ${state.busy && !state.ready ? '<p class="chat-placeholder">Carregando conversas…</p>' : state.conversations.length ? `<div class="chat-list">${state.conversations.map((conversation) => {
            const last = state.previews.find((message) => message.conversation_id === conversation.id);
            return `<button class="chat-conversation ${state.active === conversation.id ? 'is-active' : ''}" type="button" onclick="SECAPChat.openConversation('${escapeHtml(conversation.id)}')"><span class="chat-avatar">${escapeHtml(conversationTitle(conversation.id).slice(0, 1).toUpperCase())}</span><span class="chat-conversation-copy"><strong>${escapeHtml(conversationTitle(conversation.id))}</strong><small>${escapeHtml(last ? `${last.last_sender_id === actor() ? 'Você: ' : ''}${last.last_body}` : 'Inicie uma conversa')}</small></span><time>${escapeHtml(last ? shortDate(last.last_created_at) : shortDate(conversation.last_activity_at))}</time></button>`;
          }).join('')}</div>` : '<p class="chat-placeholder">Nenhuma conversa ainda. Inicie uma nova conversa com outro usuário.</p>'}
        </aside>
        <section class="chat-thread-panel" aria-label="Mensagens da conversa">
          ${state.active ? renderThread() : '<div class="chat-empty-thread"><span class="chat-empty-icon">✉</span><h2>Seu espaço de conversa</h2><p>Escolha uma conversa ou inicie uma nova com um usuário aprovado.</p><button class="btn" type="button" onclick="SECAPChat.showNewChat()">Nova conversa</button></div>'}
        </section>
      </div>
      <p class="chat-retention-note">As mensagens são removidas automaticamente após 30 dias.</p>
    </section>`;
  }

  function renderThread() {
    const title = conversationTitle(state.active);
    const messages = activeMessages();
    return `<header class="chat-thread-head"><div class="chat-avatar">${escapeHtml(title.slice(0, 1).toUpperCase())}</div><div><h2>${escapeHtml(title)}</h2><small>Conversa privada entre usuários</small></div><button class="btn chat-summary-button" type="button" onclick="SECAPChat.summarize()" ${messages.length ? '' : 'disabled'}>Gerar resumo</button></header>
      <div class="chat-messages" id="chatMessages">${state.loadingMessages ? '<p class="chat-placeholder">Carregando mensagens…</p>' : messages.length ? messages.map((message) => {
        const work = workFor(message);
        return `<article class="chat-message ${message.sender_id === actor() ? 'is-mine' : ''}"><div class="chat-message-meta"><strong>${escapeHtml(message.sender_id === actor() ? 'Você' : userName(message.sender_id))}</strong><time>${escapeHtml(shortDate(message.created_at))}</time></div><p>${escapeHtml(message.body).replace(/\n/g, '<br>')}</p>${work ? `<div class="chat-work-reference"><span>Obra citada</span><strong>${escapeHtml(work.name)}</strong><small>${escapeHtml(work.project_name)}</small></div>` : ''}</article>`;
      }).join('') : '<p class="chat-placeholder">Ainda não há mensagens. Envie a primeira.</p>'}</div>
      <form class="chat-composer" onsubmit="event.preventDefault();SECAPChat.send(this)"><label class="sr-only" for="chatWorkSelect">Citar uma obra (opcional)</label><select id="chatWorkSelect" name="work"><option value="">Citar obra (opcional)</option>${state.works.map((work) => `<option value="${escapeHtml(work.project_id)}::${escapeHtml(work.id)}">${escapeHtml(work.name)} · ${escapeHtml(work.project_name)}</option>`).join('')}</select><div class="chat-composer-row"><textarea name="body" rows="2" maxlength="4000" required placeholder="Escreva uma mensagem…" aria-label="Mensagem"></textarea><button class="btn primary" type="submit">Enviar</button></div><small>Até 4.000 caracteres · mensagens e referências de obra, sem anexos.</small></form>`;
  }

  function renderIntoPage() {
    const content = document.querySelector('.content');
    if (!content || document.querySelector('.crumb b')?.textContent !== 'Chat') return;
    const host = content.querySelector('.chat-page');
    if (!host) { content.insertAdjacentHTML('afterbegin', render()); return; }
    const scroll = host.querySelector('#chatMessages')?.scrollTop || 0;
    const replacement = document.createElement('div');
    replacement.innerHTML = render();
    host.replaceWith(replacement.firstElementChild);
    const messagePane = document.querySelector('#chatMessages');
    if (messagePane) messagePane.scrollTop = scroll || messagePane.scrollHeight;
  }

  async function openConversation(id) {
    state.active = id;
    state.error = '';
    try { await loadMessages(); } catch (error) { state.error = error?.message || 'Não foi possível carregar as mensagens.'; }
    renderIntoPage();
  }

  async function showNewChat() {
    if (!state.ready) await loadBase();
    const others = state.users.filter((user) => user.id !== actor());
    const content = document.querySelector('.content');
    const page = content?.querySelector('.chat-page');
    if (!page) return;
    page.insertAdjacentHTML('afterbegin', `<div class="chat-new-panel" role="dialog" aria-label="Nova conversa"><div><strong>Nova conversa</strong><button type="button" aria-label="Fechar" onclick="SECAPChat.closeNewChat()">×</button></div>${others.length ? `<label for="chatUserSelect">Escolha um usuário aprovado</label><div class="chat-new-row"><select id="chatUserSelect">${others.map((user) => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.name)}</option>`).join('')}</select><button class="btn primary" type="button" onclick="SECAPChat.startDirectChat()">Abrir conversa</button></div>` : '<p>Não há outros usuários aprovados disponíveis no chat.</p>'}</div>`);
  }

  function closeNewChat() { document.querySelector('.chat-new-panel')?.remove(); }

  async function startDirectChat() {
    const target = document.getElementById('chatUserSelect')?.value;
    if (!target) return;
    try {
      const { data, error } = await window.sb.rpc('secap_chat_open_direct', { target_user: target });
      if (error) throw error;
      state.active = data;
      state.ready = false;
      closeNewChat();
      await loadBase();
    } catch (error) {
      state.error = error?.message || 'Não foi possível abrir a conversa.';
      renderIntoPage();
    }
  }

  async function send(form) {
    const body = String(new FormData(form).get('body') || '').trim();
    const reference = String(new FormData(form).get('work') || '');
    if (!body || !state.active || body.length > 4000) return;
    const [projectId, workId] = reference ? reference.split('::') : ['', ''];
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      const { error } = await window.sb.from('chat_messages').insert({
        conversation_id: state.active, body, sender_id: actor(),
        project_id: projectId || null, obra_id: workId || null,
      });
      if (error) throw error;
      form.reset();
      await loadBase();
    } catch (error) {
      state.error = error?.message || 'Não foi possível enviar a mensagem.';
      renderIntoPage();
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }

  function summarize() {
    const messages = activeMessages();
    if (!messages.length) return;
    const participants = [...new Set(messages.map((message) => message.sender_id))].map((id) => id === actor() ? 'Você' : userName(id));
    const references = [...new Map(messages.map((message) => workFor(message)).filter(Boolean).map((work) => [work.id, work])).values()];
    const recent = messages.slice(-5).map((message) => `• ${message.sender_id === actor() ? 'Você' : userName(message.sender_id)}: ${message.body.replace(/\s+/g, ' ').slice(0, 180)}${message.body.length > 180 ? '…' : ''}`);
    const text = [`Resumo da conversa com ${conversationTitle(state.active)}`, `Participantes: ${participants.join(', ')}.`, `Mensagens: ${messages.length}.`, references.length ? `Obras citadas: ${references.map((work) => work.name).join('; ')}.` : 'Nenhuma obra foi citada.', 'Mensagens recentes:', ...recent].join('\n');
    const summary = document.createElement('div');
    summary.className = 'chat-summary-overlay';
    summary.innerHTML = `<section role="dialog" aria-modal="true" aria-label="Resumo da conversa"><header><h2>Resumo da conversa</h2><button type="button" aria-label="Fechar" onclick="SECAPChat.closeSummary()">×</button></header><p class="chat-summary-disclaimer">Resumo organizado automaticamente a partir das mensagens recentes. Confira o contexto original antes de tomar decisões.</p><pre>${escapeHtml(text)}</pre><button class="btn primary" type="button" onclick="SECAPChat.copySummary()">Copiar resumo</button></section>`;
    summary.dataset.text = text;
    document.body.append(summary);
  }

  function closeSummary() { document.querySelector('.chat-summary-overlay')?.remove(); }
  async function copySummary() {
    const text = document.querySelector('.chat-summary-overlay')?.dataset.text || '';
    try { await navigator.clipboard.writeText(text); window.notify?.('Resumo copiado.', 'success'); }
    catch { window.notify?.('Não foi possível copiar o resumo neste navegador.', 'error'); }
  }

  async function retry() { state.ready = false; state.busy = false; await loadBase(); }

  async function onEnter() { if (state.busy) return; state.ready = false; await loadBase(); }

  window.SECAPChat = { render, showNewChat, closeNewChat, startDirectChat, openConversation, send, summarize, closeSummary, copySummary, retry, onEnter };
})();
