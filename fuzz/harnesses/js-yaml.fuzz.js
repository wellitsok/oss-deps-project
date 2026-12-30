'use strict';
// fuzz target: js-yaml (最新版) —— YAML 解析
// 检测目标: 未捕获的解析器内部异常 (绕过正常错误通道的错误)、原型污染
const yaml = require('js-yaml');

module.exports.fuzz = function (data) {
  const s = Buffer.from(data).toString('utf8');
  if (s.length > 1024) return;
  const before = Object.keys(Object.prototype).length;
  try {
    yaml.load(s);
  } catch (e) {
    // YAMLException 是正常错误通道; 其他异常 (TypeError/RangeError 等) 视为缺陷信号
    if (!(e && e.name === 'YAMLException')) {
      throw new Error('UNEXPECTED_ERROR_TYPE: ' + e.name + ': ' + String(e.message).slice(0, 100) + ' via input: ' + s.slice(0, 120));
    }
  }
  if (Object.keys(Object.prototype).length > before) {
    throw new Error('PROTOTYPE_POLLUTION via input: ' + s.slice(0, 120));
  }
};
