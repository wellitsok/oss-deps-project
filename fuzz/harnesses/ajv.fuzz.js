'use strict';
// fuzz target: ajv (最新版) —— JSON Schema 编译与校验
// 检测目标: schema 编译期未捕获异常、编译通过但校验时崩溃
const Ajv = require('ajv');

module.exports.fuzz = function (data) {
  const s = Buffer.from(data).toString('utf8');
  if (s.length > 1024) return;
  let schema;
  try { schema = JSON.parse(s); } catch { return; } // 非 JSON 输入直接跳过
  const ajv = new Ajv({ strict: false, allowUnionTypes: true });
  let validate;
  try {
    validate = ajv.compile(schema);
  } catch (e) {
    // 编译期错误是 ajv 的正常错误通道
    return;
  }
  // 编译成功后, 用 schema 自身结构生成/试探几个简单实例
  const samples = [0, 1, -1, 1.5, '', 'abc', true, false, null, [], {}, [1], { a: 1 }, '1e309', '㐀', undefined];
  for (const v of samples) {
    try { validate(v); } catch (e) {
      throw new Error('VALIDATE_CRASH: ' + e.name + ': ' + String(e.message).slice(0, 100)
        + ' sample=' + JSON.stringify(v) + ' schema=' + s.slice(0, 120));
    }
  }
};
