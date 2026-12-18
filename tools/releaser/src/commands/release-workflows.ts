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
import { dispatchWorkflow, ReleaseWorkflowConfig } from '../utils/github.js';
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

async function dispatch(workflow: ReleaseWorkflowConfig, force: boolean): Promise<void> {
  if (!force) {
    const { confirmed } = await inquirer.prompt([{
      type: 'confirm',
      name: 'confirmed',
      message: `Run "${workflow.name}" on main with ${JSON.stringify(workflow.inputs)}?`,
      default: false
    }]);
    if (!confirmed) {
      console.log('Cancelled.');
      return;
    }
  }
  const id = await dispatchWorkflow(workflow, 'main');
  console.log(chalk.green(`Dispatched ${workflow.name}: https://github.com/kubernetes-sigs/headlamp/actions/runs/${id}`));
  console.log('Wait for the workflow to succeed before continuing.');
}

export function registerReleaseWorkflows(program: Command): void {
  program.command('draft')
    .description('Run Create Release Draft from main')
    .argument('<release-version>', 'App version (e.g. 0.47.0-rc.1)', parseVersion)
    .option('--force', 'Skip confirmation prompt', false)
    .action((version: string, options: { force: boolean }) => dispatch({
      name: 'Create Release Draft',
      workflowId: 'draft-release.yml',
      inputs: { releaseName: version }
    }, options.force));

  program.command('upload')
    .description('Run Upload Release Assets from main using tested desktop builds')
    .argument('<release-version>', 'App version (e.g. 0.47.0-rc.1)', parseVersion)
    .requiredOption('--run-ids <ids>', 'Comma-separated build run IDs, one per platform', parseRunIds)
    .option('--force', 'Skip confirmation prompt (does not allow modifying a published release)', false)
    .action((version: string, options: { runIds: string; force: boolean }) => dispatch({
      name: 'Upload Release Assets',
      workflowId: 'push-release-assets.yml',
      inputs: { release_name: version, run_ids: options.runIds }
    }, options.force));
}
