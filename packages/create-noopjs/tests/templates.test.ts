import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const templatesDir = resolve(here, '../src/templates');

function render(template: string, values: Record<string, string>): string {
  let output = template;
  for (const [key, value] of Object.entries(values)) {
    output = output.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value);
  }
  return output;
}

describe('create-noopjs templates', () => {
  for (const template of readdirSync(templatesDir, { withFileTypes: true })) {
    if (!template.isDirectory()) continue;

    it(`${template.name} pins the current framework version`, () => {
      const raw = readFileSync(
        resolve(templatesDir, template.name, 'package.json.template'),
        'utf8',
      );
      expect(raw).not.toContain('0.0.1');
      expect(raw).toContain('{{noopVersion}}');

      const pkg = JSON.parse(render(raw, { name: 'test-app', noopVersion: '3.0.0' }));
      for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
        if (name.startsWith('@noopjs/')) {
          expect(version).toBe('^3.0.0');
        }
      }
    });
  }
});
