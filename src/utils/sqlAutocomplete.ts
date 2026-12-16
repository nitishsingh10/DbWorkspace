import { quoteIdent } from '../engines/sqlDialect';
import {
  DatabaseMetadata,
  EngineKind,
  SchemaObjects,
  TableMeta,
  ViewMeta,
} from '../types/workbench';

export interface AutocompleteOption {
  label: string;
  type?: string;
  detail?: string;
  apply?: string;
  boost?: number;
}

export interface AutocompleteContext {
  state: {
    doc: { toString(): string };
  };
  pos: number;
  explicit: boolean;
  matchBefore(expr: RegExp): { from: number; to: number; text: string } | null;
}

const CLAUSE_STOP_WORDS = new Set([
  'WHERE',
  'SET',
  'ON',
  'USING',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'OUTER',
  'CROSS',
  'NATURAL',
  'GROUP',
  'ORDER',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'FETCH',
  'UNION',
  'EXCEPT',
  'INTERSECT',
  'VALUES',
  'SELECT',
  'FROM',
  'AS',
  'AND',
  'OR',
  'NOT',
  'RETURNING',
  'INTO',
]);

const TABLE_CLAUSE_KEYWORDS = new Set([
  'FROM',
  'JOIN',
  'INTO',
  'UPDATE',
  'TABLE',
  'DESCRIBE',
  'DESC',
  'TRUNCATE',
  'VIEW',
]);

const COLUMN_CLAUSE_KEYWORDS = new Set([
  'SELECT',
  'WHERE',
  'AND',
  'OR',
  'ON',
  'SET',
  'BY',
  'HAVING',
  'WHEN',
  'THEN',
  'ELSE',
  'CASE',
  'DISTINCT',
]);

const SQL_FUNCTIONS: Array<{ label: string; apply?: string; detail: string }> = [
  { label: 'COUNT(*)', detail: 'aggregate' },
  { label: 'COUNT()', apply: 'COUNT(', detail: 'aggregate' },
  { label: 'SUM()', apply: 'SUM(', detail: 'aggregate' },
  { label: 'AVG()', apply: 'AVG(', detail: 'aggregate' },
  { label: 'MIN()', apply: 'MIN(', detail: 'aggregate' },
  { label: 'MAX()', apply: 'MAX(', detail: 'aggregate' },
  { label: 'COALESCE()', apply: 'COALESCE(', detail: 'function' },
  { label: 'NULLIF()', apply: 'NULLIF(', detail: 'function' },
  { label: 'CONCAT()', apply: 'CONCAT(', detail: 'function' },
  { label: 'LOWER()', apply: 'LOWER(', detail: 'function' },
  { label: 'UPPER()', apply: 'UPPER(', detail: 'function' },
  { label: 'TRIM()', apply: 'TRIM(', detail: 'function' },
  { label: 'LENGTH()', apply: 'LENGTH(', detail: 'function' },
  { label: 'SUBSTRING()', apply: 'SUBSTRING(', detail: 'function' },
  { label: 'ROUND()', apply: 'ROUND(', detail: 'function' },
  { label: 'ABS()', apply: 'ABS(', detail: 'function' },
  { label: 'NOW()', apply: 'NOW()', detail: 'function' },
  { label: 'CURRENT_TIMESTAMP', detail: 'datetime' },
  { label: 'CAST()', apply: 'CAST(', detail: 'conversion' },
  { label: 'CASE WHEN', apply: 'CASE WHEN  THEN  ELSE  END', detail: 'expression' },
  { label: 'ROW_NUMBER()', apply: 'ROW_NUMBER() OVER ()', detail: 'window' },
];

const REDIS_COMMANDS = [
  'PING',
  'KEYS *',
  'SCAN 0 COUNT 50',
  'GET ',
  'SET ',
  'DEL ',
  'EXISTS ',
  'EXPIRE ',
  'TTL ',
  'INCR ',
  'HGETALL ',
  'HSET ',
  'LPUSH ',
  'LRANGE ',
  'SMEMBERS ',
  'INFO',
];

function stripIdentQuotes(s: string): string {
  const t = s.trim();
  if (
    (t.startsWith('`') && t.endsWith('`')) ||
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith('[') && t.endsWith(']'))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

function formatIdentForInsert(name: string, engine?: EngineKind): string {
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) return name;
  return engine ? quoteIdent(name, engine) : `"${name}"`;
}

