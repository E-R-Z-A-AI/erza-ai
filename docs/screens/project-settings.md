# Project settings

One list that shows what this project changes and where every other value comes from. Open it from the project menu.

## Two places, no switch

Screens with no project open are yours: they hold your keys, your defaults and everything that works across projects. Screens under a project are that project's. You do not switch between them.

## The list

Six groups: Who works here, Spending, What it knows, Connections, Board and Safety. Each row has a plain label, its value, a tag that says where the value comes from, and **Change** or **Reset**.

- **Built in**: ERZA's own default.
- **Your default**: a value you set for every project.
- **Set for this project**: this project has its own value. **Reset** puts the row back to your default and says what that is.

**Change** edits the monthly budget, the models the project may use and name hiding in place. Other rows open the screen that owns them.

Below the list, three sections are set here and nowhere else:

- **Agent isolation**: what this project's agents may reach, with the network addresses and loosenings you allow for this project. Each loosening asks you to confirm.
- **Triggers**: whether webhooks, schedules that run every few minutes, and changes (**Let workflows start by themselves here**: a card you add or move, or a file that changes) may start workflows in this project. All three are off until you turn them on, each with a confirm, on this computer. A file an agent or another tool changes also counts as a change.
- **Routing**: which agent and model take this project's work when you do not choose.

## Spending

The monthly budget is your default (the Monthly budget per project setting) unless this project has its own number. Lowering it needs no confirm. Raising it above your default asks you to confirm, and writes a "budget raised" row to Activity. A ceiling set above the project still clamps it. A model list and name hiding can only be made stricter here, never looser than your default.

## Safety

One row counts the permissions that are looser than your default and links to Permissions. Safety controls are not repeated here. What ERZA never allows, and the protected places, belong to no level and cannot be changed from a project.

## From a phone

Changing a project's limits is refused from a phone, as every loosening is.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_PROJECT_BUDGET_USD_PER_MONTH`.
