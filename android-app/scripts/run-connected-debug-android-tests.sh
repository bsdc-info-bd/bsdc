#!/usr/bin/env bash
# Run from android-app/ in the API 36 emulator job.
#
# android-emulator-runner executes each non-empty `script` line as a separate
# `sh -c` command, so keep this multi-line control flow in a file and invoke the
# file as one command from the workflow.
set -uo pipefail

report_dir=app/build/reports/androidTests/connected
mkdir -p "$report_dir"
log="$report_dir/gradle-instrumented.log"

./gradlew --no-daemon --console=plain --stacktrace :app:connectedDebugAndroidTest >"$log" 2>&1
status=$?

if [[ "$status" -eq 0 ]]; then
  cat "$log"
  exit 0
fi

tail -n 200 "$log" || true
log_summary=$(
  grep -E '(FAILURE:|Execution failed for task|Caused by:|There were failing tests|Test .*FAILED|error:|^e: |Could not resolve|Could not find|No matching variant)' "$log" |
    tail -n 16 || true
)
test_summary=$(
  python3 - app/build/outputs/androidTest-results/connected <<'PY'
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

root = Path(sys.argv[1])
failing = []
if root.exists():
    for path in sorted(root.rglob("*.xml")):
        try:
            suite = ET.parse(path).getroot()
        except (ET.ParseError, OSError):
            continue
        for case in suite.iter("testcase"):
            for kind in ("failure", "error"):
                detail = case.find(kind)
                if detail is None:
                    continue
                message = " ".join((detail.get("message") or detail.text or "").split())
                name = f"{case.get('classname', '?')}.{case.get('name', '?')}"
                failing.append(f"{name}: {message[:180]}")
                break
for line in failing[:8]:
    print(line)
PY
)
summary=$(
  {
    printf '%s\n' "$log_summary"
    if [[ -n "$test_summary" ]]; then
      printf 'Failing instrumentation tests:\n%s\n' "$test_summary"
    fi
  } | tr '\n' ' ' | head -c 4500 | sed -e 's/%/%25/g' -e 's/\r/%0D/g'
)
if [[ -z "$summary" ]]; then
  summary="Gradle exited with status $status; see the attached instrumented-test log and reports"
fi
printf '::error title=API 36 instrumentation::%s\n' "$summary"
exit "$status"
