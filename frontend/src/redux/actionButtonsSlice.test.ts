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

import * as fc from 'fast-check';
import reducer, {
  addDetailsViewHeaderActionsProcessor,
  setAppBarAction,
  setAppBarActionsProcessor,
  setDetailsViewHeaderAction,
} from './actionButtonsSlice';
import { HeaderActionState } from './actionButtonsSlice';

describe('actionButtonsSlice', () => {
  const initialState: HeaderActionState = {
    headerActions: [],
    headerActionsProcessors: [],
    appBarActions: [],
    appBarActionsProcessors: [],
  };

  it('should return the initial state', () => {
    expect(reducer(undefined, { type: '' })).toEqual(initialState);
  });

  describe('setDetailsViewHeaderAction', () => {
    it('should add a header action with a generated ID if none is provided', () => {
      const action = { action: () => 'Test action' };
      const nextState = reducer(initialState, setDetailsViewHeaderAction(action as any));
      expect(nextState.headerActions).toHaveLength(1);
      expect(nextState.headerActions[0].id).toMatch(/^generated-id-/);
      expect(nextState.headerActions[0].action).toBe(action.action);
    });

    it('should preserve an existing ID if provided', () => {
      const action = { id: 'customID', action: () => 'Test action' };
      const nextState = reducer(initialState, setDetailsViewHeaderAction(action));
      expect(nextState.headerActions[0].id).toBe('customID');
    });

    it('generates distinct IDs for actions created during the same millisecond', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1);
      fc.assert(
        fc.property(fc.integer({ min: 2, max: 8 }), count => {
          let state = initialState;
          for (let index = 0; index < count; index++) {
            state = reducer(
              state,
              setDetailsViewHeaderAction(() => index)
            );
          }
          const ids = state.headerActions.map(action => action.id);
          expect(new Set(ids).size).toBe(ids.length);
        }),
        { seed: 7113, numRuns: 20, examples: [[2]] }
      );
      vi.restoreAllMocks();
    });

    it('stores every valid simple action value, including null', () => {
      fc.assert(
        fc.property(
          fc.oneof(fc.constant(null), fc.string(), fc.boolean(), fc.integer()),
          action => {
            const nextState = reducer(initialState, setDetailsViewHeaderAction(action));
            expect(nextState.headerActions).toHaveLength(1);
            expect(nextState.headerActions[0].action).toBe(action);
          }
        ),
        { seed: 20261230, examples: [[null]] }
      );
    });
  });

  describe('addDetailsViewHeaderActionsProcessor', () => {
    it('should add a processor with a generated ID if none is provided', () => {
      const processor = (resource: any, actions: any[]) => actions;
      const nextState = reducer(
        initialState,
        addDetailsViewHeaderActionsProcessor(processor as any)
      );
      expect(nextState.headerActionsProcessors).toHaveLength(1);
      expect(nextState.headerActionsProcessors[0].id).toMatch(/^generated-id-/);
      expect(nextState.headerActionsProcessors[0].processor).toBe(processor);
    });

    it('should preserve an existing ID if provided', () => {
      const processorObj = {
        id: 'headerProcessor',
        processor: (resource: any, actions: any[]) => actions,
      };
      const nextState = reducer(initialState, addDetailsViewHeaderActionsProcessor(processorObj));
      expect(nextState.headerActionsProcessors[0].id).toBe('headerProcessor');
    });
  });

  describe('setAppBarAction', () => {
    it('should add an app bar action', () => {
      const action = { id: 'appBar', action: () => 'AppBar Action' };
      const nextState = reducer(initialState, setAppBarAction(action));
      expect(nextState.appBarActions).toHaveLength(1);
      expect(nextState.appBarActions[0]).toEqual(action);
    });
  });

  describe('setAppBarActionsProcessor', () => {
    it('should add an app bar actions processor with a generated ID if none is provided', () => {
      const processor = (info: any) => info.actions;
      const nextState = reducer(initialState, setAppBarActionsProcessor(processor as any));
      expect(nextState.appBarActionsProcessors).toHaveLength(1);
      expect(nextState.appBarActionsProcessors[0].id).toMatch(/^generated-id-/);
      expect(nextState.appBarActionsProcessors[0].processor).toBe(processor);
    });

    it('should preserve an existing ID if provided', () => {
      const processorObj = {
        id: 'customAppBarProcessor',
        processor: (info: any) => info.actions,
      };
      const nextState = reducer(initialState, setAppBarActionsProcessor(processorObj));
      expect(nextState.appBarActionsProcessors[0].id).toBe('customAppBarProcessor');
    });
  });
});
