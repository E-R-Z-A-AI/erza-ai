export function AskLess() {
  return (
    <section aria-labelledby="ask-less" className="space-y-2 px-4 py-4">
      <h3 id="ask-less" className="text-heading font-semibold text-ink">Three ways to be asked less</h3>
      <ol className="max-w-[80ch] list-decimal space-y-2 ps-5 text-body text-ink marker:text-faint">
        <li><span className="font-semibold">Allow and log a tier.</span> Set above for new projects, or for one project in a chat's Options, under Approvals. Steps of that tier go ahead and are written to Activity. A command ERZA finds dangerous still comes to you.</li>
        <li><span className="font-semibold">Save a command rule.</span> Press Allow always on an approval card, or add one in a chat's Options, under Approvals. A rule covers one plain command in one project; a line joined with <code className="font-mono text-note">|</code>, <code className="font-mono text-note">&amp;&amp;</code> or <code className="font-mono text-note">;</code> is still asked.</li>
        <li><span className="font-semibold">Bypass permissions.</span> Under New chats, or for one chat when you start it. Nothing is asked and nothing waits for you: the agent acts on anything it can reach. Every chat started this way shows Permissions bypassed.</li>
      </ol>
    </section>
  );
}
