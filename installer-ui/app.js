(() => {
  'use strict';

  const ORDER = ['welcome', 'license', 'path', 'language', 'options', 'progress', 'finish'];
  let PER_USER_PATH = String.raw`C:\Users\你\AppData\Local\Programs\SKYEditor`;
  let ALL_USERS_PATH = String.raw`C:\Program Files\SKYEditor`;
  const params = new URLSearchParams(window.location.search);
  window.SKY_INSTALLER_VERSION = params.get('displayVersion') || `Distant ${params.get('version') || '1.0.0'} 内测版`;
  const i18n = window.SKY_INSTALLER_I18N;
  const editorLanguages = window.SKY_EDITOR_LANGUAGES || [];

  if (params.get('static') === '1') {
    document.body.classList.add('is-static');
  }

  const windowShell = document.getElementById('installerWindow');
  const pages = [...document.querySelectorAll('.page')];
  const steps = [...document.querySelectorAll('.step')];
  const previewButtons = [...document.querySelectorAll('[data-preview]')];
  const installPath = document.getElementById('installPath');
  const perUser = document.getElementById('perUser');
  const permissionHint = document.getElementById('permissionHint');
  const browseBtn = document.getElementById('browseBtn');
  const licenseAgree = document.getElementById('licenseAgree');
  const licenseNext = document.getElementById('licenseNext');
  const editorLanguage = document.getElementById('editorLanguage');
  const editorLanguageHint = document.getElementById('editorLanguageHint');
  const installBtn = document.getElementById('installBtn');
  const progressStatus = document.getElementById('progressStatus');
  const progressPercent = document.getElementById('progressPercent');
  const progressBar = document.getElementById('progressBar');
  const progressFill = document.getElementById('progressFill');
  const stageItems = [...document.querySelectorAll('.stage-item')];
  const installLog = document.getElementById('installLog');
  const finishPath = document.getElementById('finishPath');
  const finishLaunch = document.getElementById('finishLaunch');
  const optLaunch = document.getElementById('optLaunch');
  const toast = document.getElementById('toast');
  const closeModal = document.getElementById('closeModal');
  const gateModal = document.getElementById('gateModal');
  const termsFrame = document.querySelector('.license-frame');
  const api = window.installerAPI;
  const TAB_PAGES = new Set(['welcome', 'license', 'path', 'language', 'options']);

  const systemLocaleInput = [
    params.get('systemLocale') || '',
    params.get('systemLanguages') || '',
    navigator.language || '',
    ...(navigator.languages || [])
  ].filter(Boolean);

  const state = {
    page: 'welcome',
    locale: i18n ? i18n.detectLocale(systemLocaleInput) : 'zh-CN',
    visited: new Set(['welcome']),
    installPath: installPath.value,
    editorLanguage: 'system',
    progress: 0,
    installing: false,
    preparing: false,
    pathEdited: false,
    installToken: 0,
    timer: null,
    toastTimer: null
  };

  const t = (key, values) => i18n.translate(state.locale, key, values);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const previewProgress = Number(params.get('progress'));
  if (Number.isFinite(previewProgress)) {
    state.progress = clamp(previewProgress, 0, 100);
  }

  function setPage(page, options = {}) {
    if (!ORDER.includes(page)) {
      return;
    }

    state.page = page;
    state.visited.add(page);
    windowShell.dataset.page = page;

    pages.forEach((section) => {
      section.classList.toggle('is-active', section.dataset.page === page);
    });

    const currentIndex = ORDER.indexOf(page);
    steps.forEach((step, index) => {
      step.classList.toggle('is-active', index === currentIndex);
      step.classList.toggle('is-done', index < currentIndex);
      if (index === currentIndex) {
        step.setAttribute('aria-current', 'step');
      } else {
        step.removeAttribute('aria-current');
      }
    });
    updateStepAccess();

    previewButtons.forEach((button) => {
      button.classList.toggle('is-active', button.dataset.preview === page);
    });

    if (page === 'progress' && !state.installing) {
      updateProgress(state.progress);
    }

    if (page === 'finish') {
      state.progress = 100;
      updateProgress(100);
      finishPath.textContent = state.installPath;
      animateFinish();
    }

    if (options.updateHash !== false) {
      history.replaceState(null, '', '#' + page);
    }

    if (options.focus !== false) {
      const primary = document.querySelector(`.page[data-page="${page}"] .btn-primary`);
      if (primary && !primary.disabled) {
        requestAnimationFrame(() => primary.focus({ preventScroll: true }));
      }
    }
  }

  function updateStepAccess() {
    const locked = state.page === 'progress' || state.page === 'finish';
    steps.forEach((step) => {
      const target = step.dataset.step;
      const navigable = TAB_PAGES.has(target) && state.visited.has(target);
      step.disabled = locked || !navigable;
      step.setAttribute('aria-disabled', String(step.disabled));
      if (step.disabled) {
        step.title = locked
          ? (state.page === 'finish' ? t('toast.tabLockedFinish') : t('toast.tabLockedProgress'))
          : t('toast.visitFirst');
      } else {
        step.removeAttribute('title');
      }
    });
  }

  function navigateToStep(page) {
    if (!TAB_PAGES.has(page)) {
      return false;
    }
    if (state.page === 'progress' || state.page === 'finish') {
      showToast(state.page === 'finish' ? t('toast.completeNoSwitch') : t('toast.tabLockedProgress'));
      return false;
    }
    if (!state.visited.has(page)) {
      showToast(t('toast.visitFirst'));
      return false;
    }
    if (page === state.page) {
      return true;
    }
    setPage(page, { focus: false });
    return true;
  }

  const STAGE_MAP = {
    prepare: {index: -1, status: 'progress.preparing', log: 'progress.logTarget'},
    extract: {index: 0, status: 'progress.extracting', log: 'progress.logWriting'},
    shortcut: {index: 1, status: 'progress.shortcuts', log: 'progress.logShortcuts'},
    assoc: {index: 2, status: 'progress.register', log: 'progress.logAssoc'},
    uninstall: {index: 3, status: 'progress.uninstall', log: 'progress.logUninstall'},
    finishing: {index: 3, status: 'progress.finishing', log: 'progress.logFinishing'},
    done: {index: 4, status: 'progress.done', log: 'progress.logDone'}
  };

  function updateProgress(progress, stage) {
    const value = clamp(Math.round(progress), 0, 100);
    state.progress = value;

    progressPercent.textContent = value + '%';
    progressFill.style.width = value + '%';
    progressBar.setAttribute('aria-valuenow', String(value));

    const doneAt = [38, 58, 74, 90, 100];
    const stageInfo = stage ? STAGE_MAP[stage] : null;
    const activeIndex = value >= 100
      ? -1
      : (stageInfo ? stageInfo.index : doneAt.findIndex((threshold) => value < threshold));

    stageItems.forEach((item, index) => {
      const isDone = value >= 100 || (activeIndex >= 0 && index < activeIndex);
      item.classList.toggle('is-done', isDone);
      item.classList.toggle('is-active', index === activeIndex && value < 100);
    });

    let statusKey = 'progress.preparing';
    let logKey = 'progress.logTarget';

    if (stageInfo) {
      statusKey = stageInfo.status;
      logKey = stageInfo.log;
    } else if (value >= 2 && value < 38) {
      statusKey = 'progress.extracting';
      logKey = 'progress.logWriting';
    } else if (value >= 38 && value < 58) {
      statusKey = 'progress.shortcuts';
      logKey = 'progress.logShortcuts';
    } else if (value >= 58 && value < 74) {
      statusKey = 'progress.register';
      logKey = 'progress.logAssoc';
    } else if (value >= 74 && value < 90) {
      statusKey = 'progress.uninstall';
      logKey = 'progress.logUninstall';
    } else if (value >= 90 && value < 100) {
      statusKey = 'progress.finishing';
      logKey = 'progress.logFinishing';
    } else if (value >= 100) {
      statusKey = 'progress.done';
      logKey = 'progress.logDone';
    }

    progressStatus.textContent = t(statusKey);
    const log = t(logKey, {path: state.installPath});
    installLog.textContent = log;
    installLog.title = log;
  }

  function animateFinish() {
    const mark = document.querySelector('.finish-mark');
    if (!mark) {
      return;
    }
    mark.classList.remove('is-animating');
    void mark.offsetWidth;
    mark.classList.add('is-animating');
  }

  function showToast(message) {
    clearTimeout(state.toastTimer);
    toast.textContent = message;
    toast.classList.add('is-visible');
    state.toastTimer = setTimeout(() => {
      toast.classList.remove('is-visible');
    }, 2600);
  }

  function stopInstall() {
    state.installToken += 1;
    clearTimeout(state.timer);
    state.timer = null;
    state.installing = false;
  }

  async function startInstall() {
    if (state.installing || state.preparing) {
      return;
    }

    if (!licenseAgree.checked) {
      openLicenseGate();
      return;
    }

    const targetPath = installPath.value.trim() || PER_USER_PATH;

    stopInstall();
    const token = state.installToken;
    state.preparing = true;
    installBtn.disabled = true;

    try {
      if (api && typeof api.ensureDirectory === 'function') {
        const result = await api.ensureDirectory(targetPath);
        if (token !== state.installToken) {
          return;
        }
        if (!result || result.ok !== true) {
          showToast(t('toast.createDirFailed'));
          return;
        }
        if (result.created) {
          showToast(t('toast.dirCreated', {path: targetPath}));
        }
      }

      if (!licenseAgree.checked) {
        openLicenseGate();
        return;
      }

      if (!api || typeof api.install !== 'function') {
        showToast(t('toast.createDirFailed'));
        return;
      }

      state.installPath = targetPath;
      installPath.value = targetPath;
      finishPath.textContent = targetPath;
      finishLaunch.checked = optLaunch.checked;

      state.installing = true;
      state.progress = 0;
      setPage('progress', {focus: false});
      updateProgress(0, 'prepare');

      const result = await api.install({
        targetPath,
        perUser: perUser.checked,
        desktopShortcut: document.getElementById('optDesktop').checked,
        startMenu: document.getElementById('optStartMenu').checked,
        associations: document.getElementById('optAssoc').checked,
        launch: optLaunch.checked,
        editorLanguage: state.editorLanguage,
        installerLocale: state.locale
      });

      if (token !== state.installToken) {
        return;
      }

      state.installing = false;

      if (!result || result.ok !== true) {
        showToast((result && result.error) || t('toast.createDirFailed'));
        setPage('options', {focus: false});
        return;
      }

      updateProgress(100, 'done');
      setTimeout(() => {
        if (token === state.installToken) {
          setPage('finish');
        }
      }, 620);
    } catch (error) {
      state.installing = false;
      showToast(t('toast.createDirFailed'));
      setPage('options', {focus: false});
    } finally {
      state.preparing = false;
      installBtn.disabled = false;
    }
  }

  function resetPrototype() {
    stopInstall();
    state.preparing = false;
    state.progress = 0;
    state.installPath = PER_USER_PATH;
    state.visited = new Set(['welcome']);
    state.editorLanguage = 'system';
    installPath.value = PER_USER_PATH;
    perUser.checked = true;
    licenseAgree.checked = false;
    updateLicenseState();
    document.getElementById('optDesktop').checked = true;
    document.getElementById('optStartMenu').checked = true;
    document.getElementById('optAssoc').checked = true;
    optLaunch.checked = true;
    finishLaunch.checked = true;
    finishPath.textContent = PER_USER_PATH;
    editorLanguage.value = 'system';
    updateEditorLanguageHint();
    closeModal.hidden = true;
    gateModal.hidden = true;
    installBtn.disabled = false;
    updatePermissionState();
    updateProgress(0);
    setPage('welcome', { focus: false });
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function openLicenseGate() {
    closeModal.hidden = true;
    gateModal.hidden = false;
    const primary = gateModal.querySelector('[data-action="go-license"]');
    if (primary) {
      requestAnimationFrame(() => primary.focus({ preventScroll: true }));
    }
  }

  function dismissLicenseGate() {
    gateModal.hidden = true;
  }

  function goToLicenseFromGate() {
    gateModal.hidden = true;
    setPage('license', { focus: false });
    requestAnimationFrame(() => licenseAgree.focus({ preventScroll: true }));
  }

  function openCloseDialog() {
    closeModal.hidden = false;
    const dismiss = closeModal.querySelector('[data-action="dismiss"]');
    if (dismiss) {
      requestAnimationFrame(() => dismiss.focus({ preventScroll: true }));
    }
  }

  function dismissCloseDialog() {
    closeModal.hidden = true;
  }

  function confirmClose() {
    closeModal.hidden = true;
    if (api && typeof api.close === 'function') {
      api.close();
      return;
    }
    stopInstall();
    showToast(t('toast.installCanceled'));
    setTimeout(() => setPage('welcome', { focus: false }), 220);
  }

  function updatePermissionState() {
    permissionHint.textContent = perUser.checked
      ? t('path.currentUser')
      : t('path.allUsers');

    if (installPath.value === PER_USER_PATH || installPath.value === ALL_USERS_PATH) {
      installPath.value = perUser.checked ? PER_USER_PATH : ALL_USERS_PATH;
      state.installPath = installPath.value;
      finishPath.textContent = state.installPath;
    }
  }

  function updateLicenseState() {
    licenseNext.disabled = !licenseAgree.checked;
  }

  function renderEditorLanguageOptions() {
    const current = state.editorLanguage || 'system';
    const fragment = document.createDocumentFragment();

    const systemOption = document.createElement('option');
    systemOption.value = 'system';
    systemOption.textContent = i18n.editorLanguageLabel(state.locale, 'system');
    fragment.append(systemOption);

    editorLanguages.forEach((language) => {
      const option = document.createElement('option');
      option.value = language.code;
      option.textContent = language.name;
      fragment.append(option);
    });

    editorLanguage.replaceChildren(fragment);
    editorLanguage.value = editorLanguages.some((language) => language.code === current)
      ? current
      : 'system';
    state.editorLanguage = editorLanguage.value;
    updateEditorLanguageHint();
  }

  function updateEditorLanguageHint() {
    if (!editorLanguageHint) {
      return;
    }
    if (state.editorLanguage === 'system') {
      editorLanguageHint.textContent = t('language.systemHint');
    } else {
      const selected = editorLanguages.find((language) => language.code === state.editorLanguage);
      editorLanguageHint.textContent = t('language.selectedHint', {
        language: selected ? selected.name : state.editorLanguage
      });
    }
    windowShell.dataset.editorLanguage = state.editorLanguage;
  }

  function setTermsLanguage(locale) {
    const termsLang = locale === 'en' ? 'en' : (locale === 'zh-TW' ? 'zh-tw' : 'zh-cn');
    if (termsFrame) {
      const nextSrc = `assets/skyeditor-terms.html?lang=${termsLang}`;
      if (termsFrame.getAttribute('src') !== nextSrc) {
        termsFrame.setAttribute('src', nextSrc);
      }
      termsFrame.title = t('license.frameTitle');
    }
  }

  function applyLocale(locale) {
    state.locale = locale;
    document.documentElement.lang = locale;
    document.documentElement.dataset.installerLocale = locale;
    windowShell.dataset.installerLocale = locale;
    windowShell.dataset.systemLocale = systemLocaleInput[0] || '';
    document.title = t('app.title');

    document.querySelectorAll('[data-i18n]').forEach((element) => {
      element.textContent = t(element.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((element) => {
      element.setAttribute('aria-label', t(element.dataset.i18nAria));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((element) => {
      element.setAttribute('title', t(element.dataset.i18nTitle));
    });

    updatePermissionState();
    renderEditorLanguageOptions();
    setTermsLanguage(locale);
    updateProgress(state.progress);
    updateStepAccess();
  }

  function handleAction(action) {
    switch (action) {
      case 'minimize':
        if (api && typeof api.minimize === 'function') {
          api.minimize();
        } else {
          showToast(t('toast.minimize'));
        }
        break;
      case 'close':
        openCloseDialog();
        break;
      case 'dismiss':
        dismissCloseDialog();
        break;
      case 'confirm-close':
        confirmClose();
        break;
      case 'dismiss-gate':
        dismissLicenseGate();
        break;
      case 'go-license':
        goToLicenseFromGate();
        break;
      case 'open-folder':
        if (api && typeof api.openFolder === 'function') {
          api.openFolder(state.installPath);
        } else {
          showToast(t('toast.openFolder'));
        }
        break;
      case 'finish':
        if (finishLaunch.checked) {
          showToast(t('toast.finishLaunch'));
        } else {
          showToast(t('toast.finish'));
        }
        if (api && typeof api.finish === 'function') {
          api.finish({
            launch: finishLaunch.checked,
            editorLanguage: state.editorLanguage,
            installerLocale: state.locale,
            systemLocale: windowShell.dataset.systemLocale
          });
        }
        break;
      default:
        break;
    }
  }

  document.addEventListener('click', (event) => {
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) {
      handleAction(actionButton.dataset.action);
      return;
    }

    const stepButton = event.target.closest('.step[data-step]');
    if (stepButton) {
      navigateToStep(stepButton.dataset.step);
      return;
    }

    const nextButton = event.target.closest('[data-next]');
    if (nextButton) {
      setPage(nextButton.dataset.next);
      return;
    }

    const backButton = event.target.closest('[data-back]');
    if (backButton) {
      setPage(backButton.dataset.back);
      return;
    }
  });

  browseBtn.addEventListener('click', async () => {
    if (!api || typeof api.chooseDirectory !== 'function') {
      showToast(t('toast.browse'));
      return;
    }
    try {
      const result = await api.chooseDirectory(installPath.value.trim());
      if (!result || result.ok !== true || !result.path) {
        return;
      }
      installPath.value = result.path;
      state.installPath = result.path;
      state.pathEdited = true;
      finishPath.textContent = result.path;
    } catch (error) {
      showToast(t('toast.browse'));
    }
  });

  installPath.addEventListener('input', () => {
    state.installPath = installPath.value;
    state.pathEdited = true;
    finishPath.textContent = state.installPath;
  });

  perUser.addEventListener('change', updatePermissionState);
  licenseAgree.addEventListener('change', updateLicenseState);

  editorLanguage.addEventListener('change', () => {
    state.editorLanguage = editorLanguage.value;
    updateEditorLanguageHint();
  });

  optLaunch.addEventListener('change', () => {
    finishLaunch.checked = optLaunch.checked;
  });

  installBtn.addEventListener('click', startInstall);

  closeModal.addEventListener('click', (event) => {
    if (event.target === closeModal) {
      dismissCloseDialog();
    }
  });

  gateModal.addEventListener('click', (event) => {
    if (event.target === gateModal) {
      dismissLicenseGate();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!gateModal.hidden) {
        dismissLicenseGate();
        return;
      }
      if (!closeModal.hidden) {
        dismissCloseDialog();
        return;
      }
    }

    if (!gateModal.hidden || !closeModal.hidden) {
      return;
    }

    if (event.target instanceof Element && event.target.closest('input, textarea, select')) {
      return;
    }

    const index = Number(event.key) - 1;
    if (index >= 0 && index < ORDER.length) {
      navigateToStep(ORDER[index]);
    }

    if (event.key === 'r' || event.key === 'R') {
      if (state.page === 'progress' || state.page === 'finish') {
        showToast(state.page === 'finish' ? t('toast.finishNoReset') : t('toast.progressNoReset'));
        return;
      }
      resetPrototype();
    }
  });

  if (params.get('bare') === '1') {
    document.body.classList.add('is-bare');
  }

  if (api && typeof api.onProgress === 'function') {
    api.onProgress((payload) => {
      if (!payload || !state.installing) {
        return;
      }
      if (typeof payload.percent === 'number') {
        updateProgress(payload.percent, payload.stage);
      }
    });
  }

  applyLocale(state.locale);

  (async () => {
    if (!api || typeof api.getEnvironment !== 'function') {
      return;
    }
    try {
      const environment = await api.getEnvironment();
      if (!environment) {
        return;
      }
      if (environment.perUserPath) {
        PER_USER_PATH = environment.perUserPath;
      }
      if (environment.allUsersPath) {
        ALL_USERS_PATH = environment.allUsersPath;
      }
      if (!state.pathEdited) {
        installPath.value = PER_USER_PATH;
        state.installPath = installPath.value;
        finishPath.textContent = state.installPath;
        updatePermissionState();
      }
    } catch (error) {
      // keep the placeholder default
    }
  })();

  const initialPage = params.get('page') || location.hash.replace('#', '');
  if (ORDER.includes(initialPage)) {
    setPage(initialPage, { focus: false, updateHash: false });
  } else {
    setPage('welcome', { focus: false, updateHash: false });
  }

  updateProgress(state.progress);
  updateLicenseState();
  setTermsLanguage(state.locale);
  finishPath.textContent = state.installPath;

  if (params.get('static') !== '1' && (location.protocol === 'http:' || location.protocol === 'https:')) {
    const source = new EventSource('/__livereload');
    source.onmessage = () => location.reload();
  }
})();
