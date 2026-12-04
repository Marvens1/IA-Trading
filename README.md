# Agile Agenda

## Timeline model

This calendar uses a virtual timeline rather than civil dates:

- A WorkYear contains 12 numbered Months.
- Each Month contains 30 numbered Days.
- Each Day runs from `09:00` to `17:00`.

The Month view organizes numbered Days into a standard seven-column week grid. The week view shows the selected Day and the next six timeline Days; the Day view shows one Day. Month and Day navigation wrap through the agile timeline; no browser or system date is used.

## React timeline hook

Subscribe to events as the timeline cursor passes their start time:

```jsx
import { useTimelineEvent } from "./timeline.js";

function TimelineListener() {
  useTimelineEvent(({ event, position, reachedAt }) => {
    console.log("Reached", event.title, position, reachedAt);
    // Trigger application-specific automation here.
  });

  return null;
}
```

`useTimelineEvent` listens to events reached by playback, scrubbing, time entry, and the next-event control. The callback receives the event, `{ workYear, month, day }`, and its `reachedAt` time.

For non-React consumers, `subscribeToTimelineEvents(callback)` returns an unsubscribe function. The same notifications are dispatched as the browser event `calendar:event-reached` with the payload in `event.detail`.

## Run

```sh
npm install
npm run dev
```

## Copilot CLI and Node.js API

The project installs both the `copilot` CLI and GitHub's official Node.js SDK. Sign in once from the project directory if needed:

```sh
npx copilot login
```

In one terminal, start the Express API. It creates `data/calendar.sqlite` on first run and seeds demo events if the event table is empty:

```sh
npm run server
```

In another terminal, run Vite. Its `/api` requests are proxied to Express:

```sh
npm run dev
```

