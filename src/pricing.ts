import type { TokenUsageSummary } from "./types.js";

export type VoiceBillingType = "azure-standard" | "openai-native" | "azure-custom";

export interface ModelRateCard {
  id: string;
  model: string;
  label: string;
  currency: "USD";
  retrievedAt: string;
  source: string;
  /** USD per 1,000,000 tokens (official Azure Speech Voice Live East US 2 public list prices) */
  rates: {
    textInput: number;
    cachedTextInput: number;
    audioInput: number;
    cachedAudioInput: number;
    textOutput: number;
    /** Default Audio Output rate (Azure Standard TTS voice per Voice Live Scenario 2/3) */
    audioOutput: number;
  };
  /** Audio Output USD per 1M tokens by voice type (Azure Standard vs Native S2S vs Azure Custom) */
  audioOutputByVoiceType?: Partial<Record<VoiceBillingType, number>>;
}

export const RATE_CARDS: Record<string, ModelRateCard> = {
  "gpt-realtime-2.1": {
    id: "pro-native-in-azure-std-out",
    model: "gpt-realtime-2.1",
    label: "Voice Live Pro (gpt-realtime-2.1 + Azure Standard Voice)",
    currency: "USD",
    retrievedAt: "2026-12-10",
    source: "https://azure.microsoft.com/en-us/pricing/details/speech/",
    rates: {
      textInput: 4.0,
      cachedTextInput: 0.4,
      audioInput: 32.0,
      cachedAudioInput: 0.4,
      textOutput: 24.0,
      audioOutput: 31.0,
    },
    audioOutputByVoiceType: {
      "azure-standard": 31.0,
      "openai-native": 64.0,
      "azure-custom": 55.0,
    },
  },
  "gpt-realtime": {
    id: "pro-gpt-realtime-azure-std-out",
    model: "gpt-realtime",
    label: "Voice Live Pro (gpt-realtime + Azure Standard Voice)",
    currency: "USD",
    retrievedAt: "2026-12-10",
    source: "https://azure.microsoft.com/en-us/pricing/details/speech/",
    rates: {
      textInput: 4.0,
      cachedTextInput: 0.4,
      audioInput: 32.0,
      cachedAudioInput: 0.4,
      textOutput: 16.0,
      audioOutput: 31.0,
    },
    audioOutputByVoiceType: {
      "azure-standard": 31.0,
      "openai-native": 64.0,
      "azure-custom": 55.0,
    },
  },
  "gpt-realtime-mini": {
    id: "standard-native-in-azure-std-out",
    model: "gpt-realtime-mini",
    label: "Voice Live Standard (gpt-realtime-mini + Azure Standard Voice)",
    currency: "USD",
    retrievedAt: "2026-12-10",
    source: "https://azure.microsoft.com/en-us/pricing/details/speech/",
    rates: {
      textInput: 0.66,
      cachedTextInput: 0.1,
      audioInput: 11.0,
      cachedAudioInput: 0.33,
      textOutput: 2.64,
      audioOutput: 26.0,
    },
    audioOutputByVoiceType: {
      "azure-standard": 26.0,
      "openai-native": 22.0,
      "azure-custom": 50.0,
    },
  },
  "gpt-4.1": {
    id: "pro-standard-gpt41",
    model: "gpt-4.1",
    label: "Voice Live Pro (gpt-4.1 + Azure Standard Voice)",
    currency: "USD",
    retrievedAt: "2026-12-10",
    source: "https://azure.microsoft.com/en-us/pricing/details/speech/",
    rates: {
      textInput: 4.0,
      cachedTextInput: 0.4,
      audioInput: 17.0,
      cachedAudioInput: 0.4,
      textOutput: 16.0,
      audioOutput: 31.0,
    },
    audioOutputByVoiceType: {
      "azure-standard": 31.0,
      "azure-custom": 55.0,
    },
  },
};

export interface CostBreakdown {
  model: string;
  rateCardId: string;
  totalUsd: number;
  usdPerMinute: number | null;
  conversationMinutes: number;
  byCategoryUsd: {
    textInput: number;
    cachedTextInput: number;
    audioInput: number;
    cachedAudioInput: number;
    textOutput: number;
    audioOutput: number;
  };
}

export function getRateCard(model: string): ModelRateCard {
  const card = RATE_CARDS[model];
  if (!card) {
    throw new Error(`No public rate card configured for model "${model}". Supported: ${Object.keys(RATE_CARDS).join(", ")}`);
  }
  return card;
}

export function createEmptyUsage(): TokenUsageSummary {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    inputTextTokens: 0,
    inputCachedTextTokens: 0,
    inputAudioTokens: 0,
    inputCachedAudioTokens: 0,
    inputCachedTokens: 0,
    outputTextTokens: 0,
    outputAudioTokens: 0,
  };
}

/**
 * Accumulates exact 6-category token counts from a Voice Live `response.done` usage payload.
 * Note: Voice Live reports `inputTokenDetails.textTokens` and `audioTokens` INCLUSIVE of cached tokens,
 * while `cachedTokensDetails.{textTokens,audioTokens}` breaks out the cached portion.
 */
