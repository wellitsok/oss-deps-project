'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const copyFrom = require('pg-copy-streams').from;
const config = require('./config');

const pool = new Pool(config.db);

async function initSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  console.log('[db] schema ready');
}

// COPY 批量写入 (TSV), rows: object[] 按 columns 顺序取值
function tsvEscape(v) {
  if (v === null || v === undefined) return '\\N';
  return String(v)
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

function copyInto(client, table, columns, rows) {
  return new Promise((resolve, reject) => {
    const stream = client.query(
      copyFrom(`COPY ${table} (${columns.join(',')}) FROM STDIN WITH (FORMAT text)`)
    );
    stream.on('error', reject);
    stream.on('finish', resolve);
    let i = 0;
    function writeNext() {
      while (i < rows.length) {
        const row = rows[i++];
        const line = columns.map((c) => tsvEscape(row[c])).join('\t') + '\n';
        if (!stream.write(line)) { stream.once('drain', writeNext); return; }
      }
      stream.end();
    }
    writeNext();
  });
}

// 在已有事务内幂等合并: COPY 到临时表再 ON CONFLICT DO NOTHING
async function mergeInto(client, table, columns, rows) {
  if (!rows.length) return 0;
  const staging = `stg_${table}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await client.query(`CREATE TEMP TABLE ${staging} (LIKE ${table}) ON COMMIT DROP`);
  await copyInto(client, staging, columns, rows);
  const res = await client.query(
    `INSERT INTO ${table} (${columns.join(',')})
     SELECT ${columns.join(',')} FROM ${staging}
     ON CONFLICT DO NOTHING`
  );
  await client.query(`DROP TABLE ${staging}`);
  return res.rowCount;
}

/**
 * 批量写入, 幂等: 先 COPY 进临时表, 再 ON CONFLICT DO NOTHING 合并到目标表,
 * 避免重跑/重复数据撞主键中断整个批次。
 */
async function copyRows(table, columns, rows) {
  if (!rows.length) return 0;
  const client = await pool.connect();
  try {
    const staging = `stg_${table}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    await client.query(`CREATE TEMP TABLE ${staging} (LIKE ${table}) ON COMMIT DROP`);
    await client.query('BEGIN');
    await copyInto(client, staging, columns, rows);
    const res = await client.query(
      `INSERT INTO ${table} (${columns.join(',')})
       SELECT ${columns.join(',')} FROM ${staging}
       ON CONFLICT DO NOTHING`
    );
    await client.query('COMMIT');
    return res.rowCount;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { pool, initSchema, copyRows, copyInto, mergeInto, tsvEscape };
