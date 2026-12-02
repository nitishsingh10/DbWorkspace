import {
  ColumnMeta,
  EngineCapabilities,
  EngineKind,
  ErDiagram,
  ForeignKeyMeta,
  IndexMeta,
  RoutineMeta,
  TableMeta,
} from '../types/workbench';

export const ENGINE_CAPABILITIES: Record<EngineKind, EngineCapabilities> = {
  embedded_mysql: {
    label: 'MySQL (Local Inbuilt)',
    shortLabel: 'MySQL Local',
    category: 'embedded',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'mysql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    accentColor: '#3b82f6',
  },
  embedded_postgres: {
    label: 'PostgreSQL (Local Inbuilt)',
    shortLabel: 'PGSQL Local',
    category: 'embedded',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'postgresql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    accentColor: '#38bdf8',
  },
  embedded_sqlite: {
    label: 'SQLite (Local Inbuilt)',
    shortLabel: 'SQLite Local',
    category: 'embedded',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'sqlite',
    supportsSchemas: false,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    accentColor: '#34d399',
  },
  embedded_duckdb: {
    label: 'DuckDB (Local Inbuilt)',
    shortLabel: 'DuckDB Local',
    category: 'embedded',
    family: 'analytical',
    queryLanguage: 'sql',
    sqlDialect: 'duckdb',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: false,
    supportsTriggers: false,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    accentColor: '#fbbf24',
  },
  embedded_document: {
    label: 'MongoDB (Local Inbuilt)',
    shortLabel: 'Mongo Local',
    category: 'embedded',
    family: 'document',
    queryLanguage: 'document',
    sqlDialect: 'none',
    supportsSchemas: false,
    supportsTables: true,
    supportsViews: false,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: false,
    supportsForeignKeys: false,
    supportsDiagrams: false,
    supportsExplain: false,
    accentColor: '#22c55e',
  },
  embedded_kv: {
    label: 'Redis / KV (Local Inbuilt)',
    shortLabel: 'KV Local',
    category: 'embedded',
    family: 'kv',
    queryLanguage: 'kv',
    sqlDialect: 'none',
    supportsSchemas: false,
    supportsTables: true,
    supportsViews: false,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: false,
    supportsForeignKeys: false,
    supportsDiagrams: false,
    supportsExplain: false,
    accentColor: '#ef4444',
  },
  mysql: {
    label: 'MySQL',
    shortLabel: 'MySQL',
    category: 'external',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'mysql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    defaultPort: 3306,
    accentColor: '#3b82f6',
  },
  mariadb: {
    label: 'MariaDB',
    shortLabel: 'MariaDB',
    category: 'external',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'mysql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    defaultPort: 3306,
    accentColor: '#6366f1',
  },
  postgres: {
    label: 'PostgreSQL',
    shortLabel: 'PostgreSQL',
    category: 'external',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'postgresql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    defaultPort: 5432,
    accentColor: '#38bdf8',
  },
  mongo: {
    label: 'MongoDB',
    shortLabel: 'MongoDB',
    category: 'external',
    family: 'document',
    queryLanguage: 'document',
    sqlDialect: 'none',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: false,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: false,
    supportsForeignKeys: false,
    supportsDiagrams: false,
    supportsExplain: false,
    defaultPort: 27017,
    accentColor: '#22c55e',
  },
  sqlite: {
    label: 'SQLite',
    shortLabel: 'SQLite',
    category: 'external',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'sqlite',
    supportsSchemas: false,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: true,
    accentColor: '#10b981',
  },
  mssql: {
    label: 'Microsoft SQL Server',
    shortLabel: 'MSSQL',
    category: 'external',
    family: 'relational',
    queryLanguage: 'sql',
    sqlDialect: 'tsql',
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsFunctions: true,
    supportsProcedures: true,
    supportsTriggers: true,
    supportsForeignKeys: true,
    supportsDiagrams: true,
    supportsExplain: false,
    defaultPort: 1433,
    accentColor: '#ec4899',
  },
  redis: {
    label: 'Redis',
    shortLabel: 'Redis',
    category: 'external',
    family: 'kv',
    queryLanguage: 'kv',
    sqlDialect: 'none',
    supportsSchemas: false,
    supportsTables: true,
    supportsViews: false,
    supportsFunctions: false,
    supportsProcedures: false,
    supportsTriggers: false,
    supportsForeignKeys: false,
    supportsDiagrams: false,
    supportsExplain: false,
    defaultPort: 6379,
    accentColor: '#ef4444',
  },
};

