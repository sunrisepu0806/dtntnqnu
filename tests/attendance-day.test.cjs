const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers.cjs");
const { attendanceDay } = load("lib/attendance-day.ts");

test("monthly rankings use the attended session even when entered or approved next month", () => {
  const timestamp = new Date("2026-11-07T09:00:00Z");
  const activity = { date: "2026-09-30", sessions: [{id:"second", date:"2026-10-31"}] };
  assert.equal(attendanceDay({sessionDate:"2026-10-31", timestamp}, activity), "2026-10-31");
  assert.equal(attendanceDay({sessionId:"second", timestamp}, activity), "2026-10-31");
  assert.equal(attendanceDay({sessionId:"2026-10-31-1", timestamp}), "2026-10-31");
  assert.equal(attendanceDay({timestamp}, activity), "2026-09-30");
  assert.equal(attendanceDay({timestamp: new Date("2026-12-31T17:00:00Z")}), "2027-01-01");
});

test("public ranking retrieves late legacy attendance in the activity month and counts overlapping queries once", async () => {
  const recorded = new Date("2026-12-07T01:00:00Z");
  const data = {
    activities: { november: {date:"2026-11-30", points:7} },
    attendance: {
      old: {studentId:"demo", activityId:"november", timestamp:recorded},
      recent: {studentId:"demo", activityId:"november", sessionDate:"2026-11-30", timestamp:recorded},
      removed: {studentId:"demo", activityId:"november", archived:true, timestamp:recorded},
    },
    department_tasks: {},
    public_cache: {},
  };
  const reads = { ledgers: 0, cache: 0 };
  const document = (name,id) => ({
    id, exists:id in data[name], data:()=>data[name][id],
    async get() { if (name === "public_cache") reads.cache++; return document(name,id); },
    async set(value) { data[name][id] = value; },
  });
  function collection(name, filters = []) {
    return {
      where(field, op, value) { return collection(name,[...filters, row => {
        const v = row[field];
        if (v == null) return false;
        if (op === "in") return value.includes(v);
        if (op === ">=") return v >= value;
        if (op === "<=") return v <= value;
        return v < value;
      }]); },
      select() { return this; },
      doc(id) { return document(name,id); },
      async get() { if (name !== "activities") reads.ledgers++; return {docs:Object.entries(data[name]).filter(([,row]) => filters.every(f=>f(row))).map(([id]) => document(name,id))}; },
    };
  }
  // Each load is a fresh server instance with an empty in-memory cache.
  const startServer = () => load("lib/member-report.ts", {
    "@/lib/firebase-admin": {adminDb:()=>({collection,getAll:async (...refs)=>refs.slice(0,-1)})},
    "@/lib/attendance-day":{attendanceDay},
    "@/lib/monthly-report":load("lib/monthly-report.ts"),
    "@/lib/member-report-cache":{memberCache:new Map()},
  }).reportResponse;
  async function ranking(month, GET = server) {
    const response = await GET(new Request("http://localhost/?month="+month));
    assert.equal(response.status,200);
    return (await response.json()).rows;
  }
  const server = startServer();
  const rows = await ranking("2026-11");
  assert.equal(rows.length,1);
  assert.equal(rows[0].group,2);
  assert.equal(rows[0].points,14);
  assert.deepEqual(data.public_cache["ranking-2026-11"].rows, rows, "the result is stored for other servers");

  const { ledgers, cache } = reads;
  assert.ok(ledgers > 0);
  assert.deepEqual(await ranking("2026-11"), rows);
  assert.deepEqual(reads, { ledgers, cache }, "the same server answers from memory, with no reads");
  assert.deepEqual(await ranking("2026-11", startServer()), rows);
  assert.deepEqual(reads, { ledgers, cache: cache + 1 }, "a new server reads only the stored result");

  data.public_cache["ranking-2026-11"].computedAt = 0;
  assert.deepEqual(await ranking("2026-11", startServer()), rows);
  assert.ok(reads.ledgers > ledgers, "an expired result is computed again");

  assert.deepEqual(await ranking("2026-12"),[]);
});
