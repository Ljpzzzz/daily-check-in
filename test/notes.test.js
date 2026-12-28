'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TABLES, toSnapshot, fromSnapshot } = require('../server/schema');
const { CsvStore } = require('../server/store');

const sample = () => ({
  mothers: [], babies: [], staff: [], records: {},
  notes: [
    { id: 'n1', title: '交接笔记, "重点"', md: '# 标题\n\n- 第一条,含逗号\n- **加粗**与`代码`\n\n> 引用\n', updatedAt: '2026-12-28 10:00' },
    { id: 'n2', title: '待办', md: '1. 打疫苗\n2. 回访', updatedAt: '2026-12-28 11:00' }
  ]
});

test('notes 表定义正确，旧快照缺 notes 时补空数组', () => {
  assert.deepEqual(TABLES.notes.fields, ['id', 'title', 'md', 'updated_at']);
  assert.deepEqual(TABLES.notes.bools, []);
  assert.deepEqual(toSnapshot({}).notes, []);
  assert.deepEqual(fromSnapshot({ records: {} }).notes, []);
});

test('notes 快照与 CSV 表双向映射（中文、逗号、引号、换行）', () => {
  const tables = fromSnapshot(sample());
  assert.equal(tables.notes.length, 2);
  assert.equal(tables.notes[0].title, '交接笔记, "重点"');
  assert.equal(tables.notes[0].updated_at, '2026-12-28 10:00');
  const back = toSnapshot(tables);
  assert.deepEqual(back.notes, sample().notes);
});

test('CsvStore 读写往返保留 Markdown 原文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-care-notes-'));
  try {
    const store = new CsvStore(dir);
    store.save(sample());
    assert.ok(fs.existsSync(path.join(dir, 'notes.csv')));
    assert.deepEqual(store.load().notes, sample().notes);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
