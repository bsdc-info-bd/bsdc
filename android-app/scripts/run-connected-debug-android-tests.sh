#!/usr/bin/env bash
# Run from android-app/ in the API 35 emulator job.
#
# android-emulator-runner executes each non-empty `script` line as a separate
# `sh -c` command, so keep this multi-line control flow in a file and invoke the
# file as one command from the workflow.
set -uo pipefail

report_dir=app/build/reports/androidTests/connected
mkdir -p "$report_dir"
log="$report_dir/gradle-instrumented.log"

gradle --no-daemon --console=plain --stacktrace :app:connectedDebugAndroidTest >"$log" 2>&1
status=$?

if [[ "$status" -eq 0 ]]; then
  cat "$log"
  exit 0
fi

tail -n 200 "$log" || true
summary=$(
  grep -E '(^e: |error:|FAILURE:|Execution failed for task|Could not resolve|Could not find|No matching variant)' "$log" |
    tail -n 12 |
    tr '\n' ' ' |
    head -c 3000 |
    sed -e 's/%/%25/g' -e 's/\r/%0D/g' || true
)
if [[ -z "$summary" ]]; then
  summary="Gradle exited with status $status; see the attached instrumented-test log"
fi
printf '::error title=API 35 instrumentation::%s\n' "$summary"
exit "$status"
