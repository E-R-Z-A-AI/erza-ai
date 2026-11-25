export function StudyChoices() {
  return (
    <ul className="list-disc space-y-1 ps-5 text-note">
      <li><span className="font-semibold">Trust this folder:</span> agents work normally. Its tools run, and agents can change files when your permissions allow.</li>
      <li><span className="font-semibold">Study mode:</span> agents only read. None of its tools run and no file changes. Good for a project you don't know yet.</li>
    </ul>
  );
}
