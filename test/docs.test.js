// The README's endpoint and error-code tables must match the code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MESSAGES } = require('../src/errors');
const { STATUS } = require('../src/http/errors');

const root = path.join(__dirname, '..');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const section = (heading) => {
  const start = readme.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `README has "${heading}"`);
  const rest = readme.slice(start + heading.length + 2);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
};
const tableRows = (text) => text.split('\n').filter((l) => /^\| *[^-| ]/.test(l)).slice(1) // skip the header row
  .map((l) => l.slice(1, -1).split(' | ').map((c) => c.trim()));

test('the README error table lists every code with its status and message, and nothing else', () => {
  const rows = tableRows(section('### Error codes'));
  const documented = Object.fromEntries(rows.map(([code, status, message]) => [code.replace(/`/g, ''), [Number(status), message]]));
  const actual = Object.fromEntries(Object.keys(MESSAGES).map((c) => [c, [STATUS[c], MESSAGES[c]]]));
  assert.deepEqual(documented, actual);
});

test('the README endpoint table lists every route with its method and access level, and nothing else', () => {
  const routesSrc = fs.readFileSync(path.join(root, 'src/http/routes.js'), 'utf8');
  const actual = [...routesSrc.matchAll(/route\('([A-Z]+)', \/\^(.+?)\$\/, '([a-z]+)'/g)]
    .map(([, method, pattern, access]) => `${method} ${pattern.replace(/\\\//g, '/').replace(/\(\\d\+\)/g, ':param')} ${access}`).sort();
  assert.ok(actual.length >= 15, 'found the routes in routes.js');
  const rows = tableRows(section('## API').split('### Examples')[0]);
  const documented = rows.map(([method, p, access]) => `${method} ${p.replace(/`/g, '').replace(/:\w+/g, ':param')} ${access}`).sort();
  assert.deepEqual(documented, actual);
});

test('the README coverage totals match docs/coverage.md', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/coverage.md'), 'utf8');
  const [, lines, branches, functions] = /\*\*All files\*\* \| \*\*([\d.]+)%\*\* \| \*\*([\d.]+)%\*\* \| \*\*([\d.]+)%\*\*/.exec(doc);
  assert.match(readme, new RegExp(`${lines}% lines, ${branches}% branches, ${functions}% functions`));
});
