'use strict';
// fuzz target: minimist (最新版) —— 命令行参数解析
// 检测目标: 原型污染 (prototype pollution), 已知 CVE-2020-7598 / CVE-2021-44906
const minimist = require('minimist');

module.exports.fuzz = function (data) {
  const s = Buffer.from(data).toString('utf8');
  if (s.length > 512) return;
  try {
    const args = minimist(s.split(/\s+/));
    // 原型污染检测: 解析后 Object 原型链上不得出现新属性
    const probe = {};
    probe.__proto__; // eslint-disable-line
    if (Object.keys(Object.prototype).length > 0) {
      throw new Error('PROTOTYPE_POLLUTION: ' + JSON.stringify(Object.keys(Object.prototype)) + ' via input: ' + s.slice(0, 120));
    }
    if (args.__proto__ && args.__proto__ !== Object.prototype) {
      throw new Error('ARGS_PROTO_TAMPERED via input: ' + s.slice(0, 120));
    }
  } catch (e) {
    if (String(e.message).startsWith('PROTOTYPE_POLLUTION') || String(e.message).startsWith('ARGS_PROTO_TAMPERED')) throw e;
    // 其余为正常解析异常, 吞掉
  }
};
