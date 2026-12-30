(function () {
  'use strict';

  const messages = {
    'zh-CN': {
      'app.title': 'SKYEditor 安装程序',
      'common.steps': '安装步骤',
      'common.minimize': '最小化',
      'common.close': '关闭',
      'common.back': '上一步',
      'common.continue': '继续',
      'tabs.welcome': '首页',
      'tabs.license': '协议',
      'tabs.path': '位置',
      'tabs.language': '语言',
      'tabs.options': '选项',
      'tabs.progress': '安装',
      'tabs.finish': '完成',
      'home.meta': '{version}',
      'home.install': '安装',
      'home.cancel': '取消',
      'license.eyebrow': '用户协议',
      'license.title': '阅读并同意条款',
      'license.lede': '安装前，请阅读并同意 SKYEditor 用户协议。协议会以当前安装器语言显示。',
      'license.doc': 'SKYEditor 用户协议',
      'license.frameTitle': 'SKYEditor 用户协议',
      'license.agree': '我已阅读并同意《SKYEditor 用户协议》',
      'license.minor': '未满 18 岁，请由父母或监护人代为阅读并同意。',
      'path.eyebrow': '安装位置',
      'path.title': '选择安装位置',
      'path.lede': '默认安装到 E:\\SKYEditor，也可以点「浏览」换成其他位置。安装不需要管理员权限。',
      'path.label': '安装目录',
      'path.browse': '浏览',
      'path.currentUser': '当前用户安装，不需要管理员权限',
      'path.allUsers': '为所有用户安装，需要管理员权限',
      'path.currentTitle': '为当前用户安装',
      'path.currentDesc': '只写入所选安装目录，卸载时也只影响当前用户。',
      'language.eyebrow': '编辑器语言',
      'language.title': '选择编辑器的默认语言',
      'language.lede': '安装完成后，SKYEditor 会使用这个语言。之后也可以在编辑器设置中更改。',
      'language.cardTitle': 'SKYEditor 默认语言',
      'language.cardDesc': '安装完成后，编辑器会使用这个语言。',
      'language.label': '默认语言',
      'language.selectAria': '选择编辑器的默认语言',
      'language.systemDefault': '系统默认',
      'language.systemDefaultWith': '系统默认（{language}）',
      'language.systemHint': '“系统默认”会跟随安装后的系统语言；安装器界面语言不会改变这个选择。',
      'language.selectedHint': '编辑器将使用{language}；之后可以在设置中更改。',
      'options.eyebrow': '安装选项',
      'options.title': '安装选项',
      'options.lede': '选择安装完成后要创建的内容，安装后也可以重新设置。',
      'options.desktop': '桌面快捷方式',
      'options.desktopDesc': '在桌面放一个 SKYEditor 图标。',
      'options.startMenu': '开始菜单快捷方式',
      'options.startMenuDesc': '在开始菜单中创建 SKYEditor 文件夹。',
      'options.assoc': '关联 .sb3 .star .rj .rj2 .ocb 文件',
      'options.assocDesc': '双击这些文件时使用 SKYEditor 打开。',
      'options.launch': '安装完成后启动',
      'options.launchDesc': '安装完成后自动打开 SKYEditor。',
      'options.summaryLead': '将安装 ',
      'options.summaryVersion': 'SKYEditor {version}',
      'options.summaryParts': '编辑器 + 运行时 + 插件',
      'progress.eyebrow': '正在安装',
      'progress.title': '正在安装 SKYEditor',
      'progress.preparing': '正在准备安装…',
      'progress.extracting': '正在解压应用程序文件…',
      'progress.shortcuts': '正在创建快捷方式…',
      'progress.register': '正在注册文件关联…',
      'progress.uninstall': '正在写入卸载信息…',
      'progress.finishing': '正在完成安装…',
      'progress.done': '安装完成',
      'progress.stageExtract': '解压文件',
      'progress.stageShortcut': '创建快捷方式',
      'progress.stageAssoc': '注册关联',
      'progress.stageUninstall': '写入卸载信息',
      'progress.stageDone': '完成',
      'progress.logTarget': '目标目录：{path}',
      'progress.logWriting': '正在写入：{path}',
      'progress.logShortcuts': '创建快捷方式：桌面、开始菜单',
      'progress.logAssoc': '注册 .sb3 / .star / .rj / .rj2 / .ocb 文件关联',
      'progress.logUninstall': '写入卸载信息与安装记录',
      'progress.logFinishing': '安装完成，正在收尾…',
      'progress.logDone': 'SKYEditor 已安装，可以启动。',
      'finish.eyebrow': '安装完成',
      'finish.title': 'SKYEditor 已准备好',
      'finish.lede': '编辑器、运行时和插件已经安装到这台电脑。',
      'finish.launch': '立即启动 SKYEditor',
      'finish.launchDesc': '打开编辑器并进入首页。',
      'finish.button': '完成',
      'finish.openFolder': '打开安装目录',
      'close.title': '退出安装？',
      'close.body': '安装尚未完成，退出后不会保留当前进度。',
      'close.stay': '继续安装',
      'close.exit': '退出',
      'gate.title': '尚未同意用户协议',
      'gate.body': '安装前需要先阅读并同意《SKYEditor 用户协议》。你可以返回协议页完成勾选，或取消本次安装。',
      'gate.cancel': '取消',
      'gate.back': '返回协议',
      'toast.tabLockedProgress': '安装过程中不能切换步骤。',
      'toast.tabLockedFinish': '安装完成后不能切换步骤。',
      'toast.completeNoSwitch': '安装已完成，不能切换步骤。',
      'toast.progressNoReset': '安装过程中不能重置安装器。',
      'toast.finishNoReset': '安装已完成，不能重置安装器。',
      'toast.visitFirst': '请先完成前面的步骤。',
      'toast.dirCreated': '已自动创建安装目录：{path}',
      'toast.dirSimulated': '原型：正式版会自动创建不存在的安装目录。',
      'toast.createDirFailed': '无法创建安装目录。',
      'toast.browse': '原型：正式版会打开 Windows 文件夹选择器。',
      'toast.minimize': '原型：正式版会最小化安装器窗口。',
      'toast.openFolder': '原型：正式版会打开安装目录。',
      'toast.finishLaunch': '原型：安装完成，将启动 SKYEditor。',
      'toast.finish': '原型：安装完成。',
      'toast.installCanceled': '原型：安装已取消。'
    },

    'zh-TW': {
      'app.title': 'SKYEditor 安裝程式',
      'common.steps': '安裝步驟',
      'common.minimize': '最小化',
      'common.close': '關閉',
      'common.back': '上一步',
      'common.continue': '繼續',
      'tabs.welcome': '首頁',
      'tabs.license': '協議',
      'tabs.path': '位置',
      'tabs.language': '語言',
      'tabs.options': '選項',
      'tabs.progress': '安裝',
      'tabs.finish': '完成',
      'home.meta': '{version}',
      'home.install': '安裝',
      'home.cancel': '取消',
      'license.eyebrow': '使用者條款',
      'license.title': '閱讀並同意條款',
      'license.lede': '安裝前，請閱讀並同意 SKYEditor 使用者條款。條款會以目前安裝程式語言顯示。',
      'license.doc': 'SKYEditor 使用者條款',
      'license.frameTitle': 'SKYEditor 使用者條款',
      'license.agree': '我已閱讀並同意《SKYEditor 使用者條款》',
      'license.minor': '未滿 18 歲，請由父母或監護人代為閱讀並同意。',
      'path.eyebrow': '安裝位置',
      'path.title': '選擇安裝位置',
      'path.lede': '預設安裝到 E:\\SKYEditor，也可以按「瀏覽」改選其他位置。安裝不需要系統管理員權限。',
      'path.label': '安裝目錄',
      'path.browse': '瀏覽',
      'path.currentUser': '目前使用者安裝，不需要系統管理員權限',
      'path.allUsers': '為所有使用者安裝，需要系統管理員權限',
      'path.currentTitle': '為目前使用者安裝',
      'path.currentDesc': '只會寫入目前帳戶的 AppData，解除安裝時也只影響目前使用者。',
      'language.eyebrow': '編輯器語言',
      'language.title': '選擇編輯器的預設語言',
      'language.lede': '安裝完成後，SKYEditor 會使用這個語言。之後也可以在編輯器設定中變更。',
      'language.cardTitle': 'SKYEditor 預設語言',
      'language.cardDesc': '安裝完成後，編輯器會使用這個語言。',
      'language.label': '預設語言',
      'language.selectAria': '選擇編輯器的預設語言',
      'language.systemDefault': '系統預設',
      'language.systemDefaultWith': '系統預設（{language}）',
      'language.systemHint': '「系統預設」會跟隨安裝後的系統語言；安裝程式介面語言不會改變這個選擇。',
      'language.selectedHint': '編輯器將使用{language}；之後可以在設定中變更。',
      'options.eyebrow': '安裝選項',
      'options.title': '安裝選項',
      'options.lede': '選擇安裝完成後要建立的內容，安裝後也可以重新設定。',
      'options.desktop': '桌面捷徑',
      'options.desktopDesc': '在桌面放置一個 SKYEditor 圖示。',
      'options.startMenu': '開始功能表捷徑',
      'options.startMenuDesc': '在開始功能表中建立 SKYEditor 資料夾。',
      'options.assoc': '關聯 .sb3 .star .rj .rj2 .ocb 檔案',
      'options.assocDesc': '按兩下這些檔案時使用 SKYEditor 開啟。',
      'options.launch': '安裝完成後啟動',
      'options.launchDesc': '安裝完成後自動開啟 SKYEditor。',
      'options.summaryLead': '將安裝 ',
      'options.summaryVersion': 'SKYEditor {version}',
      'options.summaryParts': '編輯器 + 執行階段 + 外掛',
      'progress.eyebrow': '正在安裝',
      'progress.title': '正在安裝 SKYEditor',
      'progress.preparing': '正在準備安裝…',
      'progress.extracting': '正在解壓縮應用程式檔案…',
      'progress.shortcuts': '正在建立捷徑…',
      'progress.register': '正在註冊檔案關聯…',
      'progress.uninstall': '正在寫入解除安裝資訊…',
      'progress.finishing': '正在完成安裝…',
      'progress.done': '安裝完成',
      'progress.stageExtract': '解壓縮檔案',
      'progress.stageShortcut': '建立捷徑',
      'progress.stageAssoc': '註冊關聯',
      'progress.stageUninstall': '寫入解除安裝資訊',
      'progress.stageDone': '完成',
      'progress.logTarget': '目標目錄：{path}',
      'progress.logWriting': '正在寫入：{path}',
      'progress.logShortcuts': '建立捷徑：桌面、開始功能表',
      'progress.logAssoc': '註冊 .sb3 / .star / .rj / .rj2 / .ocb 檔案關聯',
      'progress.logUninstall': '寫入解除安裝資訊與安裝記錄',
      'progress.logFinishing': '安裝完成，正在收尾…',
      'progress.logDone': 'SKYEditor 已安裝，可以啟動。',
      'finish.eyebrow': '安裝完成',
      'finish.title': 'SKYEditor 已準備就緒',
      'finish.lede': '編輯器、執行階段和外掛已安裝到這台電腦。',
      'finish.launch': '立即啟動 SKYEditor',
      'finish.launchDesc': '開啟編輯器並進入首頁。',
      'finish.button': '完成',
      'finish.openFolder': '開啟安裝目錄',
      'close.title': '結束安裝？',
      'close.body': '安裝尚未完成，結束後不會保留目前進度。',
      'close.stay': '繼續安裝',
      'close.exit': '結束',
      'gate.title': '尚未同意使用者條款',
      'gate.body': '安裝前需要先閱讀並同意《SKYEditor 使用者條款》。你可以返回協議頁完成勾選，或取消本次安裝。',
      'gate.cancel': '取消',
      'gate.back': '返回協議',
      'toast.tabLockedProgress': '安裝過程中不能切換步驟。',
      'toast.tabLockedFinish': '安裝完成後不能切換步驟。',
      'toast.completeNoSwitch': '安裝已完成，不能切換步驟。',
      'toast.progressNoReset': '安裝過程中不能重設安裝程式。',
      'toast.finishNoReset': '安裝已完成，不能重設安裝程式。',
      'toast.visitFirst': '請先完成前面的步驟。',
      'toast.dirCreated': '已自動建立安裝目錄：{path}',
      'toast.dirSimulated': '原型：正式版會自動建立不存在的安裝目錄。',
      'toast.createDirFailed': '無法建立安裝目錄。',
      'toast.browse': '原型：正式版會開啟 Windows 資料夾選擇器。',
      'toast.minimize': '原型：正式版會最小化安裝程式視窗。',
      'toast.openFolder': '原型：正式版會開啟安裝目錄。',
      'toast.finishLaunch': '原型：安裝完成，將啟動 SKYEditor。',
      'toast.finish': '原型：安裝完成。',
      'toast.installCanceled': '原型：安裝已取消。'
    },

    en: {
      'app.title': 'SKYEditor Installer',
      'common.steps': 'Installation steps',
      'common.minimize': 'Minimize',
      'common.close': 'Close',
      'common.back': 'Back',
      'common.continue': 'Continue',
      'tabs.welcome': 'Home',
      'tabs.license': 'Terms',
      'tabs.path': 'Location',
      'tabs.language': 'Language',
      'tabs.options': 'Options',
      'tabs.progress': 'Install',
      'tabs.finish': 'Finish',
      'home.meta': '{version}',
      'home.install': 'Install',
      'home.cancel': 'Cancel',
      'license.eyebrow': 'Terms of Service',
      'license.title': 'Review and accept',
      'license.lede': 'Please read and accept the SKYEditor Terms of Service before installing. The terms follow the current installer language.',
      'license.doc': 'SKYEditor Terms of Service',
      'license.frameTitle': 'SKYEditor Terms of Service',
      'license.agree': 'I have read and agree to the SKYEditor Terms of Service',
      'license.minor': 'If you are under 18, a parent or guardian must read and accept on your behalf.',
      'path.eyebrow': 'Install location',
      'path.title': 'Choose install location',
      'path.lede': 'Installs to E:\\SKYEditor by default. Use Browse to pick another location. No administrator rights required.',
      'path.label': 'Install folder',
      'path.browse': 'Browse',
      'path.currentUser': 'Current user install, no administrator rights required',
      'path.allUsers': 'All users install, administrator rights required',
      'path.currentTitle': 'Install for the current user',
      'path.currentDesc': 'Writes only to this account’s AppData; uninstalling affects only this user.',
      'language.eyebrow': 'Editor language',
      'language.title': 'Choose the editor’s default language',
      'language.lede': 'SKYEditor will use this language after installation. You can change it later in the editor settings.',
      'language.cardTitle': 'SKYEditor default language',
      'language.cardDesc': 'The editor will use this language after installation.',
      'language.label': 'Default language',
      'language.selectAria': 'Choose the editor’s default language',
      'language.systemDefault': 'System default',
      'language.systemDefaultWith': 'System default ({language})',
      'language.systemHint': 'System default follows the system language after installation. The installer UI language does not change this choice.',
      'language.selectedHint': 'The editor will use {language}. You can change it later in settings.',
      'options.eyebrow': 'Install options',
      'options.title': 'Install options',
      'options.lede': 'Choose what to create after installation. You can change these later.',
      'options.desktop': 'Desktop shortcut',
      'options.desktopDesc': 'Place a SKYEditor icon on the desktop.',
      'options.startMenu': 'Start menu shortcut',
      'options.startMenuDesc': 'Create a SKYEditor folder in the Start menu.',
      'options.assoc': 'Associate .sb3 .star .rj .rj2 .ocb files',
      'options.assocDesc': 'Open these files with SKYEditor when double-clicked.',
      'options.launch': 'Launch after installation',
      'options.launchDesc': 'Open SKYEditor automatically when installation finishes.',
      'options.summaryLead': 'Installing ',
      'options.summaryVersion': 'SKYEditor {version}',
      'options.summaryParts': 'Editor + runtime + add-ons',
      'progress.eyebrow': 'Installing',
      'progress.title': 'Installing SKYEditor',
      'progress.preparing': 'Preparing installation…',
      'progress.extracting': 'Extracting application files…',
      'progress.shortcuts': 'Creating shortcuts…',
      'progress.register': 'Registering file associations…',
      'progress.uninstall': 'Writing uninstall information…',
      'progress.finishing': 'Finishing installation…',
      'progress.done': 'Installation complete',
      'progress.stageExtract': 'Extract files',
      'progress.stageShortcut': 'Create shortcuts',
      'progress.stageAssoc': 'Register associations',
      'progress.stageUninstall': 'Write uninstall info',
      'progress.stageDone': 'Finish',
      'progress.logTarget': 'Target folder: {path}',
      'progress.logWriting': 'Writing: {path}',
      'progress.logShortcuts': 'Creating shortcuts: desktop, Start menu',
      'progress.logAssoc': 'Registering .sb3 / .star / .rj / .rj2 / .ocb associations',
      'progress.logUninstall': 'Writing uninstall information and install record',
      'progress.logFinishing': 'Installation complete, finishing up…',
      'progress.logDone': 'SKYEditor is installed and ready to launch.',
      'finish.eyebrow': 'Installation complete',
      'finish.title': 'SKYEditor is ready',
      'finish.lede': 'The editor, runtime, and add-ons are installed on this computer.',
      'finish.launch': 'Launch SKYEditor now',
      'finish.launchDesc': 'Open the editor and go to the home screen.',
      'finish.button': 'Finish',
      'finish.openFolder': 'Open install folder',
      'close.title': 'Exit installation?',
      'close.body': 'Installation is not complete. Your current progress will not be kept.',
      'close.stay': 'Continue installing',
      'close.exit': 'Exit',
      'gate.title': 'Terms not accepted',
      'gate.body': 'Please read and accept the SKYEditor Terms of Service before installing. Return to the terms page to accept, or cancel this installation.',
      'gate.cancel': 'Cancel',
      'gate.back': 'Back to terms',
      'toast.tabLockedProgress': 'You cannot switch steps while installing.',
      'toast.tabLockedFinish': 'You cannot switch steps after installation.',
      'toast.completeNoSwitch': 'Installation is complete. You cannot switch steps.',
      'toast.progressNoReset': 'You cannot reset the installer while installing.',
      'toast.finishNoReset': 'You cannot reset the installer after installation.',
      'toast.visitFirst': 'Please complete the previous steps first.',
      'toast.dirCreated': 'Install folder created: {path}',
      'toast.dirSimulated': 'Prototype: the release installer will create a missing install folder.',
      'toast.createDirFailed': 'Could not create the install folder.',
      'toast.browse': 'Prototype: the release installer will open the Windows folder picker.',
      'toast.minimize': 'Prototype: the release installer will minimize the window.',
      'toast.openFolder': 'Prototype: the release installer will open the install folder.',
      'toast.finishLaunch': 'Prototype: installation complete. SKYEditor will launch.',
      'toast.finish': 'Prototype: installation complete.',
      'toast.installCanceled': 'Prototype: installation canceled.'
    }
  };

  const localeNames = {
    'zh-CN': {label: '简体中文', english: 'Simplified Chinese'},
    'zh-TW': {label: '繁體中文', english: 'Traditional Chinese'},
    en: {label: 'English', english: 'English'}
  };

  const MINORITY_LANGUAGES = new Set([
    'bo', 'ug', 'za', 'ii', 'mn', 'ko', 'kk', 'ky',
    'lis', 'hni', 'doc', 'nbf', 'nxq', 'sjo'
  ]);
  const CHINESE_MINORITY_ALWAYS = new Set(['bo', 'ug', 'za', 'ii']);
  const SINITIC_LANGUAGES = new Set([
    'yue', 'wuu', 'nan', 'hak', 'gan', 'hsn', 'cjy', 'cmn'
  ]);

  function normalizeTags(input) {
    if (Array.isArray(input)) {
      return input.flatMap(normalizeTags);
    }
    if (typeof input !== 'string') {
      return [];
    }
    return input
      .split(/[,;]/)
      .map((tag) => tag.trim().replace(/_/g, '-'))
      .filter(Boolean);
  }

  function detectLocale(input) {
    for (const tag of normalizeTags(input)) {
      const lower = tag.toLowerCase();
      const parts = lower.split('-');
      const base = parts[0];
      const region = parts.find((part, index) => index > 0 && /^[a-z]{2}$/.test(part)) || '';

      if (!base) {
        continue;
      }

      if (base === 'zh') {
        if (lower.includes('hans')) return 'zh-CN';
        if (lower.includes('hant')) return 'zh-TW';
        if (['tw', 'hk', 'mo'].includes(region)) return 'zh-TW';
        return 'zh-CN';
      }

      if (base === 'en') {
        return 'en';
      }

      if (SINITIC_LANGUAGES.has(base)) {
        return ['tw', 'hk', 'mo'].includes(region) ? 'zh-TW' : 'zh-CN';
      }

      if (CHINESE_MINORITY_ALWAYS.has(base)) {
        return 'zh-CN';
      }

      if (MINORITY_LANGUAGES.has(base) && region === 'cn') {
        return 'zh-CN';
      }

      // The primary system language is neither Chinese nor a supported
      // Chinese minority language. Per product rules, use English rather
      // than falling through to a later locale in navigator.languages.
      return 'en';
    }

    return 'en';
  }

  function translate(locale, key, values = {}) {
    const table = messages[locale] || messages['zh-CN'];
    let text = table[key];
    if (text === undefined) {
      text = messages['zh-CN'][key];
    }
    if (text === undefined) {
      text = key;
    }
    const resolved = Object.assign({
      version: window.SKY_INSTALLER_VERSION || 'Distant 1.0.0 内测版'
    }, values);
    return String(text).replace(/\{(\w+)\}/g, (match, name) => (
      Object.prototype.hasOwnProperty.call(resolved, name) ? String(resolved[name]) : match
    ));
  }

  function languageName(locale, displayLocale = locale) {
    const names = localeNames[locale] || localeNames['zh-CN'];
    return displayLocale === 'en' ? names.english : names.label;
  }

  function editorLanguageLabel(locale, code) {
    if (!code || code === 'system') {
      return translate(locale, 'language.systemDefault');
    }
    const list = window.SKY_EDITOR_LANGUAGES || [];
    const item = list.find((entry) => entry.code === code);
    return item ? item.name : code;
  }

  window.SKY_INSTALLER_I18N = {
    messages,
    localeNames,
    detectLocale,
    translate,
    languageName,
    editorLanguageLabel
  };
})();
