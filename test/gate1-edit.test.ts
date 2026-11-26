import { describe, expect, it } from 'vitest';
import { cannedBrief, cannedScript } from '../src/dev/fixture.ts';
import { toGeneratedScript, type Script } from '../src/domain/script.ts';
import { LlmError } from '../src/ports/llm.ts';
import { ExitCode } from '../src/process/exit-codes.ts';
import type { SendMessageRequest } from '../src/ports/telegram.ts';
import { transitionVideoState } from '../src/db/video-state-store.ts';
import { rotateNonce } from '../src/db/videos.ts';
import { buttonsOf, createScenario, type Scenario } from './harness.ts';

const videoRow = (scenario: Scenario) =>
  scenario.openDb().prepare(`SELECT * FROM videos`).get() as Record<string, unknown>;
const gate1Messages = (scenario: Scenario) => scenario.telegram.messages.filter((m) => m.text.startsWith('<b>Cổng 1'));
const sheetsOf = (scenario: Scenario) => scenario.telegram.messages.filter((m) => m.replyMarkup?.kind === 'force_reply');

const preLines = (message: SendMessageRequest) => message.text.match(/<pre>([\s\S]*)<\/pre>/)![1]!.split('\n');

/**
 * Runs the pipeline until the fixture video waits at Gate 1 and returns that message;
 * `change` adjusts the canned script the fake scriptwriter returns.
 */
async function reachGate1(scenario: Scenario, change?: (script: Script) => void) {
  const seeded = scenario.seedFixture();
  if (change) {
    const script = cannedScript(seeded.snapshotId, 25);
    change(script);
    scenario.llm.reset();
    scenario.llm.respond('brief', { output: cannedBrief() });
    scenario.llm.respond('script', { output: toGeneratedScript(script) });
  }
  const outcome = await scenario.runOnce();
  expect(outcome.exitCode).toBe(ExitCode.OK);
  const gate1 = gate1Messages(scenario).at(-1);
  if (!gate1) throw new Error('no Gate 1 message was sent');
  return { ...seeded, gate1 };
}

/** Presses Edit on `gate1` and returns the Edit Sheet message(s) it sent. */
async function openEditSheet(scenario: Scenario, gate1: SendMessageRequest) {
  const before = sheetsOf(scenario).length;
  await scenario.press(buttonsOf(gate1).named(/Sửa/));
  return sheetsOf(scenario).slice(before);
}

describe('Gate 1 Edit Sheet', () => {
  it('sends the current script as an HTML <pre> Edit Sheet with force-reply, leaving the state unchanged', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const before = videoRow(scenario);

    const sheets = await openEditSheet(scenario, gate1);

    expect(sheets).toHaveLength(1);
    const sheet = sheets[0]!;
    expect(sheet.replyMarkup).toEqual({ kind: 'force_reply' });
    expect(sheet.text).toMatch(/<pre>[\s\S]*<\/pre>/);
    expect(preLines(sheet)).toEqual([
      'title: The useless option that sells the middle plan',
      'hook: Nobody buys the third plan, and that is the point.',
      'scene1: In the fixture study, sixteen of a hundred shoppers picked the small plan.',
      'headline1: 16 of 100 picked small',
      'data1.value: 16',
      'data1.label: of 100 shoppers',
      'scene2: Add a clearly worse third plan, and people stop judging the price alone.',
      'headline2: A worse third plan',
      'scene3: They compare the middle plan against the bad one, and it suddenly looks smart.',
      'headline3: The new reference point',
      'data3.left.label: Price alone',
      'data3.right.label: Vs the decoy',
      'data3.winner: right',
      'scene4: It stops working once you already know what the product should cost.',
      'headline4: Where it breaks',
      'closing_question: Which menu have you seen this on?',
      'description: How a deliberately worse option reframes a price comparison.',
      'tags: pricing, psychology, decoy effect',
    ]);
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toBeTruthy();
    const after = videoRow(scenario);
    expect(after).toMatchObject({
      state: 'SCRIPT_REVIEW',
      script_version: 1,
      callback_nonce: before.callback_nonce,
      tg_message_id: before.tg_message_id,
      script_json: before.script_json,
    });
    expect(JSON.parse(after.edit_sheet_message_ids_json as string)).toEqual([scenario.telegram.sentMessageIdOf(sheet)]);
    // The Gate 1 buttons stay usable: Edit does not decide anything.
    expect(scenario.telegram.markupEdits).toEqual([]);
  });

  it('splits an Edit Sheet longer than 4096 characters into two messages, both valid reply targets', async () => {
    const scenario = await createScenario();
    const description = 'A long description sentence about decoy pricing. '.repeat(70).trim();
    const { gate1 } = await reachGate1(scenario, (script) => {
      script.description = description;
    });

    const sheets = await openEditSheet(scenario, gate1);

    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) {
      expect(sheet.text.length).toBeLessThanOrEqual(4096);
      expect(sheet.replyMarkup).toEqual({ kind: 'force_reply' });
    }
    const lines = sheets.flatMap(preLines);
    expect(lines[0]).toBe('title: The useless option that sells the middle plan');
    expect(lines).toContain(`description: ${description}`);
    expect(lines.at(-1)).toBe('tags: pricing, psychology, decoy effect');
    expect(JSON.parse(videoRow(scenario).edit_sheet_message_ids_json as string)).toEqual(
      sheets.map((sheet) => scenario.telegram.sentMessageIdOf(sheet)),
    );
  });
});

