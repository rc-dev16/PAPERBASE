/**
 * Project Sync to Express + PostgreSQL Backend
 *
 * Mirrors localStorage projects to PostgreSQL for cross-device recovery.
 * IndexedDB/localStorage is the source of truth - backend is durable backup.
 */

import type { ApiClient } from "@/lib/apiClient";
import type { Project } from "@/lib/mockData";

interface BackendProject {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  created_at?: string;
  last_accessed?: string;
}

function toBackendProject(project: Project, userId: string): BackendProject | null {
  if (!project.id || !project.name || !userId) {
    return null;
  }

  return {
    id: project.id,
    user_id: userId,
    name: project.name,
    description: project.description || null,
    created_at:
      project.createdAt instanceof Date
        ? project.createdAt.toISOString()
        : typeof project.createdAt === "string"
          ? project.createdAt
          : undefined,
    last_accessed:
      project.lastAccessed instanceof Date
        ? project.lastAccessed.toISOString()
        : typeof project.lastAccessed === "string"
          ? project.lastAccessed
          : undefined,
  };
}

export async function syncProjectToBackend(
  project: Project,
  userId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!userId || !apiClient) return false;
    const backendProject = toBackendProject(project, userId);
    if (!backendProject) return false;

    await apiClient.request("/api/projects", {
      method: "PUT",
      body: JSON.stringify({ project: backendProject }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncProjectsToBackend(
  projects: Project[],
  userId: string,
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!userId || !apiClient) return 0;

    const backendProjects = projects
      .map((p) => toBackendProject(p, userId))
      .filter((p): p is BackendProject => p !== null);

    if (backendProjects.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/projects", {
      method: "PUT",
      body: JSON.stringify({ projects: backendProjects }),
    });
    return data.count ?? backendProjects.length;
  } catch {
    return 0;
  }
}

export async function updateProjectLastAccessed(
  projectId: string,
  userId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!userId || !projectId || !apiClient) return false;
    await apiClient.request(`/api/projects/${encodeURIComponent(projectId)}/access`, {
      method: "PATCH",
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadProjectsFromBackend(
  userId: string,
  apiClient?: ApiClient | null
): Promise<Project[]> {
  try {
    if (!userId || !apiClient) return [];

    const data = await apiClient.request<{ projects?: BackendProject[] }>("/api/projects", {
      method: "GET",
    });

    if (!data?.projects) return [];

    return data.projects.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || "",
      paperCount: 0,
      createdAt: row.created_at ? new Date(row.created_at) : new Date(),
      lastAccessed: row.last_accessed ? new Date(row.last_accessed) : new Date(),
    }));
  } catch {
    return [];
  }
}

export async function deleteProjectFromBackend(
  projectId: string,
  userId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!projectId || !userId || !apiClient) return false;
    await apiClient.request(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
    });
    return true;
  } catch {
    return false;
  }
}