The frontend uses these REST endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/events` | List events |
| `GET` | `/api/events/:id` | Read one event with its description and invitees |
| `POST` | `/api/events` | Create an event |
| `PUT` | `/api/events/:id` | Update an event |
| `DELETE` | `/api/events/:id` | Delete an event |
| `GET` | `/api/calendars` | List calendars |
| `GET` | `/api/team-members` | List members/invitees |
| `GET` | `/api/team-members/:id` | Read a member |
| `POST` | `/api/team-members` | Add a member with a generated UUID and unique email |
| `PUT` | `/api/team-members/:id` | Update a member |
| `DELETE` | `/api/team-members/:id` | Delete a member not assigned to an event |
| `GET` | `/api/events/:id/invitees` | List an event’s invitees |
| `POST` | `/api/copilot/actions/create-file` | Generate a `.md` or `.json` file in the dedicated workspace |
| `GET` | `/api/copilot/agents` | List the five specialist personas and weekdays |
| `POST` | `/api/copilot/agents/poems` | Generate one weekday poem from each writing agent |
| `GET` | `/api/timeline` | Read the persisted automated timeline position |
| `POST` | `/api/timeline` | Seek or pause/resume the backend timeline |
| `GET` | `/api/agents/poems` | Read scheduled poem status and generated report paths |
| `GET` | `/api/website-study` | Read the BANJ study plan, assignments, task states, and report paths |
| `GET` | `/api/team-chat` | Read persisted team chat messages; supports `after` and `limit` |
| `GET` | `/api/team-chat/agents` | List agents available as chat recipients |
| `POST` | `/api/team-chat` | Send a message to everyone or one agent, optionally as a persistent instruction |
| `GET` | `/api/trading` | Read the simulated portfolio, recent trading runs and transactions |
| `GET` | `/api/trading/messages` | Read trading discussion messages; supports `after` and `limit` |
| `GET` | `/api/trading/market?asset=BTC` | Read BTC or ETH Kraken ticker and 15-minute OHLC candles |
| `POST` | `/api/trading/orders` | Submit an idempotent simulated market order |

Events use `{ title, description, workYear, month, day, start, end, calendar, color, invitees }`. Descriptions are stored as Markdown; `invitees` is a list of team-member UUIDs. The API validates the agile date and the 09:00–17:00 time range.

The **Copilot démo** link opens `/demo`, where a prompt, safe filename, and `.md`/`.json` choice call the create-file action. The server writes only under `workspace/copilot/`, never overwrites an existing file, and does not give Copilot filesystem or terminal tools.

The **Équipe d’agents** link opens `/agents`, the simulated trading dashboard. The original manual poem demo remains available at `/poems`.

The backend timeline starts automatically when `npm run server` runs. It persists its position in SQLite and advances by five virtual minutes every 15 seconds (a virtual day takes about 24 minutes, excluding pauses). The calendar's play/pause, seek, and date controls synchronize with the persisted backend timeline. Automation runs only while the API process is running. Automatic poem generation is disabled by default; set `ENABLE_POEM_AUTOMATION=true` when starting the API to re-enable the legacy scheduled poem events. The manual poem demo and old reports remain available.

## Simulated crypto trading

The team uses a **paper account only**: initially 500 USD, BTC and ETH only, no leverage and no short selling. No broker credentials or real order execution exist. Every five virtual minutes from 09:05 through 17:00, when the timeline crosses a scheduled time, the API retrieves the public Kraken BTC/USD and ETH/USD ticker, and five specialists discuss the available 24-hour data in sequence, seeing previous colleagues' contributions. The lead uses a simulated senior-trader profile modeled on more than 20 years of experience; this is a persona, not verified real-world experience or credentials. The lead makes one simulated BUY, SELL or HOLD decision after the discussion. A fresh quote is retrieved before execution. The dedicated `/trading-chat` shows these exchanges and decisions; they also remain in the team chat. To send a message to agents, use the team chat. The timeline waits until the discussion finishes; pausing remains possible, but seeking during a discussion is blocked.

SQLite transactions enforce at most 10% of current estimated equity per new position and at most 1% theoretical loss from entry to the specified stop, sufficient cash, one position per asset and no short selling. A failed quote, invalid model decision or failed risk check is reported as a failed run, not a transaction. The 10% entry limit does not automatically rebalance positions after prices move. Simulated stops are checked **only during scheduled analyses**, and sell at the observed last price when crossed; gaps can cause losses greater than 1%. The simulation uses the last traded price without modeling fees, spread, liquidity or slippage, so results are optimistic and are not forecasts or guarantees. Kraken's ticker does not provide the time of its last trade; the dashboard shows the retrieval time, and valuations based on an older snapshot may be stale.

Each virtual date and scheduled time runs at most once, even after seeking backwards or restarting; failed or interrupted runs are not automatically retried. Forward seeks on the same virtual day trigger only the **latest** five-minute slot crossed, even while paused; intervening slots are skipped. Jumping to another day does not backfill skipped analyses. The service does not continuously monitor positions while stopped or between runs. Five virtual minutes normally take 15 real seconds, but agent discussions pause the timeline and may take substantially longer and consume Copilot usage. Chat agents have read-only tools for current market data and the simulated account; they cannot place real orders or directly execute paper trades from chat.

The `/trading` terminal displays Kraken public 15-minute OHLC candles in real-world time, positions, recent agent decisions and discussion. A manual simulated market order fetches a fresh ticker, uses the same server-side risk limits as agent orders, and is rejected while an agent analysis is active. BUY requires `amountUsd` and `stopPrice`; SELL closes the entire position. Send JSON `{ id, action, asset, amountUsd, stopPrice }`, with `id` a UUID v4, `action` BUY or SELL, and `asset` BTC or ETH. Retrying the identical request with the same ID returns the existing transaction; reusing the ID for different parameters is rejected. Manual and agent trades share the same persisted account and history. The UI requires confirmation, and no real order is ever placed. Prices can change between confirmation and execution, and the same stop and market-data limitations described above apply.

The terminal and agent dashboard show simulated realized, unrealized and total profit/loss. Realized profit/loss is cash plus the entry cost of open positions minus initial capital; this relies on the current model having no deposits, withdrawals or fees. Unrealized profit/loss is the difference between the quoted value and entry cost of open positions; total profit/loss is their sum, with percentage measured against initial capital. The terminal uses its latest fetched ticker for all positions, while the agent dashboard uses the last recorded trading snapshot. The retrieval time and possible stale data are shown, and unavailable prices produce an unknown result rather than zero. Fees, spread and slippage are not modeled.

On first API startup, the project lead records the BANJ public navigation inventory in `workspace/copilot/website-study/banj-website-study-plan.md`. The five agents receive up to one of the 16 inventoried pages or linked sections each at 09:05–09:08, in four batches. Headless Chrome renders the pages before the server extracts their visible headings, navigation, links, and main content. The server visits only inventoried public paths on `https://banj.ht`, follows same-origin redirects only, does not submit forms, and sends extracted page text to Copilot for French Markdown analysis. The virtual clock waits while the current agent batch is running, then moves to the next assigned minute; after the last batch, the study ends at 17:00. Individual reports are saved in `workspace/copilot/website-study/reports/`, and assignment status/errors are returned by `GET /api/website-study`. Set `CHROME_PATH` if Chrome is installed at a non-default location.

