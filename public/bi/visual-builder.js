/* Local visual authoring with Apache ECharts. No remote runtime requests. */
const visualTypes = {
  donut: 'Rosca / donut',
  pie: 'Pizza',
  barh: 'Barras horizontais',
  barv: 'Colunas verticais',
  grouped_h: 'Barras agrupadas (cruzar 2 campos)',
  grouped: 'Colunas agrupadas (cruzar 2 campos)',
  stacked: 'Colunas empilhadas',
  stacked_h: 'Barras empilhadas',
  stacked100: 'Colunas 100% empilhadas',
  stacked100_h: 'Barras 100% empilhadas',
  line: 'Linha por data',
  area: 'Área por data',
  treemap: 'Mapa de árvore',
  funnel: 'Funil',
  gauge: 'Medidor / velocímetro',
  radar: 'Radar / teia',
  heatmap: 'Mapa de calor',
  combo: 'Colunas + Linha (Combinado)',
  waterfall: 'Cascata (Variação)',
};
const aggregationNames = {
  count: 'Contagem de registros',
  sum: 'Soma',
  avg: 'Média',
  min: 'Mínimo',
  max: 'Máximo',
  distinct: 'Contagem distinta',
};
const semanticNames = {
  status: 'Situação do projeto',
  stage: 'Macroetapa / pipeline',
  budget: 'Investimento previsto',
  spent: 'Valor executado',
  raised: 'Valor captado',
  progress: 'Avanço físico (%)',
  deadline: 'Prazo de encerramento',
  owner: 'Responsável',
  agency: 'Órgão',
  priority: 'Prioridade',
  source: 'Fonte / programa',
};
const semanticTypes = {
  status: ['select', 'text'],
  stage: ['select', 'text'],
  budget: ['currency', 'number'],
  spent: ['currency', 'number'],
  raised: ['currency', 'number'],
  progress: ['number'],
  deadline: ['date'],
  owner: ['text', 'responsible', 'select'],
  agency: ['text', 'select'],
  priority: ['text', 'select'],
  source: ['text', 'select'],
};
// Tipos que dividem cada categoria por um segundo campo (cor / legenda).
const SERIES_CHART_TYPES = ['stacked', 'stacked_h', 'stacked100', 'stacked100_h', 'heatmap', 'grouped', 'grouped_h'];
const GROUPED_CHART_TYPES = ['grouped', 'grouped_h'];
// Agrupamento tolerante: "não iniciada", "Não iniciada" e "Não iniciado" contam juntos.
function biFoldText(v) {
  return String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
}
function biStatusLikeField(p, id) {
  if (!id || !p) return false;
  if (typeof fieldKey === 'function' && fieldKey(p, 'status') === id) return true;
  const f = (p.fields || []).find((f) => f.id === id);
  return !!f && /status|situacao/.test(biFoldText(f.name).replace(/[^a-z]/g, ''));
}
function biCanonicalValue(p, id, v) {
  const raw = String(v ?? '').trim().replace(/\s+/g, ' ');
  // Coluna de status da obra: sempre a lista fechada (o mesmo valor da Visão geral e do Acompanhamento).
  if (raw && typeof closedWorkStatus === 'function' && typeof workStatusKey === 'function' && workStatusKey(p) === id)
    return closedWorkStatus(raw);
  return raw && biStatusLikeField(p, id) && typeof canonicalStatus === 'function' ? canonicalStatus(raw) : raw;
}
function biValueKey(p, id, v) {
  const s = visualCategory(v);
  return s === 'Não informado' ? 'nao informado' : biFoldText(biCanonicalValue(p, id, s));
}
// Recebe CÓPIAS das linhas: troca cada variação pela grafia mais usada (ou pelo status padrão).
function normalizeBiRows(p, rows, ids) {
  for (const id of new Set(ids)) {
    const f = (p.fields || []).find((f) => f.id === id);
    if (!f || ['date', 'number', 'currency'].includes(f.type)) continue;
    const spellings = new Map();
    for (const r of rows) {
      const label = biCanonicalValue(p, id, r[id]);
      if (!label) continue;
      const key = biFoldText(label);
      if (!spellings.has(key)) spellings.set(key, new Map());
      const m = spellings.get(key);
      m.set(label, (m.get(label) || 0) + 1);
    }
    const best = new Map([...spellings].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
    for (const r of rows) {
      const label = biCanonicalValue(p, id, r[id]);
      if (label) r[id] = best.get(biFoldText(label));
    }
  }
  return rows;
}
let biCrossFilters = {},
  visualDraft = null,
  visualPreview = null;

function biSavedViewsKey(pid) {
  const userKey = (window.SECAP_EMAIL || me()?.email || session || 'guest').toLowerCase();
  return `secap_bi_views_${userKey}_${pid}`;
}

function getBiSavedViews(pid) {
  if (!pid) return [];
  try {
    const raw = localStorage.getItem(biSavedViewsKey(pid));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setBiSavedViews(pid, views) {
  if (!pid) return;
  try {
    if (views.length) localStorage.setItem(biSavedViewsKey(pid), JSON.stringify(views));
    else localStorage.removeItem(biSavedViewsKey(pid));
  } catch {}
}

function openSaveBiViewModal(pid) {
  if (biReadOnly()) return;
  const activeCount = Object.keys(biCrossFilters).length + (query ? 1 : 0) + (filterStatus ? 1 : 0);
  if (!activeCount) {
    return notify('Aplique ao menos um filtro ou clique em um gráfico antes de salvar uma visão.');
  }
  modal(
    'Salvar visão personalizada',
    `<form id="saveBiViewForm" onsubmit="event.preventDefault();saveCurrentBiView('${pid}')">
      <div class="field">
        <label>Nome da visão *</label>
        <input name="viewName" required maxlength="45" placeholder="Ex.: Obras SEINFRA em andamento">
        <small>Esta visão ficará salva apenas para o seu usuário neste navegador.</small>
      </div>
    </form>`,
    btn('Cancelar', 'closeModal()', 'close') +
      `<button class="btn primary" type="submit" form="saveBiViewForm">${icon('check')} Salvar visão</button>`
  );
}

function saveCurrentBiView(pid) {
  if (biReadOnly()) return;
  const form = $('#saveBiViewForm');
  const name = String(form?.elements.viewName?.value || '').trim();
  if (!name) return;

  const views = getBiSavedViews(pid);
  views.push({
    id: uid(),
    name,
    crossFilters: structuredClone(biCrossFilters),
    query: query || '',
    filterStatus: filterStatus || '',
  });
  setBiSavedViews(pid, views);
  closeModal();
  render();
  notify(`Visão "${name}" salva nos seus favoritos.`);
}

function applyBiSavedView(pid, viewId) {
  const view = getBiSavedViews(pid).find((v) => v.id === viewId);
  if (!view) return;
  biCrossFilters = structuredClone(view.crossFilters || {});
  query = view.query || '';
  filterStatus = view.filterStatus || '';
  render();
  notify(`Visão "${view.name}" aplicada.`);
}

function deleteBiSavedView(pid, viewId) {
  if (biReadOnly()) return;
  const views = getBiSavedViews(pid).filter((v) => v.id !== viewId);
  setBiSavedViews(pid, views);
  render();
  notify('Visão removida.');
}

function renderBiSavedViewsBar(p) {
  const views = getBiSavedViews(p.id);
  const hasActiveFilters = Boolean(Object.keys(biCrossFilters).length || query || filterStatus);
  if (!views.length && !hasActiveFilters) return '';

  return `<div class="bi-saved-views-bar" role="region" aria-label="Minhas visões salvas">
    <span class="bi-views-label">${icon('eye')} Minhas visões:</span>
    <div class="bi-views-list">
      ${views
        .map((v) => {
          const isCurrent =
            JSON.stringify(v.crossFilters || {}) === JSON.stringify(biCrossFilters) &&
            (v.query || '') === (query || '') &&
            (v.filterStatus || '') === (filterStatus || '');
          return `<span class="bi-view-pill ${isCurrent ? 'active' : ''}">
            <button type="button" class="bi-view-apply" onclick="applyBiSavedView('${p.id}','${v.id}')">${esc(v.name)}</button>
            <button type="button" class="bi-view-del" ${biReadOnly() ? 'hidden' : ''} title="Excluir visão" aria-label="Excluir visão ${esc(v.name)}" onclick="deleteBiSavedView('${p.id}','${v.id}')">${icon('close')}</button>
          </span>`;
        })
        .join('')}
      ${
        hasActiveFilters && !biReadOnly()
          ? `<button type="button" class="btn sm bi-view-save-btn" onclick="openSaveBiViewModal('${p.id}')">${icon('plus')} Salvar filtros atuais como visão</button>`
          : ''
      }
    </div>
  </div>`;
}

const chartMounts = new Map(),
  activeCharts = new Set();
let chartResizeObserver = null;
const biFieldBeforeLabels = biField;
biField = function (p, s) {
  const f = biFieldBeforeLabels(p, s);
  return f ? { ...f, name: p.biLabels?.[s] || p.biColumnLabels?.[f.id] || f.name } : undefined;
};
function biColumnName(p, id) {
  return p.biColumnLabels?.[id] || p.fields.find((f) => f.id === id)?.name || 'Não associado';
}
function baseDesign(p) {
  const k = (sem) => fieldKey(p, sem),
    axis = k('agency') || k('owner') || k('status'),
    dimension = k('stage') || k('status'),
    budget = k('budget');
  return {
    layout: 'executive',
    density: 'comfortable',
    kpis: [
      {
        id: 'k_records',
        title: 'Obras e iniciativas',
        field: '@records',
        agg: 'count',
        format: 'number',
        color: '#003856',
        visible: true,
      },
      {
        id: 'k_budget',
        title: p.biLabels?.budget || 'Investimento previsto',
        field: budget,
        agg: 'sum',
        format: 'currency',
        color: '#f37021',
        visible: true,
      },
      {
        id: 'k_spent',
        title: p.biLabels?.spent || 'Valor executado',
        field: k('spent'),
        agg: 'sum',
        format: 'currency',
        color: '#169dc4',
        visible: true,
      },
      {
        id: 'k_progress',
        title: p.biLabels?.progress || 'Avanço físico médio',
        field: k('progress'),
        agg: 'avg',
        format: 'percent',
        color: '#268c48',
        visible: true,
      },
      {
        id: 'k_attention',
        title: 'Precisam de atenção',
        field: '@attention',
        agg: 'count',
        format: 'number',
        color: '#c93636',
        visible: true,
      },
      {
        id: 'k_done',
        title: 'Entregas concluídas',
        field: '@done',
        agg: 'count',
        format: 'number',
        color: '#268c48',
        visible: true,
      },
    ],
    charts: [
      {
        id: 'c_status',
        title: 'Como estão as iniciativas',
        subtitle: 'Composição da carteira por situação',
        type: 'donut',
        category: k('status'),
        value: '',
        series: '',
        agg: 'count',
        format: 'number',
        order: 'desc',
        limit: 10,
        labels: false,
        legend: true,
        wide: false,
        visible: true,
        palette: 'institutional',
      },
      {
        id: 'c_stage',
        title: 'Em qual etapa estamos',
        subtitle: 'Concentração de iniciativas no fluxo de entrega',
        type: 'barv',
        category: dimension,
        value: '',
        series: '',
        agg: 'count',
        format: 'number',
        order: 'desc',
        limit: 10,
        labels: true,
        legend: false,
        wide: false,
        visible: true,
        palette: 'institutional',
      },
      {
        id: 'c_cross',
        title: 'Órgãos × macroetapas',
        subtitle: 'Participação das etapas na carteira de cada órgão',
        type: 'stacked100',
        category: axis,
        series: dimension,
        value: '',
        agg: 'count',
        format: 'number',
        order: 'desc',
        limit: 10,
        labels: false,
        legend: true,
        wide: true,
        visible: true,
        palette: 'institutional',
      },
      {
        id: 'c_budget',
        title: 'Onde está o investimento',
        subtitle: 'Investimento previsto por órgão responsável',
        type: 'barh',
        category: axis,
        value: budget,
        series: '',
        agg: 'sum',
        format: 'currency',
        order: 'desc',
        limit: 10,
        labels: true,
        legend: false,
        wide: false,
        visible: true,
        palette: 'navy',
      },
    ],
  };
}
function getDesign(p) {
  return p.biDesign ? structuredClone(p.biDesign) : baseDesign(p);
}
function commitDesign(p, design, action = 'Personalizou o BI') {
  if (!canEdit(p)) return false;
  p.biDesignPrevious = getDesign(p);
  p.biDesign = structuredClone(design);
  persist(action, p, '', 'Configuração visual do projeto');
  return true;
}
function visualNumber(v) {
  const n = numberOrNull(v);
  if (n !== null || typeof v !== 'string') return n;
  let s = v.replace(/R\$|\s|%/g, '');
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$|^-?\d+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return numberOrNull(s);
}
function aggregateVisual(rows, field, agg) {
  if (agg === 'count') return rows.length;
  const values = rows.map((r) => r[field]).filter((v) => v !== '' && v != null);
  if (agg === 'distinct') return values.length ? new Set(values.map(String)).size : null;
  const ns = values.map(visualNumber).filter((v) => v !== null);
  if (!ns.length) return null;
  return agg === 'avg'
    ? ns.reduce((a, b) => a + b, 0) / ns.length
    : agg === 'min'
      ? Math.min(...ns)
      : agg === 'max'
        ? Math.max(...ns)
        : ns.reduce((a, b) => a + b, 0);
}
function formatVisual(value, format = 'number', short = true) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  if (format === 'currency') return short ? compact(n) : money(n);
  if (format === 'percent') return n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  return n.toLocaleString('pt-BR', { maximumFractionDigits: aggPrecision(n) });
}
function aggPrecision(n) {
  return Number.isInteger(n) ? 0 : 1;
}
function metricDisplayFormat(p, metric) {
  const field = p.fields.find((f) => f.id === metric.field);
  return isExecutionPercentField(field) && metric.format === 'currency'
    ? 'percent' : metric.format || 'number';
}
function selectedVisualFormat(p, c) {
  if (['count', 'distinct'].includes(c.agg)) return 'number';
  const field = p.fields.find((f) => f.id === c.value);
  if (isExecutionPercentField(field) && (!c.format || ['auto', 'currency'].includes(c.format))) return 'percent';
  if (c.format && c.format !== 'auto') return c.format;
  return field?.type === 'currency' ? 'currency' : 'number';
}
function visualCategory(v) {
  return v === '' || v == null ? 'Não informado' : String(v);
}
function visualLabel(p, c, value) {
  return p.fields.find((f) => f.id === c.category)?.type === 'date' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? date(value)
    : value;
}
function visualData(p, rs, c) {
  const isGauge = c.type === 'gauge';
  const dimension = p.fields.find((f) => f.id === c.category);
  if (!isGauge && !dimension) return { error: 'Associe a categoria a uma coluna do projeto.' };
  if (c.agg !== 'count' && !p.fields.some((f) => f.id === c.value))
    return { error: 'Associe a medida a uma coluna para calcular o indicador.' };
  if (
    c.type === 'combo' &&
    (c.agg2 || 'sum') !== 'count' &&
    !p.fields.some((f) => f.id === c.value2)
  )
    return { error: 'Associe a 2ª medida (linha) a uma coluna para o gráfico combinado.' };
  if (['line', 'area'].includes(c.type) && dimension.type !== 'date')
    return {
      error:
        'Para linha ou área, escolha uma coluna de data. Os pontos mostram os registros por data, sem criar uma série histórica de execução.',
    };
  const stacked = SERIES_CHART_TYPES.includes(c.type),
    grouped = GROUPED_CHART_TYPES.includes(c.type);
  if (stacked && !p.fields.some((f) => f.id === c.series))
    return { error: 'Escolha o campo em "Dividir cada barra por" para cruzar com a categoria.' };
  if (stacked && !grouped && !['count', 'sum'].includes(c.agg))
    return {
      error:
        'Cruzamento/empilhamento requer soma ou contagem. Para comparar médias, escolha barras simples.',
    };

  if (isGauge) {
    if (!rs.length)
      return {
        error: 'Nenhum registro corresponde aos filtros. Cadastre informações ou limpe a seleção.',
      };
    const total = aggregateVisual(rs, c.value, c.agg);
    if (total === null) return { error: 'Nenhum valor numérico informado para esta medida.' };
    return {
      groups: [{ name: c.title || 'Indicador', rows: rs, total }],
      names: [c.title || 'Medida'],
      matrix: [[total]],
      full: 1,
      stacked: false,
      dateOmitted: 0,
      format: c.format && c.format !== 'auto' ? c.format : 'percent',
    };
  }

  const originalRows = rs.length;
  if (['line', 'area'].includes(c.type)) {
    rs = rs.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r[c.category] || '')));
    if (!rs.length)
      return {
        error:
          'Nenhuma data preenchida para organizar este visual. Complete as datas dos registros.',
      };
  }
  let groups = groupRows(rs, c.category).map(([name, rows]) => ({
    name,
    rows,
    total: aggregateVisual(rows, c.value, c.agg),
  }));
  if (['line', 'area'].includes(c.type) || c.order === 'name')
    groups.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  else
    groups.sort((a, b) =>
      c.order === 'asc'
        ? (a.total ?? -Infinity) - (b.total ?? -Infinity)
        : (b.total ?? -Infinity) - (a.total ?? -Infinity)
    );
  const full = groups.length;
  let names = stacked
    ? [...new Set(rs.map((r) => visualCategory(r[c.series])))]
    : [c.title || 'Medida'];
  const matrix = names.map((name) =>
    groups.map((g) =>
      aggregateVisual(
        stacked ? g.rows.filter((r) => visualCategory(r[c.series]) === name) : g.rows,
        c.value,
        c.agg
      )
    )
  );
  const matrix2 =
    c.type === 'combo'
      ? [groups.map((g) => aggregateVisual(g.rows, c.value2, c.agg2 || 'sum'))]
      : null;

  const valid = matrix.flat().filter((v) => v !== null);
  if (!rs.length)
    return {
      error: 'Nenhum registro corresponde aos filtros. Cadastre informações ou limpe a seleção.',
    };
  if (!valid.length)
    return {
      error:
        'Nenhum valor numérico informado para esta medida. Campos vazios permanecem sem informação.',
    };
  if (
    ['pie', 'donut', 'treemap', 'stacked100', 'stacked100_h', 'funnel', 'radar'].includes(c.type) &&
    valid.some((v) => v < 0)
  )
    return {
      error:
        'Este visual exige medidas não negativas. Use barras simples ou cascata para valores negativos.',
    };
  if (['pie', 'donut', 'treemap', 'funnel'].includes(c.type) && valid.every((v) => v === 0))
    return {
      error:
        'Os valores informados somam zero. Use barras para visualizar os zeros sem criar uma composição artificial.',
    };
  return {
    groups,
    names,
    matrix,
    matrix2,
    full,
    stacked,
    grouped,
    dateOmitted: originalRows - rs.length,
    format: selectedVisualFormat(p, c),
  };
}
function semanticVisualColor(label, i, palette = 'institutional') {
  if (palette === 'navy') return ['#003856', '#246480', '#4388a5', '#75adc2', '#a7cbd8'][i % 5];
  if (palette === 'finance') return ['#003856', '#f37021', '#169dc4', '#268c48', '#8fa6b2'][i % 5];
  const n = String(label).toLowerCase();
  if (/muito alta|crític|atras|paralis/.test(n)) return '#c93636';
  if (/^alta$|atenção/.test(n)) return '#e57925';
  if (/conclu|entreg|encerr/.test(n)) return '#268c48';
  if (/planej/.test(n)) return '#d0ab39';
  if (/andamento/.test(n)) return '#169dc4';
  if (/não informado|não defin/.test(n)) return '#a4b3bc';
  return paletteColors[i % paletteColors.length];
}
const paletteColors = [
  '#003856',
  '#169dc4',
  '#f37021',
  '#268c48',
  '#8a73ad',
  '#7997a8',
  '#b99553',
  '#a5bdc8',
];
function biThemeColor(token, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;
}
function biThemeSeries(color) {
  if (!document.documentElement.classList.contains('modo-escuro')) return color;
  const key = String(color).toLowerCase();
  if (['#003856', '#002f47', '#003249', '#194621'].includes(key))
    return key === '#194621' ? '#8fdfad' : biThemeColor('--chart-primary', '#86c6e9');
  if (['#c93636', '#6b1025', '#ed1c24'].includes(key)) return biThemeColor('--chart-danger', '#ff9f9f');
  if (key === '#f37021') return biThemeColor('--accent', '#ff8a45');
  return color;
}
function visualOptions(p, rs, c, d) {
  const fmt = (v) => formatVisual(v, d.format),
    cats = d.groups.map((g) => g.name),
    labels = cats.map((v) => visualLabel(p, c, v)),
    colors = (d.stacked ? d.names : cats).map((n, i) => biCustomColor(c, n, biThemeSeries(semanticVisualColor(n, i, c.palette)))),
    is100 = ['stacked100', 'stacked100_h'].includes(c.type),
    themeText = biThemeColor('--text', '#172a34'),
    themeMuted = biThemeColor('--text-muted', '#64748b'),
    themeSurface = biThemeColor('--surface', '#fff'),
    themeBorder = biThemeColor('--border', '#dce6ec'),
    base = {
      animationDuration: 280,
      color: colors,
      textStyle: {
        fontFamily: 'Inter, Segoe UI, Arial, sans-serif',
        fontSize: 11,
        color: themeMuted,
      },
      aria: { enabled: false },
      tooltip: {
        trigger: ['donut', 'pie', 'treemap', 'funnel', 'gauge', 'heatmap', 'radar'].includes(c.type) ? 'item' : 'axis',
        renderMode: 'html',
        confine: true,
        enterable: true,
        z: 10,
        padding: 0,
        backgroundColor: themeSurface,
        borderColor: themeBorder,
        borderWidth: 1,
        textStyle: { color: themeText, fontSize: 12 },
        extraCssText: 'border-radius:8px;box-shadow:0 5px 20px rgba(0,47,71,.15);max-width: min(360px, 85vw);',
        formatter: (params) => {
          const items = Array.isArray(params) ? params : [params];
          const first = items[0];
          if (!first) return '';
          const additive = ['count', 'sum'].includes(c.agg);
          const number = v => v != null && v !== '-' && Number.isFinite(Number(v));
          const pct = v => Number(v).toLocaleString('pt-BR', {maximumFractionDigits: 1}) + '%';
          const measure = (v, format = d.format, agg = c.agg) => formatVisual(v, format, false) + (agg === 'count' && number(v) ? (Number(v) === 1 ? ' registro' : ' registros') : '');
          const dot = color => typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#7997a8';
          let title = first.axisValueLabel || first.name || c.title || 'Detalhes';
          let rows = [], total = null;
          const add = (label, value, color, percent = null, format = d.format, agg = c.agg) => {
            rows.push({label, value: measure(value, format, agg), color: dot(color), percent});
          };
          if (c.type === 'heatmap') {
            const [xi, yi, val] = first.value || [];
            title = labels[xi] || c.title;
            add(d.names[yi] || 'Valor', val, first.color);
          } else if (c.type === 'radar') {
            title = c.title;
            cats.forEach((cat, idx) => add(visualLabel(p,c,cat), first.value?.[idx], first.color));
          } else if (c.type === 'waterfall') {
            const bar = items.find(v => v.seriesIndex !== 0 && number(v.value));
            if (!bar) return '';
            title = bar.name;
            add(bar.seriesName, bar.seriesIndex === 2 ? -Number(bar.value) : bar.value, bar.color);
          } else if (d.stacked && c.type !== 'combo') {
            const idx = first.dataIndex;
            title = labels[idx] || title;
            const active = items.map(v => ({v, raw: d.matrix[v.seriesIndex]?.[idx]}));
            const valid = active.filter(x => number(x.raw));
            const sum = valid.reduce((a,x) => a + Number(x.raw), 0);
            const composition = (additive || is100) && sum > 0 && valid.every(x => Number(x.raw) >= 0);
            valid.filter(x => Number(x.raw) !== 0).forEach(({v,raw}) => add(v.seriesName, raw, v.color, composition ? pct(Number(raw)/sum*100) : null));
            active.filter(x => !number(x.raw)).forEach(({v,raw}) => add(v.seriesName, raw, v.color));
            if (additive && valid.length) total = measure(sum);
            if (!rows.length) add('Valor', valid.length ? 0 : null, first.color);
          } else if (c.type === 'combo') {
            items.forEach(v => {
              const second = v.seriesIndex === 1;
              const format = second ? (p.fields.find(f => f.id === c.value2)?.type === 'currency' ? 'currency' : 'number') : d.format;
              add(v.seriesName, v.value, v.color, null, format, second ? c.agg2 || 'sum' : c.agg);
            });
          } else {
            title = visualLabel(p,c,title);
            items.forEach(v => add(c.agg === 'count' ? 'Quantidade' : (aggregationNames[c.agg] || 'Valor'), v.value, v.color, v.percent != null ? pct(v.percent) : null));
          }
          const body = rows.map(r => `<div style="display:flex;align-items:baseline;gap:7px;padding:3px 0;line-height:1.35"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;flex:none;background:${r.color}"></span><span style="flex:1;min-width:0;overflow-wrap:anywhere">${esc(String(r.label || 'Valor'))}</span><strong style="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${esc(r.value)}${r.percent ? ' · ' + esc(r.percent) : ''}</strong></div>`).join('');
          return `<div style="padding:11px 13px;min-width:170px;max-width:330px;white-space:normal;font-family:inherit"><div style="font-weight:700;color:${themeText};padding-bottom:7px;margin-bottom:3px;border-bottom:1px solid ${themeBorder};overflow-wrap:anywhere">${esc(String(title))}</div><div style="max-height: min(300px, 45vh);overflow-y:auto">${body}</div>${total !== null ? `<div style="border-top:1px solid ${themeBorder};margin-top:6px;padding-top:7px;display:flex;justify-content:space-between;gap:12px"><b>Total</b><strong>${esc(total)}</strong></div>` : ''}</div>`;
        },
      },
      legend: {
        show: c.legend !== false,
        type: 'scroll',
        bottom: 0,
        left: 'center',
        itemWidth: 9,
        itemHeight: 9,
        itemGap: 17,
        textStyle: { fontSize: 10, color: themeMuted },
      },
      grid: {
        top: 25,
        right: c.type === 'combo' ? 55 : c.labels ? 65 : 25,
        bottom: c.legend !== false ? 70 : 52,
        left: 20,
        containLabel: true,
      },
      toolbox: { show: false },
    };

  if (['donut', 'pie'].includes(c.type)) {
    base.series = [
      {
        name: c.title,
        type: 'pie',
        radius: c.type === 'donut' ? ['52%', '73%'] : '73%',
        center: ['50%', '44%'],
        avoidLabelOverlap: true,
        minAngle: 0,
        itemStyle: {
          borderColor: themeSurface,
          borderWidth: 3,
          borderRadius: c.type === 'donut' ? 4 : 1,
        },
        label: {
          show: !!c.labels,
          formatter: (v) => v.value > 0 ? `${v.name}\n${formatVisual(v.value, d.format)} · ${v.percent}%` : '',
          fontSize: 10,
          lineHeight: 16,
          color: themeMuted,
        },
        labelLine: { show: !!c.labels, length: 13, length2: 9 },
        labelLayout: (params) => {
          const name = d.groups[params.dataIndex]?.name;
          const key = JSON.stringify([c.category, name]);
          const pos = c.labelPositions?.[key];
          return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)
            ? { x: `${pos.x * 100}%`, y: `${pos.y * 100}%`, align: pos.align, verticalAlign: pos.verticalAlign, draggable: !!c._labelEditor }
            : { draggable: !!c._labelEditor };
        },
        emphasis: { scaleSize: 5 },
        data: d.groups.map((g, i) => ({
          name: g.name,
          value: g.total,
          itemStyle: { color: colors[i] },
        })),
      },
    ];
    if (c.type === 'donut') {
      const total = d.groups.reduce((a, g) => a + (g.total || 0), 0);
      base.graphic = [
        {
          type: 'text',
          left: 'center',
          top: '36%',
          style: {
            text: formatVisual(total, d.format),
            fill: themeText,
            font: '600 25px Segoe UI',
            textAlign: 'center',
          },
        },
        {
          type: 'text',
          left: 'center',
          top: '47%',
          style: {
            text: c.agg === 'count' ? 'registros na seleção' : aggregationNames[c.agg] || 'Total',
            fill: themeMuted,
            font: '10px Segoe UI',
            textAlign: 'center',
          },
        },
      ];
    }
  } else if (c.type === 'treemap') {
    base.legend.show = false;
    base.series = [
      {
        type: 'treemap',
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        top: 10,
        left: 0,
        right: 0,
        bottom: 5,
        visibleMin: 10,
        label: { show: !!c.labels, formatter: (v) => v.value > 0 ? v.name + '\n' + fmt(v.value) : '', fontSize: 11 },
        itemStyle: { borderColor: '#fff', borderWidth: 3, gapWidth: 3 },
        data: d.groups.map((g, i) => ({
          name: g.name,
          value: g.total,
          itemStyle: { color: colors[i] },
        })),
      },
    ];
  } else if (c.type === 'funnel') {
    base.series = [
      {
        name: c.title,
        type: 'funnel',
        left: '10%',
        top: 18,
        bottom: c.legend !== false ? 55 : 20,
        width: '80%',
        minSize: '12%',
        maxSize: '100%',
        sort: c.order === 'asc' ? 'ascending' : c.order === 'desc' ? 'descending' : 'none',
        gap: 3,
        label: {
          show: !!c.labels,
          position: 'inside',
          formatter: (v) => `${v.name} (${fmt(v.value)})`,
          fontSize: 10,
          color: c.labels ? '#fff' : themeText,
        },
        itemStyle: { borderColor: themeSurface, borderWidth: 2 },
        data: d.groups.map((g, i) => ({
          name: g.name,
          value: g.total,
          itemStyle: { color: colors[i] },
        })),
      },
    ];
  } else if (c.type === 'gauge') {
    base.legend.show = false;
    const val = Number(d.groups[0]?.total || 0);
    const maxVal = d.format === 'percent' ? 100 : Math.max(100, Math.ceil(val * 1.25));
    base.series = [
      {
        type: 'gauge',
        center: ['50%', '58%'],
        radius: '88%',
        startAngle: 200,
        endAngle: -20,
        min: 0,
        max: maxVal,
        progress: { show: true, width: 16, itemStyle: { color: biThemeColor('--chart-primary', '#003856') } },
        axisLine: { lineStyle: { width: 16, color: [[1, biThemeColor('--chart-track', '#e4edf2')]] } },
        pointer: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: false },
        detail: {
          valueAnimation: true,
          offsetCenter: [0, '-4%'],
          fontSize: 26,
          fontWeight: 700,
          color: themeText,
          formatter: (v) => formatVisual(v, d.format),
        },
        title: {
          offsetCenter: [0, '24%'],
          fontSize: 11,
          color: themeMuted,
        },
        data: [{ value: val, name: aggregationNames[c.agg] || c.title }],
      },
    ];
  } else if (c.type === 'radar') {
    base.legend.show = false;
    const maxVal = Math.max(...d.groups.map((g) => Number(g.total) || 0), 1) * 1.15;
    base.radar = {
      center: ['50%', '52%'],
      radius: '64%',
      indicator: d.groups.map((g) => ({ name: visualLabel(p, c, g.name), max: maxVal })),
      axisName: { color: themeMuted, fontSize: 10 },
      splitArea: { areaStyle: { color: [themeSurface, biThemeColor('--surface-2', '#f6f9fb')] } },
      splitLine: { lineStyle: { color: themeBorder } },
    };
    base.series = [
      {
        type: 'radar',
        symbolSize: 6,
        lineStyle: { width: 2.5, color: biThemeColor('--chart-primary', '#003856') },
        itemStyle: { color: biThemeColor('--chart-primary', '#003856') },
        areaStyle: { color: 'rgba(0, 56, 86, 0.16)' },
        label: { show: !!c.labels, fontSize: 10, formatter: (v) => fmt(v.value) },
        data: [{ value: d.groups.map((g) => g.total || 0), name: c.title }],
      },
    ];
  } else if (c.type === 'heatmap') {
    base.legend.show = false;
    const points = [];
    let maxCell = 0;
    d.groups.forEach((_, xi) => {
      d.names.forEach((__, yi) => {
        const val = Number(d.matrix[yi]?.[xi] || 0);
        if (val > maxCell) maxCell = val;
        points.push([xi, yi, val]);
      });
    });
    base.grid = { top: 20, right: 25, bottom: 58, left: 20, containLabel: true };
    base.xAxis = {
      type: 'category',
      data: labels,
      splitArea: { show: true },
      axisLabel: {
        color: themeMuted,
        fontSize: 10,
        interval: 0,
        rotate: labels.length > 6 ? 25 : 0,
      },
    };
    base.yAxis = {
      type: 'category',
      data: d.names,
      splitArea: { show: true },
      axisLabel: { color: themeMuted, fontSize: 10, width: 140, overflow: 'truncate' },
    };
    base.visualMap = {
      min: 0,
      max: maxCell || 1,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      itemWidth: 12,
      itemHeight: 110,
      textStyle: { fontSize: 9, color: themeMuted },
      inRange: { color: [biThemeColor('--chart-track', '#edf4f8'), '#75adc2', biThemeColor('--chart-primary', '#003856')] },
    };
    base.series = [
      {
        type: 'heatmap',
        data: points,
        label: {
          show: !!c.labels,
          fontSize: 10,
          formatter: (v) => (v.value[2] ? fmt(v.value[2]) : ''),
        },
        itemStyle: { borderColor: themeSurface, borderWidth: 2, borderRadius: 3 },
      },
    ];
  } else if (c.type === 'waterfall') {
    base.legend.show = false;
    const wfLabels = [...labels, 'Total'];
    const helper = [];
    const positive = [];
    const negative = [];
    let running = 0;
    d.groups.forEach((g) => {
      const val = Number(g.total || 0);
      if (val >= 0) {
        helper.push(running);
        positive.push(val);
        negative.push('-');
      } else {
        helper.push(running + val);
        positive.push('-');
        negative.push(Math.abs(val));
      }
      running += val;
    });
    helper.push(0);
    positive.push(running >= 0 ? running : '-');
    negative.push(running < 0 ? Math.abs(running) : '-');

    base.xAxis = {
      type: 'category',
      data: wfLabels,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: themeBorder } },
      axisLabel: {
        color: themeMuted,
        fontSize: 10,
        interval: 0,
        rotate: wfLabels.length > 6 ? 25 : 0,
      },
    };
    base.yAxis = {
      type: 'value',
      axisLabel: {
        fontSize: 9,
        color: themeMuted,
        formatter: (v) =>
          d.format === 'currency' ? formatAxisMoney(v) : formatVisual(v, d.format),
      },
      splitLine: { lineStyle: { color: biThemeColor('--chart-grid', '#edf2f5'), type: 'dashed' } },
    };
    base.series = [
      {
        name: 'Base',
        type: 'bar',
        stack: 'wf',
        silent: true,
        itemStyle: { borderColor: 'transparent', color: 'transparent' },
        emphasis: { itemStyle: { borderColor: 'transparent', color: 'transparent' } },
        data: helper,
      },
      {
        name: 'Acréscimo',
        type: 'bar',
        stack: 'wf',
        barMaxWidth: 46,
        itemStyle: {
          color: (params) => (params.dataIndex === wfLabels.length - 1 ? biThemeColor('--chart-primary', '#003856') : '#268c48'),
          borderRadius: [4, 4, 0, 0],
        },
        label: {
          show: !!c.labels,
          position: 'top',
          fontSize: 10,
          color: '#268c48',
          formatter: (v) => fmt(v.value),
        },
        data: positive,
      },
      {
        name: 'Dedução',
        type: 'bar',
        stack: 'wf',
        barMaxWidth: 46,
        itemStyle: { color: '#c93636', borderRadius: [0, 0, 4, 4] },
        label: {
          show: !!c.labels,
          position: 'bottom',
          fontSize: 10,
          color: biThemeColor('--chart-danger', '#c93636'),
          formatter: (v) => '-' + fmt(v.value),
        },
        data: negative,
      },
    ];
  } else {
    const horizontal = ['barh', 'stacked_h', 'stacked100_h', 'grouped_h'].includes(c.type),
      isLine = ['line', 'area'].includes(c.type),
      axisCat = {
        type: 'category',
        data: labels,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: themeBorder } },
        axisLabel: {
          color: themeMuted,
          fontSize: 11,
          interval: 0,
          width: horizontal ? 160 : 92,
          overflow: 'truncate',
          rotate: !horizontal && labels.length > 6 ? 25 : 0,
        },
        inverse: horizontal,
      },
      axisNum = {
        type: 'value',
        minInterval: ['count', 'distinct'].includes(c.agg) && !is100 ? 1 : undefined,
        min: is100 ? 0 : undefined,
        max: is100 ? 100 : undefined,
        axisLabel: {
          fontSize: 11,
          color: themeMuted,
          formatter: (v) =>
            is100
              ? v + '%'
              : d.format === 'currency'
                ? formatAxisMoney(v)
                : formatVisual(v, d.format),
        },
        splitLine: { lineStyle: { color: biThemeColor('--chart-grid', '#edf2f5'), type: 'dashed' } },
        axisLine: { show: false },
      };
    base.xAxis = horizontal ? axisNum : axisCat;
    base.yAxis = horizontal ? axisCat : [axisNum];

    if (c.type === 'combo') {
      const fmt2 =
        p.fields.find((f) => f.id === c.value2)?.type === 'currency' ? 'currency' : 'number';
      base.yAxis.push({
        type: 'value',
        splitLine: { show: false },
        axisLabel: {
          fontSize: 9,
          color: '#f37021',
          formatter: (v) => (fmt2 === 'currency' ? formatAxisMoney(v) : formatVisual(v, fmt2)),
        },
      });
      base.series = [
        {
          name: biColumnName(p, c.value) || 'Medida 1',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 44,
          itemStyle: { color: biThemeColor('--chart-primary', '#003856'), borderRadius: [4, 4, 0, 0] },
          label: {
            show: !!c.labels,
            position: 'top',
            fontSize: 10,
            formatter: (v) => fmt(v.value),
          },
          data: d.matrix[0],
        },
        {
          name: biColumnName(p, c.value2) || 'Medida 2',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 7,
          lineStyle: { width: 2.5, color: '#f37021' },
          itemStyle: { color: '#f37021' },
          data: d.matrix2[0],
        },
      ];
      base.legend.show = c.legend !== false;
    } else {
      base.series = d.names.map((name, index) => {
        const values = d.matrix[index].map((v, i) => {
          let display = v;
          if (is100 && v !== null) {
            const sum = d.matrix.reduce((a, row) => a + (row[i] || 0), 0);
            display = sum ? (v / sum) * 100 : 0;
          }
          return {
            value: display,
            itemStyle: {
              color: d.stacked ? colors[index] : colors[i],
              borderRadius: d.stacked && !d.grouped ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
            },
          };
        });
        return {
          name: d.stacked ? name : c.title,
          type: isLine ? 'line' : 'bar',
          stack: d.stacked && !d.grouped ? 'project-total' : undefined,
          barMaxWidth: d.grouped ? (horizontal ? 14 : 26) : horizontal ? 25 : 52,
          barMinHeight: 0,
          connectNulls: false,
          smooth: false,
          symbolSize: 6,
          lineStyle: { width: 2.5, color: colors[index % colors.length] },
          areaStyle: c.type === 'area' ? { opacity: 0.14 } : undefined,
          label: {
            show: !!c.labels,
            position: d.stacked && !d.grouped ? 'inside' : horizontal ? 'right' : 'top',
            fontSize: 10,
            color: d.stacked && !d.grouped ? '#fff' : themeText,
            formatter: (v) => {
              if (v.value == null) return '';
              if (d.stacked && Number(v.value) === 0) return '';
              if (is100) return Number(v.value) >= 7 ? Number(v.value).toFixed(0) + '%' : '';
              return fmt(v.value);
            },
          },
          emphasis: { focus: d.stacked ? 'series' : 'self' },
          data: values,
        };
      });
      if (!d.stacked) base.legend.show = false;
    }
  }
  return biImproveOptions(base, c, d);
}
function formatAxisMoney(n) {
  const v = Number(n);
  return Math.abs(v) >= 1e9
    ? (v / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' bi'
    : Math.abs(v) >= 1e6
      ? (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi'
      : Math.abs(v) >= 1000
        ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' mil'
        : String(v);
}
function visualTable(p, c, d) {
  if (c.type === 'gauge') return '';
  const hasSecond = c.type === 'combo' && d.matrix2;
  return `<details class="visual-data"><summary>Ver dados do gráfico ${icon('down')}</summary><div class="tablewrap"><table><thead><tr><th>${esc(biColumnName(p, c.category))}</th>${d.names.map((n) => `<th>${esc(d.stacked ? n : aggregationNames[c.agg])}</th>`).join('')}${hasSecond ? `<th>${esc(biColumnName(p, c.value2))}</th>` : ''}</tr></thead><tbody>${d.groups.map((g, i) => `<tr><td><button class="visual-data-filter" data-field="${esc(c.category)}" data-value="${esc(g.name)}" onclick="selectVisualFilter(this.dataset.field,this.dataset.value)">${esc(visualLabel(p, c, g.name))}</button></td>${d.matrix.map((row, j) => `<td>${d.stacked ? `<button class="visual-data-filter" data-field="${esc(c.category)}" data-value="${esc(g.name)}" data-series="${esc(c.series)}" data-segment="${esc(d.names[j])}" onclick="selectVisualFilter(this.dataset.field,this.dataset.value,this.dataset.series,this.dataset.segment)">${formatVisual(row[i], d.format, false)}</button>` : formatVisual(row[i], d.format, false)}</td>`).join('')}${hasSecond ? `<td>${formatVisual(d.matrix2[0][i], p.fields.find((f) => f.id === c.value2)?.type === 'currency' ? 'currency' : 'number', false)}</td>` : ''}</tr>`).join('')}</tbody></table></div></details>`;
}
function visualMount(p, rs, c, preview = false, preparedData = null) {
  const id = 'echart_' + uid().replace(/[^\w]/g, ''),
    d = preparedData || visualData(p, rs, c);
  if (d.error)
    return `<div class="visual-empty">${icon('chart')}<h3>${esc(c.title || 'Gráfico')}</h3><p>${esc(d.error)}</p></div>`;
  chartMounts.set(id, { p, rs, c, d, preview });
  return `<div id="${id}" class="echart-canvas" role="img" aria-label="${esc(c.title)} · ${esc(visualTypes[c.type])}" style="height:${biChartHeight(c)}px; width:${biChartWidth(c)}%; margin-inline:auto; --bi-height:${biChartHeight(c)}px" data-bi-size="${c.height || c.widthPercent ? 'custom' : 'default'}"></div>${preview ? '' : visualTable(p, c, d)}<div class="visual-caption">${esc(aggregationNames[c.agg])}${c.agg !== 'count' ? ' de ' + esc(biColumnName(p, c.value)) : ''} · ${d.full} categorias${d.dateOmitted ? ' · ' + d.dateOmitted + ' registros sem data ficaram fora do gráfico' : ''}</div>`;
}
function initVisualMounts() {
  if (typeof echarts === 'undefined') return;
  for (const [id, info] of chartMounts) {
    const el = document.getElementById(id);
    if (!el || echarts.getInstanceByDom(el)) continue;
    const instance = echarts.init(el, null, { renderer: 'svg' });
    const movable = info.preview && info.c.labels && ['donut', 'pie'].includes(info.c.type);
    const renderConfig = { ...info.c, _labelEditor: movable };
    instance.setOption(visualOptions(info.p, info.rs, renderConfig, info.d));
    if (movable) {
      const bound = new WeakSet();
      const bindLabels = () => {
        const data = instance.getModel().getSeriesByIndex(0)?.getData();
        if (!data) return;
        data.each((index) => {
          const label = data.getItemGraphicEl(index)?.getTextContent();
          if (!label || bound.has(label)) return;
          bound.add(label);
          label.on('dragend', () => {
            if (!visualDraft || visualDraft.config.id !== info.c.id || instance.isDisposed()) return;
            const name = info.d.groups[index]?.name;
            if (name == null) return;
            const transform = label.getComputedTransform();
            const sx = Number(label.style.x) || 0, sy = Number(label.style.y) || 0;
            const x = transform ? transform[0] * sx + transform[2] * sy + transform[4] : sx;
            const y = transform ? transform[1] * sx + transform[3] * sy + transform[5] : sy;
            if (!instance.getWidth() || !instance.getHeight()) return;
            const key = JSON.stringify([info.c.category, name]);
            const positions = { ...visualDraft.config.labelPositions, [key]: {
              x: Math.max(0, Math.min(1, x / instance.getWidth())),
              y: Math.max(0, Math.min(1, y / instance.getHeight())),
              align: label.style.align,
              verticalAlign: label.style.verticalAlign,
            } };
            visualDraft.config.labelPositions = positions;
            biRecordDraft();
            info.c.labelPositions = positions;
            renderConfig.labelPositions = positions;
          });
        });
      };
      bindLabels();
      instance.on('rendered', bindLabels);
    }
    if (info.preview) biInstallPreviewTools(el, instance, info);
    el.setAttribute('role', 'img');
    el.setAttribute(
      'aria-label',
      info.c.title +
        ' · ' +
        visualTypes[info.c.type] +
        '. ' +
        info.d.groups
          .map(
            (g, i) =>
              visualLabel(info.p, info.c, g.name) +
              ': ' +
              formatVisual(g.total, info.d.format, false)
          )
          .join('; ')
    );
    el.querySelector('svg')?.setAttribute('aria-hidden', 'true');
    activeCharts.add(instance);
    if (chartResizeObserver) chartResizeObserver.observe(el);
    if (!info.preview)
      instance.on('click', (params) => {
        const { c, d } = info;
        if (c.type === 'gauge') return;
        if (c.type === 'heatmap') {
          const [xi, yi] = params.value || [];
          const cat = d.groups[xi]?.name;
          const seg = d.names[yi];
          if (cat != null) applyVisualSelection(c.category, cat);
          if (seg != null && c.series) applyVisualSelection(c.series, seg);
          return render();
        }
        if (c.type === 'waterfall' && params.dataIndex >= d.groups.length) return;
        const index = typeof params.dataIndex === 'number' ? params.dataIndex : 0,
          category = ['donut', 'pie', 'treemap', 'funnel'].includes(c.type)
            ? params.name
            : d.groups[index]?.name;
        if (category == null) return;
        applyVisualSelection(c.category, category);
        if (d.stacked && c.series) applyVisualSelection(c.series, params.seriesName);
        render();
      });
  }
}
window.addEventListener('secap-theme-change', () => {
  if (typeof echarts === 'undefined') return;
  for (const [id, info] of chartMounts) {
    const el = document.getElementById(id);
    const instance = el && echarts.getInstanceByDom(el);
    if (!instance || instance.isDisposed()) continue;
    const editableLabels = info.preview && info.c.labels && ['donut', 'pie'].includes(info.c.type);
    instance.setOption(visualOptions(info.p, info.rs, { ...info.c, _labelEditor: editableLabels }, info.d), true);
  }
});
function disposeVisuals() {
  for (const instance of activeCharts) {
    if (!instance.isDisposed()) instance.dispose();
  }
  activeCharts.clear();
  chartMounts.clear();
  chartResizeObserver?.disconnect();
}
if (typeof ResizeObserver !== 'undefined')
  chartResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const instance =
        typeof echarts !== 'undefined' ? echarts.getInstanceByDom(entry.target) : null;
      instance?.resize();
    }
  });