export function getEngineCapabilities(engine: EngineKind): EngineCapabilities {
  return ENGINE_CAPABILITIES[engine];
}

export function quoteIdent(name: string, engine: EngineKind): string {
  const dialect = ENGINE_CAPABILITIES[engine].sqlDialect;
  if (dialect === 'mysql') {
    return `\`${name.replace(/`/g, '``')}\``;
  }
  if (dialect === 'tsql') {
    return `[${name.replace(/\]/g, ']]')}]`;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

export function qualifyTable(schema: string | undefined, name: string, engine: EngineKind): string {
  const qName = quoteIdent(name, engine);
  if (!schema || !ENGINE_CAPABILITIES[engine].supportsSchemas) {
    return qName;
  }
  return `${quoteIdent(schema, engine)}.${qName}`;
}

export function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'object') {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function getCommonDataTypes(engine: EngineKind): string[] {
  const d = ENGINE_CAPABILITIES[engine].sqlDialect;
  if (d === 'mysql') {
    return [
      'INT',
      'BIGINT',
      'SMALLINT',
      'TINYINT(1)',
      'DECIMAL(10,2)',
      'DOUBLE',
      'VARCHAR(255)',
      'VARCHAR(100)',
      'CHAR(36)',
      'TEXT',
      'LONGTEXT',
      'BOOLEAN',
      'DATE',
      'DATETIME',
      'TIMESTAMP',
      'JSON',
      'BLOB',
    ];
  }
  if (d === 'sqlite') {
    return ['INTEGER', 'TEXT', 'REAL', 'NUMERIC', 'BLOB', 'BOOLEAN', 'DATETIME'];
  }
  if (d === 'tsql') {
    return [
      'INT',
      'BIGINT',
      'BIT',
      'DECIMAL(10,2)',
      'FLOAT',
      'NVARCHAR(255)',
      'NVARCHAR(MAX)',
      'VARCHAR(100)',
      'UNIQUEIDENTIFIER',
      'DATE',
      'DATETIME2',
      'VARBINARY(MAX)',
    ];
  }
  if (d === 'duckdb') {
    return [
      'INTEGER',
      'BIGINT',
      'DOUBLE',
      'DECIMAL(10,2)',
      'VARCHAR',
      'BOOLEAN',
      'DATE',
      'TIMESTAMP',
      'UUID',
      'JSON',
      'BLOB',
    ];
  }
  // PostgreSQL / default
  return [
    'INTEGER',
    'BIGINT',
    'SERIAL',
    'BIGSERIAL',
    'NUMERIC(10,2)',
    'DOUBLE PRECISION',
    'VARCHAR(255)',
    'VARCHAR(100)',
    'TEXT',
    'BOOLEAN',
    'DATE',
    'TIMESTAMP',
    'TIMESTAMPTZ',
    'UUID',
    'JSONB',
    'BYTEA',
  ];
}

export function generateCreateTableSql(table: TableMeta, engine: EngineKind): string {
  const dialect = ENGINE_CAPABILITIES[engine].sqlDialect;
  const fullName = qualifyTable(table.schema, table.name, engine);
  const lines: string[] = [];
  const pkCols = table.columns.filter((c) => c.isPrimaryKey).map((c) => quoteIdent(c.name, engine));
  const compositePk = pkCols.length > 1;

  for (const col of table.columns) {
    const qCol = quoteIdent(col.name, engine);
    let colType = col.dataType || 'TEXT';

    if (col.isAutoIncrement) {
      if (dialect === 'postgresql') {
        if (!colType.toUpperCase().includes('SERIAL')) {
          colType = colType.toUpperCase().includes('BIG') ? 'BIGSERIAL' : 'SERIAL';
        }
      } else if (dialect === 'sqlite') {
        colType = 'INTEGER';
      }
    }

    const parts = [qCol, colType];

    if (col.isPrimaryKey && !compositePk) {
      if (dialect === 'sqlite' && col.isAutoIncrement) {
        parts.push('PRIMARY KEY AUTOINCREMENT');
      } else {
        parts.push('PRIMARY KEY');
      }
    }

    if (col.isAutoIncrement) {
      if (dialect === 'mysql') parts.push('AUTO_INCREMENT');
      else if (dialect === 'tsql') parts.push('IDENTITY(1,1)');
    }

    if (!col.nullable && !(col.isPrimaryKey && !compositePk)) {
      parts.push('NOT NULL');
    }

    if (col.isUnique && !col.isPrimaryKey) {
      parts.push('UNIQUE');
    }

    if (col.defaultValue !== undefined && col.defaultValue !== null && col.defaultValue.trim() !== '') {
      parts.push(`DEFAULT ${col.defaultValue}`);
    }

    if (dialect === 'mysql' && col.comment) {
      parts.push(`COMMENT ${sqlLiteral(col.comment)}`);
    }

    lines.push(`  ${parts.join(' ')}`);
  }

  if (compositePk) {
    lines.push(`  PRIMARY KEY (${pkCols.join(', ')})`);
  }

  for (const fk of table.foreignKeys) {
    const fkName = fk.name || `fk_${table.name}_${fk.columnName}`;
    const refTable = qualifyTable(fk.referencedSchema || table.schema, fk.referencedTable, engine);
    let fkLine = `  CONSTRAINT ${quoteIdent(fkName, engine)} FOREIGN KEY (${quoteIdent(fk.columnName, engine)}) REFERENCES ${refTable}(${quoteIdent(fk.referencedColumn, engine)})`;
    if (fk.onDelete) fkLine += ` ON DELETE ${fk.onDelete}`;
    if (fk.onUpdate && dialect !== 'duckdb') fkLine += ` ON UPDATE ${fk.onUpdate}`;
    lines.push(fkLine);
  }

  let sql = `CREATE TABLE ${fullName} (\n${lines.join(',\n')}\n);`;

  for (const idx of table.indexes) {
    if (idx.isPrimary || idx.columns.length === 0) continue;
    const uniqueKw = idx.isUnique ? 'UNIQUE ' : '';
    const colsSql = idx.columns.map((c) => quoteIdent(c, engine)).join(', ');
    sql += `\nCREATE ${uniqueKw}INDEX ${quoteIdent(idx.name, engine)} ON ${fullName} (${colsSql});`;
  }

  return sql;
}

export function generateAlterTableSql(
  original: TableMeta,
  updated: TableMeta,
  engine: EngineKind
): string {
  const dialect = ENGINE_CAPABILITIES[engine].sqlDialect;
  const statements: string[] = [];
  let currentFull = qualifyTable(original.schema, original.name, engine);

  if (original.name !== updated.name) {
    if (dialect === 'tsql') {
      statements.push(
        `EXEC sp_rename ${sqlLiteral(`${original.schema}.${original.name}`)}, ${sqlLiteral(updated.name)};`
      );
    } else if (dialect === 'mysql') {
      statements.push(
        `RENAME TABLE ${currentFull} TO ${qualifyTable(updated.schema, updated.name, engine)};`
      );
    } else {
      statements.push(
        `ALTER TABLE ${currentFull} RENAME TO ${quoteIdent(updated.name, engine)};`
      );
    }
    currentFull = qualifyTable(updated.schema, updated.name, engine);
  }

  const origCols = new Map(original.columns.map((c) => [c.name, c]));
  const updCols = new Map(updated.columns.map((c) => [c.name, c]));

  // Dropped columns
  for (const oldCol of original.columns) {
    if (!updCols.has(oldCol.name)) {
      statements.push(`ALTER TABLE ${currentFull} DROP COLUMN ${quoteIdent(oldCol.name, engine)};`);
    }
  }

  // Added columns
  for (const newCol of updated.columns) {
    if (!origCols.has(newCol.name)) {
      const defParts = [quoteIdent(newCol.name, engine), newCol.dataType];
      if (!newCol.nullable) {
        if (newCol.defaultValue && newCol.defaultValue.trim() !== '') {
          defParts.push(`NOT NULL DEFAULT ${newCol.defaultValue}`);
        } else {
          defParts.push('NOT NULL');
        }
      } else if (newCol.defaultValue && newCol.defaultValue.trim() !== '') {
        defParts.push(`DEFAULT ${newCol.defaultValue}`);
      }
      if (newCol.isUnique) defParts.push('UNIQUE');
      statements.push(`ALTER TABLE ${currentFull} ADD COLUMN ${defParts.join(' ')};`);
    }
  }

  // Modified columns
  for (const newCol of updated.columns) {
    const oldCol = origCols.get(newCol.name);
    if (!oldCol) continue;
    const typeChanged = oldCol.dataType.toLowerCase() !== newCol.dataType.toLowerCase();
    const nullChanged = oldCol.nullable !== newCol.nullable;
    const defChanged = (oldCol.defaultValue || '') !== (newCol.defaultValue || '');

    if (!typeChanged && !nullChanged && !defChanged) continue;

    if (dialect === 'postgresql') {
      if (typeChanged) {
        statements.push(
          `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} TYPE ${newCol.dataType};`
        );
      }
      if (nullChanged) {
        statements.push(
          `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} ${newCol.nullable ? 'DROP NOT NULL' : 'SET NOT NULL'};`
        );
      }
      if (defChanged) {
        if (newCol.defaultValue && newCol.defaultValue.trim() !== '') {
          statements.push(
            `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} SET DEFAULT ${newCol.defaultValue};`
          );
        } else {
          statements.push(
            `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} DROP DEFAULT;`
          );
        }
      }
    } else if (dialect === 'mysql') {
      const modParts = [
        quoteIdent(newCol.name, engine),
        newCol.dataType,
        newCol.nullable ? 'NULL' : 'NOT NULL',
      ];
      if (newCol.isAutoIncrement) modParts.push('AUTO_INCREMENT');
      if (newCol.defaultValue && newCol.defaultValue.trim() !== '') {
        modParts.push(`DEFAULT ${newCol.defaultValue}`);
      }
      statements.push(`ALTER TABLE ${currentFull} MODIFY COLUMN ${modParts.join(' ')};`);
    } else if (dialect === 'tsql') {
      statements.push(
        `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} ${newCol.dataType} ${newCol.nullable ? 'NULL' : 'NOT NULL'};`
      );
    } else if (dialect === 'duckdb') {
      if (typeChanged) {
        statements.push(
          `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} TYPE ${newCol.dataType};`
        );
      }
      if (nullChanged) {
        statements.push(
          `ALTER TABLE ${currentFull} ALTER COLUMN ${quoteIdent(newCol.name, engine)} ${newCol.nullable ? 'DROP NOT NULL' : 'SET NOT NULL'};`
        );
      }
    } else if (dialect === 'sqlite') {
      statements.push(
        `-- Note: SQLite ALTER TABLE has limited column modification; consider recreating table if changing type/constraints on "${newCol.name}".`
      );
    }
  }

  // Foreign keys diff
  const origFks = new Map(original.foreignKeys.map((f) => [f.name, f]));
  const updFks = new Map(updated.foreignKeys.map((f) => [f.name, f]));

  for (const oldFk of original.foreignKeys) {
    if (!updFks.has(oldFk.name)) {
      if (dialect === 'mysql') {
        statements.push(`ALTER TABLE ${currentFull} DROP FOREIGN KEY ${quoteIdent(oldFk.name, engine)};`);
      } else if (dialect !== 'sqlite') {
        statements.push(`ALTER TABLE ${currentFull} DROP CONSTRAINT ${quoteIdent(oldFk.name, engine)};`);
      }
    }
  }

  for (const newFk of updated.foreignKeys) {
    if (!origFks.has(newFk.name) && dialect !== 'sqlite') {
      const refTbl = qualifyTable(newFk.referencedSchema || updated.schema, newFk.referencedTable, engine);
      let sql = `ALTER TABLE ${currentFull} ADD CONSTRAINT ${quoteIdent(newFk.name, engine)} FOREIGN KEY (${quoteIdent(newFk.columnName, engine)}) REFERENCES ${refTbl}(${quoteIdent(newFk.referencedColumn, engine)})`;
      if (newFk.onDelete) sql += ` ON DELETE ${newFk.onDelete}`;
      if (newFk.onUpdate) sql += ` ON UPDATE ${newFk.onUpdate}`;
      statements.push(`${sql};`);
    }
  }

  // Indexes diff
  const origIdx = new Map(original.indexes.map((i) => [i.name, i]));
  const updIdx = new Map(updated.indexes.map((i) => [i.name, i]));

  for (const oldI of original.indexes) {
    if (!oldI.isPrimary && !updIdx.has(oldI.name)) {
      if (dialect === 'mysql') {
        statements.push(`DROP INDEX ${quoteIdent(oldI.name, engine)} ON ${currentFull};`);
      } else if (dialect === 'tsql') {
        statements.push(`DROP INDEX ${quoteIdent(oldI.name, engine)} ON ${currentFull};`);
      } else {
        statements.push(`DROP INDEX IF EXISTS ${qualifyTable(updated.schema, oldI.name, engine)};`);
      }
    }
  }

  for (const newI of updated.indexes) {
    if (!newI.isPrimary && !origIdx.has(newI.name) && newI.columns.length > 0) {
      const uniq = newI.isUnique ? 'UNIQUE ' : '';
      const cols = newI.columns.map((c) => quoteIdent(c, engine)).join(', ');
      statements.push(
        `CREATE ${uniq}INDEX ${quoteIdent(newI.name, engine)} ON ${currentFull} (${cols});`
      );
    }
  }

  return statements.join('\n');
}

export function generateViewDdl(
  schema: string,
  name: string,
  selectSql: string,
  engine: EngineKind
): string {
  const dialect = ENGINE_CAPABILITIES[engine].sqlDialect;
  const full = qualifyTable(schema, name, engine);
  const body = selectSql.trim().replace(/;+\s*$/, '');
  if (dialect === 'sqlite') {
    return `DROP VIEW IF EXISTS ${full};\nCREATE VIEW ${full} AS\n${body};`;
  }
  if (dialect === 'tsql') {
    return `CREATE OR ALTER VIEW ${full} AS\n${body};`;
  }
  return `CREATE OR REPLACE VIEW ${full} AS\n${body};`;
}

export function generateRoutineDdl(routine: RoutineMeta, engine: EngineKind): string {
  const dialect = ENGINE_CAPABILITIES[engine].sqlDialect;
  const full = qualifyTable(routine.schema, routine.name, engine);
  const paramsSql = routine.parameters
    .map((p) => {
      if (dialect === 'mysql') {
        return routine.kind === 'procedure'
          ? `${p.mode || 'IN'} ${quoteIdent(p.name, engine)} ${p.dataType}`
          : `${quoteIdent(p.name, engine)} ${p.dataType}`;
      }
      if (dialect === 'tsql') {
        const pname = p.name.startsWith('@') ? p.name : `@${p.name}`;
        return `${pname} ${p.dataType}${p.mode === 'OUT' ? ' OUTPUT' : ''}`;
      }
      if (dialect === 'duckdb') {
        return p.name;
      }
      return `${p.mode ? `${p.mode} ` : ''}${p.name} ${p.dataType}`;
    })
    .join(', ');

  if (dialect === 'postgresql') {
    const lang = routine.language || 'plpgsql';
    const rawDef = routine.definition.trim();
    if (/^CREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|PROCEDURE)/i.test(rawDef)) {
      return rawDef.endsWith(';') ? rawDef : `${rawDef};`;
    }
    if (routine.kind === 'procedure') {
      return `CREATE OR REPLACE PROCEDURE ${full}(${paramsSql})\nLANGUAGE ${lang}\nAS $$\n${rawDef}\n$$;`;
    }
    const ret = routine.returnType || 'TEXT';
    return `CREATE OR REPLACE FUNCTION ${full}(${paramsSql})\nRETURNS ${ret}\nLANGUAGE ${lang}\nAS $$\n${rawDef}\n$$;`;
  }

  if (dialect === 'mysql') {
    const body = routine.definition.trim();
    const dropStmt =
      routine.kind === 'procedure'
        ? `DROP PROCEDURE IF EXISTS ${full};`
        : `DROP FUNCTION IF EXISTS ${full};`;
    if (/^CREATE\s+/i.test(body)) {
      return `${dropStmt}\n${body}`;
    }
    if (routine.kind === 'procedure') {
      return `${dropStmt}\nCREATE PROCEDURE ${full}(${paramsSql})\n${body}`;
    }
    return `${dropStmt}\nCREATE FUNCTION ${full}(${paramsSql})\nRETURNS ${routine.returnType || 'VARCHAR(255)'}\nDETERMINISTIC\n${body}`;
  }

  if (dialect === 'tsql') {
    const body = routine.definition.trim();
    if (/^CREATE\s+(OR\s+ALTER\s+)?(PROCEDURE|PROC|FUNCTION)/i.test(body)) {
      return body;
    }
    if (routine.kind === 'procedure') {
      return `CREATE OR ALTER PROCEDURE ${full} ${paramsSql}\nAS\nBEGIN\n${body}\nEND;`;
    }
    return `CREATE OR ALTER FUNCTION ${full}(${paramsSql})\nRETURNS ${routine.returnType || 'NVARCHAR(255)'}\nAS\nBEGIN\n${body}\nEND;`;
  }

  if (dialect === 'duckdb') {
    return `CREATE OR REPLACE MACRO ${full}(${paramsSql}) AS (${routine.definition.trim()});`;
  }

  return routine.definition;
}

