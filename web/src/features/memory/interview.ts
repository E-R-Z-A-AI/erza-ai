// Runs in an ordinary session; writing outside the project folder asks for the person's approval, which is the point.
export function interviewPrompt(identityPath: string, existing: boolean): string {
  return [
    existing
      ? 'Interview me to improve my ERZA profile, the text every agent chat is given first about who I am and how I want to be helped. You were given the current version above; ask only about what it is missing or what looks out of date.'
      : 'Interview me to write my ERZA profile, the text every agent chat is given first about who I am and how I want to be helped.',
    'Ask one question at a time and wait for my answer before the next. Seven questions, no more:',
    [
      '1. Who am I, what do I work on, and for whom?',
      '2. My priorities for the next 90 days, two or three. If an answer is vague ("grow the business"), push back once for a number, a deadline or a deliverable.',
      '3. How should you talk to me: direct or diplomatic, short or thorough, which language?',
      '4. Paste one or two things I wrote recently, unedited, so you can learn my voice. If I start typing a new sample instead, ask me to paste a real one.',
      '5. Where does my work live: the tools, folders and places I check every day?',
      '6. What eats my week, and what frustrates me about working with AI today?',
      '7. Rules an agent must never break, for example never sending anything outside without showing me a draft first.',
    ].join('\n'),
    'I may say "skip" to any question. Then draft the profile as short first-person markdown sections (Who I am, Priorities, How to work with me, My voice, Where things live, Rules), under 600 words, show it to me and apply my corrections.',
    `When I approve it, write it to ${identityPath}. If you cannot write there, give me the final text in one block so I can paste it into ERZA's Memory page.`,
    'Finish with three bullets on what I should focus on this week, each tied to one of my priorities, and the one thing you would start with on Monday and why.',
  ].join('\n\n');
}
