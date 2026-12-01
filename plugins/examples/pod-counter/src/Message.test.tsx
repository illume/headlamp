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

// A react testing lib example test for the Message component.
// @see https://testing-library.com/docs/react-testing-library/intro

import '@testing-library/jest-dom';
import * as PluginLib from '@kinvolk/headlamp-plugin/lib';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { vi } from 'vitest';
import Message from './Message';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ConfigStore: class {
    useConfig() {
      return () => undefined;
    }
  },
  Settings: { get: () => undefined },
}));

describe('Message', () => {
  const store = configureStore({
    reducer: {
      pluginConfigs: () => ({}),
    },
  });

  it('renders a message', async () => {
    // Arrange
    render(
      <Provider store={store}>
        <Message msg="Hello World" error={false} />
      </Provider>
    );

    // Act
    //   Clicking on this doesn't do anything, but it's a good example of how to
    //   find a button by its text.
    await userEvent.click(screen.getByText('# Pods: Hello World'));

    // Assert
    expect(screen.getByText(/# Pods: Hello World/i)).toBeInTheDocument();
  });

  // A test showing the error=true state
  it('renders an error message', async () => {
    // Arrange
    render(
      <Provider store={store}>
        <Message msg="Hello World" error />
      </Provider>
    );

    // Act
    await userEvent.click(screen.getByText('Uh, pods!?'));

    // Assert
    expect(screen.getByText(/Uh, pods!?/i)).toBeInTheDocument();
  });

  it('uses the active cluster when resolving an administrator error message', () => {
    const settings = (PluginLib as any).Settings;
    const getSetting = vi
      .spyOn(settings, 'get')
      .mockImplementation((_pluginName, _key, cluster) =>
        cluster === 'cluster-b' ? 'Cluster-specific error' : undefined
      );

    render(<Message msg="Hello World" error cluster="cluster-b" />);

    expect(screen.getByText('Cluster-specific error')).toBeInTheDocument();
    expect(getSetting).toHaveBeenCalledWith(
      '@kinvolk/headlamp-pod-counter',
      'errorMessage',
      'cluster-b'
    );
    getSetting.mockReset();
  });
});
