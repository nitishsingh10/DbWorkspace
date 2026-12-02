function isOnlySqlComments(sql) {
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

function isRoutineOrTriggerStatement(current) {
  return /^\s*(?:--[^\n]*\n|\s|\/\*[\s\S]*?\*\/)*CREATE\s+(?:OR\s+REPLACE\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:PROCEDURE|FUNCTION|TRIGGER)\b/i.test(
    current
  );
}

export function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let delimiter = ';';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag = null;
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
