import {readFileSync, writeFileSync} from 'node:fs'
const input=JSON.parse(readFileSync(new URL('../cloud243/result.json', import.meta.url))).readback.input
delete input.gate
delete input.waitReasons
input.limitations=[
 'Only two raw daily bars exposed. Indicators and priceId refer to 500 stored bars, not the extract.',
 'Session finality, corporate actions and independent price confirmation unverified. Retrospective technical evidence only. No news, filings or sentiment included.'
]
writeFileSync(new URL('./input.json',import.meta.url),JSON.stringify(input,null,2),{flag:'wx'})
