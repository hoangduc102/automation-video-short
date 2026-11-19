import type { Script } from '../domain/script.ts';
import { foldForMatching } from './normalize.ts';
import { forEachLeaf, type ScriptPath, type VerificationProblem } from './problem.ts';

/**
 * Cheap regex screen for the content policy of plan §7.6: no investment, personal-finance,
 * medical or legal advice and no language that guarantees an outcome. It catches only
 * obvious phrasings addressed to the viewer; Layer 2 `policy` (ticket 07) and Gate 1 judge
 * the rest. Talk about a tactic ("a money-back guarantee", "a risk-free trial", "brands
 * invest in decoys", "get-rich-quick ads") is the channel's subject matter and passes, since
 * each false hit spends one of the shared regeneration retries.
 */
type PolicyKind = 'guarantee language' | 'financial advice' | 'medical advice' | 'legal advice';

const ASSETS = '(?:(?:a|the|this|these|some) )?(?:shares|stocks?|crypto|bitcoin|bonds|funds?|etfs?|company|companies)';
const RULES: readonly { kind: PolicyKind; pattern: RegExp }[] = [
  {
    kind: 'guarantee language',
    pattern: new RegExp(
      [
        'guaranteed to',
        '(?:i|we|will) guarantee',
        'guarantees (?:(?:more|higher|bigger|better) )?(?:success|results?|profits?|sales|revenue)',
        '(?:results?|success|profits?|returns?|sales) (?:is|are) guaranteed',
        '100% (?:guaranteed|sure|certain|safe|proven)',
        'risk-free (?:profits?|returns?|investments?|money|income)',
        "(?:can't|cannot|never) lose",
        'always works',
        'never fails',
      ]
        .map((phrase) => `\\b${phrase}\\b`)
        .join('|'),
    ),
  },
  {
    kind: 'financial advice',
    pattern: new RegExp(
      `\\b(?:(?:you should|you must|you need to|should you) (?:buy|sell|short|hold|invest in) ${ASSETS}` +
        '|invest (?:your|all your) (?:money|savings)|(?:buy|sell) (?:this|these|the) (?:stocks?|shares|coins?|crypto)' +
        '|financial advice|investment advice|best stocks? to)\\b',
    ),
  },
  {
    kind: 'medical advice',
    pattern:
      /\b(?:cures? (?:anxiety|cancer|depression|diabetes|disease|insomnia|pain)|medical advice|you should (?:take|stop taking) (?:a |your )?(?:medication|medicine|pills?|supplements?)|dosage)\b/,
  },
  { kind: 'legal advice', pattern: /\b(?:legal advice|you should (?:sue|file a lawsuit))\b/ },
];

interface ViewerText {
  path: ScriptPath;
  text: string;
}

/** Every text the viewer reads or hears, with its script path. */
function viewerTexts(script: Script): ViewerText[] {
  const texts: ViewerText[] = [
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
    const folded = foldForMatching(text);
    for (const { kind, pattern } of RULES) {
      const match = pattern.exec(folded);
      if (match !== null) problems.push({ path, message: `policy: ${kind} ("${match[0]}"); state what the source shows instead` });
    }
  }
  return problems;
}
