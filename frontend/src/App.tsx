/*
 * Copyright 2025 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import './i18n/config';
import './components/App/icons';
import React, { useEffect, useMemo } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Provider } from 'react-redux';
import AppContainer from './components/App/AppContainer';
import { useCurrentAppTheme } from './components/App/themeSlice';
import ErrorBoundary from './components/common/ErrorBoundary';
import ErrorComponent from './components/common/ErrorPage';
import { SystemAppearanceSync } from './components/Sidebar/ThemeToggleButton/SystemAppearanceSync';
import i18n from './i18n/config';
import { useElectronI18n } from './i18n/electronI18n';
import ThemeProviderNexti18n from './i18n/ThemeProviderNexti18n';
import { observeDiscoveryRouteChanges } from './lib/k8s/discoveryOrigin';
import { resetAccessibleNamespacesLocally } from './lib/queryClient';
import { setStore } from './lib/router/createRouteURL';
import { createMuiTheme, usePrefersColorScheme } from './lib/themes';
import store from './redux/stores/store';

setStore(store);

function AppWithRedux(props: React.PropsWithChildren<{}>) {
  usePrefersColorScheme();
  useElectronI18n();

  const currentAppTheme = useCurrentAppTheme();
  const muiTheme = useMemo(() => createMuiTheme(currentAppTheme), [currentAppTheme]);

  return (
    <I18nextProvider i18n={i18n}>
      <SystemAppearanceSync />
      <ThemeProviderNexti18n theme={muiTheme}>{props.children}</ThemeProviderNexti18n>
    </I18nextProvider>
  );
}

function App() {
  useEffect(() => observeDiscoveryRouteChanges(resetAccessibleNamespacesLocally), []);

  return (
    <ErrorBoundary fallback={<ErrorComponent />}>
      <Provider store={store}>
        <AppWithRedux>
          <AppContainer />
        </AppWithRedux>
      </Provider>
    </ErrorBoundary>
  );
}

export default App;
