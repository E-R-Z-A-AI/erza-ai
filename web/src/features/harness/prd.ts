// One line naming a document is its path; anything else is the PRD itself, pasted.
const isPath = (text: string): boolean => !text.includes('\n') && /\.(md|markdown|txt|docx?|pdf|rtf|html?)$/i.test(text.trim());

const STEPS = `Accuracy comes first: a spec is only as good as its match with the PRD.
1. Save the PRD word for word as .agents/specs/sources/PRD-<short-name>.md, so every later check compares against the same text.
2. Read .agents/specs/README.md, SPEC-INDEX.md and _TEMPLATE.md, and every spec already there, so nothing is written twice.
3. Split the PRD by capability: one spec per capability, named NN-name.md with the next free numbers. Never put two unrelated capabilities in one spec, nor one capability across two.
4. Every requirement, rule and acceptance criterion in a spec ends with its source in the PRD (section heading, or the quoted sentence). Numbers, limits, names, roles and states are copied exactly, never rounded or reworded.
5. Nothing without a source: what the PRD does not say goes under the spec's deferred decisions as a question for me, marked "not in the PRD". Never fill a gap with a guess, a default or common practice.
6. Add each spec's row to README.md and SPEC-INDEX.md. Write no code and change nothing outside .agents/specs/.
7. Before you finish, check your own work against the saved PRD: re-read it whole, and for every PRD requirement find the spec line that carries it; for every spec line, find its source. Fix what does not match.
8. End with a coverage table: every PRD requirement, the spec and section that carries it, and "exact" or "reworded". Then the requirements no spec covers, the spec lines with no source, and your questions. Say plainly if anything is not covered.`;

export const prdDraft = (prd: string): string => isPath(prd)
  ? `Turn the PRD in this file into specs: ${prd.trim()}\nRead it whole before writing anything.\n\n${STEPS}`
  : `Turn the PRD below into specs.\n\n${STEPS}\n\nThe PRD:\n${prd.trim()}`;

export const SPEC_REVIEW = `Review the specs under .agents/specs/ as a critic who did not write them, against the PRD saved word for word under .agents/specs/sources/. Read the PRD whole first.
1. Every PRD requirement: which spec carries it, and whether its meaning, numbers, limits, names and states are exactly the PRD's. List every one that is missing, changed, merged away or softened.
2. Every spec line: does it have a source in the PRD? List every line that is a guess, a default or an addition the PRD did not ask for.
3. Every acceptance criterion can be checked by someone who did not write it.
4. No spec contradicts a decision in .agents/decisions/, another spec, or itself; each row in README.md and SPEC-INDEX.md matches its spec.
Change nothing. Report the findings per spec, most serious first, quoting the PRD and the spec line side by side. End with a verdict per spec: matches the PRD, or the exact lines to fix.`;
