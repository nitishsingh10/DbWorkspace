import {
  ConnectionProfile,
  DatabaseMetadata,
  DiscoveryResult,
  ManagedLocalInstance,
  QueryExecutionResult,
  RuntimeDownloadState,
  RuntimeEngineKind,
  RuntimeStatusInfo,
  StoragePathsInfo,
  TestConnectionResult,
} from '../types/workbench';
import { apiRequest } from './storageBridge';

export function isPopoutWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('popout');
}

export function startMainWindowEngineRpcHost(
  _getProfileById: (id: string) => ConnectionProfile | undefined
): void {
  // No longer needed — every window connects directly to the local system engine server.
}

export async function getStoragePaths(): Promise<StoragePathsInfo> {
  try {
    return await apiRequest<StoragePathsInfo>('/api/storage-info', { timeoutMs: 5000 });
  } catch {
    return {
      appDataDir: 'Local system server offline (run pnpm dev)',
      embeddedDbDir: 'Local system server offline (run pnpm dev)',
    };
  }
}

export async function revealPathInFinder(path: string): Promise<void> {
  await apiRequest('/api/reveal-path', { method: 'POST', body: { path } });
}

export async function fetchRuntimes(): Promise<RuntimeStatusInfo[]> {
  const res = await apiRequest<{ runtimes: RuntimeStatusInfo[] }>('/api/runtimes', {
    method: 'GET',
    timeoutMs: 6000,
  });
  return res.runtimes || [];
}

export async function downloadRuntime(
  engine: RuntimeEngineKind
): Promise<{ downloadState: RuntimeDownloadState; runtimes: RuntimeStatusInfo[] }> {
  return apiRequest('/api/runtimes/download', {
    method: 'POST',
    body: { engine },
    timeoutMs: 15000,
  });
}

export async function removeRuntime(engine: RuntimeEngineKind): Promise<RuntimeStatusInfo[]> {
  const res = await apiRequest<{ runtimes: RuntimeStatusInfo[] }>('/api/runtimes/remove', {
    method: 'POST',
    body: { engine },
    timeoutMs: 15000,
  });
  return res.runtimes || [];
}

export async function fetchManagedInstances(): Promise<ManagedLocalInstance[]> {
  const res = await apiRequest<{ instances: ManagedLocalInstance[] }>('/api/instances', {
    method: 'GET',
    timeoutMs: 6000,
  });
  return res.instances || [];
}

export async function createManagedInstance(input: {
  name: string;
  engine: RuntimeEngineKind;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  runtimeSource?: string;
  startNow?: boolean;
}): Promise<ManagedLocalInstance> {
  const res = await apiRequest<{ instance: ManagedLocalInstance }>('/api/instances/create', {
    method: 'POST',
    body: input,
    timeoutMs: 60000,
  });
  return res.instance;
}

export async function startManagedInstance(id: string): Promise<ManagedLocalInstance> {
  const res = await apiRequest<{ instance: ManagedLocalInstance }>('/api/instances/start', {
    method: 'POST',
    body: { id },
    timeoutMs: 60000,
  });
  return res.instance;
}

export async function stopManagedInstance(id: string): Promise<ManagedLocalInstance> {
  const res = await apiRequest<{ instance: ManagedLocalInstance }>('/api/instances/stop', {
    method: 'POST',
    body: { id },
    timeoutMs: 15000,
  });
  return res.instance;
}

export async function restartManagedInstance(id: string): Promise<ManagedLocalInstance> {
  const res = await apiRequest<{ instance: ManagedLocalInstance }>('/api/instances/restart', {
    method: 'POST',
    body: { id },
    timeoutMs: 60000,
  });
  return res.instance;
}

export async function updateManagedInstance(
  id: string,
  patch: Partial<Pick<ManagedLocalInstance, 'name' | 'port' | 'database' | 'username' | 'password'>>
): Promise<ManagedLocalInstance> {
  const res = await apiRequest<{ instance: ManagedLocalInstance }>('/api/instances/update', {
    method: 'POST',
    body: { id, patch },
    timeoutMs: 30000,
  });
  return res.instance;
}

export async function deleteManagedInstance(id: string, removeData = true): Promise<void> {
  await apiRequest('/api/instances/delete', {
    method: 'POST',
    body: { id, removeData },
    timeoutMs: 15000,
  });
}

export async function fetchManagedInstanceLogs(id: string): Promise<string> {
  const res = await apiRequest<{ logs: string }>('/api/instances/logs', {
    method: 'POST',
    body: { id },
    timeoutMs: 6000,
  });
  return res.logs || '';
}

export async function connectDatabase(profile: ConnectionProfile): Promise<DatabaseMetadata> {
  return apiRequest<DatabaseMetadata>('/api/db/connect', {
    method: 'POST',
    body: { profile },
    timeoutMs: 60000,
  });
}

export async function disconnectDatabase(profile: ConnectionProfile): Promise<void> {
  await apiRequest('/api/db/disconnect', {
    method: 'POST',
    body: { connectionId: profile.id },
    timeoutMs: 8000,
  }).catch(() => {});
}

export async function testDatabaseConnection(
  profile: ConnectionProfile
): Promise<TestConnectionResult> {
  try {
    return await apiRequest<TestConnectionResult>('/api/db/test', {
      method: 'POST',
      body: { profile },
      timeoutMs: 20000,
    });
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : String(e),
      latencyMs: 0,
    };
  }
}

export async function introspectDatabase(
  profile: ConnectionProfile,
  targetDb?: string
): Promise<DatabaseMetadata> {
  return apiRequest<DatabaseMetadata>('/api/db/introspect', {
    method: 'POST',
    body: { connectionId: profile.id, profile, targetDb: targetDb ?? null },
    timeoutMs: 20000,
  });
}

export async function executeDatabaseQuery(
  profile: ConnectionProfile,
  sql: string,
  targetSchema?: string
): Promise<QueryExecutionResult> {
  return apiRequest<QueryExecutionResult>('/api/db/execute', {
    method: 'POST',
    body: { connectionId: profile.id, profile, sql, targetSchema },
    timeoutMs: 60000,
  });
}

export async function cleanupEmbeddedStorage(profile: ConnectionProfile): Promise<void> {
  await apiRequest('/api/db/cleanup', {
    method: 'POST',
    body: { connectionId: profile.id },
    timeoutMs: 10000,
  }).catch(() => {});
}

export async function discoverLocalDatabases(): Promise<DiscoveryResult> {
  return apiRequest<DiscoveryResult>('/api/discover', {
    method: 'GET',
    timeoutMs: 6000,
  });
}
