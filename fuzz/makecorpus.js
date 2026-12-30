'use strict';
// 种子语料: 为每个 harness 生成初始 corpus
const fs = require('fs');
const path = require('path');

const CORPUS = {
  'minimist': [
    '--foo=bar', '-x 3', '--a --b --c', '--num=42', '-abc', '--x.y=1',
    '--arr[]=1 --arr[]=2', '--key value', '--=empty', '--a.b.c=deep',
    '--proto.x=1', '--__proto__=x', 'plain words here', '-',
    '--n=-0.5', '--flag=--other',
  ],
  'js-yaml': [
    'a: 1\nb: 2\n', '- 1\n- 2\n- 3\n', 'a: &x 1\nb: *x\n',
    'obj:\n  k: [1, 2, {z: 3}]\n', '---\ndoc: 2\n', '%YAML 1.2\n---\na: 1\n',
    '!!str 42\n', 'a: !!timestamp 2020-01-01\n', '? k\n: v\n',
    'a: *undefined\n', '&a a: &b *a\n', 'a: [1, [2, [3]]]\n',
    'date: 2001-12-14\n', 'folded: >\n  a\n  b\n', 'lit: |\n  x\n  y\n',
  ],
  'ajv': [
    '{"type":"object"}', '{"type":"string","minLength":1}',
    '{"type":"number","minimum":0,"maximum":10}', '{"type":"array","items":{"type":"integer"}}',
    '{"properties":{"a":{"type":"string"}},"required":["a"]}',
    '{"$ref":"#/definitions/x","definitions":{"x":{"type":"string"}}}',
    '{"type":["string","number"]}', '{"enum":[1,"a",null]}',
    '{"type":"object","additionalProperties":false,"properties":{"p":{"type":"boolean"}}}',
    '{"allOf":[{"type":"string"},{"maxLength":5}]}', '{"const":"fixed"}',
    '{"type":"string","pattern":"^a+$"}', '{"oneOf":[{"type":"number"},{"type":"string"}]}',
    '{"format":"date-time","type":"string"}', '{"type":"integer","multipleOf":3}',
  ],
};

const root = path.resolve(__dirname);
for (const [name, seeds] of Object.entries(CORPUS)) {
  const dir = path.join(root, 'corpus', name);
  fs.mkdirSync(dir, { recursive: true });
  seeds.forEach((s, i) => fs.writeFileSync(path.join(dir, `seed_${i}.txt`), s));
  console.log(`[corpus] ${name}: ${seeds.length} seeds`);
}
