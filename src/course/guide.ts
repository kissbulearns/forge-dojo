import type { RubricKey } from './rubric';

/** The plain-language intro shown at the start of each level on the course map. */
export interface LevelGuide {
  intro: string;
  /** The parts of the five that matter most in this level, each with a plain meaning and an example line. */
  tips: Array<{ part: RubricKey; plain: string; example: string }>;
  before: string;
  after: string;
}

export const LEVEL_GUIDE: Record<number, LevelGuide> = {
  1: {
    intro:
      'Think of the AI as a very smart new joiner. Quick, but knows nothing about your customer, your reader or your rules until you tell them. In every mission the coach looks for the same five things in your prompt. The mission tells you what is needed; the prompt is your own instructions to the AI, so do not just copy the mission.',
    tips: [
      { part: 'goal', plain: 'What you want, and why.', example: 'Write a reply mail to the customer about their delayed case.' },
      { part: 'context', plain: 'Who will read it, what they already know, and the background.', example: 'The reader is a store manager, not technical. The case is open for 5 days because we are waiting for the vendor.' },
      { part: 'output', plain: 'How the answer should look: length, points or paragraphs, sections.', example: 'Keep it under 120 words, in 3 short paragraphs.' },
      { part: 'constraints', plain: 'What it must do and must not do. Give an example if it helps.', example: 'Polite and simple. Do not promise a date. Do not use words like "escalated to L2".' },
      { part: 'check', plain: 'Ask the AI to check its own answer before giving it, and to tell you if something is missing. Like asking a new joiner to read the mail once before sending.', example: 'Before you reply, check that the case number and the next step are there. If any detail is missing, ask me instead of guessing.' },
    ],
    before: 'Write a mail about the delayed case.',
    after:
      'Write a reply mail to a store manager about their case 00012345, open for 5 days because we are waiting for the vendor. She is not technical. Keep it under 120 words, in 3 short paragraphs, polite and simple. Do not promise a date. Before you reply, check that the case number and the next step are there; if anything is missing, ask me.',
  },
  2: {
    intro:
      'Now the answer must be usable straight away: a query, a formula, a validation rule, JSON, a user story. Small details decide if it works, so say the exact format and give one example.',
    tips: [
      { part: 'output', plain: 'Say the exact format. If a script or Salesforce will read it, say so.', example: 'Only the query, no explanation.  /  JSON only, with exactly these keys: …' },
      { part: 'constraints', plain: 'Give one example of what goes in and what should come out. One example teaches more than a paragraph.', example: 'For example, "Ravi from Acme, 25 users" should give {"contact_name": "Ravi", "users_requested": 25}.' },
      { part: 'check', plain: 'Ask the AI to test its answer, or to list what it is not sure about.', example: 'Check that every field name exists on the Case object. If a value is not in the mail, put null, do not guess.' },
    ],
    before: 'Give me a SOQL query for open cases.',
    after:
      'Write a SOQL query for open Cases created in the last 30 days for accounts in Pune. Return Case Number, Subject and Account Name, newest first. Only the query, no explanation. Check that every field name exists on the Case object.',
  },
  3: {
    intro:
      'Here the AI builds a small working page or game. Describe it the way you would to a developer friend: what the user does, what is on the screen, what happens on each click. Then test it yourself and fix it with your next prompt. Do not start again from zero.',
    tips: [
      { part: 'goal', plain: 'Describe what the user does, step by step.', example: 'The user enters an amount, picks the GST rate and sees the total.' },
      { part: 'output', plain: 'Say what is on the screen: boxes, buttons, a table, colours if you care.', example: 'One amount box, four rate buttons, the result in a big card below.' },
      { part: 'check', plain: 'Give the test cases. Then try them yourself before you submit.', example: '1000 at 18% must give 180 GST and 1180 total. An empty or wrong amount shows a friendly message.' },
    ],
    before: 'Make a GST calculator.',
    after:
      'Make a one-page GST calculator for our support team. They enter an amount and pick 5%, 12%, 18% or 28%; the page shows the GST and the total in rupees with two decimals. Show a friendly message if the amount is empty or not a number. Check: 1000 at 18% gives 180 GST and 1180 total.',
  },
  4: {
    intro:
      'Now the AI works on data: the org, the database or Excel files. It only knows the field and column names the course gives it, so be exact about which fields, which filter, and what to do with blanks and duplicates. Real data is always a little messy.',
    tips: [
      { part: 'context', plain: 'Name the fields or columns and the filter.', example: 'Open opportunities whose close date has passed: name, owner and amount.' },
      { part: 'constraints', plain: 'Say what to do with messy data: blanks, duplicates, different spellings.', example: 'Treat "Bangalore" and "Bengaluru" as the same city. Skip rows without an account number.' },
      { part: 'check', plain: 'Ask for counts at the end, so you can see if the numbers make sense.', example: 'At the end, print how many rows matched and how many were skipped, and why.' },
    ],
    before: 'Compare the two Excel files.',
    after:
      'Compare accounts_crm.xlsx and accounts_finance.xlsx by account number. Write differences.xlsx with three sheets: only in CRM, only in finance, and in both but with a different name. Treat "Pvt Ltd" and "Private Limited" as the same. At the end, print how many rows are in each sheet.',
  },
  5: {
    intro:
      'An agent works on its own for many steps: it reads files, runs queries and writes files. You are now the team lead. You do not tell it every step; you give the goal, the rules, and how to know the job is done.',
    tips: [
      { part: 'goal', plain: 'Say the end result, not only the first step.', example: 'At the end I want findings.md with the top 3 reasons.' },
      { part: 'constraints', plain: 'Give standing rules it must always follow.', example: 'Read-only. Never change data. Make a short plan first.' },
      { part: 'check', plain: 'This matters most here. Tell the agent to test its own work before it says "done".', example: 'Before you finish, run the queries again and confirm the numbers in findings.md match.' },
    ],
    before: 'Find out why cases are high this month.',
    after:
      'Find out why Case volume went up this month compared to last month. Make a short plan first. Look at Cases by type, origin and account. Write findings.md with the top 3 reasons, each with the numbers behind it. Before you finish, run the queries again and confirm the numbers in findings.md match.',
  },
};