export function generateDiagramForwardSql(diagram: ErDiagram, targetEngine: EngineKind): string {
  const header = `-- Forward Engineered SQL from ER Diagram "${diagram.name}"\n-- Target Dialect: ${ENGINE_CAPABILITIES[targetEngine].label}\n-- Tables: ${diagram.tables.length}, Relationships: ${diagram.relations.length}\n\n`;

  const tableIdMap = new Map(diagram.tables.map((t) => [t.id, t]));
  const ddlChunks = diagram.tables.map((tbl) => {
    const fks: ForeignKeyMeta[] = diagram.relations
      .filter((rel) => rel.sourceTableId === tbl.id)
      .map((rel) => {
        const target = tableIdMap.get(rel.targetTableId);
        return {
          name: rel.name,
          columnName: rel.sourceColumn,
          referencedSchema: target?.schema || tbl.schema,
          referencedTable: target?.tableName || 'unknown',
          referencedColumn: rel.targetColumn,
          onDelete: rel.onDelete,
          onUpdate: rel.onUpdate,
        };
      });

    const meta: TableMeta = {
      schema: tbl.schema,
      name: tbl.tableName,
      columns: tbl.columns,
      foreignKeys: fks,
      indexes: [] as IndexMeta[],
      triggers: [],
    };
    return generateCreateTableSql(meta, targetEngine);
  });

  return header + ddlChunks.join('\n\n');
}

