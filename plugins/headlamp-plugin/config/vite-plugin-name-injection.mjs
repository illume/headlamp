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

/**
 * Vite plugin to inject plugin name and transform useTranslation imports
 * Automatically injects plugin name into useTranslation calls
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

function manifestPluginName(manifest) {
  const name = manifest?.name;
  return typeof name === 'string' &&
    name !== '' &&
    name === name.trim() &&
    !/[\s\u0000-\u001f\u007f\u2028\u2029]/.test(name)
    ? name
    : null;
}

function translationImports(sourceFile, checker) {
  const bindings = new Set();

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !(
        statement.moduleSpecifier.text === '@kinvolk/headlamp-plugin' ||
        statement.moduleSpecifier.text.startsWith('@kinvolk/headlamp-plugin/')
      )
    ) {
      continue;
    }

    const namedBindings = statement.importClause?.namedBindings;
    if (!namedBindings || !ts.isNamedImports(namedBindings)) {
      continue;
    }
    for (const element of namedBindings.elements) {
      if ((element.propertyName ?? element.name).text === 'useTranslation') {
        const symbol = checker.getSymbolAtLocation(element.name);
        if (symbol) bindings.add(symbol);
      }
    }
  }

  return bindings;
}

export function pluginNameInjection() {
  let pluginName = null;

  return {
    name: 'plugin-name-injection',

    // Find plugin name during build start
    buildStart() {
      // Find the closest package.json to determine plugin name
      let currentDir = process.cwd();

      while (currentDir !== path.parse(currentDir).root) {
        const packageJsonPath = path.join(currentDir, 'package.json');
        if (fs.existsSync(packageJsonPath)) {
          try {
            const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
            const candidate = manifestPluginName(packageJson);
            if (candidate) {
              pluginName = candidate;
              console.log(`🎯 Plugin name detected: '${pluginName}'`);
              break;
            }
          } catch (error) {
            // Continue searching
          }
        }
        currentDir = path.dirname(currentDir);
      }
    },

    // Transform code to inject plugin name into useTranslation calls
    transform(code, id) {
      // Only transform TypeScript/JavaScript files that import useTranslation
      const sourcePath = id.split(/[?#]/, 1)[0];
      if (!/\.(tsx?|jsx?)$/.test(sourcePath)) return null;
      if (!code.includes('useTranslation')) return null;

      // Determine plugin name: prefer the name found at buildStart, but if not
      // available (for example when build CWD is different), walk up from the
      // transformed file's path (`id`) and read the closest package.json.
      let localPluginName = pluginName;
      if (!localPluginName) {
        let currentDir = path.dirname(id);
        while (currentDir && currentDir !== path.dirname(currentDir)) {
          const packageJsonPath = path.join(currentDir, 'package.json');
          if (fs.existsSync(packageJsonPath)) {
            try {
              const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
              const candidate = manifestPluginName(packageJson);
              if (candidate) {
                localPluginName = candidate;
                console.log(
                  `🎯 Plugin name detected from '${path.relative(
                    process.cwd(),
                    id
                  )}': '${localPluginName}'`
                );
                break;
              }
            } catch (error) {
              // ignore and continue walking up
            }
          }
          currentDir = path.dirname(currentDir);
        }
      }

      if (!localPluginName) return null;

      const sourceFile = ts.createSourceFile(
        sourcePath,
        code,
        ts.ScriptTarget.Latest,
        true,
        sourcePath.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      );
      const options = {
        allowJs: true,
        jsx: ts.JsxEmit.Preserve,
        noLib: true,
        noResolve: true,
        target: ts.ScriptTarget.Latest,
        types: [],
      };
      const host = ts.createCompilerHost(options);
      host.fileExists = fileName => fileName === sourcePath || ts.sys.fileExists(fileName);
      host.readFile = fileName => (fileName === sourcePath ? code : ts.sys.readFile(fileName));
      host.getSourceFile = fileName => (fileName === sourcePath ? sourceFile : undefined);
      const checker = ts.createProgram([sourcePath], options, host).getTypeChecker();
      const bindings = translationImports(sourceFile, checker);
      if (bindings.size === 0) return null;
      const nameLiteral = JSON.stringify(localPluginName);
      const insertions = [];

      function visit(node) {
        if (
          ts.isCallExpression(node) &&
          node.arguments.length === 0 &&
          ts.isIdentifier(node.expression) &&
          bindings.has(checker.getSymbolAtLocation(node.expression))
        ) {
          const openingParenthesis = code.indexOf('(', node.expression.end);
          if (openingParenthesis >= 0 && openingParenthesis < node.end) {
            insertions.push(openingParenthesis + 1);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(sourceFile);
      if (insertions.length === 0) return null;

      let transformedCode = code;
      for (const position of insertions.sort((a, b) => b - a)) {
        transformedCode =
          transformedCode.slice(0, position) + nameLiteral + transformedCode.slice(position);
      }
      console.log(
        `🔄 Transformed ${insertions.length} useTranslation() calls in ${path.relative(
          process.cwd(),
          id
        )}`
      );
      return transformedCode;
    },
  };
}
