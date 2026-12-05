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

import React, { PropsWithChildren, ReactElement, ReactNode } from 'react';
import { KubeObject, KubeObjectClass } from '../../../lib/k8s/KubeObject';
import { BackLinkProps } from '../BackLink';
import { CreateResourceButton, CreateResourceButtonProps } from '../CreateResourceButton';
import SectionBox from '../SectionBox';
import SectionFilterHeader, { SectionFilterHeaderProps } from '../SectionFilterHeader';
import { EmptyStateActions } from './EmptyStateActions';
import ResourceInfoButton from './ResourceInfoButton';
import ResourceTable, {
  ResourceTableFromResourceClassProps,
  ResourceTableProps,
} from './ResourceTable';

export interface ResourceListViewProps<Item extends KubeObject>
  extends PropsWithChildren<Omit<ResourceTableProps<Item>, 'data' | 'noNamespaceFilter'>> {
  title: ReactNode;
  //** The location to go back to. If provided as an empty string, the browser's history will be used. If not provided (default)), then no back button is used. */
  backLink?: BackLinkProps['to'] | boolean;
  headerProps?: Omit<SectionFilterHeaderProps, 'title'>;
  data: Item[] | null;
  /** Resource class used to show documentation when data is supplied by the caller. */
  resourceClass?: KubeObjectClass;
}

export interface ResourceListViewWithResourceClassProps<ItemClass extends KubeObjectClass>
  extends PropsWithChildren<
    Omit<ResourceTableProps<InstanceType<ItemClass>>, 'data' | 'noNamespaceFilter'>
  > {
  title: ReactNode;
  //** The location to go back to. If provided as an empty string, the browser's history will be used. If not provided (default)), then no back button is used. */
  backLink?: BackLinkProps['to'] | boolean;
  headerProps?: Omit<SectionFilterHeaderProps, 'title'>;
  resourceClass: ItemClass;
  /**
   * The clusters to list from. Defaults to every selected cluster; a resource
   * served by only some of them passes the subset that serves it, so the others
   * are not queried. An empty list queries no cluster and shows an empty table.
   * The create action targets the first of them, and is left out when there is none.
   */
  clusters?: string[];
}

export default function ResourceListView<ItemClass extends KubeObjectClass>(
  props: ResourceListViewWithResourceClassProps<ItemClass>
): ReactElement;
export default function ResourceListView<Item extends KubeObject<any>>(
  props: ResourceListViewProps<Item>
): ReactElement;
export default function ResourceListView(
  props: ResourceListViewProps<any> | ResourceListViewWithResourceClassProps<any>
) {
  const { title, children, backLink, headerProps, resourceClass, ...tableProps } = props;
  const withNamespaceFilter = resourceClass?.isNamespaced;
  const clusters = (props as ResourceListViewWithResourceClassProps<any>).clusters;
  const createActions =
    resourceClass && clusters?.length !== 0
      ? [
          <CreateResourceButton
            key="create-resource"
            resourceClass={resourceClass}
            cluster={clusters?.[0]}
          />,
        ]
      : undefined;
  const titleSideActions = [...(headerProps?.titleSideActions || createActions || [])];
  if (resourceClass) {
    titleSideActions.push(
      <ResourceInfoButton key="resource-information" resourceClass={resourceClass} />
    );
  }

  // A headerProps object with the noNamespaceFilter key present (even set to undefined,
  // as several renderers like Pod/Job do via `{ noNamespaceFilter, ...}` with an
  // undefined local variable) is an explicit override, matching how {...headerProps}
  // used to win over the derived header prop. Otherwise fall back to the resourceClass
  // signal, matching the header's previous default.
  const hasNoNamespaceFilterOverride =
    headerProps !== undefined &&
    Object.prototype.hasOwnProperty.call(headerProps, 'noNamespaceFilter');
  const noNamespaceFilter = hasNoNamespaceFilterOverride
    ? headerProps?.noNamespaceFilter === true
    : !withNamespaceFilter;

  // Default the empty-state actions to a Create + Refresh row on top-level
  // resource list views (identified by a `resourceClass` prop). Nested
  // embedded lists on Details pages don't get the auto-default; they can
  // still opt in by passing `emptyActions` explicitly. Passing
  // `emptyActions={null}` opts out even when a class is present.
  //
  // Lists that fetch their own items and pass `data` (Pods, Jobs, Secrets...)
  // default based on the Create button they put in the header instead:
  // the empty state offers the same Create
  // action as the header right above it, plus Refresh. Lists without a header
  // Create button (including embedded lists that hide it) get no default.
  let emptyActions = tableProps.emptyActions;
  const listResourceClass = 'data' in props ? undefined : resourceClass;
  const headerCreateButton = !listResourceClass
    ? headerProps?.titleSideActions?.find(
        (action): action is ReactElement<CreateResourceButtonProps> =>
          React.isValidElement(action) && action.type === CreateResourceButton
      )
    : undefined;
  if (emptyActions === undefined && headerCreateButton) {
    emptyActions = (
      <EmptyStateActions
        resourceClass={headerCreateButton.props.resourceClass}
        cluster={headerCreateButton.props.cluster}
      />
    );
  } else if (emptyActions === undefined && listResourceClass) {
    // Like the header create action above, the empty-state Create button
    // targets the first of the clusters the list is limited to, and is left
    // out when the list is limited to no cluster (only Refresh remains).
    emptyActions = (
      <EmptyStateActions
        resourceClass={clusters?.length !== 0 ? listResourceClass : undefined}
        cluster={clusters?.[0]}
      />
    );
  }

  return (
    <SectionBox
      backLink={backLink}
      title={
        typeof title === 'string' ? (
          <SectionFilterHeader
            title={title}
            {...headerProps}
            titleSideActions={titleSideActions}
            noNamespaceFilter={noNamespaceFilter}
          />
        ) : (
          title
        )
      }
    >
      {'data' in props ? (
        <ResourceTable<any>
          {...(tableProps as ResourceTableProps<any>)}
          emptyActions={emptyActions}
          noNamespaceFilter={noNamespaceFilter}
          enableRowActions={tableProps.enableRowActions ?? true}
          enableRowSelection={tableProps.enableRowSelection ?? true}
        />
      ) : (
        <ResourceTable<any>
          {...(tableProps as Omit<ResourceTableFromResourceClassProps<any>, 'resourceClass'>)}
          resourceClass={props.resourceClass}
          emptyActions={emptyActions}
          noNamespaceFilter={noNamespaceFilter}
          enableRowActions={tableProps.enableRowActions ?? true}
          enableRowSelection={tableProps.enableRowSelection ?? true}
        />
      )}
      {children}
    </SectionBox>
  );
}
