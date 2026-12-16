import { ApiError } from '../../utils/ApiError.js';
import { AIProviderError } from '../providers/aiProvider.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_HEADLINE_CHARS = 300;
const MAX_TITLE_CHARS = 100;
const MAX_OBSERVATION_CHARS = 400;
const MAX_SUGGESTION_CHARS = 300;
const MIN_INSIGHTS = 2;
const MAX_INSIGHTS = 3;

export interface DailyInsightsRequestInput {
  date: string;
  from?: Date;
  to?: Date;
}

export interface DailyInsightItem {
  title: string;
  observation: string;
  suggestion: string;
}

export interface DailyInsightsOutput {
  headline: string;
  insights: DailyInsightItem[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr)) return false;

  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function validateDailyInsightsRequest(body: unknown): DailyInsightsRequestInput {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'Request body must be a JSON object');
  }

  if (typeof body.date !== 'string') {
    throw new ApiError(400, 'date is required in YYYY-MM-DD format');
  }

  const date = body.date.trim();
  if (!isValidCalendarDate(date)) {
    throw new ApiError(400, 'Invalid date; expected a valid YYYY-MM-DD calendar date');
  }

  const hasFrom = body.from !== undefined && body.from !== null;
  const hasTo = body.to !== undefined && body.to !== null;

  if (hasFrom !== hasTo) {
    throw new ApiError(400, 'Both from and to timestamps must be provided together');
  }

  if (!hasFrom && !hasTo) {
    return { date };
  }

  if (typeof body.from !== 'string' || typeof body.to !== 'string') {
    throw new ApiError(400, 'from and to must be ISO timestamp strings');
  }

  const from = new Date(body.from);
  const to = new Date(body.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new ApiError(400, 'Invalid from or to timestamp');
  }

  const diff = to.getTime() - from.getTime();
  if (diff <= 0 || diff > MAX_WINDOW_MS) {
    throw new ApiError(400, 'Day window between from and to must be between 1ms and 48 hours');
  }

  return { date, from, to };
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength)}...`;
}

export function validateDailyInsightsOutput(
  rawContent: string,
  providerName = 'unknown',
): DailyInsightsOutput {
  const cleaned = stripMarkdownCodeFences(rawContent);

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new AIProviderError(
      502,
      'AI returned malformed daily insights JSON',
      'AI_MALFORMED_RESPONSE',
      providerName,
    );
  }

  if (!isPlainObject(parsed)) {
    throw new AIProviderError(
      502,
      'AI insights response must be a JSON object',
      'AI_MALFORMED_RESPONSE',
      providerName,
    );
  }

  const headline = normalizeText(parsed.headline, MAX_HEADLINE_CHARS);
  if (!headline || !Array.isArray(parsed.insights)) {
    throw new AIProviderError(
      502,
      'AI insights response is missing required fields',
      'AI_MALFORMED_RESPONSE',
      providerName,
    );
  }

  const insights: DailyInsightItem[] = [];
  for (const item of parsed.insights) {
    if (!isPlainObject(item)) {
      throw new AIProviderError(
        502,
        'Each AI insight must be an object',
        'AI_MALFORMED_RESPONSE',
        providerName,
      );
    }

    const title = normalizeText(item.title, MAX_TITLE_CHARS);
    const observation = normalizeText(item.observation, MAX_OBSERVATION_CHARS);
    const suggestion = normalizeText(item.suggestion, MAX_SUGGESTION_CHARS);

    if (!title || !observation || !suggestion) {
      throw new AIProviderError(
        502,
        'AI insight item is missing title, observation, or suggestion',
        'AI_MALFORMED_RESPONSE',
        providerName,
      );
    }

    insights.push({ title, observation, suggestion });
    if (insights.length >= MAX_INSIGHTS) break;
  }

  if (insights.length < MIN_INSIGHTS) {
    throw new AIProviderError(
      502,
      'AI insights response must include at least 2 insights',
      'AI_MALFORMED_RESPONSE',
      providerName,
    );
  }

  return { headline, insights };
}
