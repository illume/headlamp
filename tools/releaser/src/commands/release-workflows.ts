/*
 * Copyright 2026 The Kubernetes Authors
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

import chalk from 'chalk';
import { Command, InvalidArgumentError } from 'commander';
import inquirer from 'inquirer';
import {
  dispatchWorkflow, getRelease, ReleaseWorkflowConfig, ReleaseWorkflowRun,
  triggerBuildWorkflows, waitForWorkflows
} from '../utils/github.js';
import { isValidVersion, sanitizeVersion } from '../utils/version.js';

function parseVersion(value: string): string {
  const version = sanitizeVersion(value);
  if (!isValidVersion(version)) throw new InvalidArgumentError(`Invalid release version "${value}".`);
  return version;
}

function parseRunIds(value: string): string {
  const ids = value.split(',').map(id => id.trim());
  if (ids.length > 3 || new Set(ids).size !== ids.length || ids.some(id => !/^[1-9]\d*$/.test(id))) {
    throw new InvalidArgumentError('Supply one to three distinct positive build run IDs, separated by commas.');
  }
  return ids.join(',');
}

function draftWorkflow(version: string): ReleaseWorkflowConfig {
  return {
    name: 'Create Release Draft',
    workflowId: 'draft-release.yml',
    inputs: { releaseName: version }
  };
}

function uploadWorkflow(version: string, runIds: string): ReleaseWorkflowConfig {
  return {
    name: 'Upload Release Assets',
    workflowId: 'push-release-assets.yml',
    inputs: { release_name: version, run_ids: runIds }
  };
}

async function confirm(message: string): Promise<boolean> {
  const { confirmed } = await inquirer.prompt<{ confirmed: boolean }>([{
    type: 'confirm', name: 'confirmed', message, default: false
  }]);
  if (!confirmed) console.log('Cancelled.');
  return confirmed;
}

async function dispatchMain(workflow: ReleaseWorkflowConfig): Promise<ReleaseWorkflowRun> {
  const runId = await dispatchWorkflow(workflow, 'main');
  const url = `https://github.com/kubernetes-sigs/headlamp/actions/runs/${runId}`;
  console.log(chalk.green(`Dispatched ${workflow.name}: ${url}`));
  return { name: workflow.name, runId, url };
}

async function dispatch(workflow: ReleaseWorkflowConfig, force: boolean): Promise<void> {
  if (!force && !await confirm(`Run "${workflow.name}" on main with ${JSON.stringify(workflow.inputs)}?`)) return;
  await dispatchMain(workflow);
  console.log('Wait for the workflow to succeed before continuing.');
}

async function prepare(version: string, options: { force: boolean }): Promise<void> {
  const branch = `hl-rc-${version}`;
  if (!options.force && !await confirm(`Build all desktop apps from ${branch}, create the draft and upload its assets?`)) {
    return;
  }
  if (await getRelease(version)) {
    throw new Error(`Release v${version} already exists. Use the individual build and upload commands for an existing draft.`);
  }

  const builds = await triggerBuildWorkflows(branch, 'all');
  const draft = await dispatchMain(draftWorkflow(version));
  await waitForWorkflows([...builds, draft]);

  const runIds = builds.map(run => run.runId).join(',');
  const upload = await dispatchMain(uploadWorkflow(version, runIds));
  await waitForWorkflows([upload]);
  console.log(chalk.green(`Draft v${version} is ready for testing. Review the release notes and test the downloads before tagging.`));
}

export function registerReleaseWorkflows(program: Command): void {
  program.command('prepare')
    .description('Build all desktop apps from hl-rc-<version>, create the draft and wait for asset upload')
    .argument('<release-version>', 'App version (e.g. 0.47.0-rc.1)', parseVersion)
    .option('--force', 'Skip confirmation prompt', false)
    .action(prepare);

  program.command('draft')
    .description('Run Create Release Draft from main')
    .argument('<release-version>', 'App version (e.g. 0.47.0-rc.1)', parseVersion)
    .option('--force', 'Skip confirmation prompt', false)
    .action((version: string, options: { force: boolean }) =>
      dispatch(draftWorkflow(version), options.force));

  program.command('upload')
    .description('Run Upload Release Assets from main using tested desktop builds')
    .argument('<release-version>', 'App version (e.g. 0.47.0-rc.1)', parseVersion)
    .requiredOption('--run-ids <ids>', 'Comma-separated build run IDs, one per platform', parseRunIds)
    .option('--force', 'Skip confirmation prompt (does not allow modifying a published release)', false)
    .action((version: string, options: { runIds: string; force: boolean }) =>
      dispatch(uploadWorkflow(version, options.runIds), options.force));
}
