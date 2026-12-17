# Tema escuro do Conecta SECAP

O tema está aplicado no portal. Os tokens ficam em `public/estilos/tokens.css` e as regras de adaptação em `public/estilos/dark-mode.css`, carregado por último em `public/index.html`. A classe `modo-escuro` no elemento `<html>` ativa a paleta. O botão existente em `public/base/app.js` salva a escolha em `localStorage` (`secap_theme`); sem escolha explícita, vale `prefers-color-scheme`.

## Equivalência dos tokens

| Papel | Token | Claro | Escuro |
| --- | --- | --- | --- |
| Fundo da página | `--fundo` | `#edf2f5` | `#0f1c23` |
| Superfície de cards e modais | `--superficie` | `#ffffff` | `#172a34` |
| Superfície discreta e hover | `--superficie-suave` | `#f5f7f8` | `#203b4a` |
| Campo de formulário | `--campo-fundo` | `#ffffff` | `#0b2531` |
| Texto principal | `--texto` | `#172a34` | `#e4ecef` |
| Texto secundário | `--texto-suave` | `#64748b` | `#adbec8` |
| Divisor e borda | `--borda` | `#e2e8f0` | `#3b5360` |
| Área institucional | `--marca-fundo` | `#003856` | `#1d435b` |
| Texto sobre marca | `--texto-na-marca` | `#ffffff` | `#ffffff` |
| Destaque laranja | `--destaque` | `#f37021` | `#ff8a45` |
| Fundo da ação principal | `--acao-fundo` | `#003856` | `#24658b` |
| Texto da ação principal | `--acao-texto` | `#ffffff` | `#ffffff` |
| Link | `--link` | `#075d89` | `#8fd1f2` |
| Foco | `--foco` | `#0b6fa4` | `#ffb06b` |
| Sucesso | `--sucesso-texto` | `#194621` | `#8fdfad` |
| Erro | `--erro-texto` | `#a82929` | `#ff9f9f` |
| Aviso | `--aviso-texto` | `#613d00` | `#f4c271` |
| Fundo do aviso | `--aviso-fundo` | `#fff2bf` | `#493321` |
| Trilha de gráfico | `--chart-track` | `#e8f1f4` | `#203b4a` |
| Grade de gráfico | `--chart-grid` | `#d8e2e8` | `#3b5360` |
| Série azul de gráfico | `--chart-primary` | `#003856` | `#86c6e9` |
| Série vermelha de gráfico | `--chart-danger` | `#a82929` | `#ff9f9f` |
| Círculos decorativos do login | `--decorative-ring` | `rgba(243,112,33,.18)` | `rgba(120,180,205,.08)` |
| Badge de sucesso | `--status-success-bg` | `#e5f6ef` | `rgba(143,223,173,.14)` |
| Badge de erro | `--status-danger-bg` | `#fdecea` | `rgba(255,159,159,.14)` |
| Badge de aviso | `--status-warning-bg` | `#fff4df` | `rgba(244,194,113,.14)` |

Tipografia Poppins, escala de espaçamento, ícones e raios permanecem definidos em `gyn-ui.css`. As cores oficiais de marca seguem na faixa institucional; versões ajustadas das cores são usadas em texto e controles sobre superfícies escuras.

## Regras para novos componentes

- Use os tokens semânticos acima em vez de valores hexadecimais fixos. Para cartões e tabelas, aplique `--superficie`, `--texto` e `--borda`; para linhas alternadas e hover, use `--superficie-suave`.
- Ações primárias usam `--acao-fundo` e `--acao-texto`. Links usam `--link` com sublinhado nos estados de interação. O anel de foco usa `--foco`, 3 px e deslocamento de 3 px.
- Campos usam `--campo-fundo`, `--texto` e `--borda`; placeholder e disabled usam `--texto-suave`. Não use apenas a cor para representar status: mantenha texto e marcador.
- Modais usam `--superficie` e `--sombra-tema`; o backdrop usa `--modal-overlay`. Preserve `color-scheme: dark` para controles nativos quando `html.modo-escuro` estiver ativo.
- A ficha de obra em tela cheia usa `--fundo` no canvas e `--superficie` no cabeçalho e nos cards. Os valores e rótulos dos campos têm cores próprias porque o CSS legado os define diretamente. A busca do editor e o calendário da auditoria também têm regras específicas em `dark-mode.css`.
- Nas visualizações de registros, Cards usa texto claro sobre `--superficie`, enquanto Tabela alterna `--superficie` e `--superficie-suave`; a primeira coluna fixa deve herdar a cor da linha. Chips de status usam texto legível e mantêm o marcador colorido.
- Gráficos SVG, canvas e ECharts precisam receber paleta de eixos, legenda, grade e tooltip no código que gera o gráfico; CSS não recolore conteúdo desenhado no canvas. Fotos e a assinatura institucional devem preservar suas cores originais. Revise imagens com fundo opaco caso sejam usadas como ícones.
- `--surface`, `--surface-2`, `--border`, `--text`, `--text-muted`, `--primary` e `--accent` são aliases dos tokens existentes para novos componentes. O evento `secap-theme-change` redesenha gráficos canvas após a troca do tema.
- O script no início do `<head>` aplica a preferência salva antes da primeira pintura. Sem escolha salva, o portal segue o tema do sistema. Badges de status usam fundos translúcidos e texto claro específico; gráficos e o desenho decorativo do login exigem adaptação própria.

## Contraste verificado

Razões calculadas entre primeiro plano e fundo: texto/superfície 12,38:1; texto secundário/superfície 7,75:1; link/superfície 8,87:1; texto/botão primário 6,35:1; texto/botão de sucesso 7,97:1; texto/botão laranja 7,71:1; aviso 7,20:1; foco/superfície 8,24:1. Esses pares atendem WCAG AA para texto normal. Componentes legados com cor fixa ou gráficos gerados dinamicamente ainda requerem revisão visual de suas combinações específicas.
