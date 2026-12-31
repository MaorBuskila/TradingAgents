import {ToolRegistry} from '../../upstream/dist/tools/registry.js'
import {calcTool} from '../../upstream/dist/tools/calc.js'
import {correlationTool} from '../../upstream/dist/tools/correlation.js'
import {returnsRiskTool,betaTool} from '../../upstream/dist/tools/risk.js'
import {EvidenceStore,restoreEvidence} from '../../upstream/dist/tools/evidence-store.js'
const tools=[calcTool(),correlationTool(),returnsRiskTool(),betaTool()]
const registry=new ToolRegistry(tools)
const allowed=new Set(tools.map(t=>t.name))
for(const [id,choice] of Object.entries(choices)){
 const signal=new AbortController().signal
 const rows=[]
 const store=new EvidenceStore(batch=>rows.push(...batch))
 const evidence=store.scope('t1','r1',1,signal)
 const response=await registry.execute({...choice,callId:'tool1'},allowed,{signal,evidence})
 assert.equal(response.failure,undefined,response.output)
 assert.equal(rows.length,1)
 const restored=restoreEvidence(JSON.parse(JSON.stringify(rows)),new Set(['t1']))
 const recovered=new EvidenceStore(undefined,restored).scope('t2','r2',1,signal)
 assert.deepEqual(recovered.payload('e1').payload,rows[0].payload)
 result[id]={payload:rows[0].payload,answer:response.output,provenance:rows[0].provenance}
}