function extractActiveStatement(doc: string, pos: number): { stmt: string; offset: number } {
  let start = 0;
  let end = doc.length;
  let quote: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < doc.length; i++) {
    const ch = doc[i];
    const next = doc[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        if (next === quote) i++;
        else quote = null;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === ';') {
      if (i < pos) {
        start = i + 1;
      } else {
        end = i;
        break;
      }
    }
  }

  return { stmt: doc.slice(start, end), offset: pos - start };
}

function isInsideStringOrComment(prefix: string): boolean {
  let quote: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    const next = prefix[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        if (next === quote) i++;
        else quote = null;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      quote = ch;
    }
  }

  return Boolean(quote || inLineComment || inBlockComment);
}

type TableLike = { schema: string; name: string; kind: 'table' | 'view'; columns: TableMeta['columns'] };

function collectAllObjects(meta?: DatabaseMetadata): TableLike[] {
  if (!meta) return [];
  const list: TableLike[] = [];
  for (const s of meta.schemas) {
    for (const t of s.tables) {
      list.push({ schema: s.name, name: t.name, kind: 'table', columns: t.columns });
    }
    for (const v of s.views) {
      list.push({ schema: s.name, name: v.name, kind: 'view', columns: v.columns });
    }
  }
  return list;
}

function findObject(
  allObjects: TableLike[],
  schemaName: string | undefined,
  objectName: string,
  defaultSchema?: string
): TableLike | undefined {
  const targetObj = objectName.toLowerCase();
  if (schemaName) {
    const targetSchema = schemaName.toLowerCase();
    return allObjects.find(
      (o) => o.schema.toLowerCase() === targetSchema && o.name.toLowerCase() === targetObj
    );
  }
  const matches = allObjects.filter((o) => o.name.toLowerCase() === targetObj);
  if (matches.length <= 1) return matches[0];
  if (defaultSchema) {
    const def = defaultSchema.toLowerCase();
    return matches.find((m) => m.schema.toLowerCase() === def) || matches[0];
  }
  return matches[0];
}

