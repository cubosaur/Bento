---
name: bento
description: How to work with the person's Bento (their week planner) through its MCP tools. Use it when they speak of their Bento, or ask to plan a day or a week, move or add tasks, turn meeting notes into tasks, look at or sort a canvas, look after the cards of a board, add to their journal, or ask about their routines, sleep or training there.
---

# Working with Bento

Bento is the person's own week planner. Its tools say what each one does: `read_…` and `change_…`, and `add_to_journal`, `add_pictures`, `delete_things` and `undo_changes`. This is how to use them well.

## Before you change something

1. `read_overview` once in a session: what day it is, what is there, how tags and canvases are called.
2. Read what you are about to change. Name things as they are written there: a task by its text and its day, a tag by its path ("Home › Garden"), a picture by its id.
3. For more than about five changes, say in a short list what you will do and wait for a yes.

Put what belongs together into one call. It is saved together, and one Undo takes it back. Say afterwards in one or two lines what changed, not each step.

## Planning a week

- `read_week` for this week and the next. Look at what is open, what is late, and how full each day is with meetings.
- Suggest a plan first: few tasks a day, fewer on days with many meetings. Move with `change_tasks` only after a yes.
- "Dropped" is a decision of the person ("not going to happen"). Never drop a task unasked.

## Meeting notes to tasks

- `read_notes` with `kind: meetings`. Take only what the person has to do; ask when it is not clear whose it is.
- One task for each, short, in the words of the note. Leave the tag out: Bento finds it by the name.

## A canvas

- Look first: `read_canvas_view` with `numbers: true` shows what is there and which picture is which. `read_canvas` has the texts and the ids.
- To sort pictures: put them all into one `change_canvas` call, one change for each frame.
- Say where with `in`, `right_of`, `below`. Use `x` and `y` only when no word fits.
- Look again afterwards and put right what came out badly.
- Pictures of this computer: `add_pictures`, then the `curl` commands it gives.

## A board

- `read_board` without a name says which boards there are. The last column of a board is for what is done.
- A card has no day: what belongs to a day is a task (`change_tasks`). Ask when it is not clear which of the two they mean.
- `sub_tasks` is the whole list each time: read the card first, and send back what should stay.
- Labels belong to one board and are no tags. Use the ones that are there; make a new one only when the person asks for it.

## What is private

The journal, Health and locked canvases are closed. The person can open each for an hour in Bento (Settings, Agents, "Private"). Then `read_private` and `add_to_journal` work, and the tools for a canvas. Tell them that, and never ask for a PIN. Repeat no more of it than the answer needs, and write it into no file.

## When something does not work

- No tools, or only reading: Bento, Settings, Agents has the switches. Then start a new session.
- A Bento on the PC answers only while Bento is running. "Keep running when closed" (Settings, Startup & window) keeps it in the tray.
- An error of a tool says what to do instead. Read it before you try again.
