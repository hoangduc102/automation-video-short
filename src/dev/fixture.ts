import type { Brief, Script } from '../domain/script.ts';

/**
 * The walking-skeleton fixture (ticket 02): one Topic with one Source Excerpt, plus the
 * canned Originality Brief and script a fake LLM returns for it. The source text is written
 * for this fixture and labelled as such; it is not a copy of any real page.
 */
export const FIXTURE_TOPIC = {
  slug: 'fixture-decoy-pricing',
  title: 'Why a third price option makes the second one look cheap',
  category: 'pricing',
  angle_seed: 'Decoy option as a comparison anchor',
} as const;

export const FIXTURE_SNAPSHOT = {
  kind: 'excerpt',
  url: 'https://example.invalid/fixture/decoy-pricing',
  locator: 'fixture, paragraph 1',
  accessed_on: '2026-11-18',
  text:
    'FIXTURE TEXT FOR THE WALKING SKELETON. In the fixture study, 16 of 100 shoppers chose the ' +
    'small plan when only two plans were shown. When a third, clearly worse plan was added, ' +
    'shoppers compared the middle plan against it instead of against the price alone.',
} as const;

export function cannedBrief(): Brief {
  return {
    thesis: 'A worse third option changes what the middle option is compared against.',
    mechanism: 'People judge value by comparison, so a nearby inferior option becomes the reference point.',
    boundary_condition: 'It fades when buyers already know the fair price of the product.',
    counterexample: 'Commodity goods with a well-known unit price show little decoy effect.',
    angle_type: 'counter-intuitive',
  };
}

/** The canned script for the fixture, citing the given Source Snapshot. */
export function cannedScript(snapshotId: number, targetSeconds: number): Script {
  return {
    schema_version: 1,
    title: 'The useless option that sells the middle plan',
    hook: 'Nobody buys the third plan, and that is the point.',
    closing_question: 'Which menu have you seen this on?',
    description: 'How a deliberately worse option reframes a price comparison.',
    tags: ['pricing', 'psychology', 'decoy effect'],
    angle_type: 'counter-intuitive',
    structure_id: 'misconception-mechanism-limit',
    target_seconds: targetSeconds,
    scenes: [
      {
        id: 1,
        narration: 'In the fixture study, sixteen of a hundred shoppers picked the small plan.',
        headline: '16 of 100 picked small',
        component: 'BigNumberCounter',
        data: { value: 16, label: 'of 100 shoppers' },
        claim_ids: ['c1'],
      },
      {
        id: 2,
        narration: 'Add a clearly worse third plan, and people stop judging the price alone.',
        headline: 'A worse third plan',
        component: 'PriceDecoyCards',
        data: {},
        claim_ids: ['c2'],
      },
      {
        id: 3,
        narration: 'They compare the middle plan against the bad one, and it suddenly looks smart.',
        headline: 'The new reference point',
        component: 'SplitVerdict',
        data: { left: { label: 'Price alone' }, right: { label: 'Vs the decoy' }, winner: 'right' },
        claim_ids: ['c2'],
      },
      {
        id: 4,
        narration: 'It stops working once you already know what the product should cost.',
        headline: 'Where it breaks',
        component: 'MythVsFact',
        data: {},
        claim_ids: [],
      },
    ],
    claims: [
      {
        id: 'c1',
        type: 'numeric',
        text: '16 of 100 shoppers chose the small plan with two options.',
        value: 16,
        unit: 'shoppers',
        metric: 'choice count',
        period: null,
        snapshot_id: snapshotId,
        source_quote: '16 of 100 shoppers chose the small plan',
      },
      {
        id: 'c2',
        type: 'qualitative',
        text: 'With a worse third plan, shoppers compared the middle plan against it.',
        value: null,
        unit: null,
        metric: null,
        period: null,
        snapshot_id: snapshotId,
        source_quote: 'shoppers compared the middle plan against it',
      },
    ],
  };
}
