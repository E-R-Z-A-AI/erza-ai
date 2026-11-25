# Projects

A project is a folder: a repository you register, or a new folder for research, planning or writing. Nothing else on your computer is scanned.

## Common tasks

### Add an existing folder

1. Press **Add a project** at the top, or **Add project** in the project switcher in the rail (with no project yet, the form is open already), and stay on **Use a folder I already have**. ERZA shows what it found in the folder (git means a software project, otherwise general) and offers to open it if it is already registered.
2. Type the **Folder path**, or press **Browse**, move with **Up**, **Home** or a drive button, then **Use this folder**.
3. Press **Register**.

A folder with git opens as a **Software** project. Registering changes nothing in the folder. Opening a software project runs git in it, and, if it carries the Agent Harness Kit, the kit's own `workflow.ps1`, with your permissions. **Register only folders you would run yourself.**

### Start a general project

1. Choose **Start a new project**.
2. Fill in **Project name**, and if you like **What it is about** and **Goals**.
3. Check **Location** (or **Browse**). A location you change is remembered.
4. Press **Create project**.

ERZA makes an empty folder named after the project. It needs no git, PowerShell or build tools.

On a general project's **Overview** you write **What this project is about** and **Goals**, and keep **Open items** (**Add item**, mark done, **Reopen**). Every chat in the project is given this text and the open items. If the folder turns out to be code, **Set it up as a software project…** installs the kit.

### Rename, change the kind, or remove

- Press the pencil to change the **Name** or switch the **Kind** between **Software** and **General**, then **Save**.
- Each project shows the folder it sits in; **Copy** copies its full path.
- Remove with the bin, then **Remove**. Only the registration is removed; the folder and its files are not touched.

### Clean up an orphaned separate copy

When a chat worked in a separate git copy and nothing will clean it up, it is listed under **Orphaned separate copies**. Press **Remove copy**. The branch is kept, and git refuses a copy that still holds changes; nothing is forced.

## What the states mean

| Word | Meaning |
|---|---|
| Harness | The folder carries the Agent Harness Kit. |
| No harness | A repository without the kit. |
| Old layout | An earlier kit layout; updating moves it to the current one. |
| General | A general project. |
| Missing | The registered folder is gone. |
| Found, Broken, Not found | A runtime under **Runtimes on this machine**. |

Harness operations need PowerShell and Git; general projects need neither.

## From your phone

Registering a folder, removing a project and removing a leftover copy are refused through phone access. Creating a general project works. See [Security](../security.md#phone-access).
