/// Splits SQL scripts into executable statements while respecting strings,
/// quoted identifiers, comments, MySQL `DELIMITER` directives, `BEGIN ... END`
/// routine/trigger blocks, and PostgreSQL `$$` dollar quotes.
pub fn split_sql_statements(sql: &str) -> Vec<String> {
    let mut statements = Vec::new();
    let mut current = String::new();
    let mut delimiter = ";".to_string();

    let chars: Vec<char> = sql.chars().collect();
    let len = chars.len();
    let mut i = 0;

    let mut in_single_quote = false;
    let mut in_double_quote = false;
    let mut in_backtick = false;
    let mut in_line_comment = false;
    let mut in_block_comment = false;
    let mut dollar_tag: Option<String> = None;
    let mut compound_depth: usize = 0;

    while i < len {
        // Handle DELIMITER directive at start of statement (ignoring leading whitespace/comments)
        if !in_single_quote
            && !in_double_quote
            && !in_backtick
            && !in_line_comment
            && !in_block_comment
            && dollar_tag.is_none()
            && (current.trim().is_empty() || is_only_comments(&current))
        {
            let rest: String = chars[i..].iter().collect();
            let upper = rest.to_ascii_uppercase();
            if upper.starts_with("DELIMITER ") || upper.starts_with("DELIMITER\t") {
                if let Some(newline_rel) = rest.find('\n') {
                    let line = rest[..newline_rel].trim();
                    let new_delim = line[9..].trim();
                    if !new_delim.is_empty() {
                        delimiter = new_delim.to_string();
                    }
                    current.clear();
                    i += newline_rel + 1;
                    continue;
                } else {
                    break;
                }
            }
        }

        let ch = chars[i];
        let next = if i + 1 < len { Some(chars[i + 1]) } else { None };

        if in_line_comment {
            current.push(ch);
            if ch == '\n' {
                in_line_comment = false;
            }
            i += 1;
            continue;
        }

        if in_block_comment {
            current.push(ch);
            if ch == '*' && next == Some('/') {
                current.push('/');
                in_block_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }

        if let Some(ref tag) = dollar_tag {
            if ch == '$' {
                let candidate: String = chars[i..].iter().take(tag.len()).collect();
                if &candidate == tag {
                    current.push_str(tag);
                    i += tag.len();
                    dollar_tag = None;
                    continue;
                }
            }
            current.push(ch);
            i += 1;
            continue;
        }

        if in_single_quote {
            current.push(ch);
            if ch == '\\' && next.is_some() {
                current.push(next.unwrap());
                i += 2;
                continue;
            }
            if ch == '\'' {
                if next == Some('\'') {
                    current.push('\'');
                    i += 2;
                    continue;
                }
                in_single_quote = false;
            }
            i += 1;
            continue;
        }

        if in_double_quote {
            current.push(ch);
            if ch == '"' {
                if next == Some('"') {
                    current.push('"');
                    i += 2;
                    continue;
                }
                in_double_quote = false;
            }
            i += 1;
            continue;
        }

        if in_backtick {
            current.push(ch);
            if ch == '`' {
                if next == Some('`') {
                    current.push('`');
                    i += 2;
                    continue;
                }
                in_backtick = false;
            }
            i += 1;
            continue;
        }

        if ch == '-' && next == Some('-') {
            in_line_comment = true;
            current.push(ch);
            current.push('-');
            i += 2;
            continue;
        }
        if ch == '/' && next == Some('*') {
            in_block_comment = true;
            current.push(ch);
            current.push('*');
            i += 2;
            continue;
        }

        if ch == '\'' {
            in_single_quote = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' {
            in_double_quote = true;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '`' {
            in_backtick = true;
            current.push(ch);
            i += 1;
            continue;
        }

        let delim_chars: Vec<char> = delimiter.chars().collect();
        if i + delim_chars.len() <= len
            && chars[i..i + delim_chars.len()] == delim_chars[..]
            && (delimiter != ";" || compound_depth == 0)
        {
            let trimmed = current.trim().to_string();
            if !trimmed.is_empty() && !is_only_comments(&trimmed) {
                statements.push(trimmed);
            }
            current.clear();
            compound_depth = 0;
            i += delim_chars.len();
            continue;
        }

        if ch == '$' {
            if let Some(tag) = parse_dollar_tag(&chars[i..]) {
                current.push_str(&tag);
                i += tag.len();
                dollar_tag = Some(tag);
                continue;
            }
        }

        // Track compound BEGIN ... END blocks for CREATE PROCEDURE/FUNCTION/TRIGGER when delimiter == ";"
        if delimiter == ";"
            && (ch.is_ascii_alphabetic() || ch == '_')
            && (i == 0 || !(chars[i - 1].is_ascii_alphanumeric() || chars[i - 1] == '_'))
        {
            let mut end_idx = i;
            while end_idx < len && (chars[end_idx].is_ascii_alphanumeric() || chars[end_idx] == '_')
            {
                end_idx += 1;
            }
            let word: String = chars[i..end_idx].iter().collect();
            let upper = word.to_ascii_uppercase();
            if upper == "BEGIN" && is_routine_or_trigger(&current) {
                compound_depth += 1;
            } else if upper == "CASE" && compound_depth > 0 {
                compound_depth += 1;
            } else if upper == "END" && compound_depth > 0 {
                let after: String = chars[end_idx..].iter().collect();
                let next_word = after
                    .trim_start()
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .next()
                    .unwrap_or("")
                    .to_ascii_uppercase();
                if !matches!(next_word.as_str(), "IF" | "LOOP" | "WHILE" | "REPEAT") {
                    compound_depth -= 1;
                }
            }
            current.push_str(&word);
            i = end_idx;
            continue;
        }

        current.push(ch);
        i += 1;
    }

    let trimmed = current.trim().to_string();
    if !trimmed.is_empty() && !is_only_comments(&trimmed) {
        statements.push(trimmed);
    }

    statements
}

fn is_routine_or_trigger(sql: &str) -> bool {
    let tokens: Vec<String> = sql
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
        .filter(|s| !s.is_empty())
        .take(10)
        .map(|s| s.to_ascii_uppercase())
        .collect();
    if tokens.first().map(|s| s.as_str()) != Some("CREATE") {
        return false;
    }
    tokens
        .iter()
        .any(|t| matches!(t.as_str(), "PROCEDURE" | "FUNCTION" | "TRIGGER"))
}

fn parse_dollar_tag(slice: &[char]) -> Option<String> {
    if slice.is_empty() || slice[0] != '$' {
        return None;
    }
    let mut tag = String::from("$");
    for &c in &slice[1..] {
        if c == '$' {
            tag.push('$');
            return Some(tag);
        }
        if c.is_ascii_alphanumeric() || c == '_' {
            tag.push(c);
        } else {
            return None;
        }
    }
    None
}

fn is_only_comments(sql: &str) -> bool {
    let mut s = sql.trim();
    while !s.is_empty() {
        if s.starts_with("--") {
            if let Some(idx) = s.find('\n') {
                s = s[idx + 1..].trim();
            } else {
                return true;
            }
        } else if s.starts_with("/*") {
            if let Some(idx) = s.find("*/") {
                s = s[idx + 2..].trim();
            } else {
                return true;
            }
        } else {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::split_sql_statements;

    #[test]
    fn splits_pg_dollar_blocks_and_mysql_delimiters() {
        let sql = r#"
            CREATE FUNCTION add_nums(a int, b int) RETURNS int LANGUAGE plpgsql AS $$
            BEGIN
                RETURN a + b;
            END;
            $$;
            SELECT add_nums(2, 3);
        "#;
        let stmts = split_sql_statements(sql);
        assert_eq!(stmts.len(), 2);
        assert!(stmts[0].contains("RETURN a + b;"));
        assert_eq!(stmts[1], "SELECT add_nums(2, 3)");

        let mysql_sql = "DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END//\nDELIMITER ;\nSELECT 3;";
        let m_stmts = split_sql_statements(mysql_sql);
        assert_eq!(m_stmts.len(), 2);
        assert!(m_stmts[0].contains("SELECT 1; SELECT 2;"));
        assert_eq!(m_stmts[1], "SELECT 3");

        let mysql_compound = "CREATE PROCEDURE sp_add(IN x INT) BEGIN INSERT INTO t VALUES (x); SELECT x; END; CALL sp_add(5);";
        let c_stmts = split_sql_statements(mysql_compound);
        assert_eq!(c_stmts.len(), 2);
        assert!(c_stmts[0].contains("INSERT INTO t VALUES (x);"));
        assert_eq!(c_stmts[1], "CALL sp_add(5)");
    }
}
