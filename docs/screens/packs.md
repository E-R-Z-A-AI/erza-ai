# Packs

A pack is a ready set of skills from a trusted source, at a fixed version. Nothing runs until you add it, and nothing turns on by itself.

## Tabs

- **Packs**: ready-made sets of skills you can add. You review everything first.
- **Plugins**: what the plugins already installed in Claude Code bring with them (read-only; install or remove plugins with `/plugin` in Claude Code). A plugin whose MCP servers start or hooks run says so.
- **Overlaps**: skills that look like copies of each other, so you can tidy up.

## The packs that ship with ERZA

| Pack | What it holds |
|---|---|
| Code security review | Six Trail of Bits skills, such as Semgrep and differential review. |
| Data and analysis | Spreadsheet skills from Anthropic's skills repository and K-Dense data skills. |
| Documents and office | Word, Excel, PowerPoint, PDF and document co-authoring skills from Anthropic's skills repository. |
| Research and reports | K-Dense research skills. |

Each is pinned to an exact commit.

Packs you make yourself show **Yours** beside their name. Packs that ship with ERZA cannot be edited; they change only with ERZA.

## Common tasks

### Add a pack

1. Press **Add**. ERZA downloads only the pinned commit and the listed folders, over https. Git hooks and links are switched off and nothing is run.
2. Press **Review & confirm**. **Check what you are adding** lists scripts, mentions of secret locations, web links, pre-approved tools, license and size.
3. Press **Add these skills**, or **Not now**.

If anything on disk changed since you reviewed it, ERZA refuses and asks you to review again. After adding, the skills appear on [Skills](skills.md); none is turned on for any project.

### Add a pack of your own

Press **Add a pack** at the top of the screen, then choose one of two ways.

While you add a pack from a Git repository, the steps show as a row of chips (the current one is highlighted; done and not-yet steps are read out too).

**From a Git repository**

1. **Paste a link**: the https link of a public repository, and if you want a branch, tag or commit. Press **Look at it**. ERZA finds the exact commit, downloads it into a staging folder without file contents, reads only each `SKILL.md` and the licence file, and deletes the staging folder.
2. **Pick skills**: every folder holding a `SKILL.md` is listed with its description and licence. A warning shows when a picked skill states no licence. **Pick all** and **Pick none** help with long lists.
3. **Name it**, then **Save and download**. The pack is saved at that commit.
4. **Review**: the same **Check what you are adding** as any pack. Press **Add these skills**, or **Not now** to leave it ready to review under Packs.
5. **Added**: the skills appear on Skills; none is turned on for any project.

Refused, with the reason shown: links that are not https, links that hold a user name or token (ERZA does not handle credentials), private repositories or ones that need a login, and repositories over the file or size limits. Nothing in the repository is run, and hooks and links are switched off.

**Skills in the common format.** A skill folder with a `SKILL.md` (name and description in the head, optional licence and allowed tools, `scripts/` and `references/` folders) from any public repository at a pinned commit is imported by this same route; no second path exists. On top of the rules above:

- Symbolic links are refused: a skill that holds one cannot be picked, and a download that finds one fails.
- Scripts are off. The `scripts/` folder of a skill is not downloaded unless you turn it on for that skill (edit the pack and list the skill under `scripts`); doing so sends the pack back through download and review. ERZA never runs a script itself.
- The skill folder's git tree hash is saved with the pack. A download that finds a different folder is refused.
- `SKILL.md` is checked for text that tries to steer an agent and for hidden or direction-changing characters. A skill that fails is shown as quarantined with the reason and cannot be picked or downloaded.
- On Skills, each imported skill shows its repository and licence, and is found and routed like any other skill.

A pack moved to a newer commit keeps the commit pin; its saved tree hashes are cleared until the pack is made again.

**Skills in a folder on this PC** opens the same list as **Skill folders** on Skills. Adding a folder only lists the skills in it.

### Change, update or delete a pack of yours

- **Check for a newer version** compares the pinned commit with the head of the branch or tag the pack follows. When it is newer, each skill shows the files added, changed and removed, with new scripts and new web links marked **Check**. **Use this version** moves the pack to that commit; skills gone from it are left out. What you added stays as it was until you press **Update**, review and confirm.
- **Edit** renames the pack, or changes which skills it includes. A new set of skills is taken out of Skills and goes back through download and review.
- **Delete pack** stops offering its skills, deletes the downloaded copy and removes the pack from the list.

None of these can be done from a phone or another remote device.

### Update or remove a pack

Press **Update** when a pack shows **Update available**. **Remove** stops offering its skills and deletes the downloaded copy; your own files are not touched.

### Merge duplicate skills

1. On **Overlaps**, find a group (**Same name** or **Similar name and description**).
2. Press **Merge into one improved skill**. The chat model writes one skill that keeps every distinct capability and names every conflict.
3. Read and edit the **Name** and the **SKILL.md**.
4. Press **Save as a new skill**, or **Discard**.

The new skill is written to `merged-skills` in the data folder and appears on Skills. The originals are never changed, moved or deleted: turn off the duplicates yourself in each project. Merging needs a chat model on [Models](models.md), and the source skills are sent to it. A draft expires after 24 hours.

## What the states mean

| Word | Meaning |
|---|---|
| Not added | Available to add. |
| Downloading | Being fetched. |
| Ready to review | Downloaded; not added until you confirm. |
| Added | Its skills can be found on Skills; none is turned on. |
| Update available | A newer pinned version exists. |
| Not ready yet | No exact version is set for it yet. |
| Failed | The download or check failed; the reason is shown. |

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_PACK_BYTES_LIMIT`, `ACC_PACK_REPO_FILE_LIMIT`, `ACC_SCAN_PHRASES`.
