import type { CommonConfig } from '../config/config.ts';
import type { LlmClient, LlmModelHealth } from '../ports/llm.ts';
import { configuredModels, ModelPool, sameModel, type ConfiguredModel } from './models.ts';

/** A script needs one model to write it and another to verify it (ADR-0003). */
const MIN_USABLE_MODELS = 2;

export interface ModelHealthOutcome {
  /** Null when the run must stop before admission: too few usable models. */
  pool: ModelPool | null;
  /** Operator alerts for the run report, in Vietnamese. */
  alerts: string[];
}

/**
 * The startup health check of plan §7.2 and ADR-0003: every configured model is listed by
 * its provider and answers a small schema request. A missing model is alerted and skipped
 * (the GROQ_MODEL alert names the fallback that takes over). Fewer than two usable models
 * stops the run before admission, so no video is created and no healthy Topic is charged a
 * `FAILED_LLM` for a provider problem (ticket 07 operator decision).
 */
export async function checkModelHealth(llm: LlmClient, config: CommonConfig['llm']): Promise<ModelHealthOutcome> {
  const configured = configuredModels(config);
  let health: LlmModelHealth[];
  try {
    health = await llm.healthCheck(configured.map((entry) => entry.ref));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    health = configured.map((entry) => ({ model: entry.ref, listed: false, schemaOk: false, error: message }));
  }
  const resultOf = (entry: ConfiguredModel) => health.find((candidate) => sameModel(candidate.model, entry.ref));
  const usable = configured.filter((entry) => resultOf(entry)?.listed === true && resultOf(entry)?.schemaOk === true);
  const alerts: string[] = [];
  for (const entry of configured) {
    if (usable.includes(entry)) continue;
    const result = resultOf(entry);
    const why = result?.error ?? (result === undefined ? 'không có kết quả kiểm tra' : result.listed ? 'request thử theo schema thất bại' : 'không có trong danh sách model');
    const fallback = entry.setting === 'GROQ_MODEL' && usable[0] !== undefined ? `; sinh kịch bản bằng ${usable[0].ref.model}` : '';
    alerts.push(`⚠️ ${entry.setting} ${entry.ref.model} không dùng được: ${why}${fallback}`);
  }
  if (usable.length < MIN_USABLE_MODELS) {
    alerts.push(
      `Dừng lượt, không tạo video: cần ít nhất ${MIN_USABLE_MODELS} model LLM dùng được (một sinh kịch bản, một kiểm chứng), hiện có ${usable.length}`,
    );
    return { pool: null, alerts };
  }
  return { pool: new ModelPool(usable.map((entry) => entry.ref)), alerts };
}
