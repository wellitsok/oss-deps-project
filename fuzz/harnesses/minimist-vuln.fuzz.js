'use strict';
// fuzz target: minimist@1.2.0 (含已知漏洞的历史版本, 作为对照组)
const minimist = require('minimist-1.2.0');

module.exports.fuzz = function (data) {
  const s = Buffer.from(data).toString('utf8');
  if (s.length > 512) return;
  try {
    minimist(s.split(/\s+/));
    if (Object.keys(Object.prototype).length > 0) {
      throw new Error('PROTOTYPE_POLLUTION: ' + JSON.stringify(Object.keys(Object.prototype)) + ' via input: ' + s.slice(0, 120));
    }
  } catch (e) {
    if (String(e.message).startsWith('PROTOTYPE_POLLUTION')) throw e;
  }
};
