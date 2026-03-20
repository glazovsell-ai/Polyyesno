#!/usr/bin/env python3
from pathlib import Path
import sys

MARK = 'b71 telegram heartbeat prefers report64 human file'


def find_function(src: str):
    names = ['async emitTelegramHeartbeat(', 'emitTelegramHeartbeat(']
    start = -1
    for name in names:
        start = src.find(name)
        if start != -1:
            break
    if start == -1:
        raise SystemExit('emitTelegramHeartbeat not found')
    brace = src.find('{', start)
    if brace == -1:
        raise SystemExit('emitTelegramHeartbeat opening brace not found')
    i = brace
    depth = 0
    in_single = in_double = in_back = False
    in_line = in_block = False
    esc = False
    while i < len(src):
        ch = src[i]
        nx = src[i + 1] if i + 1 < len(src) else ''
        if in_line:
            if ch == '\n':
                in_line = False
        elif in_block:
            if ch == '*' and nx == '/':
                in_block = False
                i += 1
        elif in_single:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == "'":
                in_single = False
        elif in_double:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == '"':
                in_double = False
        elif in_back:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == '`':
                in_back = False
        else:
            if ch == '/' and nx == '/':
                in_line = True
                i += 1
            elif ch == '/' and nx == '*':
                in_block = True
                i += 1
            elif ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == '`':
                in_back = True
            elif ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    return start, i + 1
        i += 1
    raise SystemExit('emitTelegramHeartbeat closing brace not found')


def main():
    if len(sys.argv) != 2:
        raise SystemExit('usage: patch_emit_telegram.py <file>')
    p = Path(sys.argv[1])
    text = p.read_text(encoding='utf-8')
    if MARK in text:
        print('b71 already applied')
        return
    start, end = find_function(text)
    line_start = text.rfind('\n', 0, start) + 1
    indent = text[line_start:start]
    lines = [
        f"{indent}async emitTelegramHeartbeat(reason = 'alive') {{",
        f"{indent}  const snap = this.computeHeartbeatSnapshot();",
        f"{indent}  // {MARK}",
        f"{indent}  const humanPath = path.join(DATA_DIR, 'crypto15m_ws_heartbeat_human.txt');",
        f"{indent}  let payload = '';",
        f"{indent}  try {{",
        f"{indent}    if (fs.existsSync(humanPath)) {{",
        f"{indent}      payload = String(fs.readFileSync(humanPath, 'utf8') || '').trim();",
        f"{indent}    }}",
        f"{indent}  }} catch (_) {{}}",
        f"{indent}  const lines = payload ? payload.split(/\\r?\\n/).filter(Boolean) : [",
        f"{indent}    `POLYYESNO ${{telegramSourceTag()}}`,",
        f"{indent}    'scan useful',",
        f"{indent}    `YES/NO sum best=${{snap.bestBreachSum != null ? snap.bestBreachSum.toFixed(4) : 'n/a'}} current=${{snap.bestCurrentSum != null ? snap.bestCurrentSum.toFixed(4) : 'n/a'}} ever=${{snap.bestEverSum != null ? snap.bestEverSum.toFixed(4) : 'n/a'}}`,",
        f"{indent}    `NET q=${{this.qualityHitCount}} rawReject=${{snap.rawBreachRejectCount}} reject=${{snap.rawBreachLastRejectReason || 'none'}}`",
        f"{indent}  ];",
        f"{indent}  const res = await sendTelegram(lines.join('\\n'));",
        f"{indent}  if (res.ok) {{",
        f"{indent}    log('INFO', 'telegram heartbeat sent', {{",
        f"{indent}      reason,",
        f"{indent}      active_pairs: snap.activePairs,",
        f"{indent}      best_current_sum: snap.bestCurrentSum != null ? Number(snap.bestCurrentSum.toFixed(6)) : null,",
        f"{indent}      hit_count: this.hitCount,",
        f"{indent}      quality_hit_count: this.qualityHitCount,",
        f"{indent}      mode: payload ? 'human_report' : 'fallback_simple'",
        f"{indent}    }});",
        f"{indent}  }} else if (res.skipped) {{",
        f"{indent}    log('WARN', 'telegram heartbeat skipped', {{ reason, missing: 'TG_TOKEN/TG_CHAT_ID' }});",
        f"{indent}  }} else {{",
        f"{indent}    log('ERROR', 'telegram heartbeat failed', {{ reason, statusCode: res.statusCode || null, error: res.error || null, body: res.body || null }});",
        f"{indent}  }}",
        f"{indent}}}",
    ]
    repl = '\n'.join(lines)
    text = text[:start] + repl + text[end:]
    p.write_text(text, encoding='utf-8')
    print('patched emitTelegramHeartbeat in', p)


if __name__ == '__main__':
    main()