function extractQueryScope(stmt: string, allObjects: TableLike[], defaultSchema?: string) {
  const referenced = new Map<string, TableLike>();
  const aliases = new Map<string, { rawAlias: string; target: TableLike }>();
  const refRegex =
    /\b(?:FROM|JOIN|UPDATE|INTO|TABLE)\s+([`"\[]?[a-zA-Z0-9_]+[`"\]]?(?:\s*\.\s*[`"\[]?[a-zA-Z0-9_]+[`"\]]?)?)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?/gi;

  let m: RegExpExecArray | null;
  while ((m = refRegex.exec(stmt)) !== null) {
    const fullRef = m[1];
    const parts = fullRef.split('.').map(stripIdentQuotes);
    const sch = parts.length > 1 ? parts[0] : undefined;
    const tbl = parts.length > 1 ? parts[1] : parts[0];
    const found = findObject(allObjects, sch, tbl, defaultSchema);
    if (!found) continue;

    referenced.set(`${found.schema}.${found.name}`.toLowerCase(), found);

    const candidateAlias = m[2];
    if (candidateAlias && !CLAUSE_STOP_WORDS.has(candidateAlias.toUpperCase())) {
      aliases.set(candidateAlias.toLowerCase(), { rawAlias: candidateAlias, target: found });
    }
  }

  return { referenced: Array.from(referenced.values()), aliases };
}

function schemaMembersOptions(schemaObj: SchemaObjects, engine?: EngineKind): AutocompleteOption[] {
  const opts: AutocompleteOption[] = [];
  for (const t of schemaObj.tables) {
    opts.push({
      label: t.name,
      apply: formatIdentForInsert(t.name, engine),
      type: 'type',
      detail: `table (${t.columns.length} cols)`,
      boost: 20,
    });
  }
  for (const v of schemaObj.views) {
    opts.push({
      label: v.name,
      apply: formatIdentForInsert(v.name, engine),
      type: 'interface',
      detail: `view (${v.columns.length} cols)`,
      boost: 16,
    });
  }
  for (const fn of schemaObj.functions) {
    opts.push({
      label: fn.name,
      apply: `${formatIdentForInsert(fn.name, engine)}()`,
      type: 'function',
      detail: fn.returnType ? `fn -> ${fn.returnType}` : 'function',
      boost: 10,
    });
  }
  for (const pr of schemaObj.procedures) {
    opts.push({
      label: pr.name,
      apply: `${formatIdentForInsert(pr.name, engine)}()`,
      type: 'function',
      detail: 'procedure',
      boost: 10,
    });
  }
  return opts;
}

function columnOptionsForObject(
  obj: TableLike,
  engine?: EngineKind,
  includeTableInDetail = false,
  baseBoost = 25
): AutocompleteOption[] {
  return obj.columns.map((c) => ({
    label: c.name,
    apply: formatIdentForInsert(c.name, engine),
    type: 'property',
    detail: `${includeTableInDetail ? `${obj.name} · ` : ''}${c.dataType}${
      c.isPrimaryKey ? ' PK' : ''
    }`,
    boost: c.isPrimaryKey ? baseBoost + 3 : baseBoost,
  }));
}

export function createSqlContextCompletionSource(
  meta?: DatabaseMetadata,
  engine?: EngineKind,
  preferredSchema?: string
) {
  const allObjects = collectAllObjects(meta);
  const activeSchema = preferredSchema || meta?.defaultSchema;

  return (ctx: AutocompleteContext) => {
    const doc = ctx.state.doc.toString();
    const { stmt, offset } = extractActiveStatement(doc, ctx.pos);

    if (!ctx.explicit && isInsideStringOrComment(stmt.slice(0, offset))) {
      return null;
    }

    const { referenced, aliases } = extractQueryScope(stmt, allObjects, activeSchema);

    // 1. Dotted completion: alias.col, table.col, schema.table, schema.table.col
    const dotMatch = ctx.matchBefore(
      /[a-zA-Z0-9_`"\[\]]+(?:\.[a-zA-Z0-9_`"\[\]]*)*\.[a-zA-Z0-9_$]*$/
    );
    if (dotMatch) {
      const lastDot = dotMatch.text.lastIndexOf('.');
      const prefixRaw = dotMatch.text.slice(0, lastDot);
      const typedAfterDot = dotMatch.text.slice(lastDot + 1);
      const from = ctx.pos - typedAfterDot.length;
      const parts = prefixRaw.split('.').map(stripIdentQuotes).filter(Boolean);

      if (parts.length === 1) {
        const key = parts[0].toLowerCase();
        const aliased = aliases.get(key)?.target;
        const directObj = aliased || findObject(allObjects, undefined, parts[0], activeSchema);
        if (directObj) {
          return {
            from,
            options: columnOptionsForObject(directObj, engine, false, 30),
            validFor: /^[a-zA-Z0-9_$]*$/,
          };
        }
        const matchedSchema = meta?.schemas.find((s) => s.name.toLowerCase() === key);
        if (matchedSchema) {
          return {
            from,
            options: schemaMembersOptions(matchedSchema, engine),
            validFor: /^[a-zA-Z0-9_$]*$/,
          };
        }
      } else if (parts.length >= 2) {
        const sch = parts[parts.length - 2];
        const tbl = parts[parts.length - 1];
        const obj = findObject(allObjects, sch, tbl, activeSchema);
        if (obj) {
          return {
            from,
            options: columnOptionsForObject(obj, engine, false, 30),
            validFor: /^[a-zA-Z0-9_$]*$/,
          };
        }
      }
      return null;
    }

    // 2. Standard identifier completion
    const word = ctx.matchBefore(/[a-zA-Z_][a-zA-Z0-9_$]*/);
    if (!word && !ctx.explicit) return null;

    const from = word ? word.from : ctx.pos;
    const prefixLenBeforeFrom = Math.max(0, offset - (ctx.pos - from));
    const beforeCursor = stmt.slice(0, prefixLenBeforeFrom).trimEnd();
    const prevKwMatch = beforeCursor.match(/\b([a-zA-Z_]+)$/);
    const prevKw = prevKwMatch ? prevKwMatch[1].toUpperCase() : '';

    const expectingTable = TABLE_CLAUSE_KEYWORDS.has(prevKw);
    const expectingColumn = COLUMN_CLAUSE_KEYWORDS.has(prevKw);

    const byKey = new Map<string, AutocompleteOption>();
    const addOpt = (opt: AutocompleteOption) => {
      const key = `${opt.type || 'x'}:${opt.label.toLowerCase()}:${opt.detail || ''}`;
      if (!byKey.has(key)) byKey.set(key, opt);
    };

    // Aliases in current statement
    for (const { rawAlias, target } of aliases.values()) {
      addOpt({
        label: rawAlias,
        type: 'variable',
        detail: `alias -> ${target.name}`,
        boost: expectingColumn ? 32 : 16,
      });
    }

    // Columns of tables/views referenced in the current statement
    for (const obj of referenced) {
      for (const opt of columnOptionsForObject(
        obj,
        engine,
        true,
        expectingColumn ? 36 : expectingTable ? 4 : 24
      )) {
        addOpt(opt);
      }
    }

    // Tables & views
    const tableBoost = expectingTable ? 34 : 14;
    for (const obj of allObjects) {
      addOpt({
        label: obj.name,
        apply: formatIdentForInsert(obj.name, engine),
        type: obj.kind === 'view' ? 'interface' : 'type',
        detail: `${obj.schema}.${obj.name} (${obj.columns.length} cols)`,
        boost: tableBoost,
      });
    }

    // Functions, procedures & schemas
    if (meta) {
      for (const s of meta.schemas) {
        addOpt({
          label: s.name,
          apply: formatIdentForInsert(s.name, engine),
          type: 'namespace',
          detail: 'schema',
          boost: expectingTable ? 18 : 6,
        });
        for (const fn of s.functions) {
          addOpt({
            label: fn.name,
            apply: `${formatIdentForInsert(fn.name, engine)}()`,
            type: 'function',
            detail: fn.returnType ? `fn -> ${fn.returnType}` : 'function',
            boost: 8,
          });
        }
        for (const pr of s.procedures) {
          addOpt({
            label: pr.name,
            apply: `${formatIdentForInsert(pr.name, engine)}()`,
            type: 'function',
            detail: 'procedure',
            boost: 8,
          });
        }
      }
    }

    // Also include all columns at low boost when no FROM clause yet (e.g., SELECT Pr...)
    if (referenced.length === 0 && !expectingTable) {
      for (const obj of allObjects) {
        for (const opt of columnOptionsForObject(obj, engine, true, 3)) {
          addOpt(opt);
        }
      }
    }

    // Built-in SQL aggregate/scalar helpers
    if (!expectingTable) {
      for (const fn of SQL_FUNCTIONS) {
        addOpt({
          label: fn.label,
          apply: fn.apply ?? fn.label,
          type: 'function',
          detail: fn.detail,
          boost: expectingColumn ? 10 : 2,
        });
      }
    }

    return {
      from,
      options: Array.from(byKey.values()),
      validFor: /^[a-zA-Z0-9_$]*$/,
    };
  };
}

