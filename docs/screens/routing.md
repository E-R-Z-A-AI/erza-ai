# Routing

ERZA picks the agent, the model and the effort for each piece of work, and shows the pick before anything runs. It lives under **Routing** on [Models](models.md); a project can prefer an agent for a kind of work, and a persona can be set to **ERZA picks**.

## What you see

When a new chat is on **Auto**, one line shows the pick: the agent, the model, the effort, the reason and what it should cost. **Why** lists what was read (the kind of work, its size, whether it is critical), the rules that applied, and the agents that were skipped with the reason. If the cost cannot be known it says so; it never shows $0.

A pick you make yourself always wins. The line then reads "You chose X. Auto would use Y." The top tier never runs without your click: the line shows one button, **Use frontier for this**, and Send waits for it.

**Always use this for question work here** keeps that agent as the project's preferred one for that kind of work, after asking.

## How it chooses

1. It reads the request: the kind (question, summary, write, research, change, review, plan), the size, and whether it touches something critical (secrets, production, money, deleting, protected paths).
2. The **work table** gives a tier for that kind and size. A tier is a quality class (light, standard, strong, frontier), not a vendor or a price.
3. **Rules** raise the floor: critical changes, secrets or production work, work that must pass a check, writing nobody watches, code review, a review of something a stronger model made, and a second try after a quality problem.
4. Among the agents ready now at that tier it takes the first by your order, then by price. If none is ready it moves up a tier, or down only when the cause is a usage limit or a budget.

Routing never picks a permission mode, never uses a provider you have not agreed to or a model your project does not allow, never moves unattended work to another runtime, and never raises a spending cap.

## Settings

- **Work table:** one row per kind of work, a tier for each size, and the floor. A cell cannot go below its floor.
- **Rules:** one line each, with a switch. Switching a shipped rule off asks you to confirm, and is noted in Activity.
- **Tiers and models:** which model is in which tier. A model with no tier is Unrated and runs only when you pick it. Set a tier for any model, from any provider.
- **Test a request:** type a request and see what would be picked. Nothing starts.
- **Project:** a project can raise a floor or prefer an agent; it cannot loosen a rule. **Reset** removes its changes.
- **Persona:** **Runs on** is one agent as before, or **ERZA picks** with a minimum tier and the agents allowed.

The routing switches are listed in [Settings reference](../configuration.md). Setting the routing mode to off is the kill switch; another setting turns single ways of starting work off.

## When a pick fails

After failed work, or a gate that is blocked or sent back, **Retry on a stronger tier** shows the next tier and its cost. One click starts it as a handoff that keeps the conversation. A start failure, a usage limit and a budget stop are never treated as weak work. An unattended workflow step that routing picked is retried once on a stronger tier inside its runtime, then held with a note in the Inbox.

## What it measured

The report shows cost per accepted result (with your review hour), how often work passed first time, how often it was reworked, work failures, how often routing changed the pick, how often you overrode it, starts below the floor, and the saving at most. A figure with too few finished items says so. Dollars are what the runtime reports, which for a subscription is an API-equivalent figure. When one tier reworks clearly more than the next, a proposal is sent to the Inbox; nothing changes until you apply it.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_ROUTING`, `ACC_ROUTING_ENTRY_POINTS`, `ACC_ROUTING_MODE`.
