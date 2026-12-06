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

const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const validateName = require('validate-npm-package-name');

function validatePluginManifest(folder) {
  const manifestPath = path.join(folder, 'package.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return [`package.json: cannot read manifest (${error.message})`];
  }

  const errors = [];
  if (!manifest.name || !validateName(manifest.name).validForNewPackages)
    errors.push('package.json: "name" must be a valid npm package name');
  if (!semver.valid(manifest.version)) errors.push('package.json: "version" must be valid semver');
  if (typeof manifest.description !== 'string' || !manifest.description.trim())
    errors.push('package.json: "description" is required and must not be empty');
  const sdkVersion =
    manifest.dependencies?.['@kinvolk/headlamp-plugin'] ||
    manifest.devDependencies?.['@kinvolk/headlamp-plugin'];
  if (!sdkVersion)
    errors.push('package.json: declare a compatible @kinvolk/headlamp-plugin dependency');
  else if (!semver.validRange(sdkVersion) && !/^(?:file|link|workspace):/.test(sdkVersion))
    errors.push(
      'package.json: "@kinvolk/headlamp-plugin" must declare a valid version range or local link'
    );

  const readme = path.join(folder, 'README.md');
  if (!fs.existsSync(readme) || !/^#\s+\S/m.test(fs.readFileSync(readme, 'utf8')))
    errors.push('README.md: require a title and plugin installation and usage metadata');

  if (manifest.engines?.headlamp && !semver.validRange(manifest.engines.headlamp))
    errors.push('package.json: "engines.headlamp" must be a valid semver range');

  if (manifest.headlamp !== undefined && (!manifest.headlamp || Array.isArray(manifest.headlamp)))
    errors.push('package.json: "headlamp" must be an object');
  const headlamp =
    manifest.headlamp && typeof manifest.headlamp === 'object' ? manifest.headlamp : {};
  if (
    headlamp.i18n !== undefined &&
    (!Array.isArray(headlamp.i18n) ||
      headlamp.i18n.some(
        locale => typeof locale !== 'string' || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale)
      ))
  )
    errors.push('package.json: "headlamp.i18n" must contain BCP-47 locale names');
  if (headlamp.extraDist !== undefined) {
    const paths = Array.isArray(headlamp.extraDist)
      ? headlamp.extraDist
      : headlamp.extraDist && typeof headlamp.extraDist === 'object'
      ? Object.entries(headlamp.extraDist).flat()
      : [];
    if (
      (!Array.isArray(headlamp.extraDist) &&
        (!headlamp.extraDist || typeof headlamp.extraDist !== 'object')) ||
      paths.some(
        item =>
          typeof item !== 'string' || path.isAbsolute(item) || item.split(/[\\/]/).includes('..')
      )
    )
      errors.push('package.json: "headlamp.extraDist" must contain safe relative paths');
  }
  if (headlamp.routes !== undefined) {
    if (!Array.isArray(headlamp.routes) || headlamp.routes.some(route => typeof route !== 'string'))
      errors.push('package.json: "headlamp.routes" must be an array of path strings');
    else {
      const routes = new Set();
      for (const route of headlamp.routes) {
        if (!route.startsWith('/') || route.includes('..') || route.includes('?'))
          errors.push(`package.json: invalid Headlamp route "${route}"`);
        if (routes.has(route)) errors.push(`package.json: duplicate Headlamp route "${route}"`);
        routes.add(route);
      }
    }
  }

  if (manifest.artifacthub !== undefined) {
    const metadata = manifest.artifacthub;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
      errors.push('package.json: "artifacthub" must be an object');
    else {
      for (const field of ['title', 'url', 'repoName', 'author', 'version']) {
        if (typeof metadata[field] !== 'string' || !metadata[field].trim())
          errors.push(
            `package.json: "artifacthub.${field}" is required when ArtifactHub metadata is present`
          );
      }
      if (
        typeof metadata.url === 'string' &&
        !/^https:\/\/artifacthub\.io\/packages\/headlamp\/[^/]+\/[^/]+$/.test(metadata.url)
      )
        errors.push('package.json: "artifacthub.url" must be an ArtifactHub Headlamp plugin URL');
      if (metadata.version && metadata.version !== manifest.version)
        errors.push('package.json: "artifacthub.version" must match the package version');
    }
  }

  return errors;
}

function validateSourcePolicy(folder) {
  const source = path.join(folder, 'src');
  if (!fs.existsSync(source)) return [];
  const errors = [];
  const visit = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const filename = path.join(current, entry.name);
      if (entry.isDirectory()) visit(filename);
      else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
        const relative = path.relative(folder, filename);
        for (const [index, line] of fs.readFileSync(filename, 'utf8').split('\n').entries()) {
          const location = `${relative}:${index + 1}`;
          if (/\bconsole\.(?:debug|dir|info|log|trace|warn|error)\s*\(/.test(line))
            errors.push(`${location}: remove console output or use Headlamp logging`);
          if (/\bdebugger\s*;/.test(line)) errors.push(`${location}: remove debugger`);
          if (/\bas\s+(?:any|unknown)\b|(?:^|[:<,(]\s*)any(?:\s*[,;)>=\[]|$)/.test(line))
            errors.push(`${location}: replace explicit any and unsafe casts with a narrow type`);
          if (/(?:eslint-disable(?!-next-line|-line)|@ts-ignore)/.test(line))
            errors.push(`${location}: broad lint and TypeScript suppressions are not allowed`);
          if (
            /eslint-disable-(?:next-line|line)|@ts-expect-error/.test(line) &&
            (!/--\s+[^]*Issue:/.test(line) ||
              !/https:\/\/github\.com\/(?:kubernetes-sigs|illume)\/headlamp\/issues\/\d+/.test(
                line
              ))
          )
            errors.push(`${location}: suppression must include "Issue: <Headlamp issue URL>"`);
        }
      }
    }
  };
  visit(source);
  return errors;
}

module.exports = { validatePluginManifest, validateSourcePolicy };
