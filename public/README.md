# public/ — mapa do front-end

Cada pasta agrupa o JavaScript e o CSS de uma parte do portal. Os nomes dos
arquivos não mudaram; só a pasta onde eles ficam.

## Como o portal é montado

1. `index.html` carrega **todo o CSS** (as tags `<link>`, nesta ordem) e três scripts:
   `entrada/loading-screen.js`, `base/supabase-config.js` e `base/supabase-boot.js`.
2. `base/supabase-boot.js` conecta ao Supabase e carrega **os demais scripts, um a
   um e na ordem da lista `APP_SCRIPTS`** (no topo do arquivo).

A ordem importa: vários arquivos substituem ou completam funções definidas antes
(ex.: `upgrade.js` e `dashboard-v2.js` sobrescrevem telas de `app.js`), e as folhas
de estilo de baixo sobrepõem as de cima.

**Para adicionar um arquivo:** coloque-o na pasta da área e inclua o caminho
(`pasta/arquivo.js`) em `APP_SCRIPTS`, ou o `<link>` (CSS) no `index.html`.
Caminhos de imagens e `fetch` são relativos ao `index.html`, não ao script.

## Pastas

| Pasta | O que tem | Arquivos principais |
|---|---|---|
| `base/` | Inicialização, conexão com o Supabase, estado e telas principais | `supabase-config.js`, `supabase-boot.js`, `server-client.js` (fila de salvamento), `app.js` (núcleo: login, menu, telas), `upgrade.js` (BI por projeto, navegação), `operational.js` (configurações do administrador, backup), `import-semantics.js` (leitura de planilhas), `portal.js` (acessibilidade) |
| `estilos/` | Camadas visuais globais (tema, tipografia, marca, celular) | `style.css` → `redesign.css` → `portal.css` → `gyn-ui.css` → `compact-ui.css` → `layout-refinements.css` → `municipal-brand.css` → `readability.css` → `mobile.css` (último, ajustes de celular). `project-access-design.css` ajusta a tela de login e os status |
| `entrada/` | Tela de login e tela de carregamento | `loading-screen.js/.css`, `login-refresh.css` |
| `componentes/` | Peças usadas em todas as telas | `search-suggest.js` (sugestões na pesquisa), `saving-indicator.js` (selo "Salvando…"), `sidebar-resize.js` (largura do menu), `admin-notifications.js` (sino de notificações) |
| `visao-geral/` | Tela "Visão geral" e painel executivo | `dashboard-v2.js`, `overview-review.js/.css`, `overview-balanced.css`, `executive-overview.js/.css`, `executive-models.js`, `status-presentation.js/.css` (nomes e cores dos status) |
| `bi/` | Painéis de BI e editores de gráficos/layout | `bi-presentation.js/.css`, `visual-builder.js/.css` (gráficos ECharts), `topic-builder.js/.css`, `container-builder.js/.css` + `container-models.js` (montagem de contêineres) |
| `projetos/` | Modelos de projeto, menu "Projetos" e fórmulas financeiras | `templates.js/.css`, `projects-menu.css`, `finance-formulas.js` |
| `obras/` | Lista de obras e janela "Editar dados" | `records-cards.js` (Master-detail / Tabela / Cards), `record-field-search.js`, `record-discard.js`, `field-rename.js` |
| `acompanhamento/` | Quadro de acompanhamento (kanban) e responsáveis | `workflow-update.js/.css`, `work-responsibility.js`, `work-responsible-monitor.js` |
| `acessos/` | Solicitações de acesso e permissões de edição | `access-admin.css`, `project-work-selection.js/.css`, `project-permission-review.js` |
| `relatorios/` | Registro semanal, notificação por e-mail, resumo e exportação | `weekly-log.js/.css`, `weekly-notify.js`, `weekly-summary.js`, `report-export.js` |
| `perfil/` | Foto / avatar do usuário | `avatar-studio.js/.css` (usa `assets/avatar-options/`) |
| `assets/` | Imagens e dados estáticos | `img/` (logos e favicon), `avatar-options/` (estilos DiceBear) |
| `vendor/` | Bibliotecas de terceiros (não editar) | `echarts.min.js`, `xlsx.full.min.js` |

## Arquivos que hoje não são carregados pelo portal

Nenhuma parte do sistema referencia estes arquivos. Ficaram nas pastas da sua área
até alguém decidir se devem ser apagados:

- `base/modernization-cloud.js` e `estilos/modernization.css` (solicitações de modernização)
- `projetos/template-fields.json` (cópia em JSON do catálogo de campos de `templates.js`)
- `codigo_public.txt` (arquivo vazio)