export function addResponseUsage(target: TokenUsageSummary, rawUsage: unknown): void {
  if (!rawUsage || typeof rawUsage !== "object") return;
  const u = rawUsage as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

  const total = num(u.totalTokens ?? u.total_tokens);
  const input = num(u.inputTokens ?? u.input_tokens);
  const output = num(u.outputTokens ?? u.output_tokens);

  const inDet = (u.inputTokenDetails ?? u.input_token_details) as Record<string, unknown> | undefined;
  const outDet = (u.outputTokenDetails ?? u.output_token_details) as Record<string, unknown> | undefined;
  const cachedDet = inDet
    ? ((inDet.cachedTokensDetails ?? inDet.cached_tokens_details) as Record<string, unknown> | undefined)
    : undefined;

  const totalTextIn = inDet ? num(inDet.textTokens ?? inDet.text_tokens) : 0;
  const totalAudioIn = inDet ? num(inDet.audioTokens ?? inDet.audio_tokens) : 0;
  const cachedTotal = inDet ? num(inDet.cachedTokens ?? inDet.cached_tokens) : 0;

  let cachedText = cachedDet ? num(cachedDet.textTokens ?? cachedDet.text_tokens) : 0;
  let cachedAudio = cachedDet ? num(cachedDet.audioTokens ?? cachedDet.audio_tokens) : 0;
  if (!cachedDet && cachedTotal > 0) {
    // Fallback if cachedTokensDetails is omitted: split proportionally across text/audio input
    const sum = totalTextIn + totalAudioIn;
    if (sum > 0) {
      cachedText = Math.round((cachedTotal * totalTextIn) / sum);
      cachedAudio = cachedTotal - cachedText;
    } else {
      cachedText = cachedTotal;
    }
  }

  const uncachedTextIn = Math.max(0, totalTextIn - cachedText);
  const uncachedAudioIn = Math.max(0, totalAudioIn - cachedAudio);

  target.totalTokens += total;
  target.inputTokens += input;
  target.outputTokens += output;
  target.inputTextTokens += uncachedTextIn;
  target.inputCachedTextTokens += cachedText;
  target.inputAudioTokens += uncachedAudioIn;
  target.inputCachedAudioTokens += cachedAudio;
  target.inputCachedTokens += cachedText + cachedAudio;
  target.outputTextTokens += outDet ? num(outDet.textTokens ?? outDet.text_tokens) : 0;
  target.outputAudioTokens += outDet ? num(outDet.audioTokens ?? outDet.audio_tokens) : 0;
}

export function calculateCost(
  usage: TokenUsageSummary,
  model: string,
  conversationDurationMs: number,
  voiceType: VoiceBillingType = "azure-standard",
): CostBreakdown {
  const card = getRateCard(model);
  const r = card.rates;
  const audioOutputRate = card.audioOutputByVoiceType?.[voiceType] ?? r.audioOutput;

  const byCategoryUsd = {
    textInput: (usage.inputTextTokens * r.textInput) / 1_000_000,
    cachedTextInput: (usage.inputCachedTextTokens * r.cachedTextInput) / 1_000_000,
    audioInput: (usage.inputAudioTokens * r.audioInput) / 1_000_000,
    cachedAudioInput: (usage.inputCachedAudioTokens * r.cachedAudioInput) / 1_000_000,
    textOutput: (usage.outputTextTokens * r.textOutput) / 1_000_000,
    audioOutput: (usage.outputAudioTokens * audioOutputRate) / 1_000_000,
  };

  const totalUsd =
    byCategoryUsd.textInput +
    byCategoryUsd.cachedTextInput +
    byCategoryUsd.audioInput +
    byCategoryUsd.cachedAudioInput +
    byCategoryUsd.textOutput +
    byCategoryUsd.audioOutput;

  const conversationMinutes = conversationDurationMs / 60_000;
  const usdPerMinute = conversationMinutes > 0 ? totalUsd / conversationMinutes : null;

  return {
    model,
    rateCardId: card.id,
    totalUsd: Math.round(totalUsd * 1_000_000) / 1_000_000,
    usdPerMinute: usdPerMinute !== null ? Math.round(usdPerMinute * 1_000_000) / 1_000_000 : null,
    conversationMinutes: Math.round(conversationMinutes * 1000) / 1000,
    byCategoryUsd: {
      textInput: Math.round(byCategoryUsd.textInput * 1_000_000) / 1_000_000,
      cachedTextInput: Math.round(byCategoryUsd.cachedTextInput * 1_000_000) / 1_000_000,
      audioInput: Math.round(byCategoryUsd.audioInput * 1_000_000) / 1_000_000,
      cachedAudioInput: Math.round(byCategoryUsd.cachedAudioInput * 1_000_000) / 1_000_000,
      textOutput: Math.round(byCategoryUsd.textOutput * 1_000_000) / 1_000_000,
      audioOutput: Math.round(byCategoryUsd.audioOutput * 1_000_000) / 1_000_000,
    },
  };
}
