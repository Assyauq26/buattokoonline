import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { checkpointDiagnostic } from './durability.mjs';
export function summarizeCheckpointLogs(lines) {
 let parsed=0, unparsed=0, failures=0, latest=null;
 for (const line of lines) {
  let row;try { row=JSON.parse(line);parsed++; } catch { unparsed++;continue; }
  if (row?.message !== 'session_checkpoint_save_failed' && row?.event !== 'session_checkpoint_save_failed') continue;
  failures++;
  latest=checkpointDiagnostic(row.context || row.meta?.context || row);
 }
 return {parsedLines:parsed,unparsedLines:unparsed,checkpointFailures:failures,latest,productionRecoveryProven:false};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
 // No raw line is echoed; stream bounded metadata only, never accumulate log bodies.
 let total={parsedLines:0,unparsedLines:0,checkpointFailures:0,latest:null,productionRecoveryProven:false};
 for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const value=summarizeCheckpointLogs([line]);
  for(const key of ['parsedLines','unparsedLines','checkpointFailures'])total[key]+=value[key];
  if(value.latest)total.latest=value.latest;
 }
 process.stdout.write(JSON.stringify(total)+'\n');
}
