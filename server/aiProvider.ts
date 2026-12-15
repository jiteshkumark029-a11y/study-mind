import { GoogleGenAI } from '@google/genai';

export type ThinkingLevelOption = 'low' | 'medium' | 'high';

export interface StructuredAiRequest {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevelOption;
}

export interface TextAiRequest {
  systemInstruction: string;
  input: string;
  thinkingLevel?: ThinkingLevelOption;
}

export interface AIProviderStatus {
  configured: boolean;
  provider: string;
  model: string;
  ocrConfigured: boolean;
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generateJson<T>(req: StructuredAiRequest): Promise<T>;
  generateText(req: TextAiRequest): Promise<string>;
  streamText(req: TextAiRequest, onDelta: (chunk: string) => void): Promise<string>;
  extractTextFromImage(imageBase64: string, mimeType?: string): Promise<string>;
}

const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
]);

// gemini-3.5-flash-lite is the fast, high-quota free-tier default; gemini-4-hydrogen is fallback.
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

class GeminiInteractionsProvider implements AIProvider {
  readonly name: string;
  readonly model: string;
  private client: GoogleGenAI | null;

  constructor() {
    this.name = process.env.AI_PROVIDER || 'gemini';
    const configuredModel = process.env.AI_MODEL || DEFAULT_MODEL;
    this.model = ALLOWED_MODELS.has(configuredModel) ? configuredModel : DEFAULT_MODEL;
    const apiKey = process.env.GEMINI_API_KEY;
    this.client =
      apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0
        ? new GoogleGenAI({
            apiKey: apiKey.trim(),
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          })
        : null;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  private requireClient(): GoogleGenAI {
    if (!this.client) {
      const err = new Error('AI service is not configured. Please set GEMINI_API_KEY on the server.');
      (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
      (err as Error & { statusCode?: number; code?: string }).code = 'AI_NOT_CONFIGURED';
      throw err;
    }
    return this.client;
  }

  private getCandidateModels(): string[] {
    return Array.from(new Set([this.model, ...FALLBACK_MODELS]));
  }

  private buildGenerationConfig(modelName: string, thinkingLevel: ThinkingLevelOption = 'low') {
    if (modelName === 'gemini-3.5-flash-lite') {
      return undefined;
    }
    return { thinking_level: thinkingLevel };
  }

  private isRateOrQuotaError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { status?: number; statusCode?: number })?.statusCode ?? (err as { status?: number })?.status;
    return (
      status === 429 ||
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('too_many_requests') ||
      msg.includes('Rate limit exceeded')
    );
  }

  private async withModelFallback<T>(fn: (modelName: string) => Promise<T>): Promise<T> {
    const models = this.getCandidateModels();
    let lastError: unknown;

    for (let i = 0; i < models.length; i++) {
      const modelName = models[i];
      for (let attempt = 0; attempt <= 1; attempt++) {
        try {
          return await fn(modelName);
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          // Never wait/retry on daily quota 429; switch immediately to next fallback model
          if (this.isRateOrQuotaError(err)) {
            break;
          }
          const isTransient = msg.includes('503') || msg.includes('ECONNRESET') || msg.includes('ETIMEDOUT');
          if (!isTransient || attempt === 1) {
            break;
          }
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    }

    throw lastError;
  }

  async generateJson<T>(req: StructuredAiRequest): Promise<T> {
    const ai = this.requireClient();
    return this.withModelFallback(async (modelName) => {
      const genConfig = this.buildGenerationConfig(modelName, req.thinkingLevel ?? 'low');
      const interaction = await ai.interactions.create({
        model: modelName,
        input: req.input,
        system_instruction: req.systemInstruction,
        ...(genConfig ? { generation_config: genConfig } : {}),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: req.schema,
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        throw new Error('AI returned an empty response.');
      }
      return JSON.parse(raw) as T;
    });
  }

  async generateText(req: TextAiRequest): Promise<string> {
    const ai = this.requireClient();
    return this.withModelFallback(async (modelName) => {
      const genConfig = this.buildGenerationConfig(modelName, req.thinkingLevel ?? 'low');
      const interaction = await ai.interactions.create({
        model: modelName,
        input: req.input,
        system_instruction: req.systemInstruction,
        ...(genConfig ? { generation_config: genConfig } : {}),
        store: false,
      });
      const raw = interaction.output_text?.trim();
      if (!raw) {
        throw new Error('AI returned an empty response.');
      }
      return raw;
    });
  }

  async streamText(req: TextAiRequest, onDelta: (chunk: string) => void): Promise<string> {
    const ai = this.requireClient();
    return this.withModelFallback(async (modelName) => {
      const genConfig = this.buildGenerationConfig(modelName, req.thinkingLevel ?? 'low');
      const stream = await ai.interactions.create({
        model: modelName,
        input: req.input,
        system_instruction: req.systemInstruction,
        ...(genConfig ? { generation_config: genConfig } : {}),
        stream: true,
        store: false,
      });
      let fullText = '';
      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          fullText += event.delta.text;
          onDelta(event.delta.text);
        }
      }
      if (!fullText.trim()) {
        throw new Error('AI returned an empty response.');
      }
      return fullText;
    });
  }

  async extractTextFromImage(imageBase64: string, mimeType = 'image/png'): Promise<string> {
    const ai = this.requireClient();
    return this.withModelFallback(async (modelName) => {
      const genConfig = this.buildGenerationConfig(modelName, 'low');
      const interaction = await ai.interactions.create({
        model: modelName,
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: imageBase64,
          },
          {
            type: 'text',
            text: 'Extract all readable text, headings, formulas, bullet points, and tables from this document page verbatim. Preserve Hindi/Devanagari and English text accurately. Do not add commentary—output only the extracted page content.',
          },
        ],
        ...(genConfig ? { generation_config: genConfig } : {}),
        store: false,
      });
      return (interaction.output_text || '').trim();
    });
  }
}

export function createAiProvider(): AIProvider {
  return new GeminiInteractionsProvider();
}

export function getAiProviderStatus(provider: AIProvider): AIProviderStatus {
  const ocrUrl = process.env.OCR_SERVICE_URL;
  return {
    configured: provider.isConfigured(),
    provider: provider.name,
    model: provider.model,
    // Vision OCR is built in whenever the AI provider is configured, or when external OCR_SERVICE_URL is provided
    ocrConfigured: provider.isConfigured() || Boolean(ocrUrl && ocrUrl.trim().length > 0),
  };
}
