#!/bin/sh
# Compiles the pure Java classes and their cases with plain javac and runs them.
set -e
root=$(cd "$(dirname "$0")/../.." && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
main="$root/android/app/src/main/java/dk/baldissera/spendvice"
test="$root/android/app/src/test/java/dk/baldissera/spendvice"
javac -encoding UTF-8 -d "$out" \
  "$main/PurchaseParser.java" \
  "$main/SamePayment.java" \
  "$main/UserRules.java" \
  "$main/Refunds.java" \
  "$test/ParserCases.java" \
  "$test/UserRulesCases.java" \
  "$test/RefundCases.java" \
  "$test/Baseline20Cases.java" \
  "$root/tests/java/RunParserTests.java" \
  "$root/tests/java/RunUserRulesTests.java" \
  "$root/tests/java/RunRefundTests.java" \
  "$root/tests/java/RunBaselineTests.java"
java -cp "$out" RunParserTests
java -cp "$out" RunUserRulesTests "$root/tests"
java -cp "$out" RunRefundTests
java -cp "$out" RunBaselineTests
