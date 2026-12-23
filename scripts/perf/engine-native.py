#!/usr/bin/env python3
"""One fresh native process; peak RSS without macOS time's restricted sysctl."""
import json, pathlib, resource, subprocess, sys
binary, input_file, output, *artifacts = sys.argv[1:]
value = json.loads(subprocess.check_output([binary, input_file, *artifacts], text=True))
peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
value['peak_rss_bytes'] = peak if sys.platform == 'darwin' else peak * 1024
pathlib.Path(output).write_text(json.dumps(value, indent=2) + '\n')
print(json.dumps(value))
