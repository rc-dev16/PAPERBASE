import { useAuth } from "@clerk/clerk-react";
import { useCallback, useMemo } from "react";
import { createApiClient, type ApiClient } from "@/lib/apiClient";

/**
 * React hook returning a Clerk-authenticated API client for Express + PostgreSQL routes,
 * or null if the user is not signed in.
 */
export function useApiClient(): ApiClient | null {
  const { getToken, isSignedIn } = useAuth();

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!isSignedIn) return null;
    try {
      return await getToken();
    } catch {
      return null;
    }
  }, [getToken, isSignedIn]);

  return useMemo(() => {
    if (!isSignedIn) return null;
    return createApiClient(getAccessToken);
  }, [getAccessToken, isSignedIn]);
}
