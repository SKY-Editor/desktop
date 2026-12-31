import React from 'react';
import {compose} from 'redux';
import GUI, {AppStateHOC} from 'scratch-gui';
import {initSkyEditorCloudBridge} from 'scratch-gui/src/lib/sky-editor-cloud.js';
import {
  apiClient,
  sessionManager,
  bindSessionApi,
  setApiBaseUrl
} from '../../../../skyeditor-account/src/index.js';

import ErrorContainerHOC from '../error/error-container-hoc.jsx';
import DesktopHOC from './desktop-hoc.jsx';
import CloudProviderHOC from './cloud-provider-hoc.jsx';
import {showOpenFilePicker, showSaveFilePicker} from './filesystem-api.js';
import './normalize.css';
import './gui.css';

// 桌面端与网页端一致：创客次元 API 走主进程同源反代 /api（见 src-main/web-proxy.js），
// 避免直接请求 forum.ctspace.xyz 被 CORS 拦截，并启动统一账号中心与云接入桥。
setApiBaseUrl('/api');
(function initSkyEditorAccount () {
  bindSessionApi(apiClient);
  initSkyEditorCloudBridge();
  if (sessionManager.isLoggedIn()) {
    sessionManager.refresh().catch(() => {});
    return;
  }
  sessionManager.restore().catch(() => {});
}());

const WrappedGUI = compose(
  ErrorContainerHOC,
  AppStateHOC,
  DesktopHOC,
  CloudProviderHOC
)(GUI);

const GUIWithProps = () => (
  <WrappedGUI
    isScratchDesktop
    isFullScreen={EditorPreload.isInitiallyFullscreen()}
    canEditTitle

    // Cloud variables can be created, but not used.
    canModifyCloudData
    canUseCloud
    cloudHost="wss://fake-clouddata-server.turbowarp.org"

    backpackVisible
    backpackHost="_local_"

    showOpenFilePicker={showOpenFilePicker}
    showSaveFilePicker={showSaveFilePicker}
  />
);

GUIWithProps.setAppElement = GUI.setAppElement;

export default GUIWithProps;
