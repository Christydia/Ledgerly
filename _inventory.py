import re, pathlib
roots = ['app','lib','components','python','backend','scripts']
for root in roots:
    for p in sorted(pathlib.Path(root).rglob('*')):
        if p.suffix not in {'.ts','.tsx','.py','.mjs','.sql'}: continue
        if any(x in p.parts for x in ('__pycache__','.next','node_modules')): continue
        text = p.read_text(encoding='utf-8', errors='replace')
        lines = text.splitlines()
        hits = []
        for i,l in enumerate(lines,1):
            s=l.strip()
            if re.match(r'^export (async )?(function|const|class|type|interface|default)\b', s) or re.match(r'^export \{', s):
                hits.append(f'{i}: {s[:150]}')
            elif p.suffix=='.py' and (re.match(r'^(async )?def \w+', s) or re.match(r'^@router\.(get|post|put|patch|delete)', s) or re.match(r'^class \w+', s)):
                hits.append(f'{i}: {s[:150]}')
            elif p.suffix=='.sql' and re.match(r'^(create|alter|insert|drop|grant|comment)\b', s, re.I):
                hits.append(f'{i}: {s[:150]}')
        if hits and (root in ('app','lib','python','backend') or 'workspaces' in p.parts or 'dashboard' in p.parts):
            print(f'\n### {p} ({len(lines)} lines)')
            for h in hits[:80]: print(h)
