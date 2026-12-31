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

import { composeStories, type Meta, setProjectAnnotations, type StoryFn } from '@storybook/react';
import { act, cleanup, render as testingLibraryRender, waitFor } from '@testing-library/react';
import { getWorker } from 'msw-storybook-addon';
import path from 'path';
import { setTimeout as delay } from 'timers/promises';
import * as previewAnnotations from '../.storybook/preview';
import { loadXtermWithSearch } from './components/common/loadXterm';
import { resetWebSocketManagerForTesting } from './lib/k8s/api/v2/multiplexer';
import { resetWebSocketsForTesting } from './lib/k8s/api/v2/webSocket';
import { getActiveQueryClients } from './redux/queryAdapter';

vi.mock('./lib/k8s/api/v1/clusterRequests', async () => {
  const actual = await vi.importActual('./lib/k8s/api/v1/clusterRequests');
  return {
    ...(actual as any),
    clusterRequest: vi.fn((url, ...args) => {
      if (url === '/version') {
        return Promise.resolve({ gitVersion: 'v1.2.3' });
      }
      return (actual as any).clusterRequest(url, ...args);
    }),
  };
});

const annotations = setProjectAnnotations([previewAnnotations, { testingLibraryRender }]);
beforeAll(annotations.beforeAll!);

type StoryFile = {
  default: Meta;
  [name: string]: StoryFn | Meta;
};

const compose = (entry: StoryFile) => {
  try {
    const stories = composeStories(entry);
    return stories;
  } catch (e) {
    throw new Error(
      `There was an issue composing stories for the module: ${JSON.stringify(entry)}, ${e}`
    );
  }
};

const shardCount = Number(process.env.HEADLAMP_STORYBOOK_SHARD_COUNT ?? 1);
const shardIndex = Number(process.env.HEADLAMP_STORYBOOK_SHARD_INDEX ?? 0);
if (
  !Number.isInteger(shardCount) ||
  shardCount < 1 ||
  !Number.isInteger(shardIndex) ||
  shardIndex < 0 ||
  shardIndex >= shardCount
) {
  throw new Error(`Invalid Storybook shard ${shardIndex + 1}/${shardCount}`);
}

const storyLoaders = Object.entries(import.meta.glob<StoryFile>('./**/*.stories.tsx')).filter(
  (_, index) => index % shardCount === shardIndex
);
const storyFiles = await Promise.all(
  storyLoaders.map(async ([filePath, loadStoryFile]) => {
    const storyFile = await loadStoryFile();
    const storyDir = path.dirname(filePath);
    const componentName = path.basename(filePath).replace(/\.(stories|story)\.[^/.]+$/, '');
    return { filePath, storyFile, componentName, storyDir };
  })
);

function getAllStoryFiles() {
  return storyFiles;
}

// Recreate similar options to Storyshots. Place your configuration below
const options = {
  storyKindRegex: /^.*?DontTest$/,
  snapshotsDirName: '__snapshots__',
  snapshotExtension: '.stories.storyshot',
};

vi.mock('@iconify/react', () => ({
  Icon: () => null,
  InlineIcon: () => null,
  addCollection: () => {},
}));

vi.mock('@monaco-editor/react', () => ({
  Editor: () => <div className="mock-monaco-editor" />,
  DiffEditor: () => <div className="mock-monaco-diff-editor" />,
  useMonaco: () => null,
  loader: { config: () => null },
  default: () => <div className="mock-monaco-editor" />,
}));

window.matchMedia = () => ({
  matches: false,
  addListener: () => {},
  removeListener: () => {},
  media: '',
  onchange: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
});
/**
 * Recursively walks the tree and replaces any usage of useId
 */
function replaceUseId(node: any) {
  const attributesToReplace = [
    'id',
    'for',
    'name',
    'aria-describedby',
    'aria-labelledby',
    'aria-controls',
    'aria-activedescendant',
    'aria-owns',
  ];
  if (node.nodeType === Node.ELEMENT_NODE) {
    for (const attr of node.attributes) {
      if (attributesToReplace.includes(attr.name)) {
        if (attr.value.includes(':')) {
          // Handle React useId generated IDs
          node.setAttribute(attr.name, ':mock-test-id:');
        } else if (attr.name === 'id' && attr.value.includes('recharts')) {
          // Handle recharts generated IDs
          node.setAttribute(attr.name, 'recharts-id');
        }
      }
    }

    if (node.className && typeof node.className === 'string') {
      // Replace dynamic xterm owner classes with a fixed value
      node.className = node.className.replace(
        /xterm-dom-renderer-owner-\d+/g,
        'xterm-dom-renderer-owner'
      );
    }

    if (node.tagName === 'STYLE' && typeof node.textContent === 'string') {
      const normalizedTextContent = node.textContent
        .replace(/xterm-dom-renderer-owner-\d+/g, 'xterm-dom-renderer-owner')
        .replace(/blink_(underline|bar|block)_\d+/g, 'blink_$1');

      if (normalizedTextContent !== node.textContent) {
        node.textContent = normalizedTextContent;
      }
    }
  }

  // Recursively update child nodes
  for (const child of node.childNodes) {
    replaceUseId(child);
  }
}