describe('Gate 1 edits', () => {
  it('applies a verified edit as a new version and resends Gate 1 with fresh buttons', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [sheet] = await openEditSheet(scenario, gate1);
    const before = videoRow(scenario);
    const callsBefore = scenario.llm.calls.length;

    await scenario.reply(
      [
        'title: The bad option that sells the middle plan',
        'scene2: Add a clearly worse third plan,',
        'and shoppers stop judging the price alone.',
        'data1.label: of 100 buyers',
        'tags: pricing, decoy effect',
      ].join('\n'),
      scenario.telegram.sentMessageIdOf(sheet!),
    );

    const after = videoRow(scenario);
    const script = JSON.parse(after.script_json as string) as Script;
    expect(script.title).toBe('The bad option that sells the middle plan');
    // A continuation line joins the value of the line above it.
    expect(script.scenes[1]!.narration).toBe('Add a clearly worse third plan, and shoppers stop judging the price alone.');
    expect(script.scenes[0]!.data).toEqual({ value: 16, label: 'of 100 buyers' });
    expect(script.tags).toEqual(['pricing', 'decoy effect']);
    expect(script.hook).toBe('Nobody buys the third plan, and that is the point.');
    expect(after).toMatchObject({ state: 'SCRIPT_REVIEW', script_version: 2, edit_sheet_message_ids_json: null });
    expect(after.script_original_json).toBe(before.script_original_json);
    expect(after.callback_nonce).not.toBe(before.callback_nonce);
    // Layer 2 checked the edited script before it was applied.
    expect(scenario.llm.calls.slice(callsBefore).map((call) => call.purpose)).toEqual(['verify', 'policy']);
    expect(scenario.llm.calls.at(-1)!.user).toContain('The bad option that sells the middle plan');

    const edits = scenario.openDb().prepare(`SELECT * FROM script_edits`).all() as Record<string, string | number>[];
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ video_id: after.id, version: 2 });
    expect(JSON.parse(edits[0]!.changed_fields_json as string)).toEqual(['title', 'scene2', 'data1.label', 'tags']);
    expect(JSON.parse(edits[0]!.before_json as string)).toMatchObject({ title: 'The useless option that sells the middle plan' });
    expect(JSON.parse(edits[0]!.after_json as string)).toMatchObject({ title: 'The bad option that sells the middle plan' });

    // The old buttons are gone and a new Gate 1 message carries the new nonce.
    expect(scenario.telegram.markupEdits).toContainEqual({ chatId: gate1.chatId, messageId: before.tg_message_id });
    const resent = gate1Messages(scenario).at(-1)!;
    expect(resent).not.toBe(gate1);
    expect(resent.text).toContain('The bad option that sells the middle plan');
    expect(after.tg_message_id).toBe(scenario.telegram.sentMessageIdOf(resent));
    for (const button of buttonsOf(resent).all) expect(button.callbackData).toMatch(new RegExp(`:${after.callback_nonce}$`));
    await scenario.press(buttonsOf(gate1).named(/Duyệt/));
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toBe('Nút đã hết hạn');
    expect(videoRow(scenario).state).toBe('SCRIPT_REVIEW');
  });

  it.each([
    ['an unknown key', 'title: A better title\nsubtitle: Something', /dòng 2 · <code>subtitle<\/code>: unknown key subtitle/],
    ['a prototype path', 'data1.__proto__.polluted: yes', /dòng 1 · <code>data1.__proto__.polluted<\/code>: the path .* is not allowed/],
    ['a constructor path', 'constructor.prototype: x', /dòng 1 · <code>constructor.prototype<\/code>: the path .* is not allowed/],
    ['raw JSON', '{"title": "A better title"}', /dòng 1: raw JSON is not accepted/],
    ['raw JSON in a data leaf', 'data1.label: {"text": "x"}', /dòng 1 · <code>data1.label<\/code>: raw JSON is not accepted/],
    ['an added scene', 'scene5: A brand new fifth scene.', /dòng 1 · <code>scene5<\/code>: scene 5 does not exist.*cannot be added or removed/],
    ['a removed scene', 'scene4:', /dòng 1 · <code>scene4<\/code>: the value of scene4 is empty.*cannot be removed/],
    ['an edited claim', 'claim.c1.text: 17 of 100', /dòng 1 · <code>claim.c1.text<\/code>: claims cannot be edited.*Loại/],
    ['a key given twice', 'title: One\ntitle: Two', /dòng 2 · <code>title<\/code>: title is given twice/],
    ['text for a numeric leaf', 'data1.value: sixteen', /dòng 1 · <code>data1.value<\/code>: data1.value takes a number/],
    ['a first line without a key', 'Please make it shorter', /dòng 1: the line does not start with a key/],
  ])('refuses an edit with %s and leaves the script unchanged', async (_label, reply, error) => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [sheet] = await openEditSheet(scenario, gate1);
    const before = videoRow(scenario);
    const callsBefore = scenario.llm.calls.length;

    await scenario.reply(reply, scenario.telegram.sentMessageIdOf(sheet!));

    expectRefused(scenario, before, error);
    // Nothing reached the verifier.
    expect(scenario.llm.calls).toHaveLength(callsBefore);
  });

  it.each([
    [
      'an unbacked number',
      'scene3: They compare the middle plan against the bad one, and 42 of them buy it.',
      /dòng 1 · <code>scene3<\/code>: Number 42 has no matching claim; remove the number or Reject the script/,
    ],
    ['a title over 70 characters', `title: ${'Long title '.repeat(8)}`, /dòng 1 · <code>title<\/code>: .*70/],
    ['a headline over 35 characters', 'headline2: A clearly worse third plan that nobody buys', /dòng 1 · <code>headline2<\/code>: .*35/],
    ['a hook over 14 words', 'hook: Nobody ever buys the third plan on the menu, and that is exactly the whole point.', /dòng 1 · <code>hook<\/code>: the hook has 16 words; at most 14/],
    ['a label over 15 characters', 'data1.label: of one hundred shoppers', /dòng 1 · <code>data1.label<\/code>: the label has 23 characters; at most 15/],
    ['a script too long for its bucket', `scene4: ${'It stops working once you know the price. '.repeat(3)}`, /spoken words; a 25s video needs/],
    ['angle brackets YouTube refuses', 'tags: pricing, <script>', /dòng 1 · <code>tags<\/code>: must not contain &lt; or &gt;/],
  ])('refuses an edit with %s before Layer 2, naming the line', async (_label, reply, error) => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [sheet] = await openEditSheet(scenario, gate1);
    const before = videoRow(scenario);
    const callsBefore = scenario.llm.calls.length;

    await scenario.reply(reply, scenario.telegram.sentMessageIdOf(sheet!));

    expectRefused(scenario, before, error);
    expect(scenario.llm.calls).toHaveLength(callsBefore);
  });

  it('refuses an edit the Layer 2 policy screen flags, and keeps the script', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [sheet] = await openEditSheet(scenario, gate1);
    const before = videoRow(scenario);
    scenario.llm.respond('policy', {
      output: {
        violations: [{ category: 'misleading_hook', field: 'title', excerpt: 'Secret trick', note: 'the video has no secret' }],
      },
    });

    await scenario.reply('title: The secret trick that sells the middle plan', scenario.telegram.sentMessageIdOf(sheet!));

    expectRefused(scenario, before, /dòng 1 · <code>title<\/code>: policy misleading_hook: "Secret trick"/);
  });

  it('keeps a refusal with many long errors within one 4096-character message', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const before = videoRow(scenario);
    const note = 'this passage implies an outcome the source never states. '.repeat(5);
    scenario.llm.respond('policy', {
      output: {
        violations: Array.from({ length: 25 }, (_, i) => ({ category: 'guaranteed_outcome', field: 'narration', excerpt: `passage ${i}`, note })),
      },
    });

    await scenario.reply('title: The bad option that sells the middle plan', scenario.telegram.sentMessageIdOf(gate1));

    const refusal = scenario.telegram.messages.at(-1)!;
    expect(refusal.text.length).toBeLessThanOrEqual(4096);
    expect(refusal.text).toMatch(/passage 0/);
    expect(refusal.text).toMatch(/và \d+ lỗi khác/);
    expectRefused(scenario, before, /Bản sửa không được áp dụng/);
  });

  it.each([
    ['a number written differently', 'data1.value: 16.0'],
    ['tags with other comma spacing', 'tags: pricing,psychology ,decoy effect'],
  ])('treats %s as no change', async (_label, reply) => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);

    await scenario.reply(reply, scenario.telegram.sentMessageIdOf(gate1));

    expect(scenario.telegram.messages.at(-1)!.text).toMatch(/không đổi gì/);
    expect(videoRow(scenario).script_version).toBe(1);
    expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM script_edits`).pluck().get()).toBe(0);
  });

  it('refuses a line copied back as the sheet shortened it, instead of storing the note', async () => {
    const scenario = await createScenario();
    const description = 'A long description sentence about decoy pricing. '.repeat(85).trim();
    const { gate1 } = await reachGate1(scenario, (script) => {
      script.description = description;
    });
    const sheets = await openEditSheet(scenario, gate1);
    const shortened = sheets.flatMap(preLines).find((line) => line.startsWith('description: '))!;
    expect(shortened.length).toBeLessThan(`description: ${description}`.length);
    const before = videoRow(scenario);

    await scenario.reply(`title: The bad option that sells the middle plan\n${shortened}`, scenario.telegram.sentMessageIdOf(sheets[0]!));

    expectRefused(scenario, before, /dòng 2 · <code>description<\/code>: the Edit Sheet shortened this value/);
  });

  it('refuses the edit and keeps the script when no verifier can check it', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [sheet] = await openEditSheet(scenario, gate1);
    const before = videoRow(scenario);
    const down = new LlmError('model_unavailable', 'model not found');
    scenario.llm.respond('verify', { error: down }, { error: down });

    await scenario.reply('title: The bad option that sells the middle plan', scenario.telegram.sentMessageIdOf(sheet!));

    expectRefused(scenario, before, /Chưa kiểm chứng được bản sửa/);
  });

  it('refuses a reply to an Edit Sheet of an older version, pointing at the latest Gate 1 message', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const [oldSheet] = await openEditSheet(scenario, gate1);
    await scenario.reply('title: The bad option that sells the middle plan', scenario.telegram.sentMessageIdOf(oldSheet!));
    const before = videoRow(scenario);
    expect(before.script_version).toBe(2);

    await scenario.reply('title: Yet another title', scenario.telegram.sentMessageIdOf(oldSheet!));
    await scenario.reply('title: Yet another title', scenario.telegram.sentMessageIdOf(gate1));

    const refusals = scenario.telegram.messages.slice(-2);
    for (const refusal of refusals) {
      expect(refusal.text).toMatch(/không phải tin Cổng 1 hay Edit Sheet của phiên bản hiện tại/);
      expect(refusal.replyToMessageId).toBe(before.tg_message_id);
    }
    expect(videoRow(scenario)).toMatchObject({ script_version: 2, script_json: before.script_json });
  });

  it('takes back a multi-line description copied unchanged from the sheet, even with "word:" and URL lines', async () => {
    const scenario = await createScenario();
    const description = 'How a deliberately worse option reframes a price comparison.\n\nsource: fixture study\nhttps://example.invalid/more';
    const { gate1 } = await reachGate1(scenario, (script) => {
      script.description = description;
    });
    const [sheet] = await openEditSheet(scenario, gate1);
    const copied = preLines(sheet!)
      .map((line) => (line.startsWith('title: ') ? 'title: The bad option that sells the middle plan' : line))
      .join('\n');

    await scenario.reply(copied, scenario.telegram.sentMessageIdOf(sheet!));

    const after = videoRow(scenario);
    expect(after.script_version).toBe(2);
    const script = JSON.parse(after.script_json as string) as Script;
    expect(script.description).toBe(description);
    expect(JSON.parse(scenario.openDb().prepare(`SELECT changed_fields_json FROM script_edits`).pluck().get() as string)).toEqual(['title']);
  });

  it('joins a tags continuation line as more tags', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);

    await scenario.reply('tags: pricing, psychology\ndecoy effect, anchors', scenario.telegram.sentMessageIdOf(gate1));

    expect((JSON.parse(videoRow(scenario).script_json as string) as Script).tags).toEqual([
      'pricing',
      'psychology',
      'decoy effect',
      'anchors',
    ]);
  });

  it('keeps the sheet messages that were sent when a later part fails', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario, (script) => {
      script.description = 'A long description sentence about decoy pricing. '.repeat(70).trim();
    });
    scenario.telegram.failSendsMatching(/phần 2\/2/);

    const [first] = await openEditSheet(scenario, gate1);
    scenario.telegram.failSendsMatching(null);
    await scenario.reply('title: The bad option that sells the middle plan', scenario.telegram.sentMessageIdOf(first!));

    expect(videoRow(scenario).script_version).toBe(2);
  });

  it('accepts a reply to the current Gate 1 message itself', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);

    await scenario.reply('title: The bad option that sells the middle plan', scenario.telegram.sentMessageIdOf(gate1));

    expect(videoRow(scenario)).toMatchObject({ script_version: 2 });
  });

  it('ignores replies from another chat or another user', async () => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const sent = scenario.telegram.messages.length;

    await scenario.reply('title: Hijacked', scenario.telegram.sentMessageIdOf(gate1), { userId: '999' });
    await scenario.reply('title: Hijacked', scenario.telegram.sentMessageIdOf(gate1), { chatId: '999' });

    expect(videoRow(scenario)).toMatchObject({ script_version: 1 });
    expect(scenario.telegram.messages).toHaveLength(sent);
  });
});

/** The edit was refused with `error` in a reply, and nothing about the script changed. */
function expectRefused(scenario: Scenario, before: Record<string, unknown>, error: RegExp) {
  const refusal = scenario.telegram.messages.at(-1)!;
  expect(refusal.text).toMatch(error);
  expect(videoRow(scenario)).toMatchObject({
    state: 'SCRIPT_REVIEW',
    script_version: before.script_version,
    script_json: before.script_json,
    callback_nonce: before.callback_nonce,
    tg_message_id: before.tg_message_id,
  });
  expect(scenario.openDb().prepare(`SELECT COUNT(*) FROM script_edits`).pluck().get()).toBe(0);
}

const metricsOf = (scenario: Scenario) =>
  scenario
    .openDb()
    .prepare(`SELECT state, edit_count, edit_ratio, edit_words_ratio, aux_edited_fields_count FROM videos`)
    .get() as Record<string, unknown>;

/** Sends `reply` to the current Gate 1 message of the only video in review. */
async function edit(scenario: Scenario, reply: string) {
  await scenario.reply(reply, videoRow(scenario).tg_message_id as number);
}

/** Presses Approve on the latest Gate 1 message. */
async function approve(scenario: Scenario) {
  await scenario.press(buttonsOf(gate1Messages(scenario).at(-1)).named(/Duyệt/));
}

describe('Gate 1 edit metrics', () => {
  it('records a First-Pass Approval with no edits as zero edits', async () => {
    const scenario = await createScenario();
    await reachGate1(scenario);

    await approve(scenario);

    expect(metricsOf(scenario)).toEqual({
      state: 'SCRIPT_APPROVED',
      edit_count: 0,
      edit_ratio: 0,
      edit_words_ratio: 0,
      aux_edited_fields_count: 0,
    });
  });

  it('computes edit_ratio over the 3 + 2 × scenes core fields and words against the original', async () => {
    const scenario = await createScenario();
    await reachGate1(scenario);

    // Core: title (1 word) and scene2 (1 word) of 11 fields with 93 words; aux: a data leaf and tags.
    await edit(scenario, 'title: The bad option that sells the middle plan\ndata1.label: of 100 buyers');
    await edit(scenario, 'scene2: Add a clearly worse third plan, and shoppers stop judging the price alone.\ntags: pricing');
    await approve(scenario);

    const metrics = metricsOf(scenario);
    expect(metrics).toMatchObject({ state: 'SCRIPT_APPROVED', edit_count: 2, aux_edited_fields_count: 2 });
    expect(metrics.edit_ratio).toBeCloseTo(2 / 11, 10);
    expect(metrics.edit_words_ratio).toBeCloseTo(2 / 93, 10);
  });

  it('ignores normalization-only differences and counts an edit undone later as an edit, not a change', async () => {
    const scenario = await createScenario();
    await reachGate1(scenario);

    await edit(scenario, 'title: The bad option that sells the middle plan');
    // Back to the original title; the hook only gains a double space and an ellipsis.
    await edit(scenario, 'title: The useless option that sells the middle plan\nhook: Nobody buys the third plan,  and that is the point…');
    await approve(scenario);

    expect(metricsOf(scenario)).toMatchObject({ edit_count: 2, edit_words_ratio: 0, aux_edited_fields_count: 0 });
    // The hook's ellipsis differs from its period after normalization: 1 of 11 core fields.
    expect(metricsOf(scenario).edit_ratio).toBeCloseTo(1 / 11, 10);
  });

  it.each([
    ['edited after the return is no longer a First-Pass Approval', true, { edit_count: 1, edit_ratio: 1 / 11 }],
    ['re-approved unchanged stays a First-Pass Approval', false, { edit_count: 0, edit_ratio: 0 }],
  ])('recomputes the metrics at the last approval: a script %s', async (_label, edits, expected) => {
    const scenario = await createScenario();
    const { gate1 } = await reachGate1(scenario);
    const original = videoRow(scenario).script_original_json;
    await approve(scenario);
    expect(metricsOf(scenario)).toMatchObject({ edit_count: 0 });
    await scenario.runOnce();
    expect(videoRow(scenario).state).toBe('VIDEO_REVIEW');
    // Gate 2 "Edit script" (ticket 14) sends the video back to review with a new nonce.
    const db = scenario.openWritableDb();
    transitionVideoState(db, scenario.clock, { videoId: videoRow(scenario).id as string, from: 'VIDEO_REVIEW', to: 'SCRIPT_REVIEW' });
    const nonce = rotateNonce(db, scenario.random, videoRow(scenario).id as string);
    db.prepare(`UPDATE videos SET tg_message_id = 777`).run();

    if (edits) await scenario.reply('title: The bad option that sells the middle plan', 777);
    else await scenario.press({ text: 'Duyệt kịch bản', callbackData: `s1a:${nonce}` });
    if (edits) await approve(scenario);

    expect(videoRow(scenario).script_original_json).toBe(original);
    expect(gate1.text).toContain('The useless option');
    const metrics = metricsOf(scenario);
    expect(metrics).toMatchObject({ state: 'SCRIPT_APPROVED', edit_count: expected.edit_count });
    expect(metrics.edit_ratio).toBeCloseTo(expected.edit_ratio, 10);
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;
const topicOf = (scenario: Scenario, topicId: number) =>
  scenario.openDb().prepare(`SELECT status, reject_count, cooldown_until FROM topics WHERE id = ?`).get(topicId) as {
    status: string;
    reject_count: number;
    cooldown_until: string | null;
  };
const videoCount = (scenario: Scenario) => scenario.openDb().prepare(`SELECT COUNT(*) FROM videos`).pluck().get();

/** Presses Reject on the latest Gate 1 message. */
async function reject(scenario: Scenario) {
  await scenario.press(buttonsOf(gate1Messages(scenario).at(-1)).named(/Loại/));
}

/** Scripts the fake LLM for one more video of the fixture Topic and runs the pipeline. */
async function scriptAgain(scenario: Scenario, snapshotId: number) {
  scenario.llm.respond('brief', { output: cannedBrief() });
  scenario.llm.respond('script', { output: toGeneratedScript(cannedScript(snapshotId, 25)) });
  return scenario.runOnce();
}

describe('Gate 1 reject', () => {
  it('returns the Topic to ready with a 14-day cooldown and one more rejection, and admits it only after the cooldown', async () => {
    const scenario = await createScenario();
    const { topicId, snapshotId } = await reachGate1(scenario);
    const rejectedAt = scenario.clock.now();

    await reject(scenario);

    expect(videoRow(scenario)).toMatchObject({ state: 'SCRIPT_REJECTED', callback_nonce: null });
    expect(topicOf(scenario, topicId)).toEqual({
      status: 'ready',
      reject_count: 1,
      cooldown_until: new Date(rejectedAt.getTime() + 14 * DAY_MS).toISOString(),
    });
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/Đã loại kịch bản/);

    scenario.clock.advanceMs(14 * DAY_MS - 60_000);
    await scriptAgain(scenario, snapshotId);
    expect(videoCount(scenario)).toBe(1);

    scenario.clock.advanceMs(60_000);
    await scenario.runOnce();
    expect(videoCount(scenario)).toBe(2);
  });

  it('blocks the Topic on its second rejection', async () => {
    const scenario = await createScenario();
    const { topicId, snapshotId } = await reachGate1(scenario);
    await reject(scenario);
    scenario.clock.advanceMs(15 * DAY_MS);
    await scriptAgain(scenario, snapshotId);

    await reject(scenario);

    expect(topicOf(scenario, topicId)).toMatchObject({ status: 'blocked', reject_count: 2 });
    expect(scenario.telegram.callbackAnswers.at(-1)?.text).toMatch(/blocked/);
    scenario.clock.advanceMs(30 * DAY_MS);
    await scriptAgain(scenario, snapshotId);
    expect(videoCount(scenario)).toBe(2);
  });

  it('blocks the Topic on a Gate 1 rejection that follows a Gate 2 rejection', async () => {
    const scenario = await createScenario();
    const { topicId } = await reachGate1(scenario);
    // A Gate 2 rejection (ticket 14) of an earlier video already counted once.
    scenario.openWritableDb().prepare(`UPDATE topics SET reject_count = 1 WHERE id = ?`).run(topicId);

    await reject(scenario);

    expect(topicOf(scenario, topicId)).toMatchObject({ status: 'blocked', reject_count: 2 });
  });

  it('takes the cooldown from REJECT_COOLDOWN_DAYS', async () => {
    const scenario = await createScenario();
    scenario.env.REJECT_COOLDOWN_DAYS = '3';
    const { topicId } = await reachGate1(scenario);
    const rejectedAt = scenario.clock.now();

    await reject(scenario);

    expect(topicOf(scenario, topicId).cooldown_until).toBe(new Date(rejectedAt.getTime() + 3 * DAY_MS).toISOString());
  });
});

