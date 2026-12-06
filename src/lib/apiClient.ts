/**
 * Authenticated API Client for Paperbase Express + PostgreSQL Backend.
 * Replaces direct Supabase client usage.
 */

const rawApiUrl = import.meta.env.VITE_API_URL;
export const API_BASE_URL =
  rawApiUrl !== undefined && rawApiUrl !== ""
    ? rawApiUrl.replace(/\/+$/, "")
    : import.meta.env.DEV
      ? "http://localhost:3001"
      : "";

export interface ApiClient {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  request: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
}

/**
 * Creates an API client that automatically attaches Clerk session Bearer tokens.
 */
export function createApiClient(
  getTokenFn?: (() => Promise<string | null>) | null
): ApiClient {
  const getToken = async (): Promise<string | null> => {
    if (!getTokenFn) return null;
    try {
      return await getTokenFn();
    } catch {
      return null;
    }
  };

  const request = async <T = unknown>(
    path: string,
    options: RequestInit = {}
  ): Promise<T> => {
    const token = await getToken();
    const headers = new Headers(options.headers || {});

    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    if (
      options.body &&
      !(options.body instanceof FormData) &&
      !headers.has("Content-Type")
    ) {
      headers.set("Content-Type", "application/json");
    }

    const url = `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (!response.ok) {
      const errorData = await response
        .json()
        .catch(() => ({ error: `HTTP ${response.status}` }));
      throw new Error(
        errorData.error || errorData.message || `HTTP error ${response.status}`
      );
    }

    return (await response.json()) as T;
  };

  return {
    baseUrl: API_BASE_URL,
    getToken,
    request,
  };
}

export const defaultApiClient = createApiClient();
