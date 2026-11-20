import { describe, expect, it } from 'vitest';
import { cannedScript } from '../src/dev/fixture.ts';
import { fittingScript } from './fakes/fake-writer.ts';
import { addTopic, historyScenario, insertVideo, lastGate1, newVideos } from './pipeline-history.ts';

const env = { WARMUP_MODE: 'false', MAX_IN_FLIGHT: '9', WEEKLY_TARGET: '9' };

/** A script about something else entirely: no content word in common with the fake writer's. */
function unrelatedScript() {
  const script = cannedScript(1, 25);
  script.title = 'Airline loyalty tiers';
  script.hook = 'Frequent flyers chase status nobody else notices.';
  script.closing_question = 'Would elite boarding change your booking?';
  script.scenes = script.scenes.map((scene, i) => ({ ...scene, narration: `Airline tiers reward travel habits ${i}.` }));
  return script;
}

describe('Gate 1 shows Angle Type, Structure Template and similarity warnings', () => {
  it('shows the Angle Type and Structure Template, and no warning for unlike videos', async () => {
    const { scenario, db } = await historyScenario(env);
    const old = addTopic(db, 'old', 'scarcity', { status: 'used' });
    addTopic(db, 'next', 'pricing');
    insertVideo(db, { topicId: old, state: 'PUBLISHED', publishedAt: '2026-11-17T00:00:00.000Z', angleType: 'common-trap', script: unrelatedScript() });

    await scenario.runOnce();

    const [video] = newVideos(scenario);
    const text = lastGate1(scenario)!.text;
    expect(text).toContain(`Góc nhìn: ${video!.angle_type}`);
    expect(text).toContain(`Khuôn: ${video!.structure_id}`);
    expect(text).not.toContain('⚠️ Giống');
  });

  it('warns about a category, Angle Type, Structure Template, component order or wording shared with either of the 2 previous videos', async () => {
    const { scenario, db } = await historyScenario(env);
    const pricing = addTopic(db, 'old-pricing', 'pricing', { status: 'used' });
    const scarcity = addTopic(db, 'old-scarcity', 'scarcity', { status: 'used' });
    addTopic(db, 'next', 'pricing');
    // Third most recent: alike in every way, but outside the window of 2.
    insertVideo(db, {
      topicId: pricing,
      state: 'PUBLISHED',
      publishedAt: '2026-11-10T00:00:00.000Z',
      angleType: 'counter-intuitive',
      script: fittingScript(1, 25, 4),
    });
    // Second most recent: same category, the Angle Type the writer picks, and the same wording.
    const second = insertVideo(db, {
      topicId: pricing,
      state: 'PUBLISHED',
      publishedAt: '2026-11-12T00:00:00.000Z',
      angleType: 'counter-intuitive',
      script: fittingScript(1, 25, 3),
    });
    // The previous video: nothing in common.
    const previous = insertVideo(db, {
      topicId: scarcity,
      state: 'PUBLISHED',
      publishedAt: '2026-11-14T00:00:00.000Z',
      angleType: 'common-trap',
      script: unrelatedScript(),
    });

    await scenario.runOnce();

    const text = lastGate1(scenario)!.text;
    expect(text).toContain(`⚠️ Giống video <code>${second}</code>: cùng danh mục pricing · cùng góc nhìn counter-intuitive · lời đọc trùng`);
    expect(text).not.toContain(previous);
    expect(text.match(/⚠️ Giống/g)).toHaveLength(1);

    // The same Structure Template and component order as the second video, shown on a resend.
    const [video] = newVideos(scenario);
    const { component_hash } = db.prepare(`SELECT component_hash FROM videos WHERE id = ?`).get(video!.id) as { component_hash: string };
    db.prepare(`UPDATE videos SET structure_id = ?, component_hash = ? WHERE id = ?`).run(video!.structure_id, component_hash, second);
    db.prepare(`UPDATE videos SET tg_message_id = NULL WHERE id = ?`).run(video!.id);

    await scenario.runOnce();

    expect(lastGate1(scenario)!.text).toMatch(
      new RegExp(`Giống video <code>${second}</code>: .*cùng khuôn ${video!.structure_id} · cùng chuỗi component · lời đọc trùng \\d+% từ`),
    );
  });
});