function isOnlySqlComments(sql: string): boolean {
  let s = sql.trim();
  while (s.length > 0) {
    if (s.startsWith('--')) {
      const nl = s.indexOf('\n');
      if (nl === -1) return true;
      s = s.slice(nl + 1).trim();
    } else if (s.startsWith('/*')) {
      const end = s.indexOf('*/');
      if (end === -1) return true;
      s = s.slice(end + 2).trim();
    } else {
      return false;
    }
  }
  return true;
}

function isRoutineOrTriggerStatement(current: string): boolean {
  return /^\s*(?:--[^\n]*\n|\s|\/\*[\s\S]*?\*\/)*CREATE\s+(?:OR\s+REPLACE\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:PROCEDURE|FUNCTION|TRIGGER)\b/i.test(
    current
  );
}

export function splitSqlStatementsClient(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let delimiter = ';';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag: string | null = null;
  let compoundDepth = 0;

  while (i < sql.length) {
    if (
      !inSingle &&
      !inDouble &&
      !inBacktick &&
      !inLineComment &&
      !inBlockComment &&
      !dollarTag &&
      isOnlySqlComments(current)
    ) {
      const rest = sql.slice(i);
      if (/^DELIMITER[ \t]+/i.test(rest)) {
        const nl = rest.indexOf('\n');
        const line = (nl >= 0 ? rest.slice(0, nl) : rest).trim();
        const newDelim = line.replace(/^DELIMITER[ \t]+/i, '').trim();
        if (newDelim) delimiter = newDelim;
        current = '';
        if (nl >= 0) {
          i += nl + 1;
          continue;
        } else {
          break;
        }
      }
    }

    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += '/';
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      i++;
      continue;
    }
    if (inSingle) {
      current += ch;
      if (ch === '\\' && next) {
        current += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        if (next === "'") {
          current += "'";
          i += 2;
          continue;
        }
        inSingle = false;
      }
      i++;
      continue;
    }
    if (inDouble) {
      current += ch;
      if (ch === '"') {
        if (next === '"') {
          current += '"';
          i += 2;
          continue;
        }
        inDouble = false;
      }
      i++;
      continue;
    }
    if (inBacktick) {
      current += ch;
      if (ch === '`') {
        if (next === '`') {
          current += '`';
          i += 2;
          continue;
        }
        inBacktick = false;
      }
      i++;
      continue;
    }
    if (ch === '-' && next === '-') {
      inLineComment = true;
      current += '--';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      current += '/*';
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      current += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      current += ch;
      i++;
      continue;
    }
    if (ch === '`') {
      inBacktick = true;
      current += ch;
      i++;
      continue;
    }
    if (sql.startsWith(delimiter, i) && (delimiter !== ';' || compoundDepth === 0)) {
      const trimmed = current.trim();
      if (trimmed && !isOnlySqlComments(trimmed)) statements.push(trimmed);
      current = '';
      compoundDepth = 0;
      i += delimiter.length;
      continue;
    }
    if (ch === '$') {
      const m = sql.slice(i).match(/^\$[a-zA-Z0-9_]*\$/);
      if (m) {
        dollarTag = m[0];
        current += dollarTag;
        i += dollarTag.length;
        continue;
      }
    }

    // Track compound BEGIN ... END blocks in CREATE PROCEDURE / FUNCTION / TRIGGER when delimiter is ';'
    if (delimiter === ';' && /[a-zA-Z_]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_]/.test(sql[i - 1]))) {
      const wordMatch = sql.slice(i).match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
      if (wordMatch) {
        const word = wordMatch[0];
        const upper = word.toUpperCase();
        if (upper === 'BEGIN' && isRoutineOrTriggerStatement(current)) {
          compoundDepth++;
        } else if (upper === 'CASE' && compoundDepth > 0) {
          compoundDepth++;
        } else if (upper === 'END' && compoundDepth > 0) {
          const after = sql.slice(i + word.length).trimStart();
          if (!/^(IF|LOOP|WHILE|REPEAT)\b/i.test(after)) {
            compoundDepth--;
          }
        }
        current += word;
        i += word.length;
        continue;
      }
    }
    current += ch;
    i++;
  }

  const trimmed = current.trim();
  if (trimmed && !isOnlySqlComments(trimmed)) statements.push(trimmed);
  return statements;
}