describe('Storybook Tests', () => {
  beforeAll(async () => {
    await loadXtermWithSearch();
  });
  afterEach(async () => {
    await act(async () => {
      cleanup();
      await Promise.resolve();
    });
    getActiveQueryClients().forEach(client => client.clear());
    resetWebSocketManagerForTesting();
    resetWebSocketsForTesting();
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as typeof globalThis & { gc?: () => void }).gc?.();
  });

  getAllStoryFiles().forEach(({ storyFile, componentName, storyDir }) => {
    const meta = storyFile.default;
    const title = meta.title || componentName;

    if (options.storyKindRegex.test(title) || meta.parameters?.storyshots?.disable) {
      // Skip component tests if they are disabled
      return;
    }

    describe(title, () => {
      const stories = Object.entries(compose(storyFile)).map(([name, story]) => ({
        name,
        story: story as typeof story | undefined,
      }));

      if (stories.length <= 0) {
        throw new Error(
          `No stories found for this module: ${title}. Make sure there is at least one valid story for this module, without a disable parameter, or add parameters.storyshots.disable in the default export of this file.`
        );
      }

      stories.forEach(entry => {
        const { name } = entry;
        let composedStory = entry.story;
        if (!composedStory || composedStory.parameters?.storyshots?.disable) return;
        const timeout = composedStory.parameters?.storyshots?.timeout;
        let story: typeof composedStory | undefined = composedStory;

        test(
          name,
          async () => {
            if (story!.parameters?.storyshots?.fakeAnimationFrames) {
              vi.useFakeTimers({
                toFake: [
                  'Date',
                  'setTimeout',
                  'clearTimeout',
                  'requestAnimationFrame',
                  'cancelAnimationFrame',
                ],
              });
            } else {
              vi.useFakeTimers();
            }

            // Keep track of sent requests to wait for the to finish
            let requestsSent = 0;
            let requestsEnded = 0;
            const worker = getWorker();
            function onStart() {
              requestsSent++;
            }
            function onEnd() {
              requestsEnded++;
            }
            worker.events.on('request:start', onStart);
            worker.events.on('request:end', onEnd);

            const unhandledRequests: Array<string> = [];

            function onUnhandledRequest(e: { request: Request }) {
              unhandledRequests.push(e.request.url);
            }
            worker.events.on('request:unhandled', onUnhandledRequest);

            try {
              act(() => {
                new Set([previewAnnotations.queryClient, ...getActiveQueryClients()]).forEach(
                  client => client.clear()
                );
              });
              await act(async () => {
                await Promise.race([
                  story!.run(),
                  delay(5000).then(() => {
                    throw new Error(`Story "${title} / ${name}" did not finish rendering`);
                  }),
                ]);
              });
              if (story!.parameters?.storyshots?.waitForDynamicImports) {
                await act(async () => {
                  await vi.dynamicImportSettled();
                });
              }

              // There are a bunch of waterfall requests in the stories
              // So to make sure all requests are sent we need to skip over some ticks
              const tickSkipCount = 10;
              for (let i = 0; i < tickSkipCount; i++) {
                // Advance timers enough for stuff to appear
                // but not too much that things like notifications/toasts are hidden
                act(() => vi.advanceTimersByTime(100));
                await act(() => new Promise(res => process.nextTick(res)));
              }

              vi.useRealTimers();

              // And now we make sure all the requests that have been sent have ended
              await waitFor(
                () => {
                  if (requestsSent !== requestsEnded) {
                    throw new Error('waiting');
                  }
                },
                { timeout: 5000 }
              );

              expect(
                unhandledRequests,
                'MSW: intercepted a request without a matching request handler. Please create a request handler for it'
              ).toEqual([]);

              await waitFor(
                () => {
                  const pendingQueries = getActiveQueryClients().flatMap(store =>
                    store.isFetching()
                      ? store.getQueryCache().findAll({ fetchStatus: 'fetching' })
                      : []
                  );
                  if (pendingQueries.length > 0) {
                    throw new Error(
                      'The RTK Query is still fetching following queries:\n' +
                        pendingQueries
                          .map((it, i) => String(i + 1) + ': ' + JSON.stringify(it.queryKey))
                          .join('\n')
                    );
                  }
                },
                { timeout: 5000 }
              );

              // RTK Query fulfillment updates Redux before React consumes the
              // external-store notification. Flush that final render before
              // serializing isolated story providers.
              await act(async () => {
                await Promise.resolve();
              });

              const waitForStoryState = story!.parameters?.storyshots?.waitForState;
              if (waitForStoryState) {
                await waitFor(waitForStoryState, {
                  timeout: story!.parameters?.storyshots?.waitForStateTimeout ?? 5000,
                });
              }

              // Put snapshot next to the story
              const snapshotPath = path.join(
                storyDir,
                options.snapshotsDirName,
                `${componentName}.${name}${options.snapshotExtension}`
              );

              // Get rid of random id's in the ouput
              replaceUseId(document);

              document.body.removeAttribute('style');

              await expect(document.body).toMatchFileSnapshot(snapshotPath);
            } finally {
              worker.events.removeListener('request:start', onStart);
              worker.events.removeListener('request:end', onEnd);
              worker.events.removeListener('request:unhandled', onUnhandledRequest);
              story = undefined;
              composedStory = undefined;
              entry.story = undefined;
            }
          },
          timeout ?? 15_000
        );
      });
    });
  });
});
