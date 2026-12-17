export interface ServiceInfo {
  id: string;
  name: string;
  environment: string;
  version: string;
  owner_team?: string;
}

export interface RuntimeInfo {
  language: string;
  language_version?: string;
  framework?: string;
  framework_version?: string;
}

export interface NetworkInfo {
  host_id: string;
  address?: string;
  port: number;
  protocol: string;
}

export interface HealthEndpoints {
  liveness?: string;
  readiness?: string;
}

export interface DependencyDeclaration {
  target_service_name: string;
  dependency_type?: string;
  confidence?: number;
}

export interface ServiceRegistration {
  service: ServiceInfo;
  runtime: RuntimeInfo;
  network: NetworkInfo;
  health?: HealthEndpoints;
  dependencies?: DependencyDeclaration[];
  metadata?: Record<string, string>;
}

export interface RegistrationResponse {
  service_id: string;
  lease_id: string;
  status: string;
  lease_expires_at: string;
}

export interface HeartbeatRequest {
  lease_id?: string;
  health_status?: "healthy" | "degraded" | "unhealthy";
  version?: string;
  dependencies?: DependencyDeclaration[];
  metadata?: Record<string, string>;
}

export interface DiscoveryInstance {
  service_id: string;
  service_name: string;
  environment: string;
  version: string;
  host_id: string;
  address: string;
  port: number;
  protocol: string;
  runtime: string;
  framework: string;
  health_status: string;
  liveness_path?: string;
  readiness_path?: string;
  lease_expires_at: string;
  metadata?: Record<string, string>;
}

export interface DiscoverOptions {
  environment?: string;
  healthyOnly?: boolean;
}

export interface AmoebaClientConfig {
  baseUrl: string;
  token?: string;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  discoveryCacheTtlMs?: number;
  circuitFailureThreshold?: number;
  circuitResetTimeoutMs?: number;
  failOpenDiscovery?: boolean;
  heartbeatIntervalMs?: number;
  consumerService?: string;
}

export class CircuitOpenError extends Error {}

export class AmoebaClient {
  constructor(config: AmoebaClientConfig);
  register(payload: ServiceRegistration): Promise<RegistrationResponse>;
  heartbeat(payload?: HeartbeatRequest): Promise<RegistrationResponse>;
  reportHealth(status: "healthy" | "degraded" | "unhealthy"): Promise<RegistrationResponse>;
  updateMetadata(metadata: Record<string, string>, dependencies?: DependencyDeclaration[]): Promise<RegistrationResponse>;
  discover(serviceName: string, options?: DiscoverOptions): Promise<DiscoveryInstance[]>;
  startHeartbeatLoop(intervalMs?: number): void;
  deregister(): Promise<void>;
  close(): Promise<void>;
}

export function createHealthMiddleware(readyCheck?: () => Promise<boolean> | boolean): (req: any, res: any, next: any) => void;
