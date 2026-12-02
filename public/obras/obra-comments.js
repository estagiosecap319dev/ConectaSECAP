/* obra-comments.js — comentários nas obras.
   Cada obra da lista mostra um balão: passando o mouse aparece o comentário mais recente
   (e os anteriores) ao lado; clicando, abre a janela para ler tudo, comentar ou excluir.
   Dados: tabela public.obra_comentarios (ver supabase/migrations/20261202120000_obra_comentarios.sql). */
(function () {
  'use strict';
  var MAX = 500;
  var byObra = {}; // obra_id -> [comentários, do mais antigo ao mais novo]
  var ready = false;
  var CHAT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z"/></svg>';

  function sbClient() {
    return window.SECAP_CLOUD && window.sb && window.SECAP_ACTOR_ID ? window.sb : null;
  }
  function list(rid) {
    return byObra[String(rid)] || [];
  }
  function when(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return (
      d.toLocaleDateString('pt-BR') +
      ' ' +
      d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    );
  }
  function canDelete(c) {
    return (
      c.autor === window.SECAP_ACTOR_ID || (typeof isSysAdmin === 'function' && isSysAdmin())
    );
  }

  function load() {
    var sb = sbClient();
    if (!sb) return;
    sb.from('obra_comentarios')
      .select('id,obra_id,autor,autor_nome,texto,created_at')
      .order('created_at', { ascending: true })
      .limit(10000)
      .then(function (res) {
        if (res.error) {
          console.warn('Comentários das obras:', res.error.message);
          return;
        }
        byObra = {};
        (res.data || []).forEach(function (c) {
          (byObra[c.obra_id] = byObra[c.obra_id] || []).push(c);
        });
        ready = true;
        if (typeof render === 'function') render();
      });
  }

  /* Botão do balão, usado pela lista agrupada, pelos cards e pela tabela (records-cards.js). */
  window.obraCommentBadge = function (pid, rid) {
    if (!sbClient() || !ready) return '';
    var n = list(rid).length;
    var label = n
      ? n + (n === 1 ? ' comentário' : ' comentários') + ' — clique para ver ou comentar'
      : 'Comentar nesta obra';
    return (
      '<button type="button" class="oc-badge' +
      (n ? ' has' : '') +
      '" data-pid="' +
      esc(pid) +
      '" data-rid="' +
      esc(rid) +
      '" aria-label="' +
      esc(label) +
      '" onclick="obraCommentsOpen(event, this)" onkeydown="event.stopPropagation()">' +
      CHAT +
      (n ? '<span>' + n + '</span>' : '') +
      '</button>'
    );
  };

  /* ---------- Balão ao passar o mouse ---------- */
  var tip = null,
    tipFor = null;
  function hideTip() {
    if (tip) tip.hidden = true;
    tipFor = null;
  }
  function showTip(btn) {
    var items = list(btn.dataset.rid);
    if (!items.length) return hideTip();
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'oc-tip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    tipFor = btn;
    var last = items.slice(-3).reverse();
    tip.innerHTML =
      '<div class="oc-tip-head">' +
      CHAT +
      ' ' +
      items.length +
      (items.length === 1 ? ' comentário' : ' comentários') +
      '</div>' +
      last
        .map(function (c) {
          return (
            '<div class="oc-tip-item"><p>' +
            esc(c.texto) +
            '</p><small>' +
            esc(c.autor_nome) +
            ' · ' +
            esc(when(c.created_at)) +
            '</small></div>'
          );
        })
        .join('') +
      (items.length > 3
        ? '<div class="oc-tip-more">+ ' + (items.length - 3) + ' anterior(es). Clique para ver todos.</div>'
        : '');
    tip.hidden = false;
    // Posição: ao lado direito do balão; se não couber, à esquerda. Sempre dentro da tela.
    var b = btn.getBoundingClientRect(),
      w = tip.offsetWidth,
      h = tip.offsetHeight,
      gap = 10;
    var left = b.right + gap;
    if (left + w > innerWidth - 8) left = b.left - gap - w;
    left = Math.max(8, Math.min(left, innerWidth - w - 8));
    var top = Math.max(8, Math.min(b.top - 6, innerHeight - h - 8));
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }
  document.addEventListener('mouseover', function (e) {
    var btn = e.target.closest && e.target.closest('.oc-badge');
    if (btn) {
      if (btn !== tipFor) showTip(btn);
    } else if (tipFor) hideTip();
  });
  document.addEventListener('focusin', function (e) {
    var btn = e.target.closest && e.target.closest('.oc-badge');
    if (btn) showTip(btn);
    else if (tipFor) hideTip();
  });
  addEventListener('scroll', hideTip, true);

  /* ---------- Janela de comentários ---------- */
  function dialogBody(rid) {
    var items = list(rid).slice().reverse();
    return (
      '<div class="oc-dialog">' +
      (items.length
        ? '<ul class="oc-list">' +
          items
            .map(function (c) {
              return (
                '<li><div class="oc-meta"><b>' +
                esc(c.autor_nome) +
                '</b><small>' +
                esc(when(c.created_at)) +
                '</small>' +
                (canDelete(c)
                  ? '<button type="button" class="textbtn oc-del" data-id="' +
                    esc(c.id) +
                    '" onclick="obraCommentAskDelete(this)">Excluir</button>'
                  : '') +
                '</div><p>' +
                esc(c.texto) +
                '</p></li>'
              );
            })
            .join('') +
          '</ul>'
        : '<p class="oc-empty">Ainda não há comentários nesta obra.</p>') +
      '<label class="oc-new"><span>Novo comentário</span><textarea id="ocText" maxlength="' +
      MAX +
      '" rows="3" placeholder="Escreva um comentário sobre esta obra" oninput="document.getElementById(\'ocCount\').textContent=this.value.length+\' / ' +
      MAX +
      '\'"></textarea><small id="ocCount">0 / ' +
      MAX +
      '</small></label></div>'
    );
  }
  var openRid = null,
    openTitle = '';
  function showDialog() {
    modal(
      'Comentários — ' + esc(openTitle),
      dialogBody(openRid),
      '<button type="button" class="btn" onclick="closeModal()">Fechar</button>' +
        '<button type="button" class="btn primary" id="ocSend" onclick="obraCommentSend()">Comentar</button>'
    );
    var t = document.getElementById('ocText');
    if (t) t.focus();
  }
  window.obraCommentsOpen = function (e, btn) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    hideTip();
    var pid = btn.dataset.pid,
      rid = btn.dataset.rid;
    var p = (typeof visible === 'function' ? visible() : []).find(function (x) {
      return x.id === pid;
    });
    var r =
      p &&
      (p.records || []).find(function (x) {
        return String(x.id) === String(rid);
      });
    openRid = rid;
    openTitle = r && typeof recordTitle === 'function' ? recordTitle(r, p) : 'Obra';
    showDialog();
  };
  window.obraCommentSend = function () {
    var sb = sbClient(),
      t = document.getElementById('ocText'),
      send = document.getElementById('ocSend');
    var texto = t ? t.value.trim() : '';
    if (!texto) {
      notify('Escreva o comentário antes de enviar.', 'error');
      if (t) t.focus();
      return;
    }
    if (texto.length > MAX) {
      notify('O comentário pode ter no máximo ' + MAX + ' caracteres.', 'error');
      return;
    }
    if (!sb) return;
    if (send) send.disabled = true;
    sb.from('obra_comentarios')
      .insert({ obra_id: String(openRid), texto: texto })
      .select('id,obra_id,autor,autor_nome,texto,created_at')
      .single()
      .then(function (res) {
        if (send) send.disabled = false;
        if (res.error) {
          notify('Não foi possível salvar o comentário: ' + res.error.message, 'error');
          return;
        }
        (byObra[res.data.obra_id] = byObra[res.data.obra_id] || []).push(res.data);
        notify('Comentário salvo.');
        showDialog();
        render();
      });
  };
  /* Confirmação dentro do próprio comentário, no lugar do alerta do navegador. */
  window.obraCommentAskDelete = function (btn) {
    var li = btn.closest('li');
    if (!li) return;
    document.querySelectorAll('.oc-list .oc-confirm').forEach(function (el) {
      el.closest('li').classList.remove('is-deleting');
      el.remove();
    });
    li.classList.add('is-deleting');
    li.insertAdjacentHTML(
      'beforeend',
      '<div class="oc-confirm" role="alertdialog" aria-label="Confirmar exclusão do comentário">' +
        '<span><b>Excluir este comentário?</b> Não é possível desfazer.</span>' +
        '<button type="button" class="btn" onclick="obraCommentCancelDelete(this)">Cancelar</button>' +
        '<button type="button" class="btn danger" data-id="' +
        esc(btn.dataset.id) +
        '" onclick="this.disabled=true;obraCommentDelete(this.dataset.id)">Excluir</button>' +
        '</div>'
    );
    li.querySelector('.oc-confirm .btn').focus();
  };
  window.obraCommentCancelDelete = function (btn) {
    var li = btn.closest('li');
    li.classList.remove('is-deleting');
    btn.closest('.oc-confirm').remove();
    var del = li.querySelector('.oc-del');
    if (del) del.focus();
  };
  window.obraCommentDelete = function (id) {
    var sb = sbClient();
    if (!sb) return;
    sb.from('obra_comentarios')
      .delete()
      .eq('id', id)
      .select('id')
      .then(function (res) {
        if (res.error || !res.data || !res.data.length) {
          notify(
            'Não foi possível excluir: ' +
              (res.error ? res.error.message : 'você só pode excluir os seus comentários.'),
            'error'
          );
          return;
        }
        Object.keys(byObra).forEach(function (k) {
          byObra[k] = byObra[k].filter(function (c) {
            return c.id !== id;
          });
        });
        notify('Comentário excluído.');
        showDialog();
        render();
      });
  };

  load();
})();