export function createDocumentCompletionSource(meta?: DatabaseMetadata) {
  const collections = meta?.schemas.flatMap((s) => s.tables.map((t) => t.name)) ?? [];

  return (ctx: AutocompleteContext) => {
    const dotMatch = ctx.matchBefore(/db\.([a-zA-Z0-9_]+)\.[a-zA-Z0-9_]*$/);
    if (dotMatch) {
      const typed = dotMatch.text.split('.').pop() || '';
      return {
        from: ctx.pos - typed.length,
        options: [
          { label: 'find({})', apply: 'find({})', type: 'method', detail: 'query' },
          { label: 'findOne({})', apply: 'findOne({})', type: 'method', detail: 'query' },
          { label: 'insertOne({})', apply: 'insertOne({})', type: 'method', detail: 'write' },
          { label: 'updateOne({}, {$set: {}})', apply: 'updateOne({}, { $set: {} })', type: 'method', detail: 'write' },
          { label: 'deleteOne({})', apply: 'deleteOne({})', type: 'method', detail: 'write' },
          { label: 'countDocuments({})', apply: 'countDocuments({})', type: 'method', detail: 'aggregate' },
        ],
      };
    }

    const dbDot = ctx.matchBefore(/db\.[a-zA-Z0-9_]*$/);
    if (dbDot) {
      const typed = dbDot.text.slice(3);
      return {
        from: ctx.pos - typed.length,
        options: collections.map((c) => ({ label: c, type: 'type', detail: 'collection' })),
      };
    }

    const word = ctx.matchBefore(/[a-zA-Z_][a-zA-Z0-9_.]*/);
    if (!word && !ctx.explicit) return null;
    const options: AutocompleteOption[] = [
      { label: 'show collections;', type: 'keyword', detail: 'command' },
      ...collections.map((c) => ({
        label: `db.${c}.find({})`,
        type: 'function',
        detail: 'collection query',
      })),
    ];
    return { from: word ? word.from : ctx.pos, options };
  };
}

export function createKvCompletionSource() {
  return (ctx: AutocompleteContext) => {
    const word = ctx.matchBefore(/[a-zA-Z_][a-zA-Z0-9_]*/);
    if (!word && !ctx.explicit) return null;
    return {
      from: word ? word.from : ctx.pos,
      options: REDIS_COMMANDS.map((cmd) => ({
        label: cmd.trim(),
        apply: cmd,
        type: 'keyword',
        detail: 'redis',
      })),
    };
  };
}
