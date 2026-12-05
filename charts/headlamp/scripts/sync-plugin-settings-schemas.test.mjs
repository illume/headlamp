import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSettingsSchema,
  updateValuesSchema,
} from './sync-plugin-settings-schemas.mjs';

test('adds deterministic conditional schemas for known plugins', () => {
  const chartSchema = {
    properties: {
      pluginsManager: {
        properties: {
          config: {
            properties: {
              plugins: {
                items: { allOf: [] },
              },
            },
          },
        },
      },
      config: { properties: { settings: {} } },
    },
  };
  const packages = [
    {
      name: '@example/plugin',
      pluginManagerName: 'example-plugin',
      headlamp: {
        settingsSchema: {
          type: 'object',
          required: ['endpoint'],
          properties: { endpoint: { type: 'string' } },
        },
      },
    },
  ];

  const result = updateValuesSchema(chartSchema, packages);

  const knownSchema = result.definitions.knownPluginSettings.plugin_93457ce1c3d1;
  assert.equal(knownSchema.required, undefined);
  assert.deepEqual(knownSchema.properties.endpoint.anyOf[0], { type: 'string' });
  assert.deepEqual(knownSchema.properties.endpoint.anyOf[1].properties.$value, {
    type: 'string',
  });
  assert.equal(
    result.properties.pluginsManager.properties.config.properties.plugins.items.allOf[0].then
      .properties.settings.$ref,
    '#/definitions/knownPluginSettings/plugin_93457ce1c3d1'
  );
  assert.equal(
    result.properties.pluginsManager.properties.config.properties.plugins.items.allOf[0].if.anyOf[0]
      .properties.name.const,
    'example-plugin'
  );
  assert.deepEqual(
    result.properties.pluginsManager.properties.config.properties.plugins.items.allOf[0].then
      .dependencies,
    { settings: ['settingsName'] }
  );
  assert.equal(
    result.properties.pluginsManager.properties.config.properties.plugins.items.allOf[0].then
      .properties.settingsName.const,
    '@example/plugin'
  );
});

test('removes required constraints from assertion branches only', () => {
  const chartSchema = {
    properties: {
      pluginsManager: {
        properties: {
          config: {
            properties: {
              plugins: { items: { allOf: [] } },
            },
          },
        },
      },
      config: { properties: { settings: {} } },
    },
  };
  const result = updateValuesSchema(chartSchema, [
    {
      name: 'example-plugin',
      headlamp: {
        settingsSchema: {
          type: 'object',
          properties: { endpoint: { type: 'string' } },
          allOf: [
            {
              required: ['endpoint'],
              properties: { endpoint: { type: 'string', format: 'uri' } },
            },
          ],
          if: { required: ['kind'] },
          then: { required: ['endpoint'] },
          else: { required: ['endpoint'] },
          not: { required: ['endpoint'] },
          anyOf: [{ required: ['endpoint'] }],
          oneOf: [{ required: ['endpoint'] }],
        },
      },
    },
  ]);
  const settingsSchema = Object.values(result.definitions.knownPluginSettings)[0];
  const endpoint = settingsSchema.allOf[0].properties.endpoint;

  assert.deepEqual(endpoint.anyOf[0], { type: 'string', format: 'uri' });
  assert.deepEqual(endpoint.anyOf[1].properties.$value, {
    type: 'string',
    format: 'uri',
  });
  assert.equal(settingsSchema.required, undefined);
  assert.equal(settingsSchema.allOf[0].required, undefined);
  assert.equal(settingsSchema.then.required, undefined);
  assert.equal(settingsSchema.else.required, undefined);
  assert.deepEqual(settingsSchema.if.required, ['kind']);
  assert.deepEqual(settingsSchema.not.required, ['endpoint']);
  assert.deepEqual(settingsSchema.anyOf[0].required, ['endpoint']);
  assert.deepEqual(settingsSchema.oneOf[0].required, ['endpoint']);
});

test('matches known schemas by settingsName and validates explicit plugin defaults', () => {
  const chartSchema = {
    properties: {
      pluginsManager: {
        properties: {
          config: {
            properties: {
              plugins: { items: { allOf: [] } },
            },
          },
        },
      },
      config: { properties: { settings: {} } },
    },
  };
  const result = updateValuesSchema(chartSchema, [
    {
      name: '@example/logo',
      pluginManagerName: 'team-logo',
      headlamp: {
        settingsSchema: {
          type: 'object',
          properties: { url: { type: 'string' } },
        },
      },
    },
  ]);
  const itemSchema =
    result.properties.pluginsManager.properties.config.properties.plugins.items.allOf[0];

  assert.equal(itemSchema.if.anyOf[0].properties.name.const, 'team-logo');
  assert.equal(itemSchema.if.anyOf[1].properties.settingsName.const, '@example/logo');
  assert.equal(
    result.properties.config.properties.settings.properties.defaults.properties.plugins.properties[
      '@example/logo'
    ].$ref,
    itemSchema.then.properties.settings.$ref
  );
});

test('rejects references that would resolve outside an imported schema', () => {
  assert.throws(
    () =>
      assertSettingsSchema(
        {
          type: 'object',
          properties: {
            endpoint: { $ref: '#/definitions/endpoint' },
          },
        },
        'plugin/package.json'
      ),
    /references are not supported/
  );
});
