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

import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { get, set } from 'lodash';
import { createContext, ReactNode } from 'react';
import type { KubeObject } from '../../lib/k8s/KubeObject';
import { DetailsViewSectionType } from './DetailsViewSection';

export type DetailsViewSection = {
  id: string;
  section?: DetailsViewSectionType;
};

export enum DefaultDetailsViewSection {
  METADATA = 'METADATA',
  BACK_LINK = 'BACK_LINK',
  MAIN_HEADER = 'MAIN_HEADER',
  EVENTS = 'EVENTS',
  ERROR = 'ERROR',
  LOADING = 'LOADING',
  CHILDREN = 'CHILDREN',
}

/** Set to true when resource details render in a side panel rather than a full page, to omit the back link. */
export const DetailsGridContext = createContext<{ isInPanel?: boolean }>({});

type HeaderActionFuncType = (
  resource: KubeObject | null,
  sections: (DetailsViewSection | ReactNode)[]
) => (DetailsViewSection | ReactNode)[];

export type DetailsViewsSectionProcessor = {
  id: string;
  processor: HeaderActionFuncType;
};

export type DetailsViewSectionProcessorArgs = { actions: DetailsViewSection[] };
export type DetailsViewSectionProcessorType = (
  info: DetailsViewSectionProcessorArgs
) => DetailsViewSection[];
export type DetailsViewSectionsProcessor = {
  id: string;
  processor: DetailsViewSectionProcessorType;
};

let generatedIdCounter = 0;
function nextGeneratedId() {
  generatedIdCounter++;
  return `generated-id-${Date.now().toString(36)}-${generatedIdCounter.toString(36)}`;
}

/**
 * Normalizes a header actions processor by ensuring it has an 'id' and a processor function.
 *
 * If the processor is passed as a function, it will be wrapped in an object with a generated ID.
 *
 * @param action - The payload action containing the header actions processor.
 * @returns The normalized header actions processor.
 */
function _normalizeProcessor<Processor, ProcessorProcessor>(
  action: PayloadAction<Processor | ProcessorProcessor>
) {
  const submitted = action.payload;
  let detailsViewSectionsProcessor: Processor;
  if (typeof submitted === 'function') {
    detailsViewSectionsProcessor = {
      id: '',
      processor: submitted,
    } as Processor;
  } else {
    detailsViewSectionsProcessor = { ...(submitted as object) } as Processor;
  }
  set(
    detailsViewSectionsProcessor as Object,
    'id',
    get(detailsViewSectionsProcessor, 'id') || nextGeneratedId()
  );
  return detailsViewSectionsProcessor;
}

export interface DetailsViewSectionState {
  /**
   * List of details views.
   */
  detailViews: DetailsViewSectionType[];
  /**
   * List of details view sections.
   */
  detailsViewSections: DetailsViewSection[];
  /**
   * List of details view sections processors.
   */
  detailsViewSectionsProcessors: DetailsViewsSectionProcessor[];
}

const initialState: DetailsViewSectionState = {
  detailViews: [],
  detailsViewSections: [],
  detailsViewSectionsProcessors: [],
};

const detailsViewSectionSlice = createSlice({
  name: 'detailsViewSection',
  initialState,
  reducers: {
    /**
     * Sets details view.
     */
    setDetailsView(state, action: PayloadAction<DetailsViewSectionType>) {
      state.detailViews.push(action.payload);
    },

    /**
     * Sets details view section.
     *
     * If the processor is passed as a function, it will be wrapped in an object with a generated ID.
     */
    setDetailsViewSection(
      state,
      action: PayloadAction<DetailsViewSectionType | DetailsViewSection>
    ) {
      const submitted = action.payload;
      let section: DetailsViewSection;
      if (
        typeof submitted === 'object' &&
        submitted !== null &&
        ('id' in submitted || 'section' in submitted)
      ) {
        const submittedSection = submitted as DetailsViewSection;
        section = {
          ...submittedSection,
          id: submittedSection.id || nextGeneratedId(),
        };
      } else {
        section = { id: nextGeneratedId(), section: submitted };
      }

      state.detailsViewSections.push(section);
    },

    /**
     * Adds a details view sections processor.
     *
     * If the processor is passed as a function, it will be wrapped in an object with a generated ID.
     */
    addDetailsViewSectionsProcessor(
      state,
      action: PayloadAction<
        DetailsViewsSectionProcessor | DetailsViewsSectionProcessor['processor']
      >
    ) {
      state.detailsViewSectionsProcessors.push(
        _normalizeProcessor<
          DetailsViewsSectionProcessor,
          DetailsViewsSectionProcessor['processor']
        >(action)
      );
    },
  },
});

export const { addDetailsViewSectionsProcessor, setDetailsView, setDetailsViewSection } =
  detailsViewSectionSlice.actions;
export { detailsViewSectionSlice };
export default detailsViewSectionSlice.reducer;
