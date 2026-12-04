// Chạy bài kiểm thử viết bằng TypeScript cho lib/fee-logic.ts, không cần Firestore.
const { load } = require('./helpers.cjs');
load('tests/fee-logic.spec.ts', {
  'node:test': require('node:test'), 'node:assert/strict': { default: require('node:assert/strict') }, '@/lib/fee-logic': load('lib/fee-logic.ts'),
}, { structuredClone });
