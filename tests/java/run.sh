#!/bin/sh
# Compiles the parser and its cases with plain javac and runs them.
set -e
root=$(cd "$(dirname "$0")/../.." && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
javac -encoding UTF-8 -d "$out" \
  "$root/android/app/src/main/java/dk/baldissera/spendvice/PurchaseParser.java" \
  "$root/android/app/src/main/java/dk/baldissera/spendvice/SamePayment.java" \
  "$root/android/app/src/test/java/dk/baldissera/spendvice/ParserCases.java" \
  "$root/tests/java/RunParserTests.java"
java -cp "$out" RunParserTests
