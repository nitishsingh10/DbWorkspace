export type EngineKind =
  | 'embedded_mysql'
  | 'embedded_postgres'
  | 'embedded_sqlite'
  | 'embedded_duckdb'
  | 'embedded_document'
  | 'embedded_kv'
  | 'mysql'
  | 'mariadb'
  | 'postgres'
  | 'mongo'
  | 'sqlite'
  | 'mssql'
  | 'redis';

export type ThemeAppearance = 'dark' | 'light';
export type ThemeRadius = 'sharp' | 'balanced' | 'rounded';
export type ThemeDensity = 'comfortable' | 'compact';

export interface WorkbenchThemeConfig {
  id: string;
  name: string;
  appearance: ThemeAppearance;
  bg: string;
  surface: string;
  elevated: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  radius: ThemeRadius;
  density: ThemeDensity;
  editorFontSize: number;
}

export interface StoragePathsInfo {
  appDataDir: string;
  embeddedDbDir: string;
}

export type QueryLanguage = 'sql' | 'document' | 'kv';

export interface EngineCapabilities {
  label: string;
  shortLabel: string;
  category: 'embedded' | 'external';
  family: 'relational' | 'analytical' | 'document' | 'kv';
  queryLanguage: QueryLanguage;
  sqlDialect: 'postgresql' | 'mysql' | 'sqlite' | 'tsql' | 'duckdb' | 'none';
  supportsSchemas: boolean;
  supportsTables: boolean;
  supportsViews: boolean;
  supportsFunctions: boolean;
  supportsProcedures: boolean;
  supportsTriggers: boolean;
  supportsForeignKeys: boolean;
  supportsDiagrams: boolean;
  supportsExplain: boolean;
  defaultPort?: number;
  accentColor: string;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  engine: EngineKind;
  color?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  filePath?: string;
  ssl?: boolean;
  uri?: string;
  isEmbedded: boolean;
  requirePasswordPrompt?: boolean;
  exposeTcpPort?: boolean;
  tcpPort?: number;
  createdAt: string;
  lastConnectedAt?: string;
}

export interface TcpBridgeStatus {
  running: boolean;
  connectionId: string;
  engine: EngineKind;
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
  uri: string;
  startedAt: string;
}

export interface DetectedDbInstance {
  id: string;
  engine: EngineKind;
  label: string;
  source: 'docker' | 'local_process' | 'port';
  sourceDetail: string;
  containerName?: string;
  host: string;
  port: number;
  version?: string;
  status?: string;
  pid?: number;
  reachable: boolean;
}

export interface ActiveServerSession {
  id: string;
  name: string;
  engine: EngineKind;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  isEmbedded: boolean;
}

export interface DiscoveryResult {
  detected: DetectedDbInstance[];
  activeSessions: ActiveServerSession[];
  tcpBridges?: Record<string, TcpBridgeStatus>;
  dockerAvailable: boolean;
  scannedAt: string;
}

export interface ColumnMeta {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  isUnique: boolean;
  isAutoIncrement: boolean;
  defaultValue?: string | null;
  comment?: string | null;
  ordinalPosition: number;
}

export interface ForeignKeyMeta {
  name: string;
  columnName: string;
  referencedSchema: string;
  referencedTable: string;
  referencedColumn: string;
  onDelete?: string | null;
  onUpdate?: string | null;
}

export interface IndexMeta {
  name: string;
  columns: string[];
  isUnique: boolean;
  isPrimary: boolean;
  indexType?: string | null;
}

export interface TriggerMeta {
  schema: string;
  name: string;
  tableName: string;
  timing: string;
  event: string;
  definition: string;
}

export interface TableMeta {
  schema: string;
  name: string;
  columns: ColumnMeta[];
  foreignKeys: ForeignKeyMeta[];
  indexes: IndexMeta[];
  triggers: TriggerMeta[];
  rowCount?: number | null;
  comment?: string | null;
}

export interface ViewMeta {
  schema: string;
  name: string;
  definition: string;
  columns: ColumnMeta[];
}

export interface RoutineParam {
  name: string;
  mode: string; // IN | OUT | INOUT
  dataType: string;
  defaultValue?: string | null;
}

export interface RoutineMeta {
  schema: string;
  name: string;
  kind: 'function' | 'procedure';
  returnType?: string | null;
  language?: string | null;
  definition: string;
  parameters: RoutineParam[];
  comment?: string | null;
}

export interface SchemaObjects {
  name: string;
  tables: TableMeta[];
  views: ViewMeta[];
  functions: RoutineMeta[];
  procedures: RoutineMeta[];
  triggers: TriggerMeta[];
}

export interface DatabaseMetadata {
  serverVersion: string;
  defaultSchema: string;
  schemas: SchemaObjects[];
}

export interface ResultColumn {
  name: string;
  dataType: string;
  tableName?: string | null;
}

export interface ResultSet {
  columns: ResultColumn[];
  rows: unknown[][];
  affectedRows: number;
  statement: string;
  durationMs: number;
}

export interface QueryExecutionResult {
  resultSets: ResultSet[];
  totalDurationMs: number;
  messages: string[];
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  serverVersion?: string | null;
  latencyMs: number;
}

// ER Diagram Models
export interface DiagramTableNodeData {
  id: string;
  schema: string;
  tableName: string;
  color?: string;
  collapsed?: boolean;
  columns: ColumnMeta[];
  position: { x: number; y: number };
}

export interface DiagramNoteNodeData {
  id: string;
  title: string;
  body: string;
  color: string;
  position: { x: number; y: number };
}

export interface DiagramRelationEdgeData {
  id: string;
  name: string;
  sourceTableId: string;
  sourceColumn: string;
  targetTableId: string;
  targetColumn: string;
  cardinality: '1:1' | '1:N' | 'N:M';
  onDelete: string;
  onUpdate: string;
}

export interface ErDiagram {
  id: string;
  name: string;
  connectionId?: string;
  targetEngine: EngineKind;
  description?: string;
  displayMode: 'all' | 'keys' | 'compact';
  tables: DiagramTableNodeData[];
  notes: DiagramNoteNodeData[];
  relations: DiagramRelationEdgeData[];
  updatedAt: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  connectionId?: string;
  updatedAt: string;
}

export interface QueryHistoryItem {
  id: string;
  connectionId: string;
  connectionName: string;
  engine: EngineKind;
  sql: string;
  status: 'success' | 'error';
  durationMs: number;
  rowCount: number;
  errorMessage?: string;
  executedAt: string;
}

export interface ActionLogItem {
  id: string;
  timestamp: string;
  connectionName: string;
  action: string;
  status: 'success' | 'error' | 'info';
  durationMs?: number;
  details: string;
}

export type PanelKind =
  | 'query'
  | 'table_data'
  | 'table_designer'
  | 'view_editor'
  | 'routine_editor'
  | 'er_diagram'
  | 'document_browser'
  | 'kv_browser';

export interface WorkbenchPanelParams {
  panelId: string;
  kind: PanelKind;
  title: string;
  connectionId: string;
  schema?: string;
  objectName?: string;
  routineKind?: 'function' | 'procedure';
  isNewObject?: boolean;
  diagramId?: string;
  initialSql?: string;
  initialResult?: QueryExecutionResult;
}
