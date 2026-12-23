# ADR-035: Ask can move to its own window, at `/ask`

**Status:** Accepted · 2026-12-09

## Context

The Ask panel was a docked column 24rem wide (`w-96`) on the right of the
Atlas page. Answers with citations, tables and long place names wrapped
badly in it. The user asked for a wider panel, one they can resize, and a
way to put the conversation on a second screen next to the map.

## Decision

- **The docked panel is 34rem wide by default** (24rem plus 40 %). Its left
  edge is a handle: drag it, or focus it and press the arrow keys. It stays
  between 24rem and 60 % of the window. The width is kept in localStorage
  (`ask.width`), per browser.
- **A pop-out button moves the conversation to a new window at
  `/ask?session=<id>`.** `/ask` is a new path that means one thing, the Ask
  window, for everyone (docs/adr/009). Without `session` it starts a new
  chat. The window reads the session back from the agent like the
  Sessions list does; nothing new in the API.
- **The map tab and the window talk over a `BroadcastChannel` named `ask`**
  (`frontend/src/features/ask/askChannel.ts`). The map sends what "here" is
  (viewport, drawn area, point, selected asset) whenever it changes. The
  window sends back the references an answer streams (layers to draw,
  frames to move to) and clicks on citations. Both are the same origin and
  the same signed-in user; each makes its own API calls with its own
  session, so no credential crosses the channel.
- **While the window is open the docked panel stays closed**, and the Ask
  toggle brings the window forward instead. Closing the window docks the
  conversation again, read back from the agent.
- **The pop-out is not offered while an answer streams**, so one answer is
  never in two places.

## Consequences

- With no Atlas tab open, the window still works; questions are about the
  whole catalog, and the context line says the map is closed.
- A browser without `BroadcastChannel` gets no pop-out button. Every
  supported browser has it.
- The window is a second React app instance: it holds its own copy of the
  session, not a shared one. Two tabs each with a window would each send to
  both windows; one Atlas tab per user is the expected use.
