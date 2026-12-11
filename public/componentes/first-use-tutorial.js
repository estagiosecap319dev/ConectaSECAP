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
  return areas.filter((area) => secapCanOpenTutorialArea(area.id));
}

function startSECAPTutorial() {
  if (!me()) return;
  if (!secapTutorialChoice()) void saveSECAPTutorialChoice('reopened');
  secapWelcomeOpen = false;
  secapTutorialStep = 0;
  closeModal();
  renderSECAPTutorialStep();
}

function renderSECAPTutorialStep() {
  const steps = secapTutorialSteps();
  if (!steps.length) return endSECAPTutorial();
  const index = Math.max(0, Math.min(secapTutorialStep, steps.length - 1));
  secapTutorialStep = index;
  const step = steps[index];
  const progress = Math.round(((index + 1) / steps.length) * 100);
  const last = index === steps.length - 1;
  window.removeEventListener('resize', positionSECAPTour);
  document.removeEventListener('scroll', positionSECAPTour, true);
  document.removeEventListener('keydown', secapTourKeydown);
  go(step.id);
  if (window.matchMedia('(max-width: 720px)').matches)
    document.getElementById('sidebar')?.classList.add('open');
  let root = document.getElementById('secapTourRoot');
  if (!root) {
    root = document.createElement('div');
    root.id = 'secapTourRoot';
    document.body.appendChild(root);
  }
  root.innerHTML = `<div class="secap-tour-scrim" aria-hidden="true"></div><div class="secap-tour-spotlight" aria-hidden="true"></div><section class="secap-tour-card" role="dialog" aria-modal="true" aria-labelledby="secapTourTitle" aria-describedby="secapTourDescription"><div class="secap-tour-progress" role="progressbar" aria-label="Progresso do tutorial" aria-valuemin="1" aria-valuemax="${steps.length}" aria-valuenow="${index + 1}"><span style="width:${progress}%"></span></div><span class="eyebrow">CONHEÇA O SISTEMA · ${index + 1} DE ${steps.length}</span><h2 id="secapTourTitle">${esc(step.title)}</h2><p id="secapTourDescription">${esc(step.description)}</p><div class="secap-tour-actions">${index ? '<button class="btn" type="button" onclick="previousSECAPTutorialStep()">Voltar</button>' : '<button class="btn" type="button" onclick="endSECAPTutorial()">Encerrar</button>'}<button class="btn primary" type="button" onclick="${last ? 'endSECAPTutorial()' : 'nextSECAPTutorialStep()'}">${last ? 'Concluir' : 'Prosseguir'}</button></div></section>`;
  positionSECAPTour();
  requestAnimationFrame(() => root.querySelector('.secap-tour-actions button:last-child')?.focus());
  window.addEventListener('resize', positionSECAPTour);
  document.addEventListener('scroll', positionSECAPTour, true);
  document.addEventListener('keydown', secapTourKeydown);
}

function positionSECAPTour() {
  const root = document.getElementById('secapTourRoot');
  const step = secapTutorialSteps()[secapTutorialStep];
  if (!root || !step) return;
  const target = document.querySelector(`[data-tutorial-target="${step.id}"]`);
  const spotlight = root.querySelector('.secap-tour-spotlight');
  const card = root.querySelector('.secap-tour-card');
  if (!target || !spotlight || !card) return;
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rect = target.getBoundingClientRect();
  const pad = 5;
  spotlight.style.left = `${Math.max(4, rect.left - pad)}px`;
  spotlight.style.top = `${Math.max(4, rect.top - pad)}px`;
  spotlight.style.width = `${rect.width + pad * 2}px`;
  spotlight.style.height = `${rect.height + pad * 2}px`;
  const cardRect = card.getBoundingClientRect();
  const gap = 16;
  let left;
  let top;
  let placement;
  if (window.innerWidth > 760 && rect.right + cardRect.width + gap < window.innerWidth - 12) {
    placement = 'right';
    left = rect.right + gap;
    top = Math.max(12, Math.min(rect.top - 18, window.innerHeight - cardRect.height - 12));
  } else {
    left = Math.max(12, Math.min(rect.left + rect.width / 2 - cardRect.width / 2, window.innerWidth - cardRect.width - 12));
    if (rect.bottom + cardRect.height + 28 < window.innerHeight) {
      placement = 'bottom';
      top = rect.bottom + 20;
    } else {
      placement = 'top';
      top = Math.max(12, rect.top - cardRect.height - 20);
    }
  }
  card.dataset.placement = placement;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  card.style.setProperty('--tour-arrow-x', `${Math.max(16, Math.min(rect.left + rect.width / 2 - left, cardRect.width - 16))}px`);
  card.style.setProperty('--tour-arrow-y', `${Math.max(16, Math.min(rect.top + rect.height / 2 - top, cardRect.height - 16))}px`);
}

function secapTourKeydown(event) {
  if (event.key === 'Escape') endSECAPTutorial();
  else if (event.key === 'ArrowRight') nextSECAPTutorialStep();
  else if (event.key === 'ArrowLeft') previousSECAPTutorialStep();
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
  document.getElementById('secapTourRoot')?.remove();
  window.removeEventListener('resize', positionSECAPTour);
  document.removeEventListener('scroll', positionSECAPTour, true);
  document.removeEventListener('keydown', secapTourKeydown);
  if (window.matchMedia('(max-width: 720px)').matches)
    document.getElementById('sidebar')?.classList.remove('open');
}

maybeShowSECAPWelcome();
