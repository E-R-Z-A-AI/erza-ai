# Permissions

Everything that can stop an agent from doing something in the selected project, or let it, in the order a request meets it. Open it from the project menu, or from **Why?** on a refused request in a conversation.

## The layers

1. **Never allowed**: what ERZA refuses whatever you set: deleting outside the project, credentials, pushing code, unknown hosts, and anything risky in a run nobody watches. It is shown so you can see it; it cannot be changed, and it has no button.
2. **Data guard**: stops a chat that has seen a secret or a protected file from sending data off this computer. Changed in Settings.
3. **Persona limits**: a persona can refuse a whole kind of step. Changed on the persona.
4. **Task files**: a workflow step that hands out work limits each helper to the files it may change. Set on the step in Workflows.
5. **Approvals**: for each kind of step, ask you first or allow it and log it, and whether Codex may have full access.
6. **Rules**: commands and scripts this project allows without asking.

The first layer that decides wins, and a refusal always beats an allow further down. When nobody is there, anything that would ask you is refused instead.

## Why was this refused?

**Why?** on a refused or expired request opens this screen on the layer that decided, with the exact setting marked, the reason in plain words and the smallest change that would let it through, with its warning. The change opens the same control, with the same confirm, as anywhere else. Older entries without details open the layer ERZA can tell from them.

## Test a request

Choose a tool, type a command or a path, and press **Check**. Nothing runs and nothing is read: you see whether it would be allowed, refused or put to you, which layer said so, and what each layer thought. The command text is not kept; the Activity log keeps only a hash of it. Checks are limited to a number per minute.
