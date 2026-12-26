#!/usr/bin/env bash
# Checks Apex syntax and types without a Salesforce org.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
lib="$root/tools/apex-check/target/lib"
if [ ! -d "$lib" ]; then
  (cd "$root/tools/apex-check" && mvn -q dependency:copy-dependencies -DoutputDirectory=target/lib)
fi
java -cp "$lib/*" io.github.apexdevtools.apexls.CheckForIssues --nocache --workspace "$root" "$@"
