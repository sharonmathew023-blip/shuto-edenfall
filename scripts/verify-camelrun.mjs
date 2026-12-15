import { verifyCamelRun } from "../server/camelrun.mjs";

function describeError(error) {
  const parts = [error?.message ?? String(error)];
  if (error?.status) parts.push(`HTTP ${error.status}`);
  if (error?.requestID) parts.push(`request ${error.requestID}`);
  if (error?.cause?.message) parts.push(error.cause.message);
  return parts.join(" | ");
}

try {
  const result = await verifyCamelRun({
    onProgress: (message) => console.log(message),
  });

  console.log("");
  console.log("camelRun answered and verified the session.");
  console.log(`  model:    ${result.model}`);
  console.log(`  session:  ${result.sessionId}`);
  console.log(`  reply 1:  ${result.first.reply}`);
  console.log(`  reply 2:  ${result.followUp.reply}`);
  console.log(`  stop:     ${result.first.stopReason} / ${result.followUp.stopReason}`);
} catch (error) {
  console.error(`camelRun verification failed: ${describeError(error)}`);
  process.exitCode = 1;
}
