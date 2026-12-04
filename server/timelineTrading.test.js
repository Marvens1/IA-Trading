import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "calendar-trading-timeline-"));
process.env.SQLITE_DB_PATH = join(directory, "test.sqlite");
delete process.env.ENABLE_POEM_AUTOMATION;
const { db } = await import("./database.js");
const { getTimelineState, listAgentTimelineEvents, updateTimeline } = await import("./automatedTimeline.js");
const { getTradingStatus } = await import("./tradingStore.js");
const { hasActiveTradingRuns, stopTrading } = await import("./trading.js");
const { appendTeamMessage, getTeamMessages, getTradingMessages } = await import("./teamChat.js");

after(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test("five-minute crossings run once, coalesce seeks, surface errors and do not backfill other days", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("market unavailable"); };
  try {
    updateTimeline({ playing: false, position: { workYear: 1, month: 1, day: 2 }, minute: 584 });
    assert.equal(getTradingStatus().runs.length, 0);
    updateTimeline({ minute: 585 });
    assert.equal(hasActiveTradingRuns(), true);
    await stopTrading();
    assert.equal(getTradingStatus().runs[0].status, "failed");
    assert.match(getTeamMessages().at(-1).content, /market unavailable/);
    assert.equal(getTradingStatus().trades.length, 0);
    updateTimeline({ minute: 584 });
    updateTimeline({ minute: 585 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 1);
    updateTimeline({ minute: 589 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 1);
    updateTimeline({ minute: 590 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 2);
    updateTimeline({ minute: 845 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 3);
    assert.deepEqual(getTradingStatus().runs.map((run) => run.minute), [845, 590, 585]);
    updateTimeline({ minute: 1020 });
    await stopTrading();
    assert.equal(getTradingStatus().runs[0].minute, 1020);
    updateTimeline({ position: { workYear: 1, month: 1, day: 3 }, minute: 540 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 4);
    updateTimeline({ minute: 544 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 4);
    updateTimeline({ minute: 545 });
    await stopTrading();
    assert.equal(getTradingStatus().runs.length, 5);
    assert.equal(getTradingStatus().runs[0].minute, 545);
    assert.equal(getTimelineState().playing, false);
    assert.deepEqual(listAgentTimelineEvents(), []);

    appendTeamMessage({ senderId: "user", messageType: "message", content: "Message sans rapport" });
    const messages = getTradingMessages();
    assert.equal(messages.length, 10);
    assert.ok(messages.every((message) => message.eventId && message.content !== "Message sans rapport"));
    assert.deepEqual(getTradingMessages({ after: messages[0].sequence }).map((message) => message.id), messages.slice(1).map((message) => message.id));
    assert.deepEqual(getTradingMessages({ limit: 2 }).map((message) => message.id), messages.slice(-2).map((message) => message.id));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
