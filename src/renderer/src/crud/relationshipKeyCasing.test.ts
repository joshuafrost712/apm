import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// `related(rec, key)` matches the relationship key exactly (crud/related.ts uses
// `key in rec.relationships`), so a mis-cased key silently returns null instead
// of failing. The compiler cannot see it either, because the argument is a plain
// string. This guard catches a key that differs from a declared relationship
// only by case: `artifacttype` for `artifactType` returned null everywhere it
// was used.
//
// Three limits, so nobody reads more into a pass than it means. The declared
// set is the union over every model in the schema, so a key that is correct on
// one model and wrong on another goes unseen; `organizationScheme` on section
// (schema.tsx:319) and `organizationscheme` on organizationschemestep
// (schema.tsx:1030) are one such pair, and both spellings are used correctly
// today (utils/useStepPermission.ts:48 and :52). The call-site pattern only
// sees a literal key, which is all of them at present. And it reads text, not
// syntax, so a mis-cased key in a comment, or in a nearby call within the same
// 200 characters, would be reported against the related() line: it fails
// noisily rather than quietly, which is the right way round for a guard.

const srcDir = join(__dirname, '..');
const schemaFile = join(srcDir, 'schema.tsx');

const declaredRelationshipKeys = () => {
  const schema = readFileSync(schemaFile, 'utf-8');
  const keys = new Set<string>();
  const re = /(\w+):\s*\{\s*[^{}]*kind:\s*'(?:hasOne|hasMany)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(schema)) !== null) keys.add(m[1]);
  return keys;
};

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return entry === 'node_modules' ? [] : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });

describe('related() relationship keys', () => {
  const keys = declaredRelationshipKeys();

  it('finds the relationship keys declared in the schema', () => {
    expect(keys.size).toBeGreaterThan(20);
    expect(keys.has('artifactType')).toBe(true);
  });

  it('are never a mis-cased version of a declared key', () => {
    const lowerToDeclared = new Map(
      Array.from(keys).map((k) => [k.toLowerCase(), k])
    );
    const offenders: string[] = [];

    for (const file of sourceFiles(srcDir)) {
      const text = readFileSync(file, 'utf-8');
      const re = /\brelated\([\s\S]{0,200}?,\s*'([^']+)'\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        const used = m[1];
        if (keys.has(used)) continue;
        const declared = lowerToDeclared.get(used.toLowerCase());
        if (declared) {
          const line = text.slice(0, m.index).split('\n').length;
          offenders.push(
            `${relative(srcDir, file)}:${line} uses '${used}' for '${declared}'`
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
