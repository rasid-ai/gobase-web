# ADR-043: Ask can be asked about a clicked feature

**Status:** Accepted · 2026-12-23 · Adds a field to the Ask context (docs/adr/023)

## Context

A click on a drawn feature shows its attributes in a card (docs/adr/042).
Ali, 2026-12-23: the user should be able to ask the agent to tell them more
about that feature, and the agent should get the attributes with the
question.

The Ask context carried the viewport, a point or an area, and the selected
asset. It had no way to say "this one shape". The agent has no tool that
fetches one feature: features have no id in the knowledge base.

## Decision

- **The card gets a "Tell me more" button.** It opens Ask and sends the
  question "Tell me more about this feature." While an answer is streaming
  the button is disabled. With the Ask window open (docs/adr/035) the
  question is asked there.
- **While the card is open, every question carries the feature**, typed ones
  too. The line above the box adds "· 1 feature clicked". Closing the card
  takes the feature out of the next question.
- **The context gets an optional `feature`**: `{asset_id, properties}`. The
  backend passes it to the agent unchanged after checking it.
- **Caps:** at most 40 attributes, names up to 100 characters, text values up
  to 200, plain values only (text, number, true/false, null). The frontend
  trims to the caps: it drops empty attributes, turns a list or an object
  into its JSON text, cuts long text with "…", and keeps the first 40. The
  backend answers 400 to anything over. The agent checks the same caps
  (gobase-agent docs/adr/016).
- **The attributes come from the browser.** They are the ones `/data`
  already returned; the backend does not read the file again.

## What the agent does with it

The agent puts the attributes in the note it adds to the question, not in
its system prompt, marks them as data, and lets the answer cite the
feature's asset without a tool call (gobase-agent docs/adr/016).

## Consequences

- The frontend still computes no answer: it sends data it already shows.
- A user who alters their own request can send made-up attributes. They can
  only mislead their own answer; the caps limit how much text they can add.
- A feature with more than 40 filled attributes is sent cut short, and the
  card does not say so.
- Checked in vitest and pytest. **Not yet tried in a browser with a real
  model.**
