import type { Script } from '../domain/script.ts';
import { normalizeForComparison } from './normalize.ts';
import { forEachLeaf, type ScriptPath, type VerificationProblem } from './problem.ts';

/**
 * Cheap regex screen for the content policy of plan §7.6: no investment, personal-finance,
 * medical or legal advice and no language that guarantees an outcome. It catches only the
 * obvious phrasings; Layer 2 `policy` (ticket 07) and Gate 1 judge the rest. A guarantee as a
 * pricing tactic ("a money-back guarantee") is a topic, not a promise, and passes.
 */
const RULES: readonly { kind: string; pattern: RegExp }[] = [
  {
    kind: 'guarantee language',
    pattern:
      /\b(?:guaranteed (?:to|results?|returns?|profits?|income|success)|(?:i|we) guarantee|100% (?:guaranteed|sure|certain|safe|proven)|risk-free|(?:can't|cannot|never) lose|always works|never fails|get rich)\b/,
  },
  {
    kind: 'financial advice',
    pattern:
      /\b(?:you should (?:buy|sell|invest|short|hold)(?: (?:shares|stocks?|crypto|bitcoin|bonds|funds?))?|invest (?:in|your)|(?:buy|sell) (?:this|these|the) (?:stocks?|shares|coins?|crypto)|financial advice|investment advice|best stocks? to)\b/,
  },
  {
    kind: 'medical advice',
    pattern:
      /\b(?:cures? (?:anxiety|cancer|depression|diabetes|disease|insomnia|pain)|medical advice|you should (?:take|stop taking) (?:a |your )?(?:medication|medicine|pills?|supplements?)|dosage)\b/,
  },
  { kind: 'legal advice', pattern: /\b(?:legal advice|you should (?:sue|file a lawsuit))\b/ },
];

/** Every text the viewer reads or hears, with its script path. */
function viewerTexts(script: Script): { path: ScriptPath; text: string }[] {
  const texts: { path: ScriptPath; text: string }[] = [
    { path: ['title'], text: script.title },
    { path: ['hook'], text: script.hook },
    { path: ['closing_question'], text: script.closing_question },
    { path: ['description'], text: script.description },
    ...script.tags.map((text, i) => ({ path: ['tags', i], text })),
  ];
  script.scenes.forEach((scene, i) => {
    texts.push({ path: ['scenes', i, 'narration'], text: scene.narration }, { path: ['scenes', i, 'headline'], text: scene.headline });
    forEachLeaf(scene.data, ['scenes', i, 'data'], (path, value) => {
      if (typeof value === 'string') texts.push({ path, text: value });
    });
  });
  return texts;
}

/** One problem per rule a viewer-facing text breaks. */
export function policyProblems(script: Script): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const { path, text } of viewerTexts(script)) {
    const lower = normalizeForComparison(text).toLowerCase();
    for (const { kind, pattern } of RULES) {
      const match = pattern.exec(lower);
      if (match !== null) problems.push({ path, message: `policy: ${kind} ("${match[0]}"); state what the source shows instead` });
    }
  }
  return problems;
}