const renderBeforeVisuals = render;
render = function () {
  disposeVisuals();
  renderBeforeVisuals();
  requestAnimationFrame(initVisualMounts);
};
const originalBiRowsVisuals = biRows;
biRows = function (p) {
  return originalBiRowsVisuals(p).filter((r) =>
    Object.entries(biCrossFilters).every(([field, value]) => biValueKey(p, field, r[field]) === biValueKey(p, field, value))
  );
};
const biFiltersBeforeVisuals = biFilters;
biFilters = function (p, rs) {
  const chips = Object.entries(biCrossFilters);
  return (
    biFiltersBeforeVisuals(p, rs) +
    renderBiSavedViewsBar(p) +
    (chips.length
      ? `<div class="visual-filter-chips"><span>Seleção pelos gráficos</span>${chips.map(([field, value]) => `<button data-field="${esc(field)}" onclick="delete biCrossFilters[this.dataset.field];render()">${esc(biColumnName(p, field))}: <b>${esc(value)}</b>${icon('close')}</button>`).join('')}<button class="clear-all" onclick="biCrossFilters={};render()">Limpar seleção</button></div>`
      : '')
  );
};
const openBIBeforeVisuals = openBI;
openBI = function (id) {
  biCrossFilters = {};
  openBIBeforeVisuals(id);
};
const goBeforeVisuals = go;
go = function (t, id = '') {
  biCrossFilters = {};
  goBeforeVisuals(t, id);
};
const oldRouteVisual = routeSnapshot;
routeSnapshot = function () {
  return { ...oldRouteVisual(), biCrossFilters: { ...biCrossFilters } };
};
const oldRestoreVisual = restoreRoute;
restoreRoute = function (r) {
  biCrossFilters = { ...(r.biCrossFilters || {}) };
  oldRestoreVisual(r);
};
function biChartNeedsWide(c, d) {
  if (!c || !d) return !!c?.wide;
  const categoryCount = Array.isArray(d.groups) ? d.groups.length : 0;
  const seriesCount = Array.isArray(d.names) ? d.names.length : 0;
  const longestLabel = (d.groups || []).reduce((max, g) => Math.max(max, String(g?.name || '').length), 0);
  const denseVertical = ['grouped', 'stacked', 'stacked100', 'combo'].includes(c.type) && (categoryCount >= 6 || seriesCount >= 5 || categoryCount * Math.max(seriesCount, 1) >= 18);
  const denseTrend = ['line', 'area'].includes(c.type) && (categoryCount >= 7 || longestLabel >= 14);
  const denseHorizontal = ['grouped_h', 'stacked_h', 'stacked100_h'].includes(c.type) && seriesCount >= 8;
  const labelHeavy = ['barv', 'grouped', 'stacked', 'stacked100', 'combo'].includes(c.type) && longestLabel >= 16;
  return !!c.wide || denseVertical || denseTrend || denseHorizontal || labelHeavy;
}
function renderVisualCard(p, rs, c) {
  const d = visualData(p, rs, c), wideClass = biChartNeedsWide(c, d) ? 'visual-wide' : '';
  return `<section class="panel visual-card ${wideClass}" ${typographyAttrs(c)}><div class="panelhead"><div><h2>${esc(c.title)}</h2>${c.subtitle ? `<small>${esc(c.subtitle)}</small>` : ''}</div><div class="actions"><button class="iconbtn" title="Apresentar gráfico" aria-label="Apresentar gráfico" onclick="biPresent(this.closest('.visual-card'))">${icon('eye')}</button>${canEdit(p) ? `<button class="iconbtn visual-edit" aria-label="Editar gráfico ${esc(c.title)}" title="Editar gráfico" onclick="editVisual('${p.id}','${c.id}')">${icon('edit')}</button>` : ''}</div></div><div class="visual-card-body">${visualMount(p, rs, c, false, d)}</div></section>`;
}
function metricResult(p, rs, k) {
  if (k.field === '@records') return rs.length;
  if (k.field === '@attention') return attentionRows(rs, p).length;
  if (k.field === '@done') return rs.filter((r) => isFinished(r, p)).length;
  if (!k.field) return null;
  return aggregateVisual(rs, k.field, k.agg);
}
function metricFoot(p, k) {
  return k.field === '@records'
    ? 'Registros nesta seleção'
    : k.field === '@attention'
      ? 'Urgência calculada por prazo e situação'
      : k.field === '@done'
        ? 'Situação marcada como concluída'
        : k.field
          ? `${aggregationNames[k.agg]} · ${biColumnName(p, k.field)}`
          : 'Associe uma coluna para preencher este indicador';
}
biOverview = function (p, rs) {
  const design = getDesign(p),
    ar = attentionRows(rs, p),
    kpis = design.kpis.filter((k) => k.visible !== false),
    charts = design.charts.filter((c) => c.visible !== false);
  return `<div class="visual-dashboard layout-${design.layout || 'executive'} density-${design.density || 'comfortable'}"><div class="visual-metrics">${kpis.map((k, i) => `<article class="visual-kpi ${i < 2 ? 'spotlight' : ''}" ${typographyAttrs(k, '--kpi-color:' + esc(k.color || '#003856'))}><div class="visual-kpi-head"><span>${esc(k.title)}</span>${canEdit(p) ? `<button class="iconbtn" title="Editar indicador" aria-label="Editar indicador ${esc(k.title)}" onclick="editMetric('${p.id}','${k.id}')">${icon('edit')}</button>` : icon(k.field === '@records' ? 'folder' : k.format === 'currency' ? 'money' : 'chart')}</div><strong>${formatVisual(metricResult(p, rs, k), metricDisplayFormat(p, k))}</strong><small>${esc(metricFoot(p, k))}</small></article>`).join('')}</div><div class="executive-reading"><div>${icon('eye')}<p><strong>${rs.length} iniciativas nesta seleção.</strong> ${ar.length} precisam de atenção e ${rs.filter((r) => isFinished(r, p)).length} estão concluídas. Clique nos gráficos para restringir a análise e consultar os registros.</p></div>${canEdit(p) ? btn('Personalizar BI', "switchBiSection('designer')", 'edit') : ''}</div><div class="visual-board">${charts.map((c) => renderVisualCard(p, rs, c)).join('')}</div>${charts.length ? '' : empty('Seu painel está pronto para ser montado', 'Abra Personalizar BI e adicione os gráficos que ajudam na sua decisão.')}<div class="chart-grid wide">${chartPanel(
    'O que precisa de decisão',
    'Próximas providências e responsáveis',
    ar
      .slice(0, 4)
      .map(
        (r) =>
          `<button class="attention" style="width:100%;padding:16px 0;text-align:left" onclick="editRecord('${p.id}','${r.id}')"><span class="alerticon">${icon('alert')}</span><div><h3>${esc(recordTitle(r, p))}</h3><p>${esc(r.proxima || 'Defina a próxima providência na ficha da iniciativa.')}</p><span class="subtitle" style="font-size:10px">${esc(val(r, p, 'owner') || 'Responsável não informado')} · ${date(val(r, p, 'deadline'))}</span></div></button>`
      )
      .join('') ||
      empty('Nenhuma atenção sinalizada', 'Mantenha o andamento e os prazos atualizados.')
  )}${chartPanel('Próximas entregas', 'Prazos informados nos registros', biDeadlineList(p, rs, 4))}</div></div>`;
};
// Use the same chart engine for the analytical pages outside the overview.
groupsChart = function (p, rs, f, mode = 'count', semantic = 'budget') {
  if (!f)
    return empty('Campo não associado', 'Associe a coluna correspondente em Personalizar BI.');
  return visualMount(p, rs, {
    id: 'auto_' + f.id,
    title: biColumnName(p, f.id),
    type: 'barh',
    category: f.id,
    value: mode === 'count' ? '' : fieldKey(p, semantic),
    agg: mode === 'count' ? 'count' : 'sum',
    format: mode === 'count' ? 'number' : 'currency',
    order: 'desc',
    limit: 10,
    labels: true,
    legend: false,
    palette: 'institutional',
  });
};
donutChart = function (p, rs, f) {
  if (!f) return empty('Campo não associado', 'Associe a situação do projeto em Personalizar BI.');
  return visualMount(p, rs, {
    title: biColumnName(p, f.id),
    type: 'donut',
    category: f.id,
    value: '',
    agg: 'count',
    format: 'number',
    order: 'desc',
    limit: 10,
    labels: false,
    legend: true,
    palette: 'institutional',
  });
};
function openDesigner(id) {
  if (id && id !== biProject) openBI(id);
  if (!canEdit(visible().find((p) => p.id === biProject))) return;
  switchBiSection('designer');
}
function biDesigner(p, rs) {
  if (!canEdit(p))
    return empty('Personalização restrita', 'Solicite permissão de edição ao administrador.');
  const d = getDesign(p);
  return `<section class="designer-heading"><div><div class="eyebrow">CONSTRUA A LEITURA DO SEU PROJETO</div><h2>Personalizar BI</h2><p>Escolha os gráficos, ajuste os nomes e conecte cada informação à coluna certa.</p></div>${btn('Ver painel', "switchBiSection('overview')", 'eye', 'primary')}</section><section class="panel design-section"><div class="panelhead"><div><h2>1. Apresentação do painel</h2><small>Hierarquia visual, tamanho dos cartões e organização da página</small></div></div><div class="panelbody"><div class="layout-options">${[
    ['executive', 'Executivo', 'Destaque para os principais indicadores e decisões.'],
    ['compact', 'Reunião de gestão', 'Mais informações na tela, com blocos compactos.'],
    ['presentation', 'Apresentação', 'Gráficos amplos e leitura com mais espaço.'],
  ]
    .map(
      ([id, name, desc]) =>
        `<button class="layout-option ${d.layout === id ? 'selected' : ''}" onclick="setDashboardLayout('${p.id}','${id}')"><span class="layout-mini ${id}"><i></i><i></i><i></i><i></i></span><b>${name}</b><small>${desc}</small>${d.layout === id ? `<span class="layout-selected">${icon('check')}Selecionado</span>` : ''}</button>`
    )
    .join(
      ''
    )}</div></div></section><section class="panel design-section"><div class="panelhead"><div><h2>2. Indicadores principais</h2><small>O título exibido no cartão pode ser diferente do nome da coluna</small></div>${btn('Adicionar indicador', `editMetric('${p.id}')`, 'plus')}</div><div class="designer-list">${d.kpis.map((k, i) => `<div class="designer-row"><span class="widget-order">${String(i + 1).padStart(2, '0')}</span><div class="widget-info"><b>${esc(k.title)}</b><small>${esc(metricFoot(p, k))}</small></div><span class="widget-value">${formatVisual(metricResult(p, rs, k), metricDisplayFormat(p, k))}</span><div class="widget-actions"><button class="iconbtn" title="Mover para cima" aria-label="Subir indicador ${esc(k.title)}" ${i === 0 ? 'disabled' : ''} onclick="moveDesignItem('${p.id}','kpis','${k.id}',-1)">${icon('arrow').replace('<svg ', '<svg style="transform:rotate(-90deg)" ')}</button><button class="iconbtn" aria-label="${k.visible === false ? 'Exibir' : 'Ocultar'} indicador ${esc(k.title)}" title="Exibir / ocultar" onclick="toggleDesignItem('${p.id}','kpis','${k.id}')">${icon(k.visible === false ? 'plus' : 'eye')}</button><button class="iconbtn" aria-label="Editar indicador ${esc(k.title)}" onclick="editMetric('${p.id}','${k.id}')">${icon('edit')}</button></div></div>`).join('')}</div></section><section class="panel design-section"><div class="panelhead"><div><h2>3. Gráficos e análises</h2><small>Rosca, pizza, barras, colunas, empilhamento, linha, área e mapa de árvore</small></div>${btn('Adicionar gráfico', `editVisual('${p.id}')`, 'plus', 'primary')}</div><div class="designer-list">${d.charts.map((c, i) => `<div class="designer-row"><span class="widget-chart-icon">${icon(c.type === 'donut' || c.type === 'pie' ? 'clock' : 'chart')}</span><div class="widget-info"><b>${esc(c.title)}</b><small>${visualTypes[c.type]} · ${esc(chartDimensionText(p, c))} · ${aggregationNames[c.agg]}</small></div><span class="badge ${c.visible === false ? 'gray' : ''}">${c.visible === false ? 'Oculto' : c.wide ? 'Largura total' : 'Meia largura'}</span><div class="widget-actions"><button class="iconbtn" title="Mover para cima" aria-label="Subir gráfico ${esc(c.title)}" ${i === 0 ? 'disabled' : ''} onclick="moveDesignItem('${p.id}','charts','${c.id}',-1)">${icon('arrow').replace('<svg ', '<svg style="transform:rotate(-90deg)" ')}</button><button class="iconbtn" aria-label="Alternar visibilidade de ${esc(c.title)}" title="Exibir / ocultar" onclick="toggleDesignItem('${p.id}','charts','${c.id}')">${icon(c.visible === false ? 'plus' : 'eye')}</button><button class="btn" onclick="editVisual('${p.id}','${c.id}')">${icon('edit')}Editar</button></div></div>`).join('') || empty('Sem gráficos no painel', 'Adicione o primeiro gráfico para começar.')}</div></section><div class="builder-model-link"><span>Modelo de análise: <b>${biTemplates[p.biTemplate || 'obras']?.name || 'Personalizado'}</b></span><button class="textbtn" onclick="configureBIBeforeDesigner('${p.id}')">Trocar modelo de análise ${icon('arrow')}</button></div>${mappingPanel(p)}${columnAliasesPanel(p)}<div class="designer-footer"><div><strong>Configuração exclusiva deste projeto.</strong><small>Os nomes exibidos no BI não alteram os campos do cadastro. Todas as visualizações usam os mesmos registros e permissões.</small></div><div class="actions">${p.biDesignPrevious ? btn('Restaurar composição anterior', `undoDesign('${p.id}')`, 'history') : ''}${btn('Restaurar composição inicial', `confirmResetDesign('${p.id}')`, 'history')}</div></div>`;
}
function setDashboardLayout(id, layout) {
  const p = visible().find((p) => p.id === id),
    d = getDesign(p);
  d.layout = layout;
  commitDesign(p, d, 'Alterou apresentação do BI');
  render();
  notify('Apresentação atualizada. Abra Ver painel para conferir.');
}
function toggleDesignItem(id, group, key) {
  const p = visible().find((p) => p.id === id),
    d = getDesign(p),
    item = d[group].find((x) => x.id === key);
  if (!item) return;
  item.visible = item.visible === false;
  commitDesign(p, d);
  render();
}
function moveDesignItem(id, group, key, delta) {
  const p = visible().find((p) => p.id === id),
    d = getDesign(p),
    i = d[group].findIndex((x) => x.id === key),
    j = i + delta;
  if (j < 0 || j >= d[group].length) return;
  [d[group][i], d[group][j]] = [d[group][j], d[group][i]];
  commitDesign(p, d, 'Reordenou elementos do BI');
  render();
}
function undoDesign(id) {
  const p = visible().find((p) => p.id === id);
  if (!canEdit(p) || !p.biDesignPrevious) return;
  const d = p.biDesign;
  p.biDesign = structuredClone(p.biDesignPrevious);
  p.biDesignPrevious = d;
  persist('Desfez edição visual do BI', p, '', 'Composição anterior');
  render();
  notify('Composição anterior restaurada.');
}
function confirmResetDesign(id) {
  modal(
    'Restaurar a composição inicial?',
    `<p>Os gráficos e indicadores voltarão à composição inicial deste projeto. As associações de colunas e os registros serão preservados. Você poderá desfazer esta alteração.</p>`,
    btn('Voltar', 'closeModal()', 'arrow') +
      btn('Restaurar', `resetDesign('${id}')`, 'history', 'primary')
  );
}
function resetDesign(id) {
  const p = visible().find((p) => p.id === id);
  if (commitDesign(p, baseDesign(p), 'Restaurou composição do BI')) {
    closeModal();
    render();
    notify('Composição inicial restaurada.');
  }
}
function mappingPanel(p) {
  return `<section class="panel design-section"><div class="panelhead"><div><h2>4. Campos do painel e colunas associadas</h2><small>Altere o nome que aparece no BI e confirme de onde vem cada indicador</small></div></div><form id="biMappingsForm" onsubmit="event.preventDefault();saveBIMappings('${p.id}')"><div class="tablewrap mapping-table"><table><thead><tr><th>Campo do painel · nome exibido</th><th>Coluna do projeto</th><th>Preenchimento</th></tr></thead><tbody>${Object.entries(
    semanticNames
  )
    .map(([key, label]) => {
      const f = biField(p, key);
      return `<tr><td><input name="label_${key}" aria-label="Nome exibido: ${label}" value="${esc(p.biLabels?.[key] || label)}"><small class="mapping-key">${label}</small></td><td><select name="map_${key}" aria-label="Coluna associada: ${label}" onchange="updateMappingCoverage(this,'${p.id}')"><option value="">Não associado</option>${p.fields
        .filter((f) => semanticTypes[key].includes(f.type))
        .map(
          (f) =>
            `<option value="${f.id}" ${f.id === fieldKey(p, key) ? 'selected' : ''}>${esc(f.name)}</option>`
        )
        .join('')}</select></td><td class="mapping-coverage">${coverageText(p, f?.id)}</td></tr>`;
    })
    .join(
      ''
    )}</tbody></table></div><div class="mapping-save"><span>O preenchimento considera todos os registros da pasta, independentemente dos filtros do BI.</span><button class="btn primary" type="submit">${icon('check')}Salvar nomes e associações</button></div></form></section>`;
}
function coverageText(p, id) {
  if (!id) return 'Não associado';
  const n = p.records.filter((r) => r[id] !== '' && r[id] != null).length;
  return `${n} de ${p.records.length} registros`;
}
function updateMappingCoverage(select, id) {
  const p = visible().find((p) => p.id === id);
  select.closest('tr').querySelector('.mapping-coverage').textContent = coverageText(
    p,
    select.value
  );
}
function saveBIMappings(id) {
  const p = visible().find((p) => p.id === id);
  if (!canEdit(p)) return;
  const data = new FormData($('#biMappingsForm')),
    old = Object.fromEntries(Object.keys(semanticNames).map((key) => [key, fieldKey(p, key)])),
    oldLabels = { ...p.biLabels };
  p.biMapping = Object.fromEntries(
    Object.keys(semanticNames).map((key) => [key, data.get('map_' + key) || ''])
  );
  p.biLabels = Object.fromEntries(
    Object.keys(semanticNames).map((key) => [
      key,
      String(data.get('label_' + key) || semanticNames[key]).trim(),
    ])
  );
  if (p.biDesign) {
    const bindings = { k_budget: 'budget', k_spent: 'spent', k_progress: 'progress' };
    for (const item of p.biDesign.kpis) {
      const key = bindings[item.id];
      if (key) {
        item.field = p.biMapping[key];
        if (
          item.title === (oldLabels[key] || semanticNames[key]) ||
          (item.id === 'k_progress' && item.title === 'Avanço físico médio')
        )
          item.title = p.biLabels[key];
      }
    }
    const bindCharts = {
      c_status: { category: 'status' },
      c_stage: { category: 'stage' },
      c_cross: { category: 'agency', series: 'stage' },
      c_budget: { category: 'agency', value: 'budget' },
    };
    for (const chart of p.biDesign.charts) {
      for (const [prop, key] of Object.entries(bindCharts[chart.id] || {})) {
        if (chart[prop] === old[key]) chart[prop] = p.biMapping[key];
      }
    }
  }
  persist('Alterou nomes e associações do BI', p, '', 'Nomes de apresentação e colunas');
  render();
  notify('Associações e nomes atualizados. Os campos originais foram preservados.');
}
function columnAliasesPanel(p) {
  return `<section class="panel design-section"><div class="panelhead"><div><h2>5. Nomes das colunas no detalhamento</h2><small>Use nomes claros para apresentar os dados sem alterar o cadastro de origem</small></div></div><form id="biAliasesForm" onsubmit="event.preventDefault();saveColumnAliases('${p.id}')"><div class="alias-grid">${p.fields.map((f) => `<label><span>${esc(f.name)}</span><input name="${f.id}" aria-label="Apelido no BI: ${esc(f.name)}" value="${esc(p.biColumnLabels?.[f.id] || f.name)}"></label>`).join('')}</div><div class="mapping-save"><span>A coluna original mantém seu nome na aba Projetos.</span><button class="btn primary" type="submit">Salvar nomes de apresentação</button></div></form></section>`;
}
function saveColumnAliases(id) {
  const p = visible().find((p) => p.id === id);
  if (!canEdit(p)) return;
  p.biColumnLabels = Object.fromEntries(
    [...new FormData($('#biAliasesForm'))].map(([k, v]) => [
      k,
      String(v).trim() || p.fields.find((f) => f.id === k)?.name,
    ])
  );
  persist('Renomeou colunas no BI', p, '', 'Apelidos de apresentação');
  render();
  notify('Nomes do detalhamento atualizados somente no BI.');
}
const detailBeforeAliases = biDetails;
biDetails = function (p, rs) {
  return detailBeforeAliases(
    { ...p, fields: p.fields.map((f) => ({ ...f, name: biColumnName(p, f.id) })) },
    rs
  );
};
function defaultVisual(p) {
  return {
    id: 'c_' + uid(),
    title: 'Novo gráfico',
    subtitle: '',
    type: 'barh',
    category:
      fieldKey(p, 'status') ||
      p.fields.find((f) => f.type === 'select')?.id ||
      p.fields[0]?.id ||
      '',
    series: fieldKey(p, 'stage'),
    value: fieldKey(p, 'budget'),
    value2: fieldKey(p, 'spent') || '',
    agg: 'count',
    agg2: 'sum',
    format: 'auto',
    order: 'desc',
    limit: 10,
    labels: true,
    legend: true,
    wide: false,
    visible: true,
    palette: 'institutional',
    height: 315,
  };
}
function fieldOptions(p, selected, types) {
  return p.fields
    .filter((f) => !types || types.includes(f.type))
    .map(
      (f) =>
        `<option value="${f.id}" ${selected === f.id ? 'selected' : ''}>${esc(biColumnName(p, f.id))}${p.biColumnLabels?.[f.id] && p.biColumnLabels[f.id] !== f.name ? ' · origem: ' + esc(f.name) : ''}</option>`
    )
    .join('');
}
const COMMON_CHART_TYPES = ['barh', 'barv', 'grouped_h', 'grouped', 'stacked_h', 'stacked', 'donut', 'line'];
function editVisual(id, key = '') {
  const p = visible().find((p) => p.id === id);
  if (!p || !canEdit(p)) return;
  const d = getDesign(p),
    existing = d.charts.find((c) => c.id === key);
  visualDraft = {
    pId: id,
    isNew: !existing,
    config: existing ? structuredClone(existing) : defaultVisual(p),
  };
  const c = visualDraft.config;
  modal(
    existing ? 'Editar gráfico' : 'Adicionar gráfico',
    `<div class="chart-editor-layout"><form id="chartEditorForm" oninput="updateVisualDraft()" onchange="updateVisualDraft()" onsubmit="event.preventDefault();saveVisual()"><div class="field"><label>Nome do gráfico *</label><input name="title" aria-label="Nome do gráfico" required value="${esc(c.title)}"></div>${typographyFields(c)}<div class="field"><label>Texto de apoio</label><input name="subtitle" aria-label="Texto de apoio do gráfico" value="${esc(c.subtitle || '')}" placeholder="Explique em uma frase o que deve ser observado"></div><div class="field"><label>Tipo de gráfico</label><select name="type" aria-label="Tipo de gráfico">${[
      ['Mais usados', COMMON_CHART_TYPES],
      ['Outros tipos', Object.keys(visualTypes).filter((k) => !COMMON_CHART_TYPES.includes(k))],
    ]
      .map(([group, keys]) => `<optgroup label="${group}">${keys.map((k) => `<option value="${k}" ${c.type === k ? 'selected' : ''}>${visualTypes[k]}</option>`).join('')}</optgroup>`)
      .join(
        ''
      )}</select><small>Para comparar dois campos (ex.: status por órgão), use <b>barras agrupadas</b> ou <b>empilhadas</b>.</small></div><div class="field" id="categoryField"><label>Categoria · eixo ou fatias</label><select name="category" aria-label="Coluna da categoria"><option value="">Selecione a coluna...</option>${fieldOptions(
      p,
      c.category,
      p.fields.map((f) => f.type).filter((t) => !['long', 'link'].includes(t))
    )}</select></div><div class="field" id="seriesField"><label>Dividir cada barra por</label><select name="series" aria-label="Coluna dos segmentos"><option value="">Selecione uma segunda coluna...</option>${fieldOptions(p, c.series, ['select', 'text', 'responsible', 'boolean'])}</select><small>Ex.: órgão na categoria e status aqui. Cada status vira uma cor.</small></div><div class="twocol"><div class="field"><label>Como calcular</label><select name="agg" aria-label="Cálculo do gráfico">${Object.entries(
      aggregationNames
    )
      .map(([k, n]) => `<option value="${k}" ${c.agg === k ? 'selected' : ''}>${n}</option>`)
      .join(
        ''
      )}</select></div><div class="field"><label>Coluna da medida</label><select name="value" aria-label="Coluna da medida do gráfico"><option value="">Selecione...</option>${fieldOptions(p, c.value)}</select></div></div><div class="twocol" id="comboFields" style="display:none"><div class="field"><label>2º Cálculo (Linha)</label><select name="agg2" aria-label="Cálculo da segunda medida">${Object.entries(
      aggregationNames
    )
      .map(
        ([k, n]) =>
          `<option value="${k}" ${(c.agg2 || 'sum') === k ? 'selected' : ''}>${n}</option>`
      )
      .join(
        ''
      )}</select></div><div class="field"><label>2ª Medida (Linha)</label><select name="value2" aria-label="Coluna da segunda medida"><option value="">Selecione...</option>${fieldOptions(p, c.value2)}</select></div></div><div class="twocol"><div class="field"><label>Apresentar como</label><select name="format" aria-label="Formato dos valores">${[
      ['auto', 'Automático'],
      ['number', 'Número'],
      ['currency', 'R$'],
      ['percent', 'Percentual (0 a 100)'],
    ]
      .map(([k, n]) => `<option value="${k}" ${c.format === k ? 'selected' : ''}>${n}</option>`)
      .join(
        ''
      )}</select></div><div class="field"><label>Ordenar categorias</label><select name="order" aria-label="Ordenação do gráfico">${[
      ['desc', 'Maior valor primeiro'],
      ['asc', 'Menor valor primeiro'],
      ['name', 'Nome / data'],
    ]
      .map(([k, n]) => `<option value="${k}" ${c.order === k ? 'selected' : ''}>${n}</option>`)
      .join(
        ''
      )}</select></div></div><div class="twocol"><div class="field"><label>Categorias visíveis por vez</label><select name="limit" aria-label="Categorias visíveis por vez">${[5, 10, 15, 20, 30].map((n) => `<option ${Number(c.limit) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div><div class="field"><label>Paleta</label><select name="palette" aria-label="Paleta do gráfico">${[
      ['institutional', 'Institucional e situações'],
      ['navy', 'Tons de azul'],
      ['finance', 'Financeiro'],
    ]
      .map(([k, n]) => `<option value="${k}" ${c.palette === k ? 'selected' : ''}>${n}</option>`)
      .join(
        ''
      )}</select></div></div><div class="visual-checkboxes"><label><input name="labels" type="checkbox" ${c.labels ? 'checked' : ''}>Exibir valores no gráfico</label><label><input name="legend" type="checkbox" ${c.legend !== false ? 'checked' : ''}>Exibir legenda</label><label><input name="wide" type="checkbox" ${c.wide ? 'checked' : ''}>Usar largura total do painel</label></div></form><aside class="chart-editor-preview"><div class="eyebrow">PRÉVIA COM OS DADOS DO PROJETO</div><h3 id="chartPreviewTitle">${esc(c.title)}</h3><p id="chartPreviewSubtitle">${esc(c.subtitle || '')}</p><div id="chartEditorPreview"></div><div id="chartConfigError" class="chart-config-error" role="status"></div><div class="chart-preview-help">${icon('eye')}<span>A prévia acompanha os filtros atuais. Arraste a alça inferior para redimensionar e a alça da legenda para movê-la. Em rosca e pizza, arraste os rótulos diretamente. Gráficos mais densos, como empilhados e combinados, passam a ocupar largura total automaticamente. As alterações serão aplicadas ao salvar o gráfico.</span></div><div class="chart-type-help"><b>Escolha pelo que quer entender</b><p>Rosca e pizza mostram composição. Barras comparam categorias. Barras agrupadas ou empilhadas cruzam dois campos. Linha e área organizam registros por data. Mapa de árvore mostra proporções. Funil, medidor, radar, calor, cascata e combinado ampliam a análise.</p></div></aside></div>`,
    `<button type="button" class="btn" id="biUndoDraft" onclick="biStepDraft(-1)" disabled>Desfazer</button><button type="button" class="btn" id="biRedoDraft" onclick="biStepDraft(1)" disabled>Refazer</button>` +
    (existing ? btn('Remover gráfico', 'removeVisual()', 'trash') : '') +
      btn('Voltar', 'closeModal()', 'arrow') +
      `<button class="btn primary" form="chartEditorForm" type="submit">${icon('check')}Salvar gráfico</button>`
  );
  $('.dialog').classList.add('visual-editor-dialog');
  updateVisualDraft();
}
function readVisualForm() {
  const form = $('#chartEditorForm');
  if (!form || !visualDraft) return null;
  const d = new FormData(form);
  return {
    ...visualDraft.config,
    ...readTypography(d),
    title: String(d.get('title') || '').trim(),
    subtitle: String(d.get('subtitle') || '').trim(),
    type: d.get('type'),
    category: d.get('category'),
    series: d.get('series'),
    agg: d.get('agg'),
    value: form.elements.value.value,
    agg2: d.get('agg2') || 'sum',
    value2: form.elements.value2 ? form.elements.value2.value : '',
    format: d.get('format'),
    order: d.get('order'),
    limit: Number(d.get('limit')),
    palette: d.get('palette'),
    labels: d.has('labels'),
    legend: d.has('legend'),
    wide: d.has('wide'),
  };
}
function validateVisualConfig(p, c) {
  if (!c.title) return 'Informe o nome do gráfico.';
  const isGauge = c.type === 'gauge';
  const f = p.fields.find((f) => f.id === c.category);
  if (!isGauge && !f) return 'Associe a categoria a uma coluna do projeto.';
  if (c.agg !== 'count' && !p.fields.some((f) => f.id === c.value))
    return 'Selecione a coluna que fornecerá a medida.';
  if (
    !['count', 'distinct'].includes(c.agg) &&
    !p.fields.some((f) => f.id === c.value && ['number', 'currency'].includes(f.type))
  )
    return 'Soma, média, mínimo e máximo precisam de uma coluna numérica.';
  if (c.type === 'combo') {
    if ((c.agg2 || 'sum') !== 'count' && !p.fields.some((f) => f.id === c.value2))
      return 'Selecione a coluna da 2ª medida (linha).';
    if (
      !['count', 'distinct'].includes(c.agg2 || 'sum') &&
      !p.fields.some((f) => f.id === c.value2 && ['number', 'currency'].includes(f.type))
    )
      return 'A 2ª medida precisa ser uma coluna numérica.';
  }
  if (['line', 'area'].includes(c.type) && f.type !== 'date')
    return 'Linha e área precisam de uma coluna de data como categoria.';
  if (SERIES_CHART_TYPES.includes(c.type)) {
    if (!c.series) return 'Escolha o campo em "Dividir cada barra por".';
    if (c.series === c.category) return 'Escolha em "Dividir cada barra por" um campo diferente da categoria.';
    if (!GROUPED_CHART_TYPES.includes(c.type) && !['count', 'sum'].includes(c.agg))
      return 'Use soma ou contagem para empilhamento ou mapa de calor.';
  }
  return '';
}
function updateVisualDraft() {
  if (!visualDraft) return;
  const p = visible().find((p) => p.id === visualDraft.pId),
    c = readVisualForm();
  if (!p || !c) return;
  visualDraft.config = c;
  biRecordDraft();
  const form = $('#chartEditorForm'),
    stacked = SERIES_CHART_TYPES.includes(c.type),
    isCombo = c.type === 'combo',
    isGauge = c.type === 'gauge';
  // Com o seletor de categoria novo (topic-builder), o seletor antigo fica sempre escondido.
  if ($('#categoryField'))
    $('#categoryField').style.display = isGauge || $('#compoundCategoryEditor') ? 'none' : 'block';
  if ($('#compoundCategoryEditor')) $('#compoundCategoryEditor').style.display = isGauge ? 'none' : '';
  $('#seriesField').style.display = stacked ? 'block' : 'none';
  if ($('#comboFields')) $('#comboFields').style.display = isCombo ? 'grid' : 'none';
  form.elements.value.disabled = c.agg === 'count';
  // Na contagem não há coluna de medida: o campo some em vez de ficar desativado.
  const valueBox = form.elements.value.closest('.field');
  if (valueBox) valueBox.style.display = c.agg === 'count' ? 'none' : '';
  if (form.elements.value2) form.elements.value2.disabled = (c.agg2 || 'sum') === 'count';
  for (const option of form.elements.value.options) {
    const f = p.fields.find((f) => f.id === option.value);
    option.disabled =
      !!f && !['count', 'distinct'].includes(c.agg) && !['number', 'currency'].includes(f.type);
  }
  if (form.elements.value2) {
    for (const option of form.elements.value2.options) {
      const f = p.fields.find((f) => f.id === option.value);
      option.disabled =
        !!f &&
        !['count', 'distinct'].includes(c.agg2 || 'sum') &&
        !['number', 'currency'].includes(f.type);
    }
  }
  $('#chartPreviewTitle').textContent = c.title || 'Seu gráfico';
  $('#chartPreviewSubtitle').textContent = c.subtitle;
  // A prévia também mostra o tamanho e a cor escolhidos para o título e o texto de apoio.
  const custom = !!c.customTypography;
  Object.assign($('#chartPreviewTitle').style, {
    fontSize: custom ? c.titleFontSize + 'px' : '',
    color: custom ? c.fontColor : '',
  });
  Object.assign($('#chartPreviewSubtitle').style, {
    fontSize: custom ? c.fontSize + 'px' : '',
    color: custom ? c.fontColor : '',
  });
  const old = $('#chartEditorPreview .echart-canvas');
  if (old && typeof echarts !== 'undefined') {
    const instance = echarts.getInstanceByDom(old);
    if (instance) {
      activeCharts.delete(instance);
      instance.dispose();
    }
    chartMounts.delete(old.id);
  }
  const err = validateVisualConfig(p, c);
  $('#chartConfigError').textContent = err;
  $('#chartEditorPreview').innerHTML = err
    ? `<div class="visual-empty">${icon('chart')}<p>${esc(err)}</p></div>`
    : visualMount(p, biRows(p), c, true);
  requestAnimationFrame(initVisualMounts);
}
function saveVisual() {
  if (!visualDraft) return;
  const p = visible().find((p) => p.id === visualDraft.pId);
  if (!p || !canEdit(p)) return;
  const c = readVisualForm(),
    err = validateVisualConfig(p, c);
  if (err) return notify(err);
  const d = getDesign(p),
    i = d.charts.findIndex((x) => x.id === c.id);
  if (i < 0) d.charts.push(c);
  else d.charts[i] = c;
  if (commitDesign(p, d, 'Configurou gráfico do BI')) {
    visualDraft = null;
    closeModal();
    render();
    notify('Gráfico salvo com o nome e as colunas selecionadas.');
  }
}
function removeVisual() {
  if (!visualDraft) return;
  const p = visible().find((p) => p.id === visualDraft.pId);
  if (!p || !canEdit(p)) return;
  const d = getDesign(p);
  d.charts = d.charts.filter((c) => c.id !== visualDraft.config.id);
  if (commitDesign(p, d, 'Removeu gráfico do BI')) {
    visualDraft = null;
    closeModal();
    render();
    notify('Gráfico removido. Você pode desfazer em Personalizar BI.');
  }
}
function editMetric(id, key = '') {
  const p = visible().find((p) => p.id === id);
  if (!p || !canEdit(p)) return;
  const k = getDesign(p).kpis.find((k) => k.id === key) || {
    id: 'k_' + uid(),
    title: 'Novo indicador',
    field: '@records',
    agg: 'count',
    format: 'number',
    color: '#003856',
    visible: true,
  };
  modal(
    key ? 'Editar indicador' : 'Adicionar indicador',
    `<form id="metricEditorForm" oninput="updateMetricPreview('${id}')" onchange="updateMetricPreview('${id}')" onsubmit="event.preventDefault();saveMetric('${id}','${k.id}')"><div class="field"><label>Nome no cartão *</label><input name="title" aria-label="Nome do indicador" required value="${esc(k.title)}"></div><div class="field"><label>Informação ou coluna associada</label><select name="field" aria-label="Coluna do indicador"><optgroup label="Indicadores calculados"><option value="@records" ${k.field === '@records' ? 'selected' : ''}>Quantidade de registros</option><option value="@attention" ${k.field === '@attention' ? 'selected' : ''}>Registros que precisam de atenção</option><option value="@done" ${k.field === '@done' ? 'selected' : ''}>Entregas concluídas</option></optgroup><optgroup label="Colunas do projeto"><option value="">Não associado</option>${fieldOptions(p, k.field)}</optgroup></select></div><div class="twocol"><div class="field"><label>Como calcular</label><select name="agg" aria-label="Cálculo do indicador">${Object.entries(
      aggregationNames
    )
      .map(
        ([key, name]) =>
          `<option value="${key}" ${k.agg === key ? 'selected' : ''}>${name}</option>`
      )
      .join(
        ''
      )}</select></div><div class="field"><label>Apresentar como</label><select name="format" aria-label="Formato do indicador">${[
      ['number', 'Número'],
      ['currency', 'R$'],
      ['percent', 'Percentual (0 a 100)'],
    ]
      .map(
        ([key, name]) =>
          `<option value="${key}" ${k.format === key ? 'selected' : ''}>${name}</option>`
      )
      .join(
        ''
      )}</select></div></div><div class="field"><label>Cor de destaque</label><input name="color" type="color" value="${k.color || '#003856'}" style="height:40px"></div>${typographyFields(k)}<div class="metric-live-preview"><small id="metricPreviewTitle">${esc(k.title)}</small><strong id="metricPreviewValue"></strong><span>Prévia com a seleção atual do projeto</span></div></form>`,
    (key ? btn('Remover indicador', `removeMetric('${id}','${k.id}')`, 'trash') : '') +
      btn('Voltar', 'closeModal()', 'arrow') +
      `<button class="btn primary" type="submit" form="metricEditorForm">Salvar indicador</button>`
  );
  updateMetricPreview(id);
}
function readMetricForm() {
  const f = $('#metricEditorForm');
  return {
    ...readTypography(new FormData(f)),
    title: f.elements.title.value.trim(),
    field: f.elements.field.value,
    agg: f.elements.agg.value,
    format: f.elements.format.value,
    color: f.elements.color.value,
  };
}
function updateMetricPreview(id) {
  const p = visible().find((p) => p.id === id),
    k = readMetricForm(),
    f = $('#metricEditorForm');
  f.elements.agg.disabled = k.field.startsWith('@');
  $('#metricPreviewTitle').textContent = k.title;
  $('#metricPreviewValue').textContent = formatVisual(metricResult(p, biRows(p), k), metricDisplayFormat(p, k));
}
function saveMetric(id, key) {
  const p = visible().find((p) => p.id === id);
  if (!p || !canEdit(p)) return;
  const c = readMetricForm();
  if (!c.title) return;
  if (
    !c.field.startsWith('@') &&
    c.field &&
    !['count', 'distinct'].includes(c.agg) &&
    !p.fields.some((f) => f.id === c.field && ['number', 'currency'].includes(f.type))
  )
    return notify('Escolha uma coluna numérica para este cálculo.');
  const d = getDesign(p),
    i = d.kpis.findIndex((k) => k.id === key),
    k = { ...(i >= 0 ? d.kpis[i] : {}), ...c, id: key, visible: true };
  if (i < 0) d.kpis.push(k);
  else d.kpis[i] = k;
  if (commitDesign(p, d, 'Configurou indicador do BI')) {
    closeModal();
    render();
    notify('Indicador atualizado no painel.');
  }
}
function removeMetric(id, key) {
  const p = visible().find((p) => p.id === id);
  if (!p || !canEdit(p)) return;
  const d = getDesign(p);
  d.kpis = d.kpis.filter((k) => k.id !== key);
  if (commitDesign(p, d, 'Removeu indicador do BI')) {
    closeModal();
    render();
    notify('Indicador removido. Você pode desfazer em Personalizar BI.');
  }
}
const configureBIBeforeDesigner = configureBI;
configureBI = function (id) {
  openDesigner(id);
};
const closeModalBeforeVisual = closeModal;
closeModal = function () {
  const els = document.querySelectorAll('#modal .echart-canvas');
  els.forEach((el) => {
    const instance = typeof echarts !== 'undefined' ? echarts.getInstanceByDom(el) : null;
    if (instance) {
      activeCharts.delete(instance);
      instance.dispose();
    }
    chartMounts.delete(el.id);
  });
  visualDraft = null;
  closeModalBeforeVisual();
};
const profileSwitchBeforeCharts = switchProfile;
switchProfile = function (id) {
  biCrossFilters = {};
  profileSwitchBeforeCharts(id);
};
function selectVisualFilter(field, value, series = '', segment = '') {
  if (field) biCrossFilters[field] = value;
  if (series) biCrossFilters[series] = segment;
  render();
}
render();

const visualOptionsBeforeTypography = visualOptions;
visualOptions = function(p, rs, c, d) { return chartTypography(visualOptionsBeforeTypography(p, rs, c, d), c); };


/* Edição visual: alterações restritas à configuração individual do gráfico. */
function biChartHeight(c) { return Math.max(200, Math.min(1000, Number(c.height) || 315)); }
function biChartWidth(c) { return Math.max(45, Math.min(100, Number(c.widthPercent) || 100)); }
function biCustomColor(c, name, fallback) {
  const v = c.customColors?.[JSON.stringify([c.type, c.category || '', c.series || '', name])];
  return /^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback;
}
function biImproveOptions(o, c, d) {
  const font = c.customTypography ? Math.max(10, Math.min(36, Number(c.fontSize) || 12)) : 11;
  const x = Array.isArray(o.xAxis) ? o.xAxis : [o.xAxis];
  const y = Array.isArray(o.yAxis) ? o.yAxis : [o.yAxis];
  for (const a of [...x, ...y]) if (a?.type === 'category') {
    a.axisLabel = { ...a.axisLabel, hideOverlap: true, overflow: 'truncate', width: a.inverse ? 125 : 85, margin: 9 };
    if (a.axisLabel.rotate) a.axisLabel.rotate = 35;
  }
  if (o.grid && [...x, ...y].some(a => a?.type === 'category')) {
    o.grid.left = Math.max(Number(o.grid.left) || 0, 32);
    o.grid.right = Math.max(Number(o.grid.right) || 0, 32);
    o.grid.top = Math.max(Number(o.grid.top) || 0, 32);
    o.grid.bottom = Math.max(Number(o.grid.bottom) || 0, o.legend?.show ? 85 : 55);
    // Todas as categorias seguem disponíveis; o limite define a janela inicial.
    const axis = x[0]?.type === 'category' ? 'x' : y[0]?.type === 'category' ? 'y' : null;
    const count = axis === 'x' ? x[0].data?.length : axis === 'y' ? y[0].data?.length : 0;
    const visibleCount = Math.max(1, Math.min(30, Number(c.limit) || 10));
    if (axis && count > visibleCount) {
      const axisIndex = axis === 'x' ? { xAxisIndex: 0 } : { yAxisIndex: 0 };
      o.dataZoom = [
        { type: 'inside', ...axisIndex, filterMode: 'none', startValue: 0, endValue: visibleCount - 1 },
        { type: 'slider', ...axisIndex, filterMode: 'none', startValue: 0, endValue: visibleCount - 1,
          ...(axis === 'x' ? { top: 3, height: 15 } : { right: 3, width: 15 }),
          showDetail: false, showDataShadow: false, brushSelect: false }
      ];
      if (axis === 'x') o.grid.top = Math.max(Number(o.grid.top) || 0, 48);
      else o.grid.right = Math.max(Number(o.grid.right) || 0, 48);
    }
  }
  for (const a of o.series || []) {
    if (a.label?.show && a.type !== 'pie') a.labelLayout = { hideOverlap: true };
    if (a.type === 'bar' && a.stack === 'project-total' && a.label?.show) {
      // Rótulos de segmentos que não comportam o texto continuam disponíveis no tooltip.
      a.labelLayout = params => {
        const r = params.rect || {}, t = params.labelRect || {};
        return { hideOverlap: true, ...(r.height < font + 3 || r.width < (t.width || 0) + 2 ? { x: -10000, y: -10000 } : {}) };
      };
      a.label.color = '#fff';
      a.label.textBorderColor = '#263747';
      a.label.textBorderWidth = 1;
    }
  }
  if (['pie','donut'].includes(c.type)) {
    o.series[0].label.overflow = 'truncate';
    o.series[0].label.width = 135;
  }
  if (c.type === 'radar') {
    const color = biCustomColor(c, 'Série', biThemeColor('--chart-primary', '#003856'));
    o.series[0].lineStyle.color = color; o.series[0].itemStyle.color = color;
    o.series[0].areaStyle = { color, opacity: .16 };
    o.series[0].label.formatter = v => Array.isArray(v.value) ? '' : formatVisual(v.value,d.format);
  }
  if (c.type === 'gauge') {
    const color = biCustomColor(c, 'Indicador', biThemeColor('--chart-primary', '#003856'));
    o.series[0].progress.itemStyle.color = color; o.series[0].detail.color = color;
  }
  if (c.type === 'combo') for (const a of o.series) {
    const color = biCustomColor(c,a.name,a.itemStyle.color);
    a.itemStyle.color = color; if (a.lineStyle) a.lineStyle.color = color;
  }
  if (c.type === 'waterfall') {
    o.series[1].itemStyle.color = v => biCustomColor(c,v.dataIndex === d.groups.length ? 'Total' : 'Acréscimo',v.dataIndex === d.groups.length ? biThemeColor('--chart-primary', '#003856') : '#268c48');
    o.series[2].itemStyle.color = biCustomColor(c,'Dedução',biThemeColor('--chart-danger', '#c93636'));
  }
  if (c.type === 'heatmap') o.visualMap.inRange.color = ['Baixo','Médio','Alto'].map((n,i)=>biCustomColor(c,n,[biThemeColor('--chart-track', '#edf4f8'),'#75adc2',biThemeColor('--chart-primary', '#003856')][i]));
  if (o.legend?.show && c.legendPosition) {
    o.legend.left = `${Math.max(0,Math.min(1,Number(c.legendPosition.x)||0))*100}%`;
    o.legend.top = `${Math.max(0,Math.min(.94,Number(c.legendPosition.y)||0))*100}%`;
    o.legend.bottom = null;
  }
  return o;
}
function biRecordDraft() {
  if (!visualDraft || visualDraft.restoring) return;
  const v = visualDraft, snap = JSON.stringify(v.config);
  v.history ??= []; v.historyIndex ??= -1;
  if (v.history[v.historyIndex] !== snap) {
    v.history.splice(v.historyIndex+1); v.history.push(snap);
    if (v.history.length > 60) v.history.shift();
    v.historyIndex = v.history.length-1;
  }
  biHistoryButtons();
}
function biHistoryButtons() {
  const v = visualDraft;
  if (!v) return;
  const u = document.getElementById('biUndoDraft'), r = document.getElementById('biRedoDraft');
  if (u) u.disabled = !(v.historyIndex > 0);
  if (r) r.disabled = !(v.historyIndex < (v.history?.length || 0)-1);
}
function biStepDraft(delta) {
  const v = visualDraft, f = document.getElementById('chartEditorForm');
  if (!v || !f) return;
  const i = v.historyIndex+delta;
  if (i<0 || i>=v.history.length) return;
  v.historyIndex=i; v.restoring=true; v.config=JSON.parse(v.history[i]);
  try {
    for (const el of f.elements) if (el.name && Object.hasOwn(v.config,el.name)) {
      if (el.type==='checkbox') el.checked=!!v.config[el.name];
      else el.value=v.config[el.name] ?? '';
    }
    if (typeof renderChartDimensions==='function' && document.getElementById('compoundCategoryEditor')) {
      v.config.categories ??= [v.config.category].filter(Boolean);
      v.config.seriesFields ??= [v.config.series].filter(Boolean);
      renderChartDimensions();
    }
    updateVisualDraft();
  } finally { v.restoring=false; biHistoryButtons(); }
}
function biPresent(card) {
  if (!card) return;
  if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
  if (!card.requestFullscreen) return notify('Tela cheia indisponível neste navegador.');
  card.requestFullscreen().catch(()=>notify('Não foi possível abrir a apresentação.'));
}
function biPointerDrag(handle, move, done) {
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); handle.setPointerCapture(e.pointerId);
    const start = {x:e.clientX,y:e.clientY};
    const onmove = ev => move(ev.clientX-start.x, ev.clientY-start.y, ev);
    const finish = () => { handle.removeEventListener('pointermove',onmove); handle.removeEventListener('pointerup',finish); handle.removeEventListener('pointercancel',finish); done(); };
    handle.addEventListener('pointermove',onmove); handle.addEventListener('pointerup',finish); handle.addEventListener('pointercancel',finish);
  });
}
function biInstallPreviewTools(el, instance, info) {
  if (!visualDraft || visualDraft.config.id !== info.c.id) return;
  const v=visualDraft, parent=el.parentElement;
  const tools=document.createElement('div'); tools.className='bi-chart-tools';
  const present=document.createElement('button'); present.type='button'; present.className='btn'; present.textContent='Apresentar gráfico'; present.onclick=()=>biPresent(el); tools.append(present);
  const grip=document.createElement('button'); grip.type='button'; grip.className='bi-resize-grip'; grip.title='Arraste para redimensionar'; grip.textContent='↘ Redimensionar'; tools.append(grip);
  el.after(tools);
  let startSize;
  grip.addEventListener('pointerdown',()=>{ startSize={w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height}; });
  biPointerDrag(grip,(dx,dy)=>{
    const w=Math.max(1,parent.clientWidth);
    v.config.widthPercent=Math.round(Math.max(45,Math.min(100,(startSize.w+dx)/w*100)));
    v.config.height=Math.round(Math.max(200,Math.min(1000,startSize.h+dy)));
    el.dataset.biSize='custom'; el.style.width=v.config.widthPercent+'%'; el.style.height=v.config.height+'px'; el.style.setProperty('--bi-height',v.config.height+'px'); instance.resize();
  },()=>biRecordDraft());
  const legend=instance.getOption().legend?.[0];
  if (legend?.show) {
    const drag=document.createElement('button'); drag.type='button'; drag.className='bi-resize-grip'; drag.textContent='✥ Arrastar legenda'; tools.append(drag);
    let origin;
    drag.addEventListener('pointerdown',()=>{
      const model=instance.getModel().getComponent('legend',0), view=model&&instance.getViewOfComponentModel(model);
      const box=view?.group?.getBoundingRect()?.clone();
      if (box) box.applyTransform(view.group.getComputedTransform());
      origin={x:box?.x ?? 0,y:box?.y ?? instance.getHeight()-24,w:box?.width ?? instance.getWidth(),h:box?.height ?? 24};
    });
    biPointerDrag(drag,(dx,dy)=>{
      const w=instance.getWidth(), h=instance.getHeight();
      const x=Math.max(0,Math.min(Math.max(0,w-origin.w),origin.x+dx)), y=Math.max(0,Math.min(Math.max(0,h-origin.h),origin.y+dy));
      v.config.legendPosition={x:x/w,y:y/h};
      instance.setOption({legend:{left:x,top:y,bottom:null}});
    },()=>biRecordDraft());
    const reset=document.createElement('button'); reset.type='button'; reset.className='btn'; reset.textContent='Restaurar legenda'; reset.onclick=()=>{delete v.config.legendPosition;updateVisualDraft();}; tools.append(reset);
  }
  const c=info.c,d=info.d;
  let entries;
  if (c.type==='heatmap') entries=['Baixo','Médio','Alto'].map((n,i)=>[n,['#edf4f8','#75adc2','#003856'][i]]);
  else if(c.type==='gauge') entries=[['Indicador','#003856']];
  else if(c.type==='radar') entries=[['Série','#003856']];
  else if(c.type==='waterfall') entries=[['Acréscimo','#268c48'],['Dedução','#c93636'],['Total','#003856']];
  else if(c.type==='combo') entries=instance.getOption().series.map((a,i)=>[a.name,i?'#f37021':'#003856']);
  else entries=(d.stacked?d.names:d.groups.map(g=>g.name)).map((n,i)=>[n,semanticVisualColor(n,i,c.palette)]);
  const details=document.createElement('details'); details.className='bi-color-editor';
  const summary=document.createElement('summary'); summary.textContent='Personalizar cores individuais'; details.append(summary);
  details.open=!!v.colorsOpen; details.addEventListener('toggle',()=>{v.colorsOpen=details.open;});
  for(const [name,defaultColor] of entries) {
    const label=document.createElement('label'), input=document.createElement('input'); input.type='color'; input.value=biCustomColor(c,name,defaultColor); label.append(input,document.createTextNode(name)); details.append(label);
    input.addEventListener('change',()=>{ const key=JSON.stringify([c.type,c.category||'',c.series||'',name]); v.config.customColors={...v.config.customColors,[key]:input.value}; updateVisualDraft(); });
  }
  const clear=document.createElement('button'); clear.type='button'; clear.className='btn'; clear.textContent='Restaurar cores'; clear.onclick=()=>{delete v.config.customColors; updateVisualDraft();}; details.append(clear); tools.after(details);
}
