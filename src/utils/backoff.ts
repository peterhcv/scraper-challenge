import axios from "axios";

export interface BackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function isRetryableError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status !== undefined && RETRYABLE_STATUSES.has(status)) {
      return true;
    }
    return false;
  }

  const status = error.response?.status;
  if (status !== undefined && RETRYABLE_STATUSES.has(status)) {
    return true;
  }

  return (
    error.code === "ECONNRESET" ||
    error.code === "ETIMEDOUT" ||
    error.code === "ECONNABORTED"
  );
}

function getRetryDelayMs(
  error: unknown,
  attempt: number,
  baseDelayMs: number,
): number {
  if (axios.isAxiosError(error) && error.response?.status === 429) {
    const retryAfter = error.response.headers["retry-after"];
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (!Number.isNaN(seconds) && seconds > 0) {
        return seconds * 1000 + Math.random() * 250;
      }
    }
  }

  return baseDelayMs * 2 ** attempt + Math.random() * 250;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ejecuta una función con reintentos y backoff exponencial ante errores transitorios.
 * En HTTP 429 respeta el header `Retry-After` cuando está presente.
 */
export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  options: BackoffOptions = {},
): Promise<T> {
  const { maxRetries = 3, baseDelayMs = 1000, onRetry } = options;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (!isRetryableError(error) || attempt === maxRetries) {
        throw error;
      }

      const delayMs = getRetryDelayMs(error, attempt, baseDelayMs);
      onRetry?.(attempt + 1, delayMs, error);
      await sleep(delayMs);
    }
  }

  throw lastError;
}
