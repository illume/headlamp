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

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { TreeItem } from '@mui/x-tree-view/TreeItem';
import { TreeView } from '@mui/x-tree-view/TreeView';
import React from 'react';
import { useTranslation } from 'react-i18next';
import getDocDefinitions from '../../../lib/docs';
import Empty from '../EmptyContent';
import Loader from '../Loader';
import LightTooltip from '../Tooltip/TooltipLight';

export interface DocsViewerProps {
  docSpecs: { apiVersion?: string; kind: string }[];
  cluster?: string | null;
}

function DocsViewer(props: DocsViewerProps) {
  const { docSpecs, cluster } = props;
  const tooltipIdPrefix = React.useId();
  const [focusedNodeId, setFocusedNodeId] = React.useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = React.useState<string | null>(null);
  const [docs, setDocs] = React.useState<
    (
      | {
          data: null;
          error: any;
          kind: string;
        }
      | {
          data: any;
          error: null;
          kind: string;
        }
      | undefined
    )[]
  >([]);
  const [docsLoading, setDocsLoading] = React.useState(false);
  const { t } = useTranslation();

  React.useEffect(() => {
    let active = true;
    setDocsLoading(true);
    setDocs([]);
    // fetch docSpecs for all the resources specified
    Promise.allSettled(
      docSpecs.map(docSpec => {
        return getDocDefinitions(docSpec.apiVersion ?? '', docSpec.kind, cluster);
      })
    )
      .then(values => {
        if (!active) {
          return;
        }
        const docSpecsFromApi = values.map((value, index) => {
          if (value.status === 'fulfilled') {
            return {
              data: value.value,
              error: null,
              kind: docSpecs[index].kind,
            };
          } else if (value.status === 'rejected') {
            return {
              data: null,
              error: value.reason,
              kind: docSpecs[index].kind,
            };
          }
        });
        setDocsLoading(false);
        setDocs(docSpecsFromApi);
      })
      .catch(() => {
        if (active) {
          setDocsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [docSpecs, cluster]);

  function makeItems(name: string, value: any, key: string, treeIndex: number) {
    const tooltipDescription =
      typeof value.description === 'string'
        ? value.description.replace(/\s+/g, ' ').trim()
        : value.description;
    const nodeId = `${treeIndex}:${key}`;
    const descriptionId = `${tooltipIdPrefix}-${treeIndex}-${key}`;
    const focused = focusedNodeId === nodeId;
    const hovered = hoveredNodeId === nodeId;
    const nameLabel = (
      <Typography
        component="span"
        display="inline"
        onMouseEnter={() => setHoveredNodeId(nodeId)}
        onMouseLeave={() => setHoveredNodeId(null)}
      >
        {name}
      </Typography>
    );

    return (
      <TreeItem
        key={key}
        nodeId={`${key}`}
        aria-label={name}
        aria-describedby={focused && tooltipDescription ? descriptionId : undefined}
        label={
          <div>
            {tooltipDescription ? (
              <LightTooltip
                id={descriptionId}
                title={tooltipDescription}
                describeChild
                open={focused || hovered}
              >
                {nameLabel}
              </LightTooltip>
            ) : (
              nameLabel
            )}
            &nbsp;
            <Typography display="inline" color="textSecondary" variant="caption">
              ({value.type})
            </Typography>
          </div>
        }
      >
        <Typography color="textSecondary">{value.description}</Typography>
        {Object.entries(value.properties || {}).map(([name, value], i) =>
          makeItems(name, value, `${key}_${i}`, treeIndex)
        )}
      </TreeItem>
    );
  }

  return (
    <>
      {docsLoading ? (
        <Loader title={t('Loading documentation')} />
      ) : docs.length === 0 ? (
        <Empty>{t('No documentation available.')}</Empty>
      ) : (
        docs.map((docSpec: any, idx: number) => {
          if (!docSpec.error && !docSpec.data) {
            return (
              <Empty key={`empty_msg_${idx}`}>
                {t('No documentation for type {{ docsType }}.', {
                  docsType: docSpec?.kind?.trim() || '""',
                })}
              </Empty>
            );
          }
          if (docSpec.error) {
            return (
              <Empty color="error" key={`empty_msg_${idx}`}>
                {docSpec.error.message}
              </Empty>
            );
          }
          if (docSpec.data) {
            return (
              <Box p={2} key={`docs_${idx}`}>
                <Typography>
                  {t('Showing documentation for: {{ docsType }}', {
                    docsType: docSpec.kind.trim(),
                  })}
                </Typography>
                {docSpec.data.description && (
                  <Typography color="textSecondary">{docSpec.data.description}</Typography>
                )}
                <TreeView
                  sx={{ flexGrow: 1, maxWidth: 400 }}
                  defaultCollapseIcon={<Icon icon="mdi:chevron-down" />}
                  defaultExpandIcon={<Icon icon="mdi:chevron-right" />}
                  onNodeFocus={(_, nodeId) => setFocusedNodeId(`${idx}:${nodeId}`)}
                  onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setFocusedNodeId(null);
                    }
                  }}
                >
                  {Object.entries(docSpec.data.properties || {}).map(([name, value], i) =>
                    makeItems(name, value, i.toString(), idx)
                  )}
                </TreeView>
              </Box>
            );
          }
        })
      )}
    </>
  );
}

export default DocsViewer;
