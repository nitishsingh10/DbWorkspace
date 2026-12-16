import {
  ConnectionProfile,
  DatabaseMetadata,
  DiscoveryResult,
  QueryExecutionResult,
  StoragePathsInfo,
  TcpBridgeStatus,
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

export async function connectDatabase(profile: ConnectionProfile): Promise<DatabaseMetadata> {
  return apiRequest<DatabaseMetadata>('/api/db/connect', {
    method: 'POST',
    body: { profile },
    timeoutMs: 25000,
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

export async function updateLocalDatabaseAuth(profile: ConnectionProfile): Promise<void> {
  await apiRequest('/api/db/update-local-auth', {
    method: 'POST',
    body: { profile },
    timeoutMs: 10000,
  });
}

export async function discoverLocalDatabases(): Promise<DiscoveryResult> {
  return apiRequest<DiscoveryResult>('/api/discover', {
    method: 'GET',
    timeoutMs: 6000,
  });
}

export async function startLocalTcpBridge(
  profileOrId: ConnectionProfile | string
): Promise<TcpBridgeStatus> {
  const body =
    typeof profileOrId === 'string'
      ? { connectionId: profileOrId }
      : { connectionId: profileOrId.id, profile: profileOrId };
  return apiRequest<TcpBridgeStatus>('/api/db/tcp-start', {
    method: 'POST',
    body,
    timeoutMs: 15000,
  });
}

export async function stopLocalTcpBridge(connectionId: string): Promise<void> {
  await apiRequest('/api/db/tcp-stop', {
    method: 'POST',
    body: { connectionId },
    timeoutMs: 6000,
  }).catch(() => {});
}
