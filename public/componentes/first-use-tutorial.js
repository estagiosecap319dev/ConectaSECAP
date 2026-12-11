const SECAP_TUTORIAL_KEY = 'secap_first_use_tutorial_v1';
let secapTutorialStep = 0;
let secapWelcomeOpen = false;
let secapTutorialSync = null;

function secapTutorialStorageKey() {
  const identity = window.SECAP_ACTOR_ID || me()?.email || me()?.id || session;
  return `${SECAP_TUTORIAL_KEY}:${encodeURIComponent(identity)}`;
}

function secapTutorialChoice() {
  try {
    return localStorage.getItem(secapTutorialStorageKey()) || '';
  } catch {
    return '';
  }
}

async function saveSECAPTutorialChoice(choice) {
  try {
    localStorage.setItem(secapTutorialStorageKey(), choice);
  } catch {}
  if (!window.SECAP_CLOUD || !window.sb) {
    window.SECAP_TUTORIAL_SEEN = true;
    return true;
  }
  if (window.SECAP_TUTORIAL_SEEN) return true;
  if (secapTutorialSync) return secapTutorialSync;
  secapTutorialSync = (async () => {
    try {
      const { data, error } = await window.sb.auth.getUser();
      if (error || !data?.user) throw error || new Error('Sessão não encontrada.');
      const { error: updateError } = await window.sb.auth.updateUser({
        data: { ...(data.user.user_metadata || {}), secap_tutorial_seen: true },
      });
      if (updateError) throw updateError;
      window.SECAP_TUTORIAL_SEEN = true;
      return true;
    } catch (error) {
      notify('Sua escolha ficou salva neste navegador, mas não foi sincronizada com sua conta. Verifique sua conexão.');
      console.error('Não foi possível sincronizar a escolha do tutorial:', error);
      return false;
    } finally {
      secapTutorialSync = null;
    }
  })();
  return secapTutorialSync;
}

function maybeShowSECAPWelcome() {
  if (!me() || window.SECAP_SETUP || secapWelcomeOpen || window.SECAP_TUTORIAL_SEEN) return;
  if (secapTutorialChoice()) {
    void saveSECAPTutorialChoice(secapTutorialChoice());
    return;
  }
  secapWelcomeOpen = true;
  modal(
    'Bem-vindo ao ConectaSECAP',
    '<div class="tutorial-welcome"><span class="eyebrow">PRIMEIRO ACESSO</span><h3>Fazer tutorial?</h3><p>Conheça as principais áreas do sistema em uma sequência rápida. Você pode avançar no seu ritmo ou entrar diretamente no portal.</p></div>',
    '<button class="btn" type="button" onclick="skipSECAPTutorial()">Não, ir ao sistema</button><button class="btn primary" type="button" onclick="acceptSECAPTutorial()">Sim, fazer tutorial</button>'
  );
}

function skipSECAPTutorial() {
  void saveSECAPTutorialChoice('skipped');
  secapWelcomeOpen = false;
  closeModal();
}

function acceptSECAPTutorial() {
  void saveSECAPTutorialChoice('accepted');
  secapWelcomeOpen = false;
  startSECAPTutorial();
}

function secapCanOpenTutorialArea(id) {
  if (['profile', 'notes'].includes(id)) return true;
  if (id === 'bi') return canSeeBI();
  if (id === 'admin') return isSysAdmin();
  return isSysAdmin() || !!me()?.tabs?.includes(id);
}

function secapTutorialSteps() {
  const areas = [
    {
      id: 'dashboard',
      title: 'Visão geral',
      description: 'Consulte os resumos e indicadores dos projetos e obras que estão disponíveis para o seu perfil.',
    },
    {
      id: 'projects',
      title: 'Projetos',
      description: 'Acesse seus projetos e consulte as informações e obras de cada um, conforme as permissões da sua conta.',
    },
    {
      id: 'kanban',
      title: 'Acompanhamento',
      description: 'Visualize as obras por etapa nos quadros de acompanhamento e acompanhe o andamento do trabalho.',
    },
    {
      id: 'bi',
      title: 'BI/Painéis',
      description: 'Explore indicadores e gráficos dos projetos liberados para você. As opções de edição dependem da permissão do seu perfil.',
    },
    {
      id: 'calendar',
      title: 'Calendário',
      description: 'Consulte prazos e compromissos apresentados na agenda do sistema.',
    },
    {
      id: 'terms',
      title: 'Termos de compromisso',
      description: 'Acesse os termos de compromisso disponíveis no portal.',
    },
    {
      id: 'notes',
      title: 'Minhas anotações',
      description: 'Use esta área para consultar e organizar suas anotações pessoais.',
    },
    {
      id: 'profile',
      title: 'Meu perfil',
      description: 'Confira seus dados de perfil e personalize o avatar exibido no portal.',
    },
    {
      id: 'admin',
      title: 'Administração',
      description: 'Administradores encontram aqui as ferramentas de gestão e configuração do sistema.',
    },
  ];
  return [
    {
      id: 'welcome',
      title: 'Como usar o tutorial',
      description: 'As próximas etapas apresentam as áreas principais do ConectaSECAP disponíveis para o seu perfil. Use “Prosseguir” para avançar e “Voltar” para rever uma etapa.',
    },
    ...areas.filter((area) => secapCanOpenTutorialArea(area.id)),
  ];
}

function startSECAPTutorial() {
  if (!me()) return;
  if (!secapTutorialChoice()) void saveSECAPTutorialChoice('reopened');
  secapWelcomeOpen = false;
  secapTutorialStep = 0;
  renderSECAPTutorialStep();
}

function renderSECAPTutorialStep() {
  const steps = secapTutorialSteps();
  const index = Math.min(secapTutorialStep, steps.length - 1);
  const step = steps[index];
  const progress = Math.round(((index + 1) / steps.length) * 100);
  const last = index === steps.length - 1;
  const footer = `${index ? '<button class="btn" type="button" onclick="previousSECAPTutorialStep()">Voltar</button>' : '<button class="btn" type="button" onclick="endSECAPTutorial()">Encerrar tutorial</button>'}<span class="tutorial-step-count">Etapa ${index + 1} de ${steps.length}</span><button class="btn primary" type="button" onclick="${last ? 'endSECAPTutorial()' : 'nextSECAPTutorialStep()'}">${last ? 'Concluir' : 'Prosseguir'}</button>`;
  modal(
    'Tutorial do ConectaSECAP',
    `<div class="tutorial-content"><div class="tutorial-progress" role="progressbar" aria-label="Progresso do tutorial" aria-valuemin="1" aria-valuemax="${steps.length}" aria-valuenow="${index + 1}"><span style="width:${progress}%"></span></div><span class="eyebrow">ETAPA ${index + 1} DE ${steps.length}</span><h3>${esc(step.title)}</h3><p>${esc(step.description)}</p></div>`,
    footer
  );
}

function nextSECAPTutorialStep() {
  secapTutorialStep = Math.min(secapTutorialStep + 1, secapTutorialSteps().length - 1);
  renderSECAPTutorialStep();
}

function previousSECAPTutorialStep() {
  secapTutorialStep = Math.max(secapTutorialStep - 1, 0);
  renderSECAPTutorialStep();
}

function endSECAPTutorial() {
  void saveSECAPTutorialChoice('completed');
  secapWelcomeOpen = false;
  closeModal();
}

maybeShowSECAPWelcome();
