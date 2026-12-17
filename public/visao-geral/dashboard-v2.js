/* dashboard-v2.js — Nova "Visão geral": indicadores, pontos de atenção e gráficos.
   Substitui apenas a função dashboard(); dados e demais telas não são alterados. */
(function () {
  'use strict';
  var PAL = ['#f37021', '#002f47', '#169dc4', '#194621', '#97b0bf', '#fff200', '#b4a0c6'];
  var live = [];
  var renderGeneration = 0;
  var statusSelected = {};
  function themeColor(token, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;
  }
  function chartSeriesColor(color) {
    if (!document.documentElement.classList.contains('modo-escuro')) return color;
    var key = String(color).toLowerCase();
    if (['#002f47', '#003249', '#003856', '#194621'].includes(key))
      return key === '#194621' ? '#8fdfad' : themeColor('--chart-primary', '#86c6e9');
    if (['#c93636', '#6b1025'].includes(key)) return themeColor('--chart-danger', '#ff9f9f');
    return color;
  }

  function rowsOf(projects) {
    var out = [];
    projects.forEach(function (p) {
      (p.records || []).forEach(function (r) {
        out.push({ r: r, p: p });
      });
    });
    return out;
  }
  function info(x) {
    var r = x.r,
      p = x.p;
    var status =
      typeof workSituation === 'function'
        ? workSituation(r, p)
        : canonicalStatus(val(r, p, 'status'));
    var finished = isFinished(r, p) || status === 'Concluído';
    var cancelled = /cancel/i.test(status);
    var deadlineCheck = overviewDeadline(r, p);
    var deadline = deadlineCheck.valid ? deadlineCheck.date : '';
    var dl = deadline ? daysLeft(deadline) : null;
    var late = ((!!deadline && dl < 0) || status === 'Atrasado') && !finished && !cancelled;
    var owner = String(val(r, p, 'owner') || '').trim();
    var lastEdit = editedAt(r);
    var idleDays = lastEdit ? Math.floor((Date.now() - lastEdit.getTime()) / 86400000) : null;
    if (/^(?:não informado|nao informado|a definir|não definido|nao definido|n\/a|-)$/i.test(owner))
      owner = '';
    return {
      x: x,
      status: status || 'Não informado',
      finished: finished,
      cancelled: cancelled,
      paralyzed: /paralis/i.test(status),
      running: /andamento|execu/i.test(status) && !finished,
      late: late,
      daysLate: late && dl < 0 ? -dl : 0,
      attention: status === 'Ponto de Atenção' && !finished && !cancelled,
      noOwner: !owner && !finished && !cancelled,
      stale: !!r.atualizado_em && daysLeft(r.atualizado_em) < -30 && !finished && !cancelled,
      budget: numberOrNull(val(r, p, 'budget')),
      progress: physicalProgress(val(r, p, 'progress')),
      agency: String(val(r, p, 'agency') || '').trim(),
      title: recordTitle(r, p),
      lastEdit: lastEdit,
      idleDays: idleDays,
      // Obra sem nenhuma alteração há mais de 10 dias (concluídas e canceladas não entram).
      idle: idleDays !== null && idleDays > IDLE_DAYS && !finished && !cancelled,
    };
  }
  var IDLE_DAYS = 10;
  // Data da última alteração da obra (gravada pelo banco a cada salvamento).
  function editedAt(r) {
    var t = r && (r.updated_at || r.created_at);
    var d = t ? new Date(t) : null;
    return d && !isNaN(d.getTime()) ? d : null;
  }
  function dateTime(d) {
    return d
      ? d.toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '—';
  }
  function idleText(n) {
    return 'Sem alteração há ' + n + (n === 1 ? ' dia' : ' dias');
  }
  function reasons(i) {
    var a = [];
    if (i.late)
      a.push([
        'late',
        i.daysLate > 0
          ? 'Atrasada há ' + i.daysLate + (i.daysLate === 1 ? ' dia' : ' dias')
          : 'Marcada como atrasada · confira o prazo',
      ]);
    if (i.attention) a.push(['stop', 'Ponto de Atenção']);
    if (i.paralyzed) a.push(['stop', 'Paralisada']);

    if (i.stale) a.push(['stale', 'Sem atualização há mais de 30 dias']);
    return a;
  }
  function score(i) {
    return (i.late ? 100 + i.daysLate : 0) + (i.paralyzed ? 80 : 0) + (i.attention ? 60 : 0) + 0;
  }

  // Projeto escolhido na Visão geral ('' = todos os projetos liberados). Preferência do navegador.
  var DASH_PROJECT_KEY = 'secap-dash-project';
  function dashAllProjects() {
    return typeof visible === 'function' ? visible() : db.projects || [];
  }
  function dashProjectId() {
    var id = '';
    try {
      id = localStorage.getItem(DASH_PROJECT_KEY) || '';
    } catch (e) {}
    return dashAllProjects().some(function (p) {
      return String(p.id) === id;
    })
      ? id
      : '';
  }
  function dashProjects() {
    var id = dashProjectId(),
      all = dashAllProjects();
    return id
      ? all.filter(function (p) {
          return String(p.id) === id;
        })
      : all;
  }
  window.setDashProject = function (id) {
    try {
      if (id) localStorage.setItem(DASH_PROJECT_KEY, id);
      else localStorage.removeItem(DASH_PROJECT_KEY);
    } catch (e) {}
    render();
  };
  function dashProjectPicker() {
    var all = dashAllProjects();
    if (all.length < 2) return '';
    var id = dashProjectId();
    return (
      '<label class="dash-project-picker"><span>Projeto</span><select aria-label="Projeto exibido na visão geral" onchange="setDashProject(this.value)"><option value="">Todos os projetos (' +
      all.length +
      ')</option>' +
      all
        .map(function (p) {
          return (
            '<option value="' +
            esc(p.id) +
            '"' +
            (String(p.id) === id ? ' selected' : '') +
            '>' +
            esc(p.name || 'Projeto') +
            '</option>'
          );
        })
        .join('') +
      '</select></label>'
    );
  }

  window.dashboard = function () {
    var generation = ++renderGeneration;
    var projects = dashProjects();
    var all = rowsOf(projects).map(info);
    var active = all.filter(function (i) {
      return !i.cancelled;
    });
    var cnt = function (f) {
      return all.filter(f).length;
    };
    var done = cnt(function (i) {
      return i.finished;
    });
    var late = cnt(function (i) {
      return i.late;
    });
    var stopped = cnt(function (i) {
      return i.paralyzed;
    });
    var noOwner = cnt(function (i) {
      return i.noOwner;
    });
    var running = cnt(function (i) {
      return i.running;
    });
    var invest = active.reduce(function (s, i) {
      return s + (i.budget || 0);
    }, 0);
    var prog = active.filter(function (i) {
      return i.progress !== null;
    });
    var avgProg = prog.length
      ? Math.round(
          (prog.reduce(function (s, i) {
            return s + i.progress;
          }, 0) /
            prog.length) *
            10
        ) / 10
      : 0;
    var attention = all
      .filter(function (i) {
        return needsAttention(i);
      })
      .sort(function (a, b) {
        return b.idleDays - a.idleDays || score(b) - score(a);
      });
    var pct = function (n) {
      return all.length ? Math.round((n / all.length) * 100) + '% do total' : '—';
    };

    var kpis = [
      [
        'all',
        'folder',
        'Total de obras',
        all.length,
        projects.length + (projects.length === 1 ? ' projeto' : ' projetos'),
        'navy',
      ],
      ['running', 'kanban', 'Em andamento', running, pct(running), 'cyan'],
      ['done', 'check', 'Concluídas', done, pct(done), 'green'],
      [
        'attention',
        'alert',
        'Precisam de atenção',
        attention.length,
        'Atrasos, pontos de atenção e registros sem alteração',
        'orange',
      ],
    ];
    var kpiHtml = kpis
      .map(function (k) {
        var tag = k[0] ? 'button type="button" onclick="dashOpen(\'' + k[0] + '\')"' : 'div';
        var close = k[0] ? 'button' : 'div';
        return (
          '<' +
          tag +
          ' class="dkpi ' +
          k[5] +
          (k[0] ? ' is-link' : '') +
          '"><span class="dkpi-ico">' +
          icon(k[1]) +
          '</span>' +
          '<span class="dkpi-label">' +
          k[2] +
          '</span><span class="dkpi-num">' +
          k[3] +
          '</span>' +
          (k[6] !== undefined
            ? '<span class="dkpi-bar"><i style="width:' + Math.min(100, k[6]) + '%"></i></span>'
            : '') +
          '<span class="dkpi-sub">' +
          k[4] +
          '</span></' +
          close +
          '>'
        );
      })
      .join('');

    var top = attention.slice(0, 6);
    var attHtml = top.length
      ? '<ul class="balanced-attention-list" aria-label="Obras prioritárias">' +
        top
          .map(function (i) {
            var owner = String(val(i.x.r, i.x.p, 'owner') || '').trim();
            var deadlineCheck = overviewDeadline(i.x.r, i.x.p);
            var deadline = deadlineCheck.valid ? deadlineCheck.date : '';
            var tags = (i.idle ? [['stale', idleText(i.idleDays)]] : []).concat(
              reasons(i).filter(function (t) {
                return t[0] !== 'stale';
              })
            );
            return (
              '<li class="balanced-attention-item"><div class="balanced-attention-main"><button class="balanced-obra-link" type="button" onclick="editRecord(\'' +
              esc(i.x.p.id) +
              "','" +
              esc(i.x.r.id) +
              '\')">' +
              esc(i.title) +
              '</button><small class="balanced-attention-project">' +
              esc(i.x.p.name) +
              '</small>' +
              (i.x.r.proxima
                ? '<small class="balanced-next-action">' + esc(i.x.r.proxima) + '</small>'
                : '') +
              '</div><div class="balanced-attention-meta"><div><span>Responsável</span><strong>' +
              esc(owner || 'Não informado') +
              '</strong></div><div><span>Prazo</span><strong>' +
              esc(deadline ? date(deadline) : deadlineCheck.missing ? 'Sem prazo' : 'Conferir data') +
              '</strong></div></div><div class="balanced-attention-footer"><div class="att-tags">' +
              tags
                .map(function (t) {
                  return '<span class="att-tag ' + t[0] + '">' + esc(t[1]) + '</span>';
                })
                .join('') +
              '</div>' +
              openBtn(i.x.p.id, i.x.r.id) +
              '</div></li>'
            );
          })
          .join('') +
        '</ul>'
      : '<div class="balanced-empty">' +
        icon('check') +
        '<b>' +
        (all.length
          ? 'Nenhuma obra exige atenção pelos critérios atuais'
          : 'Ainda não há obras cadastradas') +
        '</b><p>Atrasos, pontos de atenção e obras sem alteração há mais de ' +
        IDLE_DAYS +
        ' dias aparecem aqui.</p></div>';
    var upcoming = upcomingWorks(all);
    var upcomingHtml = upcoming.length
      ? '<ul class="balanced-deliveries">' +
        upcoming.slice(0, 5).map(deliveryRow).join('') +
        '</ul>'
      : '<div class="balanced-empty"><p>Nenhuma obra com prazo de entrega informado nos próximos 30 dias.</p></div>';

    setTimeout(function () {
      if (generation === renderGeneration && tab === 'dashboard') {
        drawCharts(projects, all);
        if (isSysAdmin()) loadRecentEditors(generation);
      }
    }, 80);

    var d = new Date().toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    return (
      head(
        'PORTAL SECAP · ' + d.toUpperCase(),
        'Visão geral',
        dashProjectId()
          ? 'Indicadores, obras que exigem atenção e próximas entregas de <b>' +
              esc(projects[0].name || 'Projeto') +
              '</b>.'
          : 'Indicadores, obras que exigem atenção e próximas entregas em um só lugar.',
        dashProjectPicker()
      ) +
      '<div class="overview-balanced">' +
      '<section class="dkpis balanced-kpis" aria-label="Resumo das obras">' +
      kpiHtml +
      '</section>' +
      overviewReviewPanel(projects) +
      '<div class="balanced-main-grid"><section class="panel balanced-attention"><div class="panelhead"><div><h2>Obras que precisam de atenção</h2><small>' +
      attention.length +
      ' obra(s) identificada(s) · exibindo até 6</small></div>' +
      (attention.length
        ? '<div style="display:flex;gap:8px"><button class="textbtn" onclick="dashPrintAttention()">Imprimir</button>' +
          '<button class="textbtn" onclick="dashOpen(\'attention\')">Ver todas ' +
          icon('arrow') +
          '</button></div>'
        : '') +
      '</div>' +
      attHtml +
      '</section>' +
      overviewStatusPanel(all) +
      projectSummaryPanel(projects, all) +
      '</div>' +
      overviewFinancePanel(projects) +
      '<section class="panel balanced-upcoming"><div class="panelhead"><div><h2>' +
      icon('calendar') +
      ' Próximas entregas</h2><small>Prazos de entrega informados para os próximos 30 dias</small></div>' +
      (upcoming.length
        ? '<button class="textbtn" onclick="dashUpcoming()">Ver todas ' +
          icon('arrow') +
          '</button>'
        : '') +
      '</div>' +
      upcomingHtml +
      '</section></div>' +
      '<div class="dgrid" style="grid-template-columns:1fr">' +
      (isSysAdmin() ? recentEditorsPanel() : recentObrasPanel(all)) +
      '</div>'
    );
  };

  // Resumo por projeto: quantas obras, em andamento, concluídas e que exigem atenção.
  function projectSummaryPanel(projects, all) {
    var rows = projects
      .map(function (p) {
        var mine = all.filter(function (i) {
          return i.x.p === p;
        });
        var c = function (f) {
          return mine.filter(f).length;
        };
        return (
          '<tr><td><button type="button" class="balanced-obra-link" onclick="go(\'projects\',\'' +
          esc(p.id) +
          '\')">' +
          esc(p.name || 'Projeto') +
          '</button></td><td>' +
          mine.length +
          '</td><td>' +
          c(function (i) {
            return i.running;
          }) +
          '</td><td>' +
          c(function (i) {
            return i.finished;
          }) +
          '</td><td class="' +
          (c(needsAttention) ? 'dash-sum-alert' : '') +
          '">' +
          c(needsAttention) +
          '</td></tr>'
        );
      })
      .join('');
  }
  function needsAttention(i) {
    return !i.finished && !i.cancelled && !i.paralyzed && (i.idle || i.late || i.attention);
  }
  function upcomingWorks(all) {
    return all
      .filter(function (i) {
        var assessed = overviewDeadline(i.x.r, i.x.p);
        var remaining = assessed.valid ? daysLeft(assessed.date) : null;
        return (
          !i.finished && !i.cancelled && remaining !== null && remaining >= 0 && remaining <= 30
        );
      })
      .sort(function (a, b) {
        return (
          daysLeft(overviewDeadline(a.x.r, a.x.p).date) -
          daysLeft(overviewDeadline(b.x.r, b.x.p).date)
        );
      });
  }
  function deliveryRow(i) {
    return (
      '<li><div><button type="button" class="balanced-obra-link" onclick="editRecord(\'' +
      esc(i.x.p.id) +
      "','" +
      esc(i.x.r.id) +
      '\')">' +
      esc(i.title) +
      '</button><small>' +
      esc(i.x.p.name) +
      ' · ' +
      esc(i.x.r.proxima || 'Prazo de entrega da obra') +
      '</small></div><span class="balanced-delivery-date">' +
      icon('calendar') +
      esc(date(val(i.x.r, i.x.p, 'deadline'))) +
      '</span></li>'
    );
  }
  window.dashUpcoming = function () {
    var all = rowsOf(dashProjects()).map(info);
    var upcoming = upcomingWorks(all);
    modal(
      'Próximas entregas · 30 dias',
      '<ul class="balanced-deliveries">' + upcoming.map(deliveryRow).join('') + '</ul>',
      '<button class="btn" onclick="closeModal()">Fechar</button>'
    );
  };
  window.dashStatusWorks = function (status) {
    var list = rowsOf(dashProjects())
      .map(info)
      .filter(function (i) {
        return i.status === status;
      });
    modal(
      'Obras · ' + status,
      '<ul class="balanced-deliveries">' +
        list
          .map(function (i) {
            return (
              '<li><div><b>' +
              esc(i.title) +
              '</b><small>' +
              esc(i.x.p.name) +
              '</small></div>' +
              openBtn(i.x.p.id, i.x.r.id) +
              '</li>'
            );
          })
          .join('') +
        '</ul>',
      '<button class="btn" onclick="closeModal()">Fechar</button>'
    );
  };

  function openBtn(pid, rid) {
    return (
      '<button type="button" class="btn" onclick="editRecord(\'' +
      esc(pid) +
      "','" +
      esc(rid) +
      '\')">Abrir ' +
      icon('arrow') +
      '</button>'
    );
  }

  // Usuário: obras editadas mais recentemente, com data e hora.
  function recentObrasPanel(all) {
    var list = all
      .filter(function (i) {
        return i.lastEdit;
      })
      .sort(function (a, b) {
        return b.lastEdit - a.lastEdit;
      })
      .slice(0, 10);
    return (
      '<section class="panel recent-panel"><div class="panelhead"><div><h2>Obras editadas recentemente</h2><small>As 10 alterações mais recentes, com data e hora</small></div></div>' +
      '<ul class="att-list recent-list">' +
      (list.length
        ? list
            .map(function (i) {
              return (
                '<li class="att-row"><div class="att-main"><b>' +
                esc(i.title) +
                '</b><small>' +
                esc(i.x.p.name || '') +
                (i.agency ? ' · ' + esc(i.agency) : '') +
                '</small>' +
                '<span class="att-tags"><span class="att-tag recent">' +
                icon('clock') +
                ' ' +
                esc(dateTime(i.lastEdit)) +
                '</span></span></div>' +
                openBtn(i.x.p.id, i.x.r.id) +
                '</li>'
              );
            })
            .join('')
        : '<li class="att-empty">' +
          icon('clock') +
          '<b>Nenhuma edição registrada</b><small>As obras alteradas aparecerão aqui.</small></li>') +
      '</ul></section>'
    );
  }

  // Administrador: quem editou recentemente, com as obras e o horário de cada edição.
  var editorsCache = null; // {at, data | error | loading}
  var EDITORS_DAYS = 30;
  function recentEditorsPanel() {
    return (
      '<section class="panel recent-panel"><div class="panelhead"><div><h2>Quem editou recentemente</h2><small>Usuários que registraram alterações nos últimos ' +
      EDITORS_DAYS +
      ' dias, com as obras editadas</small></div>' +
      '<button class="textbtn" onclick="go(\'history\')">Ver auditoria</button></div>' +
      '<div class="panelbody" id="dashEditors">' +
      editorsHtml() +
      '</div></section>'
    );
  }
  function editorsHtml() {
    if (!editorsCache || (editorsCache.loading && !editorsCache.data))
      return '<p class="dash-editors-msg" role="status">Consultando a auditoria…</p>';
    if (editorsCache.error)
      return (
        '<p class="dash-editors-msg">Não foi possível consultar quem editou: ' +
        esc(editorsCache.error) +
        '</p>'
      );
    var users = editorsCache.data || [];
    if (!users.length)
      return (
        '<p class="dash-editors-msg">Nenhuma edição de usuário nos últimos ' +
        EDITORS_DAYS +
        ' dias.</p>'
      );
    return (
      '<div class="editor-grid">' +
      users
        .map(function (u) {
          var obras = u.obras || [];
          return (
            '<article class="editor-card"><header><span class="editor-avatar" aria-hidden="true">' +
            esc(initials(u.who)) +
            '</span><div><b>' +
            esc(u.who || 'Usuário') +
            '</b>' +
            '<small>Última edição: ' +
            esc(dateTime(new Date(u.lastAt))) +
            '</small></div>' +
            '<span class="editor-count" title="Obras editadas no período">' +
            u.obrasCount +
            (u.obrasCount === 1 ? ' obra' : ' obras') +
            '</span></header>' +
            '<ul>' +
            obras
              .map(function (o) {
                var cur = currentObra(o);
                return (
                  '<li><button type="button" data-actor="' +
                  esc(u.actor || '') +
                  '" data-record="' +
                  esc(o.recordId) +
                  '" data-project="' +
                  esc(o.projectId) +
                  '" data-who="' +
                  esc(u.who || 'Usuário') +
                  '" onclick="openEditorChanges(this.dataset)" title="Ver o que foi alterado"><span>' +
                  esc(cur.name) +
                  '</span>' +
                  '<small>' +
                  esc(dateTime(new Date(o.at))) +
                  ' · ' +
                  o.changes +
                  (o.changes === 1 ? ' campo alterado' : ' campos alterados') +
                  '</small></button></li>'
                );
              })
              .join('') +
            (u.obrasCount > obras.length
              ? '<li class="editor-more">e mais ' +
                (u.obrasCount - obras.length) +
                ' obra(s) · veja na auditoria</li>'
              : '') +
            '</ul></article>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  // Clique numa obra do painel: mostra o detalhe do que esse usuário alterou nela
  // (campo, antes → depois, data/hora e justificativa), sem abrir a obra.
  function editorValue(v, present) {
    if (present === false || v === null || v === undefined || v === '') return '—';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  function editorReason(c) {
    var reason = String(c.reason || '').trim();
    if (!reason || reason === 'Não informada') return '';
    var map = typeof auditObraReasons === 'function' ? auditObraReasons(reason) : null;
    if (map) return map.get(c.recordName) || '';
    return reason;
  }
  window.openEditorChanges = function (d) {
    var o = { projectId: d.project, recordId: d.record },
      cur = currentObra(o);
    var title = 'Alterações de ' + (d.who || 'usuário');
    var foot =
      '<button class="btn" type="button" onclick="closeModal()">Fechar</button>' +
      '<button class="btn" type="button" onclick="closeModal();go(\'history\')">Ver auditoria</button>' +
      '<button class="btn primary" type="button" data-project="' +
      esc(d.project) +
      '" data-record="' +
      esc(d.record) +
      '" onclick="closeModal();editRecord(this.dataset.project,this.dataset.record)">Abrir obra</button>';
    var head =
      '<p class="editor-detail-obra"><strong>' +
      esc(cur.name) +
      '</strong>' +
      (cur.project
        ? '<br><small>' + esc(cur.project) + ' · últimos ' + EDITORS_DAYS + ' dias</small>'
        : '') +
      '</p>';
    modal(
      title,
      head +
        '<div id="editorChangesBody"><p class="dash-editors-msg" role="status">Consultando as alterações…</p></div>',
      foot
    );
    if (!d.actor || !window.sb) {
      var el0 = document.getElementById('editorChangesBody');
      if (el0)
        el0.innerHTML =
          '<p class="dash-editors-msg">Detalhe indisponível. Aplique supabase/security/recent_editor_details.sql no banco.</p>';
      return;
    }
    window.sb
      .rpc('secap_recent_editor_changes', {
        p_actor: d.actor,
        p_record: d.record,
        p_days: EDITORS_DAYS,
      })
      .then(
        function (res) {
          var el = document.getElementById('editorChangesBody');
          if (!el) return;
          if (res.error) {
            el.innerHTML =
              '<p class="dash-editors-msg">Não foi possível consultar: ' +
              esc(
                /secap_recent_editor_changes/.test(res.error.message || '')
                  ? 'aplique supabase/security/recent_editor_details.sql no banco.'
                  : res.error.message
              ) +
              '</p>';
            return;
          }
          var rows = Array.isArray(res.data) ? res.data : [];
          if (!rows.length) {
            el.innerHTML =
              '<p class="dash-editors-msg">Nenhuma alteração encontrada no período.</p>';
            return;
          }
          el.innerHTML =
            '<div class="editor-changes-scroll"><table class="audit-details-table editor-changes-table"><thead><tr><th>Data e hora</th><th>Campo</th><th>Antes</th><th>Depois</th><th>Justificativa</th></tr></thead><tbody>' +
            rows
              .map(function (c) {
                var field = c.fieldId ? c.field || c.fieldId : c.action || 'Obra';
                var before = c.fieldId
                  ? editorValue(c.before, c.beforePresent)
                  : c.beforePresent
                    ? 'Dados da obra'
                    : '—';
                var after = c.fieldId
                  ? editorValue(c.after, c.afterPresent)
                  : c.afterPresent
                    ? 'Dados da obra'
                    : '—';
                var why = editorReason(c);
                return (
                  '<tr><td>' +
                  esc(dateTime(new Date(c.at))) +
                  '</td><td><strong>' +
                  esc(field) +
                  '</strong></td><td class="editor-before">' +
                  esc(before) +
                  '</td><td class="editor-after"><b>' +
                  esc(after) +
                  '</b></td><td>' +
                  (why ? esc(why) : '<span class="editor-none">Não informada</span>') +
                  '</td></tr>'
                );
              })
              .join('') +
            '</tbody></table></div>';
        },
        function (e) {
          var el = document.getElementById('editorChangesBody');
          if (el)
            el.innerHTML =
              '<p class="dash-editors-msg">Não foi possível consultar: ' +
              esc(String((e && e.message) || e)) +
              '</p>';
        }
      );
  };
  // Nome atual da obra (a auditoria guarda o nome da época da edição).
  function currentObra(o) {
    var projects = typeof visible === 'function' ? visible() : db.projects || [];
    var p = projects.find(function (x) {
      return String(x.id) === String(o.projectId);
    });
    var r =
      p &&
      (p.records || []).find(function (x) {
        return String(x.id) === String(o.recordId);
      });
    return {
      name: r ? recordTitle(r, p) : (o.recordName || 'Obra') + (p ? ' (excluída)' : ''),
      project: p ? p.name : o.projectName,
    };
  }
  function initials(name) {
    var p = String(name || '?')
      .trim()
      .split(/\s+/);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  function loadRecentEditors(generation) {
    var paint = function () {
      var el = document.getElementById('dashEditors');
      if (el) el.innerHTML = editorsHtml();
    };
    var fresh =
      editorsCache &&
      !editorsCache.error &&
      !editorsCache.loading &&
      Date.now() - editorsCache.at < 60000;
    if (fresh || (editorsCache && editorsCache.loading)) return paint();
    if (!window.sb) {
      editorsCache = { at: Date.now(), error: 'conexão indisponível.' };
      return paint();
    }
    editorsCache = { at: Date.now(), loading: true, data: editorsCache && editorsCache.data };
    window.sb.rpc('secap_recent_editors', { p_days: EDITORS_DAYS, p_users: 12, p_obras: 6 }).then(
      function (res) {
        editorsCache = res.error
          ? {
              at: Date.now(),
              error: /secap_recent_editors/.test(res.error.message || '')
                ? 'aplique supabase/security/recent_editors.sql no banco.'
                : res.error.message,
            }
          : { at: Date.now(), data: Array.isArray(res.data) ? res.data : [] };
        if (tab === 'dashboard') paint();
      },
      function (e) {
        editorsCache = { at: Date.now(), error: String((e && e.message) || e) };
        if (tab === 'dashboard') paint();
      }
    );
  }
  // Depois de salvar uma obra, a lista de quem editou é consultada de novo.
  window.addEventListener('secap:obra-saved', function () {
    if (editorsCache && !editorsCache.loading) editorsCache.at = 0;
  });

  function empty(el, msg) {
    el.innerHTML = '<div class="dchart-empty">' + msg + '</div>';
  }
  function chartOn(id) {
    var el = document.getElementById(id);
    if (!el || typeof echarts === 'undefined') return null;
    var c = echarts.getInstanceByDom(el) || echarts.init(el);
    live.push(c);

    // Observa mudanças de tamanho no contêiner do gráfico (ex: ao abrir/fechar o menu)
    if (window.ResizeObserver && !el._resizeObserver) {
      el._resizeObserver = new ResizeObserver(function () {
        if (!c.isDisposed()) c.resize();
      });
      el._resizeObserver.observe(el);
    }

    return { el: el, c: c };
  }
  // Função para unificar nomes duplicados e remover códigos numéricos
  var STAGE_COLORS = {
    'Em estruturação': '#97B0BF',
    Planejamento: '#FFBF00',
    'Preparatório para Contratação': '#D2AE61',
    Contratação: '#169DC4',
    Mobilização: '#7C3AED',
    Execução: '#007EFF',
  };
  function situationColor(name) {
    return STAGE_COLORS[name] || statusColor(name);
  }
  function normalizarStatus(status) {
    return canonicalStatus(status);
  }

  function drawCharts(projects, all) {
    var a = chartOn('dashStatus');
    if (a) {
      var counts = {},
        outside = 0;
      all.forEach(function (i) {
        if (i.status === 'Não informado') {
          outside++;
          return;
        }
        counts[i.status] = (counts[i.status] || 0) + 1;
      });
      var order = WORK_STATUS_LABELS.concat(WORK_STAGE_LABELS);
      var names = order.filter(function (n) {
        return counts[n];
      });
      var note = document.getElementById('dashStatusNote');
      if (note)
        note.textContent = outside
          ? outside +
            (outside === 1 ? ' obra sem situação informada' : ' obras sem situação informada') +
            ' (fora das listas de status ou de etapas).'
          : '';
      if (!names.length)
        empty(
          a.el,
          all.length ? 'Nenhuma obra com situação informada.' : 'Ainda não há obras cadastradas.'
        );
      else {
        a.el.style.height = Math.max(280, names.length * 48 + 50) + 'px';
        a.c.resize();
        a.c.setOption(
          {
            grid: { left: 14, right: 38, top: 12, bottom: 20, containLabel: true },
            tooltip: {
              trigger: 'axis',
              axisPointer: { type: 'shadow' },
              confine: true,
              valueFormatter: function (v) {
                return v + (v === 1 ? ' obra' : ' obras');
              },
            },
            xAxis: {
              type: 'value',
              minInterval: 1,
              axisLabel: { color: themeColor('--text-muted', '#667b89') },
              splitLine: { lineStyle: { color: themeColor('--chart-grid', '#edf2f5') } },
            },
            yAxis: {
              type: 'category',
              inverse: true,
              data: names,
              axisTick: { show: false },
              axisLine: { show: false },
              axisLabel: {
                color: themeColor('--text-muted', '#003249'),
                fontSize: 14,
                width: 140,
                overflow: 'break',
                lineHeight: 17,
              },
            },
            series: [
              {
                type: 'bar',
                name: 'Obras',
                barMaxWidth: 22,
                label: { show: true, position: 'right', color: themeColor('--text', '#003249'), fontWeight: 700 },
                data: names.map(function (name) {
                  return {
                    name: name,
                    value: counts[name],
                    itemStyle: {
                      color: chartSeriesColor(situationColor(name)),
                      borderColor: '#bbcbd5',
                      borderWidth: 1,
                      borderRadius: [0, 4, 4, 0],
                    },
                  };
                }),
              },
            ],
          },
          true
        );
        a.c.off('click');
        a.c.on('click', function (event) {
          if (event.name) dashStatusWorks(event.name);
        });
      }
    }

    var b = chartOn('dashProgress');
    if (b) {
      var rows = projects.map(function (p) {
        var v = p.records
          .map(function (r) {
            return physicalProgress(val(r, p, 'progress'));
          })
          .filter(function (n) {
            return n !== null;
          });
        return [
          p.name || 'Sem nome',
          v.length
            ? Math.round(
                v.reduce(function (s, n) {
                  return s + n;
                }, 0) / v.length
              )
            : null,
          v.length,
          p.records.length,
        ];
      });
      if (!rows.length) empty(b.el, 'Nenhum projeto disponível.');
      else
        b.c.setOption(
          {
            grid: { left: 8, right: 36, top: 8, bottom: 8, containLabel: true },
            tooltip: {
              trigger: 'axis',
              axisPointer: { type: 'shadow' },
              formatter: function (items) {
                if (!items?.length) return 'Sem medição';
                var row = rows[items[0].dataIndex];
                return (
                  esc(row[0]) +
                  '<br>' +
                  row[2] +
                  ' de ' +
                  row[3] +
                  ' com medição<br>' +
                  (row[1] === null
                    ? 'Sem medição'
                    : (row[2] < row[3] ? 'Média parcial informada: ' : 'Média informada: ') +
                      row[1] +
                      '%')
                );
              },
            },
            xAxis: {
              type: 'value',
              max: 100,
              axisLabel: { formatter: '{value}%', color: themeColor('--text-muted', '#66737c') },
              splitLine: { lineStyle: { color: themeColor('--chart-grid', '#e5e9ec') } },
            },
            yAxis: {
              type: 'category',
              inverse: true,
              data: rows.map(function (r) {
                return r[0] + ' (' + r[2] + '/' + r[3] + ' com medição)';
              }),
              axisLabel: { color: themeColor('--text-muted', '#202a30'), width: 130, overflow: 'truncate' },
              axisLine: { show: false },
              axisTick: { show: false },
            },
            series: [
              {
                type: 'bar',
                data: rows.map(function (r) {
                  return r[1];
                }),
                barWidth: 16,
                showBackground: true,
                backgroundStyle: { color: themeColor('--chart-track', '#f4f5f5'), borderRadius: 8 },
                itemStyle: { color: '#f37021', borderRadius: 8 },
                label: {
                  show: true,
                  position: 'right',
                  formatter: '{c}%',
                  color: themeColor('--text', '#002f47'),
                  fontWeight: 700,
                },
              },
            ],
          },
          true
        );
    }

    var c = chartOn('dashAgency');
    if (c) {
      var g = {};
      all.forEach(function (i) {
        if (i.budget && !i.cancelled) {
          var k = i.agency || 'Não informado';
          g[k] = (g[k] || 0) + i.budget;
        }
      });
      var list = Object.keys(g)
        .map(function (k) {
          return [k, g[k]];
        })
        .sort(function (x, y) {
          return y[1] - x[1];
        })
        .slice(0, 8);
      if (!list.length)
        empty(c.el, 'Preencha o valor das obras para ver o investimento por órgão.');
      else
        c.c.setOption(
          {
            grid: { left: 8, right: 24, top: 8, bottom: 8, containLabel: true },
            tooltip: {
              trigger: 'axis',
              axisPointer: { type: 'shadow' },
              valueFormatter: function (v) {
                return money(v);
              },
            },
            xAxis: {
              type: 'value',
              axisLabel: {
                formatter: function (v) {
                  const f = (x) => x.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
                  return v >= 1e9
                    ? f(v / 1e9) + ' bi'
                    : v >= 1e6
                      ? f(v / 1e6) + ' mi'
                      : v >= 1e3
                        ? f(v / 1e3) + ' mil'
                        : v;
                },
                color: themeColor('--text-muted', '#66737c'),
              },
              splitLine: { lineStyle: { color: themeColor('--chart-grid', '#e5e9ec') } },
            },
            yAxis: {
              type: 'category',
              inverse: true,
              data: list.map(function (r) {
                return r[0];
              }),
              axisLabel: { color: themeColor('--text-muted', '#202a30'), width: 130, overflow: 'truncate' },
              axisLine: { show: false },
              axisTick: { show: false },
            },
            series: [
              {
                type: 'bar',
                data: list.map(function (r) {
                  return r[1];
                }),
                barWidth: 16,
                itemStyle: { color: themeColor('--chart-primary', '#002f47'), borderRadius: 8 },
              },
            ],
          },
          true
        );
    }
  }
  window.addEventListener('secap-theme-change', function () {
    if (typeof tab !== 'undefined' && tab === 'dashboard') {
      var projects = dashProjects();
      drawCharts(projects, rowsOf(projects).map(info));
    }
  });
  window.addEventListener('resize', function () {
    live.forEach(function (c) {
      try {
        if (!c.isDisposed()) c.resize();
      } catch (e) {}
    });
  });

  /* impressão detalhada das obras que precisam de atenção */
  window.dashPrintAttention = function () {
    var list = rowsOf(dashProjects())
      .map(info)
      .filter(needsAttention)
      .sort(function (a, b) {
        return b.idleDays - a.idleDays || score(b) - score(a);
      });
    var brl = function (n) {
      return n === null || n === undefined
        ? '—'
        : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    };
    var rows = list
      .map(function (i, n) {
        var owner = String(val(i.x.r, i.x.p, 'owner') || '').trim();
        var dc = overviewDeadline(i.x.r, i.x.p);
        var tags = (i.idle ? [['stale', idleText(i.idleDays)]] : []).concat(
          reasons(i).filter(function (t) {
            return t[0] !== 'stale';
          })
        );
        return (
          '<tr><td>' + (n + 1) + '</td><td><b>' + esc(i.title) + '</b>' +
          (i.x.r.proxima ? '<div class="nx">Próxima ação: ' + esc(i.x.r.proxima) + '</div>' : '') +
          '</td><td>' + esc(i.x.p.name || '') +
          '</td><td>' + esc(owner || 'Não informado') +
          '</td><td>' + esc(i.status) +
          '</td><td>' + esc(dc.valid ? date(dc.date) : dc.missing ? 'Sem prazo' : 'Conferir data') +
          '</td><td>' + (i.progress !== null && i.progress !== undefined ? esc(String(i.progress)) + '%' : '—') +
          '</td><td>' + brl(i.budget) +
          '</td><td>' + (i.lastEdit ? esc(i.lastEdit.toLocaleDateString('pt-BR')) : '—') +
          '</td><td>' + tags.map(function (t) { return esc(t[1]); }).join('; ') +
          '</td></tr>'
        );
      })
      .join('');
    var w = window.open('', '_blank');
    if (!w) return alert('Permita pop-ups para imprimir.');
    w.document.write(
      '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Obras que precisam de atenção</title><style>' +
        'body{font-family:Arial,sans-serif;font-size:11px;color:#111;margin:20px}h1{font-size:18px;margin:0 0 4px}' +
        'p{margin:0 0 12px;color:#555}table{width:100%;border-collapse:collapse}' +
        'th,td{border:1px solid #bbb;padding:5px;text-align:left;vertical-align:top}th{background:#eee}' +
        '.nx{color:#555;margin-top:3px}tr{page-break-inside:avoid}@page{size:landscape;margin:12mm}' +
        '</style></head><body><h1>Obras que precisam de atenção</h1><p>' +
        list.length + ' obra(s) · emitido em ' + esc(new Date().toLocaleString('pt-BR')) +
        '</p><table><thead><tr><th>#</th><th>Obra</th><th>Projeto</th><th>Responsável</th><th>Status</th>' +
        '<th>Prazo</th><th>Físico</th><th>Valor</th><th>Última alteração</th><th>Motivo(s)</th></tr></thead><tbody>' +
        rows + '</tbody></table></body></html>'
    );
    w.document.close();
    w.focus();
    setTimeout(function () {
      w.print();
    }, 300);
  };

  /* lista aberta ao clicar num indicador */
  window.dashOpen = function (kind) {
    var projects = dashProjects();
    var all = rowsOf(projects).map(info);
    var f = {
      attention: [needsAttention, 'Obras que precisam de atenção'],
      all: [
        function () {
          return true;
        },
        'Todas as obras',
      ],
      running: [
        function (i) {
          return i.running;
        },
        'Obras em andamento',
      ],
      done: [
        function (i) {
          return i.finished;
        },
        'Obras concluídas',
      ],
      stopped: [
        function (i) {
          return i.paralyzed;
        },
        'Obras paralisadas',
      ],
      late: [
        function (i) {
          return i.late;
        },
        'Obras atrasadas',
      ],
      owner: [
        function (i) {
          return i.noOwner;
        },
        'Obras sem responsável',
      ],
    }[kind];
    if (!f) return;
    var list = all.filter(f[0]);
    if (kind === 'attention')
      list.sort(function (a, b) {
        return b.idleDays - a.idleDays;
      });
    var body = list.length
      ? '<div class="kpi-detail-list">' +
        list
          .slice(0, 150)
          .map(function (i) {
            var attentionReasons = kind === 'attention'
              ? (i.idle ? [idleText(i.idleDays) + ' (desde ' + dateTime(i.lastEdit) + ')'] : []).concat(
                  reasons(i).filter(function (reason) {
                    return reason[0] !== 'stale' && reason[0] !== 'stop' &&
                      !(reason[0] === 'late' && i.status === 'Atrasado');
                  }).map(function (reason) { return reason[1]; })
                )
              : [];
            return (
              '<button class="kpi-detail-row" type="button" onclick="closeModal();editRecord(\'' +
              esc(i.x.p.id) +
              "','" +
              esc(i.x.r.id) +
              '\')">' +
              '<span class="kpi-detail-icon">' +
              icon('folder') +
              '</span><span class="kpi-detail-main"><b>' +
              esc(i.title) +
              '</b><small>' +
              esc(i.x.p.name || '') +
              ' · ' +
              esc(i.status) +
              (attentionReasons.length ? ' · ' + esc(attentionReasons.join(' · ')) : '') +
              '</small></span><span class="kpi-detail-value">' +
              (i.progress !== null ? i.progress + '% ' : '') +
              '</span>' +
              icon('arrow') +
              '</button>'
            );
          })
          .join('') +
        (list.length > 150
          ? '<p class="kpi-empty">Mostrando 150 de ' +
            list.length +
            '. Use a busca em Projetos para ver o restante.</p>'
          : '') +
        '</div>'
      : '<p class="kpi-empty">Nenhuma obra nesta situação.</p>';
    modal(
      f[1] + ' (' + list.length + ')',
      body,
      (kind === 'attention' && list.length
        ? '<button class="btn" type="button" id="dashCopyAttBtn" onclick="dashCopyAttention()">Copiar</button>'
        : '') + btn('Fechar', 'closeModal()', 'close')
    );
  };

  /* relatório em texto (com marcadores) das obras que precisam de atenção */
  window.dashCopyAttention = function () {
    var list = rowsOf(dashProjects())
      .map(info)
      .filter(needsAttention)
      .sort(function (a, b) {
        return b.idleDays - a.idleDays || score(b) - score(a);
      });
    var late = list.filter(function (i) {
      return i.late;
    });
    var stop = list.filter(function (i) {
      return !i.late && i.attention;
    });
    var idle = list.filter(function (i) {
      return !i.late && !i.attention;
    });
    var line = function (i) {
      var owner = String(val(i.x.r, i.x.p, 'owner') || '').trim();
      var extra = [];
      if (i.late && i.daysLate > 0) extra.push('atrasada há ' + i.daysLate + ' dia(s)');
      if (i.idle) extra.push(idleText(i.idleDays).toLowerCase());
      return (
        '• ' + i.title + ' — ' + (i.x.p.name || '') + ' · ' + i.status +
        (owner ? ' · Resp.: ' + owner : '') +
        (i.progress !== null && i.progress !== undefined ? ' · ' + i.progress + '%' : '') +
        (extra.length ? ' (' + extra.join('; ') + ')' : '')
      );
    };
    var sec = function (mark, title, arr) {
      return arr.length ? [mark + ' *' + title + ' (' + arr.length + ')*'].concat(arr.map(line), ['']) : [];
    };
    var lines = [
      '⚠️ *Obras que precisam de atenção*',
      new Date().toLocaleDateString('pt-BR'),
      '',
      '*Total: ' + list.length + ' obra(s)*',
      '🔴 Atrasadas: ' + late.length,
      '🟡 Ponto de atenção: ' + stop.length,
      '🔵 Em andamento sem alteração há mais de ' + IDLE_DAYS + ' dias: ' + idle.length,
      '',
    ]
      .concat(sec('🔴', 'Atrasadas', late))
      .concat(sec('🟡', 'Ponto de atenção', stop))
      .concat(sec('🔵', 'Sem alteração recente', idle));
    if (!list.length) lines.push('🟢 Nenhuma obra exige atenção no momento.');
    var text = lines.join('\n').trim();
    var done = function () {
      var b = document.getElementById('dashCopyAttBtn');
      if (b) {
        b.textContent = 'Copiado!';
        setTimeout(function () {
          b.textContent = 'Copiar';
        }, 2000);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        window.prompt('Copie o relatório:', text);
      });
    } else window.prompt('Copie o relatório:', text);
  };

  /* Os scripts anteriores já desenharam a página (com a Visão geral antiga) antes
     desta função existir. Redesenha uma vez para a primeira abertura já sair nova. */
  try {
    if (typeof render === 'function' && typeof tab !== 'undefined' && tab === 'dashboard') render();
  } catch (e) {
    console.error(e);
  }
})();