The **Chat équipe** link opens `/team-chat`. Messages and event replies are persisted in SQLite. Each user message immediately triggers a response from its selected agent; messages sent to `everyone` trigger a response from every agent. Agents can use the `visit_banj_link` tool to open rendered public pages on `https://banj.ht`, inspect headings and visible text, and follow internal links discovered on those pages. Each user-triggered conversation shares an eight-page visit limit and caches repeat visits. Navigation is restricted to HTTPS on the exact `banj.ht` host; non-GET requests and off-site browser requests are blocked, and page content is treated as untrusted input. This chat browsing can follow internal public links beyond the original study inventory; the scheduled study remains limited to its assigned inventory.

The chat separates the general conversation from a direct conversation for each agent. Messages addressed to an agent and its direct replies, including existing messages, appear in that agent's conversation rather than the general feed. Broadcasts, automated events and agent-to-agent exchanges remain in the general feed. An agent receives up to 12 recent messages from its direct conversation as context for a new direct message. Persistent instructions still follow their original recipient rules. This is organization within the local application, not access control: the API and SQLite store do not provide per-user authentication. `GET /api/team-chat?conversation=everyone` or `?conversation=<agent-id>` filters before pagination; omitting the parameter retains the original unfiltered API.

Agents can use the `send_private_team_message` tool to send private messages to one teammate or separate private orders to all other agents (`all_agents`); addressed agents reply privately to the sender. The project lead takes initiative: it checks available information and tools, makes and states reasonable assumptions for nonessential details, delegates executable team tasks immediately, and asks the user only when an essential, consequential decision cannot be safely inferred. Its private instructions are included in recipients' future prompts. Internal exchanges are capped at two handoffs and 12 private messages per user-triggered conversation to prevent runaway reply loops. The shared chat displays these direct messages and their replies.

Agents can also use restricted calendar tools to list all regular events, search by agile date/title/calendar, read one event by ID, and create, update, or delete a regular calendar event when clearly requested. They must read the calendar before answering questions about the schedule, availability, or conflicts; before deletion they must identify the exact event ID from an explicit user request. For messages to everyone, the project lead coordinates calendar mutations so the team does not create duplicates. The tools validate WorkYear dates, 09:00–17:00 times, calendar IDs, and invitees; agents ask for clarification instead of modifying or deleting an ambiguous event. Automated timeline and website-study entries cannot be deleted with the agent tool. User messages are persistent instructions by default and are included in the targeted agent's or whole team's future poem and website-study prompts. Turn off the checkbox to send a non-persistent chat message. When a timeline event starts an agent task, the chat records the event, the agent's intent, and a final decision/result (or an explicit error). Send messages as `{ recipientId, content, persistentInstruction }`, where `recipientId` is `everyone` or one of the IDs returned by `/api/team-chat/agents`; the response includes the saved message and the agents that were triggered.

Send a Copilot prompt through the same API:

```sh
curl -X POST http://127.0.0.1:3001/api/copilot \
  -H 'content-type: application/json' \
  -d '{"prompt":"Summarize how this agile calendar works."}'
```

Or call the SDK wrapper from another Node.js module in this project:

```js
import { promptCopilot } from "./server/copilot.js";

const answer = await promptCopilot("Summarize how this agile calendar works.");
console.log(answer);
```

The API binds to loopback only. Copilot prompts are length-limited and use text-only sessions (no file or terminal tools). Set `PORT` or `COPILOT_MODEL` to override the defaults. `SQLITE_DB_PATH` can override the database file location.
