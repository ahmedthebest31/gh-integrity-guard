import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const manifest = JSON.parse(readFileSync(join(srcDir, 'manifest.json'), 'utf8'));
const exists = (rel) => existsSync(join(srcDir, rel));

test('the manifest is a valid MV3 manifest', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.name.length > 0 && manifest.name.length <= 75);
});

test('the store-facing strings fit the stores', () => {
  assert.ok(manifest.description.length <= 132, `description is ${manifest.description.length} characters`);
  assert.ok(manifest.name.length <= 45, 'Chrome truncates names over 45 characters');
});

test('every file the manifest references exists', () => {
  const referenced = [
    manifest.action?.default_popup,
    manifest.options_ui?.page,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
    ...(manifest.content_scripts ?? []).flatMap((script) => script.js ?? []),
    ...(manifest.web_accessible_resources ?? []).flatMap((entry) => entry.resources ?? []),
  ].filter(Boolean);

  assert.ok(referenced.length > 0);
  for (const file of referenced) {
    assert.ok(exists(file), `${file} is listed in manifest.json but missing from src/`);
  }
});

test('permissions stay minimal', () => {
  assert.deepEqual(manifest.permissions, ['storage']);
  for (const host of manifest.host_permissions ?? []) {
    assert.ok(host.startsWith('https://'), `${host} should be https only`);
  }
});

test('the Firefox build settings are present', () => {
  assert.equal(manifest.browser_specific_settings?.gecko?.id, 'gh-integrity-guard@ahmedthebest31.com');
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
});
