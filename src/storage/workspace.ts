export interface WorkspaceLocation {
  id: string;
  label: string;
  path: string;
  retention: "authoritative" | "cache" | "component";
  exists: boolean | null;
  observed_at_path: string | null;
  available_bytes: string | null;
  write_access: "allowed" | "denied" | "unknown";
  write_probe: "NOT_RUN";
  error?: string;
}
export interface WorkspaceStatus {
  observed_at: string;
  library_id: string;
  locations: WorkspaceLocation[];
  space_policy: "SNAPSHOT_ONLY" | "OBSERVATION_NOT_WRITE_GUARANTEE";
  cache_policy?: {schema_version:1;policy_revision:string;root:string|null;per_job_limit_bytes:string};
  cache_error?: {code:string;message:string};
}
