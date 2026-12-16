/**
 * Maps numeric MySQL wire/wasm column type codes and PostgreSQL type OIDs
 * into human-readable SQL type names for query result grids.
 */

const MYSQL_TYPE_NAMES = {
  0: 'DECIMAL',
  1: 'TINYINT',
  2: 'SMALLINT',
  3: 'INT',
  4: 'FLOAT',
  5: 'DOUBLE',
  6: 'NULL',
  7: 'TIMESTAMP',
  8: 'BIGINT',
  9: 'MEDIUMINT',
  10: 'DATE',
  11: 'TIME',
  12: 'DATETIME',
  13: 'YEAR',
  14: 'DATE',
  15: 'VARCHAR',
  16: 'BIT',
  242: 'VECTOR',
  245: 'JSON',
  246: 'DECIMAL',
  247: 'ENUM',
  248: 'SET',
  249: 'TINYBLOB',
  250: 'MEDIUMBLOB',
  251: 'LONGBLOB',
  252: 'BLOB',
  253: 'VARCHAR',
  254: 'CHAR',
  255: 'GEOMETRY',
};

const BINARY_CHARSET = 63;

export function formatMysqlFieldType(typeCode, charsetOrEncoding) {
  if (typeCode === undefined || typeCode === null) return 'TEXT';
  if (typeof typeCode === 'string') {
    const trimmed = typeCode.trim();
    if (!/^\d+$/.test(trimmed)) return trimmed.toUpperCase() || 'TEXT';
    typeCode = Number(trimmed);
  }
  const code = Number(typeCode);
  const isBinary =
    charsetOrEncoding === BINARY_CHARSET ||
    charsetOrEncoding === 'binary';

  // MySQL distinguishes TEXT vs BLOB / CHAR vs BINARY / VARCHAR vs VARBINARY by charset 63
  if (!isBinary) {
    if (code === 249) return 'TINYTEXT';
    if (code === 250) return 'MEDIUMTEXT';
    if (code === 251) return 'LONGTEXT';
    if (code === 252) return 'TEXT';
  } else {
    if (code === 253) return 'VARBINARY';
    if (code === 254) return 'BINARY';
  }

  return MYSQL_TYPE_NAMES[code] || `TYPE(${code})`;
}

export const PG_OID_NAMES = {
  16: 'bool',
  17: 'bytea',
  18: 'char',
  19: 'name',
  20: 'int8',
  21: 'int2',
  23: 'int4',
  24: 'regproc',
  25: 'text',
  26: 'oid',
  114: 'json',
  142: 'xml',
  600: 'point',
  700: 'float4',
  701: 'float8',
  790: 'money',
  829: 'macaddr',
  869: 'inet',
  650: 'cidr',
  1000: 'bool[]',
  1001: 'bytea[]',
  1005: 'int2[]',
  1007: 'int4[]',
  1009: 'text[]',
  1014: 'bpchar[]',
  1015: 'varchar[]',
  1016: 'int8[]',
  1021: 'float4[]',
  1022: 'float8[]',
  1042: 'char',
  1043: 'varchar',
  1082: 'date',
  1083: 'time',
  1114: 'timestamp',
  1184: 'timestamptz',
  1186: 'interval',
  1266: 'timetz',
  1560: 'bit',
  1562: 'varbit',
  1700: 'numeric',
  2249: 'record',
  2950: 'uuid',
  3802: 'jsonb',
  3904: 'int4range',
  3906: 'numrange',
  3908: 'tsrange',
  3910: 'tstzrange',
  3912: 'daterange',
  3926: 'int8range',
};

export function formatPgTypeOid(oid) {
  if (oid === undefined || oid === null) return 'text';
  const num = Number(oid);
  return PG_OID_NAMES[num] ?? `oid(${oid})`;
}
