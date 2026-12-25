import {inspectJournal} from './adapter.mjs';
import {readFileSync} from 'node:fs';
try {
  const input=JSON.parse(readFileSync(0,'utf8'));
  const report=input.content?.[0]?.type==='text'?JSON.parse(input.content[0].text):input;
  const [h='20',benchmark='SPY']=process.argv.slice(2);
  console.log(JSON.stringify(inspectJournal(report,{horizon:Number(h),benchmark}),null,2));
} catch {console.error('Journal validation failed. Check the input schema, horizon and benchmark.');process.exitCode=1;}
